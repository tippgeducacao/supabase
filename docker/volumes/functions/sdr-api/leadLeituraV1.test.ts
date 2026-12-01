import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const banco = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }))
vi.mock('https://esm.sh/@supabase/supabase-js@2.50.3', () => ({ createClient: () => banco }))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const leadId = id(1), curso = id(2), contaId = id(3)
const chaveHistorico = 'historico-sintetico-do-sdr-v1-para-teste'
const chaveContexto = 'contexto-sintetico-do-sdr-v1-para-teste'
const base = 'https://supabase.invalid/functions/v1/sdr-api/v1/'
const env: Record<string, string> = {
  AGENTE_SDR_AGENDA_SDR_ID: id(4),
  AGENTE_SDR_CHAVE_HISTORICO: chaveHistorico,
  AGENTE_SDR_CHAVE_CONTEXTO: chaveContexto,
}
const mensagens = [
  { cursor_id: '9007199254740993', timestamp: '2026-12-01T14:00:00Z', conversation_history: { role: 'user', content: 'Quero saber sobre a pós.' } },
  { cursor_id: '9007199254740994', timestamp: null, conversation_history: { role: 'assistant', content: [{ type: 'thinking', thinking: 'bloco interno' }, { type: 'tool_use', name: 'consulta' }] } },
  { cursor_id: '9007199254740995', timestamp: null, conversation_history: { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Ana · 11:00\nJá enviei o cronograma.' } },
  { cursor_id: '9007199254740996', timestamp: null, conversation_history: { role: 'assistant', content: 'Você conseguiu abrir o arquivo?' } },
]
const reunioes = [{ id: id(6), status: 'cancelado', resultado_reuniao: null, data_agendamento: '2035-08-20T15:00:00Z',
  data_fim_agendamento: null, monitor: 'Ana', origem: null, mudou_em: null, mudou_por: null }]
const queries: { tabela: string; argumentos: [string, ...unknown[]][] }[] = []
let handler: (req: Request) => Promise<Response>
let cadastro: Record<string, unknown> | null
let linhaDaFicha: Record<string, unknown> | null
let falhaNaTabela: string
let conta: Record<string, unknown> | null

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (nome: string) => env[nome] }, serve: (fn: typeof handler) => { handler = fn } })
  await import('./index.ts')
})
afterAll(() => vi.unstubAllGlobals())

beforeEach(() => {
  queries.length = 0
  vi.resetAllMocks()
  cadastro = { id: leadId, nome: 'Lead de teste', whatsapp: '+55 (11) 98765-4321', profissao: 'Medicina Veterinária',
    tempo_formacao: 'Janeiro de 2027', curso_interesse: 'Sanidade Avícola', arquivado: false }
  linhaDaFicha = { curso_interesse_original: 'Sanidade Avícola', pausa_ia: true, iniciar_atendimento: true,
    jornada: { coleta: { graduacao: 'Medicina Veterinária', graduacao_concluida: 'cursando', tempo_formacao: null } } }
  conta = { id: contaId, nome: 'Comercial', numero_display: 'Número de teste', agente_ia_persona: 'qualificador', agente_ia_ativo: true }
  falhaNaTabela = ''

  banco.from.mockImplementation((tabela: string) => {
    const argumentos: [string, ...unknown[]][] = []
    queries.push({ tabela, argumentos })
    const metodo = (nome: string) => (...args: unknown[]) => { argumentos.push([nome, ...args]); return consulta }
    const buscar = () => {
      if (falhaNaTabela === tabela) return { data: null, error: { message: 'ERRO INTERNO DO BANCO' } }
      const cursor = argumentos.find(([nome]) => nome === 'gte')?.[2]
      const limite = argumentos.find(([nome]) => nome === 'limit')?.[1]
      const data: Record<string, unknown> = {
        profiles: { ativo: true }, leads: cadastro, cliente_ppg_leads_sdr: linhaDaFicha, crm_whatsapp_accounts: conta,
        cliente_ppg_mensagens_sdr: mensagens.filter((m) => cursor == null || BigInt(m.cursor_id) >= BigInt(String(cursor))).slice(0, Number(limite)),
        crm_whatsapp_messages: argumentos.some(([nome, campo]) => nome === 'eq' && campo === 'wa_account_id')
          ? [{ wa_message_id: 'doc-teste', tipo: 'document', status_entrega: 'delivered', anexos: [{ filename: 'cronograma.pdf' }] }]
          : { wa_account_id: contaId },
      }
      return { data: data[tabela] ?? null, error: null }
    }
    const consulta: unknown = {
      select: metodo('select'), eq: metodo('eq'), in: metodo('in'), not: metodo('not'), gte: metodo('gte'),
      order: metodo('order'), limit: metodo('limit'), returns: () => consulta, maybeSingle: async () => buscar(),
      then: (resolver: (valor: unknown) => unknown) => Promise.resolve(buscar()).then(resolver),
    }
    return consulta
  })

  banco.rpc.mockImplementation(async (nome: string) => {
    const dados: Record<string, unknown> = { crm_e_aluno_telefone: false, crm_sdr_reunioes_do_lead: reunioes,
      fn_sdr_api_resolver_pos_graduacao: { id: curso, nome: 'Sanidade Avícola', via: 'exato' }, fn_sdr_api_dias_sem_atendimento: [] }
    return { data: dados[nome] ?? null, error: null }
  })
})

