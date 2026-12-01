import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { filtrarBastidorDoHistorico, MARCADOR_ATENDIMENTO_HUMANO, MARCADOR_FOLLOWUP, type Msg } from '../crm-agente-sdr/historico.ts'
import { problemaAgendaV1, responderAgendaV1 } from './agendaV1.ts'
import { carregarLeadParaLeituraV1 } from './leadLeituraV1.ts'

type LinhaHistorico = { cursor_id: string; timestamp: string | null; conversation_history: Msg | null }
type Turno = Msg & { id: string; em: string | null }
const CURSOR = /^[1-9]\d{0,18}$/
const MAX_BIGINT = 9_223_372_036_854_775_807n

function projetarTurno(turno: Turno) {
  const partes = typeof turno.content === 'string' ? [turno.content] : (Array.isArray(turno.content) ? turno.content
    .filter((bloco) => bloco?.type === 'text' && typeof bloco.text === 'string').map((bloco) => bloco.text as string) : [])
  return partes.flatMap((parte, ordem) => {
    const texto = parte.trim()
    if (!texto || texto === MARCADOR_FOLLOWUP) return []
    if (turno.role === 'assistant' && texto.startsWith(MARCADOR_ATENDIMENTO_HUMANO)) {
      const quebra = texto.indexOf('\n')
      if (quebra < 0 || !texto.slice(quebra + 1).trim()) return []
      const autor_nome = texto.slice(MARCADOR_ATENDIMENTO_HUMANO.length, quebra).split(' · ')[0].trim() || null
      return [{ id: turno.id, ordem, em: turno.em, autor: 'vendedor', autor_nome, texto: texto.slice(quebra + 1).trim() }]
    }
    const fala = turno.role === 'user' ? texto.replace(/^\[MENSAGEM_LEAD_PAUSA\][^\n]*\n?/, '').trim() : texto
    if (!fala) return []
    return [{ id: turno.id, ordem, em: turno.em, autor: turno.role === 'user' ? 'lead' : 'agente', autor_nome: null, texto: fala }]
  })
}

export async function historicoLeadV1(banco: SupabaseClient, url: URL, leadId: string): Promise<Response> {
  const limite = url.searchParams.get('limite') ?? '100'
  const cursor = url.searchParams.get('apos_id')
  if (!/^[1-9]\d{0,2}$/.test(limite) || Number(limite) > 200
      || (cursor !== null && (!CURSOR.test(cursor) || BigInt(cursor) > MAX_BIGINT))) {
    return problemaAgendaV1(422, 'paginacao_invalida', 'Informe um limite de 1 a 200 e, para continuar, use o cursor devolvido pelo histórico.')
  }
  const lead = await carregarLeadParaLeituraV1(banco, leadId)
  if (lead instanceof Response) return lead

  // O alias em texto preserva todos os dígitos do bigint na travessia do JSON.
  let consulta = banco.from('cliente_ppg_mensagens_sdr').select('cursor_id:id::text,conversation_history,timestamp')
    .in('remotejid', lead.remotejids).order('id', { ascending: true })
  if (cursor !== null) consulta = consulta.gte('id', cursor)
  const tamanho = Number(limite)
  const { data, error } = await consulta.limit(tamanho + (cursor === null ? 1 : 2)).returns<LinhaHistorico[]>()
  if (error || !data || data.some((linha) => typeof linha.cursor_id !== 'string' || !CURSOR.test(linha.cursor_id))) {
    return problemaAgendaV1(503, 'historico_indisponivel', 'Não foi possível consultar o histórico agora. Recupere esta página antes de continuar o atendimento.')
  }

  const inicio = cursor !== null && data[0]?.cursor_id === cursor ? 1 : 0
  const fim = inicio + tamanho
  const linhas = data.slice(inicio, fim)
  const turnos = data.slice(0, fim + 1).flatMap(({ cursor_id: id, timestamp: em, conversation_history: mensagem }) =>
    mensagem?.role === 'user' || mensagem?.role === 'assistant' ? [{ ...mensagem, id, em }] : [])
  // As fronteiras de leitura dão contexto ao filtro quando dois balões cruzam a página.
  const idsDaPagina = new Set(linhas.map((linha) => linha.cursor_id))
  const visiveis = (filtrarBastidorDoHistorico(turnos) as Turno[]).filter((turno) => idsDaPagina.has(turno.id))
  return responderAgendaV1(200, {
    lead_id: lead.cadastro.id,
    mensagens: visiveis.flatMap(projetarTurno),
    proximo_cursor: data.length > fim ? linhas[tamanho - 1].cursor_id : null,
  })
}
