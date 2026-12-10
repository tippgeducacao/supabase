import { describe, expect, it, vi } from 'vitest'
import {
  dataBRT, FalhaLeitura, JANELA_MS, lerJanela, linhaDaChamada, type Linha, type Orcamento,
  RELEITURA_MS, segundos, sincronizarRecente, sincronizarRetro,
} from './ligacoes'

const chamada = (extra: Record<string, unknown> = {}) => ({
  id: 'abc1', number: '5571991865837', call_date_rfc3339: '2026-12-09T15:02:59-03:00', call_date: '2026-12-09 15:02:59',
  campaign_id: 272970, mode: 'dialer', readable_status_text: 'Falha', readable_amd_status_text: '-',
  qualification: '-', agent_id: 0, agent: '-', speaking_with_agent_time: '00:00:00', speaking_time: '00:00:00',
  ...extra,
})
const linha = (id: string): Linha => ({
  id, numero: '5571991865837', ligada_em: '2026-12-09T18:02:59.000Z', campanha_id: 1, modo: 'dialer', status: 'Falha',
  amd: null, qualificacao: null, agente_id: null, agente: null, atendida: false, falou_segundos: 0,
})
const resposta = (data: unknown[], next = false) => new Response(JSON.stringify({
  data, meta: { pagination: { links: next ? { next: 'https://outro-host.invalid/calls?page=2&api_token=vazou' } : {} } },
}), { status: 200 })
const semLimite = (): Orcamento => ({ paginas: 1000, ateMs: Number.MAX_SAFE_INTEGER })

describe('linhaDaChamada', () => {
  it('ligação que falhou vira linha sem agente e não atendida', () => {
    expect(linhaDaChamada(chamada())).toEqual({
      id: 'abc1', numero: '5571991865837', ligada_em: '2026-12-09T18:02:59.000Z', campanha_id: 272970, modo: 'dialer',
      status: 'Falha', amd: null, qualificacao: null, agente_id: null, agente: null, atendida: false, falou_segundos: 0,
    })
  })

  it('atendeu = falou com alguém do time (tempo de conversa com agente maior que zero)', () => {
    const l = linhaDaChamada(chamada({
      readable_status_text: 'Finalizada', readable_amd_status_text: 'Humano', qualification: 'Sem interesse',
      agent_id: 77, agent: 'Fulana', speaking_with_agent_time: '00:01:18',
    }))!
    expect(l).toMatchObject({ atendida: true, falou_segundos: 78, agente_id: 77, agente: 'Fulana', amd: 'Humano', qualificacao: 'Sem interesse' })
  })

  it('caixa postal depois de atender tem fala, mas não com o time: não conta como atendida', () => {
    const l = linhaDaChamada(chamada({ readable_status_text: 'Caixa postal pós atendimento', readable_amd_status_text: 'Caixa postal', speaking_time: '00:00:09' }))!
    expect(l.atendida).toBe(false)
    expect(l.falou_segundos).toBe(0)
  })

  it('sem id, sem número ou sem data não vira linha', () => {
    expect(linhaDaChamada(chamada({ id: '' }))).toBeNull()
    expect(linhaDaChamada(chamada({ number: '-' }))).toBeNull()
    expect(linhaDaChamada(chamada({ call_date_rfc3339: null, call_date: null }))).toBeNull()
  })

  it('sem a data RFC 3339, lê a data simples como horário de Brasília', () => {
    expect(linhaDaChamada(chamada({ call_date_rfc3339: null }))!.ligada_em).toBe('2026-12-09T18:02:59.000Z')
  })
})

describe('segundos e dataBRT', () => {
  it('converte HH:MM:SS e trata lixo como zero', () => {
    expect(segundos('01:02:03')).toBe(3723)
    expect(segundos('-')).toBe(0)
    expect(segundos(null)).toBe(0)
  })
  it('depois das 21h de Brasília o dia não vira o seguinte', () => {
    expect(dataBRT(Date.parse('2026-12-10T01:30:00Z'))).toBe('2026-12-09 22:30:00')
  })
})

describe('lerJanela', () => {
  const de = Date.parse('2026-12-09T18:00:00Z')
  const base = { base: 'https://threec.invalid/api/v1', token: 'credencial-de-teste', deMs: de, ateMs: de + JANELA_MS, agoraMs: () => 0 }

  it('pede a janela em horário de Brasília, fechada no último segundo, e segue as páginas sem usar a URL recebida', async () => {
    const buscar = vi.fn()
      .mockResolvedValueOnce(resposta([chamada({ id: 'a' }), chamada({ id: 'b' })], true))
      .mockResolvedValueOnce(resposta([chamada({ id: 'b' }), chamada({ id: 'c' })]))
    const linhas = await lerJanela({ ...base, orcamento: semLimite(), buscar })
    expect(linhas!.map(l => l.id)).toEqual(['a', 'b', 'c'])
    const urls = buscar.mock.calls.map(([u]) => new URL(u))
    expect(urls.every(u => u.host === 'threec.invalid' && u.pathname === '/api/v1/calls')).toBe(true)
    expect(urls[0].searchParams.get('start_date')).toBe('2026-12-09 15:00:00')
    expect(urls[0].searchParams.get('end_date')).toBe('2026-12-09 15:29:59')
    expect(urls.map(u => u.searchParams.get('page'))).toEqual(['1', '2'])
    expect(urls[1].searchParams.get('api_token')).toBe('credencial-de-teste')
  })

  it('orçamento esgotado no meio da janela devolve null: nada dela é gravado', async () => {
    const buscar = vi.fn(async () => resposta([chamada()], true))
    const orcamento: Orcamento = { paginas: 2, ateMs: Number.MAX_SAFE_INTEGER }
    expect(await lerJanela({ ...base, orcamento, buscar })).toBeNull()
    expect(buscar).toHaveBeenCalledTimes(2)
  })

  it('erro da API vira código nosso, sem URL nem token na mensagem', async () => {
    const buscar = vi.fn().mockResolvedValue(new Response('x', { status: 429 }))
    await expect(lerJanela({ ...base, orcamento: semLimite(), buscar })).rejects.toThrow(new FalhaLeitura('HTTP_429').message)
    const quebrou = vi.fn().mockRejectedValue(new Error('fetch https://threec.invalid/calls?api_token=credencial-de-teste'))
    await expect(lerJanela({ ...base, orcamento: semLimite(), buscar: quebrou })).rejects.toThrow(/^Falha ao ler ligações do 3C \(TRANSPORTE\)$/)
  })
})