function ler(rota: string, chave: string, sufixo = '', idLead = leadId) {
  return handler(new Request(`${base}leads/${idLead}/${rota}${sufixo}`, { headers: { 'x-ppgvet-agenda-key': chave } }))
}

describe('histórico e contexto do SDR v1', () => {
  it('isola as chaves das consultas e rejeita métodos de escrita', async () => {
    expect((await ler('historico', chaveContexto)).status).toBe(401)
    expect((await ler('contexto', chaveHistorico)).status).toBe(401)
    expect((await handler(new Request(`${base}leads/${leadId}/historico`, {
      method: 'POST', headers: { 'x-ppgvet-agenda-key': chaveHistorico },
    }))).status).toBe(405)
    expect(banco.from).not.toHaveBeenCalled()
  })

  it('mantém ordem, autor e precisão do cursor mesmo quando há turnos internos', async () => {
    let resp = await ler('historico', chaveHistorico, '?limite=2')
    expect(resp.status).toBe(200)
    expect(resp.headers.get('cache-control')).toBe('no-store')
    const primeira = await resp.json()
    expect(primeira).toEqual({ lead_id: leadId, mensagens: [{ id: mensagens[0].cursor_id, ordem: 0, em: mensagens[0].timestamp,
      autor: 'lead', autor_nome: null, texto: 'Quero saber sobre a pós.' }], proximo_cursor: mensagens[1].cursor_id })
    resp = await ler('historico', chaveHistorico, '?limite=2&apos_id=' + primeira.proximo_cursor)
    expect(await resp.json()).toEqual({ lead_id: leadId, mensagens: [
      { id: mensagens[2].cursor_id, ordem: 0, em: null, autor: 'vendedor', autor_nome: 'Ana', texto: 'Já enviei o cronograma.' },
      { id: mensagens[3].cursor_id, ordem: 0, em: null, autor: 'agente', autor_nome: null, texto: 'Você conseguiu abrir o arquivo?' },
    ], proximo_cursor: null })
    expect(queries.filter((q) => q.tabela === 'cliente_ppg_mensagens_sdr')[1].argumentos).toContainEqual(['gte', 'id', mensagens[1].cursor_id])
  })

  it('separa uma paginação inválida, lead ausente e falha de banco', async () => {
    expect((await ler('historico', chaveHistorico, '?limite=201')).status).toBe(422)
    expect((await ler('historico', chaveHistorico, '?apos_id=9223372036854775808')).status).toBe(422)
    expect((await ler('contexto', chaveContexto, '', 'sem-uuid')).status).toBe(422)
    falhaNaTabela = 'cliente_ppg_mensagens_sdr'
    const falha = await ler('historico', chaveHistorico)
    expect(falha.status).toBe(503)
    expect(await falha.text()).not.toContain('ERRO INTERNO DO BANCO')
    cadastro = null
    expect((await ler('historico', chaveHistorico)).status).toBe(404)
    expect((await ler('contexto', chaveContexto)).status).toBe(404)
  })

  it('preserva o DDI estrangeiro ao resolver o histórico do lead', async () => {
    cadastro = { ...cadastro, whatsapp: '+54 9 11 1234-5678' }
    expect((await ler('historico', chaveHistorico)).status).toBe(200)
    expect(queries.find((q) => q.tabela === 'cliente_ppg_mensagens_sdr')?.argumentos)
      .toContainEqual(['in', 'remotejid', ['5491112345678@s.whatsapp.net']])
  })

  it('junta o curso, a conta do último inbound, a coleta, a pausa e a agenda atual', async () => {
    const resp = await ler('contexto', chaveContexto)
    expect(resp.status).toBe(200)
    const contexto = await resp.json()
    expect(contexto).toMatchObject({ lead_id: leadId,
      curso: { status: 'confirmado', id: curso, nome: 'Sanidade Avícola' },
      canal: { status: 'localizada', conta: { id: contaId, ia_ativa: true } },
      atendimento: { pausada: true, aluno_matriculado: false },
      ficha: { graduacao_concluida: 'cursando', tempo_formacao: null },
      agenda: { reuniao_marcada: false, reunioes: [{ id: id(6), situacao: 'cancelada' }] },
      materiais: { mensagem: expect.stringContaining('cronograma.pdf') },
      mensagem: expect.stringContaining('CANCELADA'),
    })
    expect(queries.filter((q) => q.tabela === 'crm_whatsapp_messages')[0].argumentos).toContainEqual(['eq', 'direcao', 'inbound'])
  })

  it('distingue curso aproximado e agenda indisponível de uma agenda vazia', async () => {
    banco.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_reunioes_do_lead') return { data: null, error: { message: 'Falha simulada' } }
      if (nome === 'fn_sdr_api_resolver_pos_graduacao') return { data: { id: curso, via: 'fuzzy' }, error: null }
      return { data: null, error: null }
    })
    const resp = await ler('contexto', chaveContexto)
    expect(resp.status).toBe(200)
    expect(await resp.json()).toMatchObject({ curso: { status: 'nao_confirmado', id: null }, agenda: { reuniao_marcada: null, reunioes: null },
      mensagem: expect.stringContaining('A situação atual das reuniões está indisponível'),
    })
  })
})
