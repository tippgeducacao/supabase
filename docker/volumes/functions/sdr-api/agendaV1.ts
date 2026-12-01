import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { VERSAO_REGRA_ELEGIBILIDADE } from '../crm-agente-sdr/elegibilidadeAgendamento.ts'
import { jidsDoTelefone } from '../crm-agente-sdr/historico.ts'
import { resumoParaVendedor, type LeadSdrParaResumo, type ResumoParaVendedor } from '../crm-agente-sdr/resumoParaVendedor.ts'
import { sincronizarMeetV1, type ReuniaoGoogleV1 } from './agendaMeetV1.ts'

export const UUID_AGENDA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATA_ISO = /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const DIA_MS = 24 * 60 * 60 * 1000
const VALIDADE_HORARIO_MS = 15 * 60 * 1000
const horarioBrasilia = new Intl.DateTimeFormat('pt-BR', {
  timeZone: 'America/Sao_Paulo', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
type Horario = { sdr: string; lead: string; curso: string; vendedor: string; inicio: string; fim: string; expira: string }
type SlotDoBanco = { inicio: string; fim: string; vendedor_id: string; vendedor_nome: string }
type Reuniao = ReuniaoGoogleV1 & { status: string }

const HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-ppgvet-agenda-key, idempotency-key',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Cache-Control': 'no-store',
}

export function responderAgendaV1(status: number, corpo: unknown, tipo = 'application/json'): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { ...HEADERS, 'Content-Type': tipo } })
}

export function problemaAgendaV1(status: number, codigo: string, title: string, motivo?: string): Response {
  return responderAgendaV1(status, { type: 'urn:ppgvet:erro:' + codigo, title, status, codigo, ...(motivo ? { motivo } : {}) },
    'application/problem+json')
}

export function preflightAgendaV1(): Response {
  return new Response(null, { status: 204, headers: HEADERS })
}

function dataEmMs(valor: string): number {
  const partes = DATA_ISO.exec(valor)
  if (!partes) return NaN
  const dia = new Date(partes[1] + 'T00:00:00Z')
  return Number.isFinite(dia.getTime()) && dia.toISOString().slice(0, 10) === partes[1] ? Date.parse(valor) : NaN
}

