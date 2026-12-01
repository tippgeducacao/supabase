import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { VERSAO_REGRA_ELEGIBILIDADE } from '../crm-agente-sdr/elegibilidadeAgendamento.ts'
import type { Jornada } from '../crm-agente-sdr/fichaAtendimento.ts'

const banco = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), fetch: vi.fn(), filtroEm: vi.fn() }))
vi.mock('https://esm.sh/@supabase/supabase-js@2.50.3', () => ({
  createClient: () => ({ from: banco.from, rpc: banco.rpc }),
}))

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const sdr = id(1), lead = id(2), curso = id(3), vendedor = id(4), avaliacao = id(5), reuniao = id(6)
const chaveConsulta = 'consulta-sintetica-da-agenda-v1-teste'
const chaveConfirmacao = 'confirmacao-sintetica-da-agenda-v1-teste'
const chaveElegibilidade = 'elegibilidade-sintetica-da-agenda-v1-teste'
const chaveAvaliacao = 'avaliacao-sintetica-da-agenda-v1-teste'
const chaveColetaAcademica = 'coleta-academica-sintetica-do-sdr-v1'
const env: Record<string, string> = {
  AGENTE_SDR_AGENDA_SDR_ID: sdr,
  AGENTE_SDR_AGENDA_CHAVE_CONSULTA: chaveConsulta,
  AGENTE_SDR_AGENDA_CHAVE_CONFIRMACAO: chaveConfirmacao,
  AGENTE_SDR_AGENDA_CHAVE_ELEGIBILIDADE: chaveElegibilidade,
  AGENTE_SDR_AGENDA_CHAVE_AVALIACAO: chaveAvaliacao,
  AGENTE_SDR_CHAVE_COLETA_ACADEMICA: chaveColetaAcademica,
  AGENTE_SDR_AGENDA_SEGREDO_HORARIO: 'assinatura-de-horario-sintetica-longa',
  AGENTE_SDR_GCAL_INTEGRATION_ID: id(7),
}
const inicio = '2035-06-02T15:00:00-03:00'
const fim = '2035-06-02T15:30:00-03:00'
const meet = 'https://meet.google.com/abc-defg-hij'
const slot = { inicio, fim, vendedor_id: vendedor, vendedor_nome: 'Monitor de teste', carga: 1 }
const nomePos = 'Sanidade Avícola'
const parecerAprovado = {
  formacao_identificada: 'Medicina Veterinária', e_medico_veterinario: true, curso_solicitado: nomePos,
  pode_cursar: true, compativel: true, curso_alternativo_recomendado: false, mensagem_para_lead: null, output: 'APROVADO',
}
const respostaMatriz = () => Response.json({ content: [{ type: 'text', text: JSON.stringify(parecerAprovado) }] })
let perfilAtivo: boolean
let cadastroLead: { whatsapp: string | null; profissao?: string; tempo_formacao?: string } | null
let jornada: Jornada
let dadosParaVendedor: Record<string, unknown>
let fichaIndisponivel: boolean
let slots: typeof slot[]
let encontro: Record<string, unknown>
let gravacao: unknown
let handler: (req: Request) => Promise<Response>
const baseV1 = 'https://supabase.invalid/functions/v1/sdr-api/v1/'
const base = baseV1 + 'agenda/'

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (nome: string) => env[nome] }, serve: (fn: typeof handler) => { handler = fn } })
  vi.stubGlobal('fetch', banco.fetch)
  await import('./index.ts')
})
afterAll(() => vi.unstubAllGlobals())

