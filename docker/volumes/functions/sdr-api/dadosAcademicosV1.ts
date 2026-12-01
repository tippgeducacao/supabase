import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { problemaAgendaV1, responderAgendaV1, UUID_AGENDA } from './agendaV1.ts'

const SITUACOES = new Set(['sim', 'cursando', 'nao'])
const CAMPOS = new Set(['graduacao', 'graduacao_concluida', 'tempo_formacao'])
const invalido = () => problemaAgendaV1(422, 'dados_academicos_invalidos',
  'Informe a graduação, a situação da graduação ou a resposta do lead sobre quando conclui. Cada texto pode ter até 120 caracteres.')

export async function atualizarDadosAcademicosV1(banco: SupabaseClient, req: Request, leadId: string): Promise<Response> {
  if (!UUID_AGENDA.test(leadId)) return problemaAgendaV1(422, 'lead_id_invalido', 'Informe um identificador de lead válido.')
  const corpo: unknown = await req.json().catch(() => null)
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return invalido()

  const campos = Object.entries(corpo)
  if (!campos.length) return invalido()
  const dados: Record<string, string | null> = {}
  for (const [campo, valor] of campos) {
    if (!CAMPOS.has(campo)) return invalido()
    if (campo === 'tempo_formacao' && valor === null) {
      dados[campo] = null
      continue
    }
    if (typeof valor !== 'string') return invalido()
    const texto = valor.trim()
    if (campo === 'graduacao_concluida' ? !SITUACOES.has(texto)
      : texto.length > 120 || (campo === 'graduacao' ? texto.length < 2 || !/\p{L}/u.test(texto) : !/[\p{L}\p{N}]/u.test(texto))) {
      return invalido()
    }
    dados[campo] = texto
  }

  const lead = leadId.toLowerCase()
  const { data, error } = await banco.rpc('sdr_v1_atualizar_dados_academicos', { p_lead_id: lead, p_dados: dados })
  if (data?.codigo === 'dados_academicos_invalidos') return invalido()
  if (data?.codigo === 'lead_nao_encontrado') return problemaAgendaV1(404, 'lead_nao_encontrado', 'Lead não encontrado.')
  if (data?.codigo === 'lead_sem_telefone') return problemaAgendaV1(422, 'lead_sem_telefone', 'O lead está sem telefone para registrar a coleta acadêmica.')
  if (data?.codigo === 'lead_telefone_invalido') return problemaAgendaV1(422, 'lead_telefone_invalido', 'O telefone cadastrado para este lead é inválido.')
  if (error || typeof data?.alterado !== 'boolean' || !data.dados_academicos) {
    return problemaAgendaV1(503, 'coleta_academica_indisponivel', 'Não foi possível confirmar a gravação dos dados acadêmicos. Confira a coleta antes de avaliar a elegibilidade.')
  }
  const mensagem = data.alterado ? 'Os dados acadêmicos informados foram registrados.' : 'Os dados acadêmicos informados já estão registrados.'
  return responderAgendaV1(200, {
    lead_id: lead, status: data.alterado ? 'atualizado' : 'sem_alteracao', dados_academicos: data.dados_academicos,
    mensagem: mensagem + ' Use a avaliação de elegibilidade para verificar a compatibilidade com a pós escolhida.',
  })
}