const texto = new TextEncoder()
const base64url = (dados: Uint8Array) => btoa(String.fromCharCode(...dados)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
const bytes = (dado: string) => Uint8Array.from(atob(dado.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))
const chaveHmac = (segredo: string) => crypto.subtle.importKey('raw', texto.encode(segredo),
  { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

async function assinarHorario(horario: Horario, chave: CryptoKey): Promise<string> {
  const valor = base64url(texto.encode(JSON.stringify(horario)))
  const assinatura = await crypto.subtle.sign('HMAC', chave, texto.encode(valor))
  return valor + '.' + base64url(new Uint8Array(assinatura))
}

async function lerHorario(referencia: string, segredo: string): Promise<Horario | null> {
  if (referencia.length > 1024 || !/^[\w-]+\.[\w-]{43}$/.test(referencia)) return null
  const [valor, assinatura] = referencia.split('.')
  try {
    const verificador = bytes(assinatura)
    if (base64url(verificador) !== assinatura || !await crypto.subtle.verify(
      'HMAC', await chaveHmac(segredo), verificador, texto.encode(valor),
    )) return null
    return JSON.parse(new TextDecoder().decode(bytes(valor))) as Horario
  } catch {
    return null
  }
}

async function hash(valor: string): Promise<string> {
  const dados = new Uint8Array(await crypto.subtle.digest('SHA-256', texto.encode(valor)))
  return Array.from(dados, (b) => b.toString(16).padStart(2, '0')).join('')
}

export async function telefoneDoLeadAgendaV1(banco: SupabaseClient, lead: string): Promise<string | Response> {
  const { data: cadastro, error } = await banco.from('leads').select('whatsapp').eq('id', lead).maybeSingle()
  if (error) return problemaAgendaV1(503, 'agenda_indisponivel', 'A agenda está temporariamente indisponível.')
  if (!cadastro) return problemaAgendaV1(404, 'lead_nao_encontrado', 'Lead não encontrado.')
  if (!cadastro.whatsapp?.trim()) return problemaAgendaV1(422, 'lead_sem_telefone', 'O lead está sem telefone para o agendamento.')
  return cadastro.whatsapp
}

export async function horariosAgendaV1(banco: SupabaseClient, url: URL, sdr: string, segredo: string): Promise<Response> {
  const lead = url.searchParams.get('lead_id') ?? ''
  const curso = url.searchParams.get('curso_id') ?? ''
  const de = url.searchParams.get('de') ?? ''
  const ate = url.searchParams.get('ate') ?? ''
  const limite = url.searchParams.get('limite') ?? '6'
  const janela = dataEmMs(ate) - dataEmMs(de)
  if (!UUID_AGENDA.test(lead) || !UUID_AGENDA.test(curso) || !(janela > 0 && janela <= 21 * DIA_MS)
      || !/^(?:[1-9]|1[0-9]|20)$/.test(limite)) {
    return problemaAgendaV1(422, 'pedido_invalido', 'Informe lead_id, curso_id e uma janela ISO com fuso de até 21 dias.')
  }
  const telefone = await telefoneDoLeadAgendaV1(banco, lead)
  if (typeof telefone !== 'string') return telefone
  const { data, error } = await banco.rpc('fn_sdr_api_disponibilidade', {
    p_pos: curso, p_de: de, p_ate: ate, p_limite: Number(limite), p_telefone: telefone,
  })
  if (data?.success === false && data.code === 'pos_nao_encontrada') {
    return problemaAgendaV1(404, 'pos_nao_encontrada', 'Pós-graduação não encontrada.')
  }
  if (error || data?.success !== true || !Array.isArray(data.slots)) {
    return problemaAgendaV1(503, 'agenda_indisponivel', 'A agenda está temporariamente indisponível.')
  }
  const consulta = { lead_id: lead, curso_id: curso, janela: { de, ate } }
  if (data.slots.length === 0) {
    return responderAgendaV1(200, {
      ...consulta,
      status: 'sem_horarios',
      horarios: [],
      mensagem: `Não há horários disponíveis para a conversa com o monitor entre ${horarioBrasilia.format(Date.parse(de))} ` +
        `e ${horarioBrasilia.format(Date.parse(ate))} (horário de Brasília). ` +
        'Se o lead já indicou outro dia ou período, consulte essa alternativa agora. ' +
        'Caso contrário, informe que não encontrou horário nesse intervalo e pergunte qual outro dia ou período funciona para ele.',
      proxima_acao: 'consultar_outra_janela',
    })
  }
  const agora = Date.now()
  const chave = await chaveHmac(segredo)
  const horarios = await Promise.all((data.slots as SlotDoBanco[]).map(async (slot) => {
    const expira = new Date(Math.min(agora + VALIDADE_HORARIO_MS, Date.parse(slot.inicio))).toISOString()
    const horario_id = await assinarHorario({
      sdr, lead, curso, vendedor: slot.vendedor_id, inicio: slot.inicio, fim: slot.fim, expira,
    }, chave)
    return { horario_id, inicio: slot.inicio, fim: slot.fim, monitor: slot.vendedor_nome, expira_em: expira }
  }))
  const opcoes = horarios.map(({ inicio }) => `- ${horarioBrasilia.format(Date.parse(inicio))}`).join('\n')
  const mensagem = `Horários disponíveis para a conversa com o monitor (horário de Brasília)\n${opcoes}\n` +
    'Apresente as opções que atendem ao pedido do lead. Só diga que a reunião foi marcada após a confirmação do agendamento.'
  return responderAgendaV1(200, { ...consulta, status: 'disponivel', horarios, mensagem })
}

const CONFLITOS_HORARIO = new Set([
  'horario_indisponivel', 'conflito_agenda', 'conflito_evento', 'vendedor_indisponivel',
  'vendedor_bloqueado', 'vendedor_invalido', 'sem_vendedor_disponivel', 'horario_invalido', 'data_passada',
])

function recusaConfirmacao(codigo: string): Response {
  if (CONFLITOS_HORARIO.has(codigo)) {
    return problemaAgendaV1(409, 'horario_indisponivel', 'O horário ficou indisponível. Consulte a agenda novamente.', codigo)
  }
  switch (codigo) {
    case 'lead_ja_agendado':
      return problemaAgendaV1(409, codigo, 'O lead já tem um agendamento ativo.')
    case 'chave_idempotencia_em_conflito':
      return problemaAgendaV1(409, codigo, 'A chave já foi usada com outro pedido.')
    case 'pos_nao_encontrada':
      return problemaAgendaV1(404, codigo, 'Pós-graduação não encontrada.')
    case 'lead_nao_encontrado':
      return problemaAgendaV1(404, codigo, 'Lead não encontrado.')
    case 'trava_3c':
      return problemaAgendaV1(423, codigo, 'Marcação travada pela regra do 3C.')
    case 'telefone_avaliacao_obrigatorio':
      return problemaAgendaV1(422, 'lead_sem_telefone', 'O lead está sem telefone para o agendamento.')
    case 'pedido_invalido':
      return problemaAgendaV1(422, codigo, 'Pedido de agendamento inválido.')
    case 'avaliacao_obsoleta':
    case 'telefone_lead_divergente':
    case 'telefone_invalido':
    case 'regra_desatualizada':
    case 'curso_nao_resolvido':
    case 'elegibilidade_ausente':
    case 'elegibilidade_fatos_alterados':
    case 'elegibilidade_reprovada':
    case 'elegibilidade_pendente':
      return problemaAgendaV1(422, 'elegibilidade_invalida', 'O curso exige uma avaliação válida e aprovada.', codigo)
    default:
      return confirmacaoIncerta()
  }
}

const confirmacaoIncerta = () => problemaAgendaV1(503, 'confirmacao_indisponivel',
  'Confira a confirmação repetindo o pedido com a mesma chave de idempotência.')

async function resumoDoLeadParaAgenda(banco: SupabaseClient, horario: Horario): Promise<(ResumoParaVendedor & { telefone: string }) | null> {
  if (Date.parse(horario.expira) <= Date.now()) return null
  const sinal = AbortSignal.timeout(3_000)
  try {
    const { data: cadastro, error: erroLead } = await banco.from('leads').select('whatsapp')
      .eq('id', horario.lead).abortSignal(sinal).maybeSingle()
    const telefone = cadastro?.whatsapp
    if (erroLead || !telefone?.trim()) return null

    const { data: ficha, error } = await banco.from('cliente_ppg_leads_sdr')
      .select('objetivos_profissionais, situacao_trabalho_atual, vinculo_trabalho, experiencia_area, formacao_academica, jornada')
      .in('remotejid', jidsDoTelefone(telefone)).order('id', { ascending: false }).limit(1)
      .abortSignal(sinal).maybeSingle<LeadSdrParaResumo>()
    if (error || !ficha) return null
    return { telefone, ...resumoParaVendedor(ficha) }
  } catch {
    // Falha do resumo segue a regra do João: a confirmação ainda pode criar a reunião.
    return null
  }
}

export async function confirmarAgendaV1(banco: SupabaseClient, req: Request, sdr: string, segredo: string): Promise<Response> {
  const idempotencia = req.headers.get('Idempotency-Key') ?? ''
  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(idempotencia)) {
    return problemaAgendaV1(422, 'chave_idempotencia_invalida', 'Informe uma chave de idempotência válida.')
  }
  const corpo: unknown = await req.json().catch(() => null)
  if (!corpo || typeof corpo !== 'object'
      || !('horario_id' in corpo) || typeof corpo.horario_id !== 'string'
      || !('elegibilidade_id' in corpo) || typeof corpo.elegibilidade_id !== 'string'
      || !UUID_AGENDA.test(corpo.elegibilidade_id)
      || Object.keys(corpo).length !== 2) {
    return problemaAgendaV1(422, 'pedido_invalido', 'Informe horario_id e elegibilidade_id.')
  }
  const horario = await lerHorario(corpo.horario_id, segredo)
  if (!horario || horario.sdr !== sdr) return problemaAgendaV1(422, 'horario_invalido', 'Use um horário retornado pela agenda.')
  const avaliacao = corpo.elegibilidade_id.toLowerCase()
  const [chaveHash, pedidoHash, resumo] = await Promise.all([
    hash(idempotencia), hash(JSON.stringify([corpo.horario_id, avaliacao])), resumoDoLeadParaAgenda(banco, horario),
  ])

  const { data, error } = await banco.rpc('sdr_agenda_v1_confirmar_com_resumo', {
    p_sdr_id: sdr, p_chave_hash: chaveHash, p_pedido_hash: pedidoHash,
    p_lead_id: horario.lead, p_curso_id: horario.curso, p_vendedor_id: horario.vendedor,
    p_inicio: horario.inicio, p_fim: horario.fim, p_expira_em: horario.expira,
    p_avaliacao_id: avaliacao, p_regra_versao: VERSAO_REGRA_ELEGIBILIDADE, p_resumo: resumo,
  })
  if (error) {
    if (error.code === 'PT423') return recusaConfirmacao(error.details === 'trava_3c_destino' ? 'vendedor_indisponivel' : 'trava_3c')
    return confirmacaoIncerta()
  }
  if (data?.code) return recusaConfirmacao(data.code)
  if (typeof data?.agendamento_id !== 'string') return confirmacaoIncerta()

  const { data: reuniao, error: erroLeitura } = await banco.from('agendamentos')
    .select('id,sdr_id,status,vendedor_id,data_agendamento,data_fim_agendamento,link_reuniao,google_event_id,pos_graduacao_interesse,vendedor:profiles!agendamentos_vendedor_id_fkey(name,id_calendar),lead:leads!agendamentos_lead_id_fkey(nome)')
    .eq('id', data.agendamento_id)
    .eq('sdr_id', sdr)
    .maybeSingle<Reuniao>()
  if (erroLeitura) return confirmacaoIncerta()
  if (!reuniao || reuniao.status === 'cancelado') {
    return problemaAgendaV1(409, 'agendamento_inativo', 'O agendamento desta confirmação está inativo.')
  }
  const meet = await sincronizarMeetV1(banco, reuniao)
  const monitor = reuniao.vendedor?.name ?? null
  const quando = horarioBrasilia.format(Date.parse(reuniao.data_agendamento))
  const mensagem = `A reunião foi agendada para ${quando} (horário de Brasília). ` +
    (monitor ? `O monitor é ${monitor}. ` : '') +
    (meet.status === 'disponivel'
      ? `Confirme a reunião com este link do Meet\n${meet.link}`
      : 'Confirme o dia e o horário da reunião. Informe que o link do Meet ainda não está disponível.')
  return responderAgendaV1(data.repetido === true ? 200 : 201, {
    agendamento_id: reuniao.id, status: 'agendado', repetido: data.repetido === true,
    inicio: reuniao.data_agendamento, fim: reuniao.data_fim_agendamento,
    monitor, meet, mensagem,
  })
}