beforeEach(() => {
  vi.resetAllMocks()
  perfilAtivo = true
  cadastroLead = { whatsapp: '5500000000000' }
  jornada = { coleta: { graduacao: 'Medicina Veterinária', graduacao_concluida: 'sim' } }
  dadosParaVendedor = {}
  fichaIndisponivel = false
  slots = [slot]
  encontro = {
    id: reuniao, sdr_id: sdr, status: 'agendado', vendedor_id: vendedor, data_agendamento: inicio,
    data_fim_agendamento: fim, link_reuniao: null, google_event_id: null, pos_graduacao_interesse: 'Pós de teste',
    vendedor: { name: 'Monitor de teste', id_calendar: 'agenda@calendar.invalid' }, lead: { nome: 'Lead teste' },
  }
  gravacao = null
  banco.from.mockImplementation((tabela: string) => {
    let atualizou = false
    const consulta = {
      select: () => consulta, eq: () => consulta, neq: () => consulta, limit: () => consulta,
      in: (...filtro: unknown[]) => { banco.filtroEm(...filtro); return consulta },
      abortSignal: () => consulta,
      order: () => tabela === 'cursos_pos_graduacao' ? Promise.resolve({ error: null, data: [
        { pos_graduacao: nomePos, pode_fazer: 'Medicina Veterinária', parcialmente_aceitas: '—', status: 'ativo' },
      ] }) : consulta,
      update: (dados: unknown) => { atualizou = true; gravacao = dados; return consulta },
      maybeSingle: async () => ({
        error: tabela === 'cliente_ppg_leads_sdr' && fichaIndisponivel ? { message: 'Falha simulada' } : null,
        data: tabela === 'profiles' ? { ativo: perfilAtivo }
          : tabela === 'leads' ? cadastroLead
          : tabela === 'cliente_ppg_leads_sdr' ? { id: 1, jornada, ...dadosParaVendedor }
          : tabela === 'agendamentos' && atualizou ? { link_reuniao: (gravacao as { link_reuniao?: string }).link_reuniao ?? '' }
          : tabela === 'agendamentos' ? encontro
          : tabela === 'calendar_integrations' ? {
            is_active: true, oauth_access_token: 'token-google-sintetico', oauth_token_expires_at: '2035-01-01',
          } : null,
      }),
    }
    return consulta
  })
  banco.rpc.mockImplementation(async (nome: string, args: Record<string, unknown>) => {
    const respostas: Record<string, unknown> = {
      fn_sdr_api_disponibilidade: { success: true, slots, dono_id: vendedor },
      fn_sdr_api_resolver_pos_graduacao: { id: curso, nome: nomePos },
      crm_agente_elegibilidade_iniciar: { success: true, avaliacao_id: avaliacao, curso_id: curso },
      crm_agente_elegibilidade_finalizar: { success: true, decisao: args.p_decisao },
      sdr_agenda_v1_confirmar_com_resumo: { agendamento_id: reuniao },
    }
    return { error: null, data: respostas[nome] }
  })
  banco.fetch.mockRejectedValue(new Error('Rede real bloqueada'))
})

function consultar(chave = chaveConsulta, opcoes: Record<string, string> = {}) {
  const query = new URLSearchParams({ lead_id: lead, curso_id: curso, de: '2035-06-02T09:00:00-03:00',
    ate: '2035-06-02T21:00:00-03:00', ...opcoes })
  return handler(new Request(base + 'horarios?' + query, { headers: { 'x-ppgvet-agenda-key': chave } }))
}

function consultarElegibilidade(chave = chaveElegibilidade, opcoes: Record<string, string> = {}, method = 'GET') {
  const query = new URLSearchParams({ lead_id: lead, curso_id: curso, ...opcoes })
  return handler(new Request(base + 'elegibilidade?' + query, { method, headers: { 'x-ppgvet-agenda-key': chave } }))
}

function avaliarElegibilidade(chave = chaveAvaliacao, extras: Record<string, unknown> = {}) {
  return handler(new Request(base + 'elegibilidade', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ppgvet-agenda-key': chave },
    body: JSON.stringify({ lead_id: lead, curso_id: curso, ...extras }),
  }))
}

function salvarColeta(dados: unknown, chave = chaveColetaAcademica, leadId = lead) {
  return handler(new Request(`${baseV1}leads/${leadId}/dados-academicos`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', 'x-ppgvet-agenda-key': chave },
    body: JSON.stringify(dados),
  }))
}