describe('sincronizarRecente', () => {
  const agora = Date.parse('2026-12-10T18:00:00Z')

  it('relê os últimos 90 minutos antes do cursor e anda o cursor até agora', async () => {
    const cursor = agora - 10 * 60_000
    const ler = vi.fn(async () => [linha('x')])
    const gravar = vi.fn(async (l: Linha[]) => l.length)
    const checkpoint = vi.fn(async () => {})
    const r = await sincronizarRecente({
      estado: { cursor_em: new Date(cursor).toISOString(), retro_ate: null, retro_piso: null, retro_concluida_em: null },
      agoraMs: () => agora, orcamento: semLimite(), ler, gravar, checkpoint,
    })
    expect(ler.mock.calls[0][0]).toBe(cursor - RELEITURA_MS)
    expect(ler.mock.calls.at(-1)![1]).toBe(agora)
    expect(checkpoint).toHaveBeenCalledWith('cursor', new Date(agora).toISOString())
    expect(r).toMatchObject({ parcial: false, janelas: 4, chamadas: 4, gravadas: 4 })
  })

  it('sem orçamento para a primeira janela, o cursor fica onde estava', async () => {
    const checkpoint = vi.fn(async () => {})
    const r = await sincronizarRecente({
      estado: { cursor_em: new Date(agora - 3_600_000).toISOString(), retro_ate: null, retro_piso: null, retro_concluida_em: null },
      agoraMs: () => agora, orcamento: semLimite(), ler: async () => null, gravar: async () => 0, checkpoint,
    })
    expect(checkpoint).not.toHaveBeenCalled()
    expect(r).toMatchObject({ parcial: true, cursor: null })
  })

  it('janelas relidas que acabam antes do cursor não o puxam para trás', async () => {
    const cursor = agora - 10 * 60_000
    let lidas = 0
    const checkpoint = vi.fn(async () => {})
    await sincronizarRecente({
      estado: { cursor_em: new Date(cursor).toISOString(), retro_ate: null, retro_piso: null, retro_concluida_em: null },
      agoraMs: () => agora, orcamento: semLimite(), ler: async () => (++lidas > 2 ? null : []), gravar: async () => 0, checkpoint,
    })
    expect(checkpoint).not.toHaveBeenCalled()
  })
})

describe('sincronizarRetro', () => {
  const ate = Date.parse('2026-12-10T03:00:00Z')

  it('anda para trás de janela em janela e grava o começo da última lida', async () => {
    const ler = vi.fn(async () => [] as Linha[])
    const checkpoint = vi.fn(async () => {})
    const r = await sincronizarRetro({
      estado: { cursor_em: null, retro_ate: new Date(ate).toISOString(), retro_piso: '2026-06-01T03:00:00Z', retro_concluida_em: null },
      agoraMs: () => ate, orcamento: semLimite(), ler, gravar: async () => 0, checkpoint, maxJanelas: 3,
    })
    expect(ler.mock.calls.map(c => c[1])).toEqual([ate, ate - JANELA_MS, ate - 2 * JANELA_MS])
    expect(checkpoint).toHaveBeenCalledWith('retro', new Date(ate - 3 * JANELA_MS).toISOString())
    expect(r).toMatchObject({ parcial: true, concluido: false, janelas: 3 })
  })

  it('para no piso, sem ler antes dele, e avisa que concluiu', async () => {
    const piso = ate - JANELA_MS - 60_000
    const ler = vi.fn(async () => [] as Linha[])
    const checkpoint = vi.fn(async () => {})
    const r = await sincronizarRetro({
      estado: { cursor_em: null, retro_ate: new Date(ate).toISOString(), retro_piso: new Date(piso).toISOString(), retro_concluida_em: null },
      agoraMs: () => ate, orcamento: semLimite(), ler, gravar: async () => 0, checkpoint,
    })
    expect(ler.mock.calls.at(-1)![0]).toBe(piso)
    expect(checkpoint).toHaveBeenCalledWith('retro', new Date(piso).toISOString())
    expect(r).toMatchObject({ parcial: false, concluido: true, janelas: 2 })
  })

  it('já concluído não chama o 3C', async () => {
    const ler = vi.fn(async () => [] as Linha[])
    const r = await sincronizarRetro({
      estado: { cursor_em: null, retro_ate: new Date(ate).toISOString(), retro_piso: '2026-06-01T03:00:00Z', retro_concluida_em: '2026-12-11T00:00:00Z' },
      agoraMs: () => ate, orcamento: semLimite(), ler, gravar: async () => 0, checkpoint: async () => {},
    })
    expect(ler).not.toHaveBeenCalled()
    expect(r.concluido).toBe(true)
  })
})