async function referencia() {
  const resp = await consultar()
  expect(resp.status).toBe(200)
  const dados = await resp.json()
  return dados.horarios[0].horario_id as string
}

function confirmar(horario_id: string, chave = chaveConfirmacao, idempotencia = 'acao-12345678', extras: Record<string, unknown> = {}) {
  return handler(new Request(base + 'agendamentos', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-ppgvet-agenda-key': chave, 'Idempotency-Key': idempotencia },
    body: JSON.stringify({ horario_id, elegibilidade_id: avaliacao, ...extras }),
  }))
}

describe('contrato HTTP da agenda v1 para agentes', () => {
  it('isola a chave e o caminho da coleta acadêmica das operações de agenda', async () => {
    expect((await salvarColeta({ graduacao: 'Medicina Veterinária' }, chaveAvaliacao)).status).toBe(401)
    expect((await avaliarElegibilidade(chaveColetaAcademica)).status).toBe(401)
    expect((await confirmar('horario', chaveColetaAcademica)).status).toBe(401)
    expect((await handler(new Request(base + 'coletaAcademica', {
      method: 'PATCH', headers: { 'x-ppgvet-agenda-key': chaveColetaAcademica },
    }))).status).toBe(404)
    const metodoInvalido = await handler(new Request(`${baseV1}leads/${lead}/dados-academicos`))
    expect(metodoInvalido.status).toBe(405)
    expect(metodoInvalido.headers.get('Allow')).toBe('PATCH, OPTIONS')
    expect(banco.from).not.toHaveBeenCalled()
    expect(banco.rpc).not.toHaveBeenCalled()
  })

  it.each([
    {}, [], { aprovado: true }, { lead_id: lead }, { graduacao: '123' },
    { graduacao_concluida: 'aprovada' }, { tempo_formacao: ' ' }, { tempo_formacao: 'a'.repeat(121) },
  ])('recusa payload inválido para a coleta antes da escrita (%o)', async (dados) => {
    expect((await salvarColeta(dados)).status).toBe(422)
    expect(banco.rpc).not.toHaveBeenCalled()
  })

  it('persiste somente os campos informados e entrega texto para a avaliação', async () => {
    const dadosAtualizados = { graduacao: 'Medicina Veterinária', graduacao_concluida: 'cursando', tempo_formacao: 'janeiro de 2027' }
    banco.rpc.mockResolvedValueOnce({ error: null, data: { alterado: true, dados_academicos: dadosAtualizados } })
    const resp = await salvarColeta({ tempo_formacao: ' janeiro de 2027 ' })
    expect(resp.status).toBe(200)
    expect(await resp.json()).toEqual({ lead_id: lead, status: 'atualizado', dados_academicos: dadosAtualizados,
      mensagem: expect.stringContaining('Use a avaliação de elegibilidade'),
    })
    expect(banco.rpc).toHaveBeenCalledExactlyOnceWith('sdr_v1_atualizar_dados_academicos', {
      p_lead_id: lead, p_dados: { tempo_formacao: 'janeiro de 2027' },
    })
    expect(banco.fetch).not.toHaveBeenCalled()
  })

  it('distingue repetição do mesmo patch de uma alteração', async () => {
    banco.rpc.mockResolvedValueOnce({ error: null, data: { alterado: false,
      dados_academicos: { graduacao: null, graduacao_concluida: null, tempo_formacao: null },
    } })
    const resp = await salvarColeta({ tempo_formacao: null })
    expect(resp.status).toBe(200)
    expect(await resp.json()).toMatchObject({ status: 'sem_alteracao', mensagem: expect.stringContaining('já estão registrados') })
  })

  it('orienta o SDR separadamente em lead inexistente e falha na gravação', async () => {
    banco.rpc.mockResolvedValueOnce({ error: null, data: { codigo: 'lead_nao_encontrado' } })
    expect((await salvarColeta({ graduacao: 'Zootecnia' })).status).toBe(404)
    banco.rpc.mockResolvedValueOnce({ error: { message: 'Falha simulada' }, data: null })
    const erro = await salvarColeta({ graduacao: 'Zootecnia' })
    expect(erro.status).toBe(503)
    expect(await erro.json()).toMatchObject({ codigo: 'coleta_academica_indisponivel' })
  })

  it('proíbe a chave de uma operação na outra antes de ler ou gravar', async () => {
    expect((await consultar(chaveConfirmacao)).status).toBe(401)
    expect((await confirmar('slot', chaveConsulta)).status).toBe(401)
    expect((await consultarElegibilidade(chaveConsulta)).status).toBe(401)
    expect((await consultarElegibilidade(chaveConfirmacao)).status).toBe(401)
    expect((await consultar(chaveElegibilidade)).status).toBe(401)
    expect((await confirmar('slot', chaveElegibilidade)).status).toBe(401)
    expect((await avaliarElegibilidade(chaveElegibilidade)).status).toBe(401)
    expect((await consultarElegibilidade(chaveAvaliacao)).status).toBe(401)
    expect(banco.from).not.toHaveBeenCalled()
    expect(banco.rpc).not.toHaveBeenCalled()
  })

  it('rejeita métodos fora do contrato de elegibilidade e valida os IDs antes da RPC', async () => {
    const patch = await consultarElegibilidade(chaveElegibilidade, {}, 'PATCH')
    expect(patch.status).toBe(405)
    expect(patch.headers.get('Allow')).toBe('GET, POST, OPTIONS')
    expect((await consultarElegibilidade(chaveElegibilidade, { curso_id: 'curso-invalido' })).status).toBe(422)
    perfilAtivo = false
    expect((await consultarElegibilidade()).status).toBe(403)
    expect(banco.rpc).not.toHaveBeenCalled()
  })

  it('recusa decisão e fatos acadêmicos enviados no POST antes de ler o cadastro', async () => {
    const resp = await avaliarElegibilidade(chaveAvaliacao, { aprovado: true, formacao_academica: 'Medicina Veterinária' })
    expect(resp.status).toBe(422)
    expect(banco.from).toHaveBeenCalledExactlyOnceWith('profiles')
    expect(banco.rpc).not.toHaveBeenCalled()
    expect(banco.fetch).not.toHaveBeenCalled()
  })

  it('avalia a formação registrada e entrega o ID só depois da gravação da aprovação', async () => {
    banco.fetch.mockResolvedValueOnce(respostaMatriz())
    const resp = await avaliarElegibilidade()
    expect(resp.status).toBe(200)
    expect(await resp.json()).toMatchObject({ status: 'aprovado', elegibilidade_id: avaliacao, mensagem: expect.stringContaining('está aprovada') })
    expect(banco.rpc).toHaveBeenLastCalledWith('crm_agente_elegibilidade_finalizar', {
      p_avaliacao_id: avaliacao, p_decisao: 'aprovado', p_motivo: 'APROVADO', p_curso_avaliado: nomePos,
    })
    const pedido = JSON.parse(banco.fetch.mock.lastCall![1].body)
    expect(pedido.messages[0].content).toContain('Medicina Veterinária')
    expect(pedido.messages[0].content).toContain(nomePos)
  })

  it('mantém a avaliação pendente e pede o mês e ano quando o estudante só sabe em que semestre está', async () => {
    jornada.coleta = { graduacao: 'Medicina Veterinária', graduacao_concluida: 'cursando', tempo_formacao: '2º semestre' }
    const resp = await avaliarElegibilidade()
    expect(resp.status).toBe(200)
    expect(await resp.json()).toEqual({ lead_id: lead, curso_id: curso, status: 'pendente', motivo: 'previsao_formatura_ausente',
      mensagem: expect.stringContaining('MÊS e o ANO'),
    })
    expect(banco.fetch).not.toHaveBeenCalled()
    expect(banco.rpc).toHaveBeenLastCalledWith('crm_agente_elegibilidade_finalizar', expect.objectContaining({ p_decisao: 'pendente' }))
  })

  it('não recupera uma previsão antiga do CRM após a coleta limpar o dado', async () => {
    cadastroLead = { whatsapp: '5500000000000', tempo_formacao: 'me formo em janeiro de 2027' }
    jornada.coleta = { graduacao: 'Medicina Veterinária', graduacao_concluida: 'cursando', tempo_formacao: null }
    const resp = await avaliarElegibilidade()
    expect(resp.status).toBe(200)
    expect(await resp.json()).toMatchObject({ status: 'pendente', motivo: 'previsao_formatura_ausente' })
    expect(banco.fetch).not.toHaveBeenCalled()
  })

  it('reprova para pós exclusiva de veterinários mesmo se a resposta simulada do modelo aprovar', async () => {
    jornada.coleta = { graduacao: 'Zootecnia', graduacao_concluida: 'sim' }
    banco.fetch.mockResolvedValueOnce(respostaMatriz())
    const resp = await avaliarElegibilidade()
    expect(resp.status).toBe(200)
    expect(await resp.json()).toEqual({ lead_id: lead, curso_id: curso, status: 'reprovado', motivo: 'elegibilidade_reprovada',
      mensagem: expect.stringContaining('exclusiva para Médicos Veterinários'),
    })
    expect(banco.rpc).toHaveBeenLastCalledWith('crm_agente_elegibilidade_finalizar', expect.objectContaining({ p_decisao: 'reprovado' }))
  })

  it('recusa o veredito quando a coleta registrada muda enquanto o modelo responde', async () => {
    banco.fetch.mockImplementationOnce(async () => {
      jornada.coleta = { graduacao: 'Medicina Veterinária', graduacao_concluida: 'cursando', tempo_formacao: '2º semestre' }
      return respostaMatriz()
    })
    const resp = await avaliarElegibilidade()
    expect(resp.status).toBe(409)
    expect(await resp.json()).toMatchObject({ codigo: 'dados_academicos_alterados' })
    expect(banco.rpc).toHaveBeenLastCalledWith('crm_agente_elegibilidade_finalizar', expect.objectContaining({ p_decisao: 'pendente' }))
  })

  it('devolve apenas o erro genérico quando o provedor falha', async () => {
    banco.fetch.mockResolvedValueOnce(new Response('Detalhe interno do provedor', { status: 422 }))
    const resp = await avaliarElegibilidade()
    expect(resp.status).toBe(503)
    const dados = await resp.json()
    expect(dados).toMatchObject({ codigo: 'avaliacao_indisponivel' })
    expect(JSON.stringify(dados)).not.toContain('Detalhe interno do provedor')
    expect(dados).not.toHaveProperty('elegibilidade_id')
  })

  it('entrega o ID da aprovação vigente para a confirmação e orientação em texto', async () => {
    banco.rpc.mockResolvedValueOnce({ data: {
      success: true, decisao: 'aprovado', curso_id: curso,
      regra_versao: VERSAO_REGRA_ELEGIBILIDADE, avaliacao_id: avaliacao,
    }, error: null })
    const resp = await consultarElegibilidade(chaveElegibilidade, { telefone: 'telefone-do-pedido-ignorado' })
    expect(resp.status).toBe(200)
    expect(resp.headers.get('cache-control')).toBe('no-store')
    const resultado = await resp.json()
    expect(resultado).toEqual({ lead_id: lead, curso_id: curso, status: 'aprovado', elegibilidade_id: avaliacao,
      mensagem: expect.stringContaining('Se o lead já escolheu um horário disponível'),
    })
    expect(banco.rpc).toHaveBeenCalledExactlyOnceWith('crm_agente_elegibilidade_consultar', {
      p_telefone: '5500000000000', p_curso: curso, p_regra_versao: VERSAO_REGRA_ELEGIBILIDADE,
    })
    await confirmar(await referencia(), chaveConfirmacao, 'acao-12345678', { elegibilidade_id: resultado.elegibilidade_id })
    expect(banco.rpc).toHaveBeenLastCalledWith('sdr_agenda_v1_confirmar_com_resumo', expect.objectContaining({ p_avaliacao_id: avaliacao }))
  })

  it.each([
    ['pendente', 'elegibilidade_ausente', 'Aguarde a aprovação'],
    ['pendente', 'elegibilidade_pendente', 'Aguarde a aprovação'],
    ['pendente', 'elegibilidade_fatos_alterados', 'Aguarde a aprovação'],
    ['pendente', 'regra_desatualizada', 'Aguarde a aprovação'],
    ['reprovado', 'elegibilidade_reprovada', 'foi reprovada'],
  ])('entrega texto para avaliação %s (%s) e omite o ID', async (decisao, code, trecho) => {
    banco.rpc.mockResolvedValueOnce({ data: { success: false, decisao, code, avaliacao_id: avaliacao }, error: null })
    const resp = await consultarElegibilidade()
    expect(resp.status).toBe(200)
    expect(await resp.json()).toEqual({
      lead_id: lead, curso_id: curso, status: decisao, motivo: code, mensagem: expect.stringContaining(trecho),
    })
  })

  it.each([
    { curso_id: id(40) }, { regra_versao: 'outra-regra' }, { avaliacao_id: 'id-invalido' }, { decisao: 'pendente' },
  ])('recusa resposta de aprovação inconsistente (%o)', async (campoDivergente) => {
    banco.rpc.mockResolvedValueOnce({ data: {
      success: true, decisao: 'aprovado', curso_id: curso,
      regra_versao: VERSAO_REGRA_ELEGIBILIDADE, avaliacao_id: avaliacao, ...campoDivergente,
    }, error: null })
    const resp = await consultarElegibilidade()
    expect(resp.status).toBe(503)
    expect(await resp.json()).toMatchObject({ codigo: 'elegibilidade_indisponivel' })
  })

  it('distingue falha técnica da RPC de pendência de aprovação', async () => {
    banco.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Falha simulada' } })
    const resp = await consultarElegibilidade()
    expect(resp.status).toBe(503)
    expect(await resp.json()).toMatchObject({ codigo: 'elegibilidade_indisponivel' })
  })

  it('responde 404 para lead ausente ou pós não encontrada', async () => {
    cadastroLead = null
    let resp = await consultarElegibilidade()
    expect(resp.status).toBe(404)
    expect(await resp.json()).toMatchObject({ codigo: 'lead_nao_encontrado' })
    expect(banco.rpc).not.toHaveBeenCalled()

    cadastroLead = { whatsapp: '5500000000000' }
    banco.rpc.mockResolvedValueOnce({ data: { success: false, code: 'curso_nao_resolvido' }, error: null })
    resp = await consultarElegibilidade()
    expect(resp.status).toBe(404)
    expect(await resp.json()).toMatchObject({ codigo: 'pos_nao_encontrada' })
  })

  it('bloqueia o SDR inativo e valida janela e fuso antes de consultar a agenda', async () => {
    perfilAtivo = false
    expect((await consultar()).status).toBe(403)
    perfilAtivo = true
    expect((await consultar(chaveConsulta, { de: '2035-02-30T09:00:00-03:00' })).status).toBe(422)
    expect((await consultar(chaveConsulta, { de: '2035-06-02T09:00:00' })).status).toBe(422)
    expect((await consultar(chaveConsulta, { ate: '2035-06-02T24:00:00-03:00' })).status).toBe(422)
    expect(banco.rpc).not.toHaveBeenCalled()
  })

  it('retorna 200 com opções assinadas e texto para o SDR oferecer os horários', async () => {
    const resp = await consultar()
    expect(resp.status).toBe(200)
    expect(resp.headers.get('cache-control')).toBe('no-store')
    expect(await resp.json()).toEqual({
      lead_id: lead, curso_id: curso, status: 'disponivel',
      janela: { de: '2035-06-02T09:00:00-03:00', ate: '2035-06-02T21:00:00-03:00' },
      horarios: [{ horario_id: expect.any(String), inicio, fim, monitor: slot.vendedor_nome, expira_em: expect.any(String) }],
      mensagem: 'Horários disponíveis para a conversa com o monitor (horário de Brasília)\n' +
        '- sábado, 02/06/2035, 15:00\n' +
        'Apresente as opções que atendem ao pedido do lead. Só diga que a reunião foi marcada após a confirmação do agendamento.',
    })
  })

  it('orienta o agente a consultar outro intervalo quando a janela pedida não tem horários', async () => {
    slots = []
    const janela = { de: '2035-06-02T12:00:00Z', ate: '2035-06-02T15:00:00Z' }
    const resp = await consultar(chaveConsulta, janela)
    expect(resp.status).toBe(200)
    expect(await resp.json()).toEqual({
      lead_id: lead, curso_id: curso, janela, status: 'sem_horarios', horarios: [],
      mensagem: 'Não há horários disponíveis para a conversa com o monitor entre sábado, 02/06/2035, 09:00 ' +
        'e sábado, 02/06/2035, 12:00 (horário de Brasília). ' +
        'Se o lead já indicou outro dia ou período, consulte essa alternativa agora. ' +
        'Caso contrário, informe que não encontrou horário nesse intervalo e pergunte qual outro dia ou período funciona para ele.',
      proxima_acao: 'consultar_outra_janela',
    })
    expect(banco.rpc).toHaveBeenCalledExactlyOnceWith('fn_sdr_api_disponibilidade', expect.objectContaining({
      p_de: janela.de, p_ate: janela.ate,
    }))
  })

  it('distingue falha da agenda de uma janela sem horários', async () => {
    banco.rpc.mockResolvedValueOnce({ data: null, error: { message: 'Falha simulada' } })
    const resp = await consultar()
    expect(resp.status).toBe(503)
    expect(resp.headers.get('content-type')).toBe('application/problem+json')
    expect(await resp.json()).toMatchObject({ status: 503, codigo: 'agenda_indisponivel' })
  })

  it('recusa a adulteração do horário e do SDR e exige a chave de idempotência', async () => {
    const horario = await referencia()
    banco.rpc.mockClear()
    const outro = (horario[0] === 'e' ? 'f' : 'e') + horario.slice(1)
    expect((await confirmar(outro)).status).toBe(422)
    expect((await confirmar(horario, chaveConfirmacao, 'acao-12345678', { sdr_id: id(8) })).status).toBe(422)
    expect((await confirmar(horario, chaveConfirmacao, '')).status).toBe(422)
    expect(banco.rpc).not.toHaveBeenCalled()
  })

  it.each([
    ['conflito_agenda', 409, 'horario_indisponivel'],
    ['chave_idempotencia_em_conflito', 409, 'chave_idempotencia_em_conflito'],
    ['elegibilidade_reprovada', 422, 'elegibilidade_invalida'],
    ['trava_3c', 423, 'trava_3c'],
  ])('devolve o código de negócio de %s sem chamar Google', async (code, status, codigo) => {
    const horario = await referencia()
    banco.rpc.mockResolvedValueOnce({ data: { code }, error: null })
    const resp = await confirmar(horario)
    expect(resp.status).toBe(status)
    expect(resp.headers.get('content-type')).toBe('application/problem+json')
    expect(await resp.json()).toMatchObject({ codigo, status })
    expect(banco.fetch).not.toHaveBeenCalled()
  })

  it('monta o resumo da ficha do lead e mantém os hashes mesmo se a ficha mudar antes de repetir', async () => {
    cadastroLead = { whatsapp: '+55 (11) 99999-1234' }
    dadosParaVendedor = { objetivos_profissionais: 'Melhorar o controle sanitário', situacao_trabalho_atual: 'Clínica' }
    const horario = await referencia()
    const primeira = await confirmar(horario)
    expect(primeira.status).toBe(201)
    expect(banco.filtroEm).toHaveBeenCalledWith('remotejid', ['5511999991234@s.whatsapp.net', '551199991234@s.whatsapp.net'])
    const pedido = banco.rpc.mock.lastCall![1]
    expect(pedido.p_resumo).toEqual({
      telefone: cadastroLead.whatsapp, principal_dor_objetivo: 'Melhorar o controle sanitário', local_trabalho: 'Clínica',
      observacoes: expect.stringContaining('Formação: Medicina Veterinária (concluída)'),
    })
    expect(JSON.stringify(await primeira.json())).not.toContain('Melhorar o controle sanitário')

    dadosParaVendedor.objetivos_profissionais = 'Objetivo registrado depois da reunião'
    banco.rpc.mockResolvedValueOnce({ data: { agendamento_id: reuniao, repetido: true }, error: null })
    const repetida = await confirmar(horario)
    expect(repetida.status).toBe(200)
    expect(await repetida.json()).toMatchObject({ agendamento_id: reuniao, repetido: true })
    expect(banco.rpc.mock.lastCall![1]).toMatchObject({ p_chave_hash: pedido.p_chave_hash, p_pedido_hash: pedido.p_pedido_hash,
      p_resumo: { principal_dor_objetivo: 'Objetivo registrado depois da reunião' },
    })
  })

  it('confirma o agendamento mesmo quando a leitura da ficha falha', async () => {
    const horario = await referencia()
    fichaIndisponivel = true
    const resp = await confirmar(horario)
    expect(resp.status).toBe(201)
    expect(banco.rpc).toHaveBeenLastCalledWith('sdr_agenda_v1_confirmar_com_resumo', expect.objectContaining({ p_resumo: null }))
  })

  it('preserva a reunião quando o Meet falha e usa os mesmos hashes ao tentar novamente', async () => {
    const horario = await referencia()
    let resp = await confirmar(horario)
    expect(resp.status).toBe(201)
    expect(await resp.json()).toMatchObject({ agendamento_id: reuniao, status: 'agendado',
      meet: { status: 'pendente', link: null, motivo: 'sincronizacao_indisponivel' }, repetido: false,
      mensagem: 'A reunião foi agendada para sábado, 02/06/2035, 15:00 (horário de Brasília). O monitor é Monitor de teste. ' +
        'Confirme o dia e o horário da reunião. Informe que o link do Meet ainda não está disponível.',
    })
    const chamada = banco.rpc.mock.lastCall
    expect(chamada).toEqual(['sdr_agenda_v1_confirmar_com_resumo', expect.objectContaining({
      p_sdr_id: sdr, p_lead_id: lead, p_curso_id: curso, p_vendedor_id: vendedor,
      p_avaliacao_id: avaliacao, p_regra_versao: VERSAO_REGRA_ELEGIBILIDADE,
      p_chave_hash: expect.stringMatching(/^[a-f0-9]{64}$/), p_pedido_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
    })])
    banco.rpc.mockResolvedValueOnce({ data: { agendamento_id: reuniao, repetido: true }, error: null })
    encontro.link_reuniao = meet
    resp = await confirmar(horario)
    expect(resp.status).toBe(200)
    expect(await resp.json()).toMatchObject({ agendamento_id: reuniao, repetido: true, meet: { status: 'disponivel', link: meet },
      mensagem: expect.stringContaining('Confirme a reunião com este link do Meet\n' + meet),
    })
    expect(banco.rpc.mock.lastCall).toEqual(chamada)
  })

  it('reconcilia conflito do Google pelo ID estável do evento antes de gravar o vínculo', async () => {
    const horario = await referencia()
    const eventoId = 'ppgsdr' + reuniao.replaceAll('-', '')
    banco.fetch
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ id: eventoId, hangoutLink: meet }))
    const resp = await confirmar(horario)
    expect(resp.status).toBe(201)
    expect(await resp.json()).toMatchObject({ meet: { status: 'disponivel', link: meet } })
    expect(JSON.parse(banco.fetch.mock.calls[1][1].body)).toMatchObject({ id: eventoId })
    expect(banco.fetch.mock.calls[2][0]).toBe(banco.fetch.mock.calls[0][0])
    expect(gravacao).toEqual({ google_event_id: eventoId, link_reuniao: meet })
  })
})
