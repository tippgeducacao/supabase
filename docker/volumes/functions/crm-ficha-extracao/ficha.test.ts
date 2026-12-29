import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import {
  BLOCO, type Conversa, type Dependencias, type Estado, ESQUEMA, Falha, idDoPedido, MODELO, NOMES_DOS_CAMPOS,
  normalizar, pedidoDaConversa, recolherLote, type Resultado, rodar, TAMANHO_LOTE, trechoConfere, validarFicha,
} from './ficha'

const FALAS = [
  'Oi, boa tarde',
  'Sou zootecnista, me formei em 2019',
  'trabalho numa granja de suínos em Toledo',
  'não tenho pós ainda',
  'Quero crescer na área de nutrição',
  'agora tá pesado pra mim',
].join('\n')

const vazio = { valor: '', trecho: '' }
const ficha = (extra: Record<string, unknown> = {}) => ({
  ...Object.fromEntries(NOMES_DOS_CAMPOS.map((n) => [n, vazio])), objecoes: [], ...extra,
})

describe('pedido do lote', () => {
  it('o custom_id carrega o id da linha e volta inteiro', () => {
    const p = pedidoDaConversa(4821, 'LEAD: oi')
    expect(p.custom_id).toBe('c4821')
    expect(idDoPedido(p.custom_id)).toBe(4821)
    expect(p.params.model).toBe(MODELO)
    expect(p.params.messages[0].content).toContain('LEAD: oi')
  })

  it('id que não é nosso é ignorado', () => {
    for (const ruim of ['4821', 'c', 'c12x', 'c-1', '', null, undefined, 'c1234567890123456']) expect(idDoPedido(ruim)).toBeNull()
  })

  it('todo campo do formato é obrigatório e fechado (a Anthropic exige nas saídas estruturadas)', () => {
    expect(ESQUEMA.required).toEqual([...NOMES_DOS_CAMPOS, 'objecoes'])
    expect(ESQUEMA.additionalProperties).toBe(false)
    for (const n of NOMES_DOS_CAMPOS) expect(ESQUEMA.properties[n]).toMatchObject({ additionalProperties: false, required: ['valor', 'trecho'] })
  })
})

describe('conferência do trecho', () => {
  const falas = normalizar(FALAS)

  it('ignora acento, maiúscula e pontuação', () => {
    expect(trechoConfere('sou ZOOTECNISTA! me formei em 2019.', falas)).toBe(true)
    expect(trechoConfere('nao tenho pos ainda', falas)).toBe(true)
  })

  it('só casa palavra inteira', () => {
    expect(trechoConfere('zootecnist', falas)).toBe(false)
    expect(trechoConfere('formei em 201', falas)).toBe(false)
  })

  it('trecho vazio ou que o lead não escreveu não confere', () => {
    expect(trechoConfere('', falas)).toBe(false)
    expect(trechoConfere('   ', falas)).toBe(false)
    expect(trechoConfere('sou veterinária', falas)).toBe(false)
  })

  it('aceita trecho que junta duas falas com reticências ou quebra de linha', () => {
    expect(trechoConfere('Sou zootecnista... trabalho numa granja', falas)).toBe(true)
    expect(trechoConfere('Sou zootecnista… granja de suínos', falas)).toBe(true)
    expect(trechoConfere('Sou zootecnista\ntrabalho numa granja', falas)).toBe(true)
    expect(trechoConfere('Sou zootecnista... sou veterinária', falas)).toBe(false)
  })
})

describe('validarFicha', () => {
  it('fica o valor com trecho conferido; campo vazio não conta como descartado', () => {
    const r = validarFicha(ficha({
      graduacao: { valor: 'Zootecnia', trecho: 'Sou zootecnista' },
      situacao_graduacao: { valor: 'concluida', trecho: 'me formei em 2019' },
      objetivo: { valor: 'Crescer na área de nutrição', trecho: 'Quero crescer na área de nutrição' },
    }), FALAS)
    expect(r.campos).toEqual({
      graduacao: { valor: 'Zootecnia', trecho: 'Sou zootecnista' },
      situacao_graduacao: { valor: 'concluida', trecho: 'me formei em 2019' },
      objetivo: { valor: 'Crescer na área de nutrição', trecho: 'Quero crescer na área de nutrição' },
    })
    expect(r.descartados).toBe(0)
  })

  it('valor sem trecho, ou com trecho que o lead não escreveu, é descartado e contado', () => {
    const r = validarFicha(ficha({
      graduacao: { valor: 'Medicina Veterinária', trecho: '' },
      onde_trabalha: { valor: 'Clínica em Goiânia', trecho: 'tenho uma clínica em Goiânia' },
      area_atuacao: { valor: 'Suinocultura', trecho: 'granja de suínos' },
    }), FALAS)
    expect(r.campos).toEqual({ area_atuacao: { valor: 'Suinocultura', trecho: 'granja de suínos' } })
    expect(r.descartados).toBe(2)
  })

  it('valor fora das opções do campo é descartado', () => {
    const r = validarFicha(ficha({ situacao_graduacao: { valor: 'formado', trecho: 'me formei em 2019' } }), FALAS)
    expect(r.campos).toEqual({})
    expect(r.descartados).toBe(1)
  })

  it('"já tem pós: não" só vale quando o lead negou com todas as letras', () => {
    const deduzido = validarFicha(ficha({ possui_pos: { valor: 'nao', trecho: 'Quero crescer na área de nutrição' } }), FALAS)
    expect(deduzido.campos.possui_pos).toBeUndefined()
    expect(deduzido.descartados).toBe(1)

    const dito = validarFicha(ficha({ possui_pos: { valor: 'nao', trecho: 'não tenho pós ainda' } }), FALAS)
    expect(dito.campos.possui_pos).toEqual({ valor: 'nao', trecho: 'não tenho pós ainda' })
  })

  it('quem decide junto e quando quer começar seguem a mesma regra da prova', () => {
    const falas = `${FALAS}\npreciso falar com meu marido antes\nquero começar só em março`
    const r = validarFicha(ficha({
      quem_decide: { valor: 'marido', trecho: 'preciso falar com meu marido antes' },
      quando_comecar: { valor: 'março', trecho: 'quero começar só em março' },
    }), falas)
    expect(r.campos.quem_decide?.valor).toBe('marido')
    expect(r.campos.quando_comecar?.valor).toBe('março')

    const inventada = validarFicha(ficha({ quem_decide: { valor: 'sócio', trecho: 'vou ver com meu sócio' }, quando_comecar: { valor: 'agora', trecho: '' } }), falas)
    expect(inventada.campos).toEqual({})
    expect(inventada.descartados).toBe(2)
  })

  it('"qual pós" some quando o lead disse que não tem pós', () => {
    const r = validarFicha(ficha({
      possui_pos: { valor: 'nao', trecho: 'não tenho pós ainda' },
      qual_pos: { valor: 'Nutrição', trecho: 'área de nutrição' },
    }), FALAS)
    expect(r.campos.qual_pos).toBeUndefined()
    expect(r.campos.possui_pos?.valor).toBe('nao')
  })

  it('objeção sem trecho conferido cai; no máximo 8 ficam', () => {
    const boa = { objecao: 'Preço', trecho: 'agora tá pesado pra mim' }
    const r = validarFicha(ficha({ objecoes: [boa, { objecao: 'Tempo', trecho: 'não tenho tempo' }, { objecao: '', trecho: 'Oi' }] }), FALAS)
    expect(r.objecoes).toEqual([boa])
    expect(r.descartados).toBe(1)
    expect(validarFicha(ficha({ objecoes: Array.from({ length: 12 }, () => boa) }), FALAS).objecoes).toHaveLength(8)
  })

  it('corta valor e trecho compridos e não quebra com resposta torta', () => {
    const longo = 'a '.repeat(400)
    const r = validarFicha(ficha({ objetivo: { valor: longo, trecho: 'Quero crescer' } }), FALAS)
    expect(r.campos.objetivo!.valor.length).toBeLessThanOrEqual(300)
    for (const torta of [null, 'texto', 7, [], { graduacao: 'Zootecnia' }, { objecoes: 'x' }]) {
      expect(validarFicha(torta, FALAS)).toEqual({ campos: {}, objecoes: [], descartados: 0 })
    }
  })
})

// ── O ciclo ─────────────────────────────────────────────────────────────────────────────────────

const estadoPadrao = (extra: Partial<Estado> = {}): Estado => ({ ligada: true, limite_24h: 30000, enviadas_24h: 0, pendentes: 5000, abertos: [], ...extra })
const conversas = (n: number, de = 1): Conversa[] => Array.from({ length: n }, (_, i) => ({ id: de + i, fala_id: 900 + de + i, transcricao: `LEAD: fala ${de + i}` }))
const sucesso = (id: number, corpo: unknown): Resultado => ({ custom_id: `c${id}`, tipo: 'succeeded', parou: 'end_turn', texto: JSON.stringify(corpo), entrada: 100, saida: 20 })

function deps(extra: Partial<Dependencias> = {}, estado: Estado = estadoPadrao()) {
  let proximo = 1
  const d: Dependencias = {
    agoraMs: () => 0,
    ateMs: 1000,
    primeiraRodadaDaHora: false,
    varrer: vi.fn(async () => 7),
    estado: vi.fn(async () => estado),
    loteTerminou: vi.fn(async () => true),
    resultados: vi.fn(async () => []),
    falas: vi.fn(async (ids: number[]) => new Map(ids.map((id) => [id, FALAS]))),
    gravar: vi.fn(async (_lote: string, itens: unknown[]) => itens.length),
    fechar: vi.fn(async () => undefined),
    proximas: vi.fn(async (limite: number) => { const parte = conversas(limite, proximo); proximo += limite; return parte }),
    criarLote: vi.fn(async () => 'msgbatch_novo'),
    registrar: vi.fn(async () => undefined),
    ...extra,
  }
  return d
}

describe('recolherLote', () => {
  it('grava a ficha conferida, conta o que ficou sem resultado e fecha o lote', async () => {
    const d = deps({
      resultados: vi.fn(async () => [
        sucesso(1, ficha({ graduacao: { valor: 'Zootecnia', trecho: 'Sou zootecnista' }, onde_trabalha: { valor: 'Clínica', trecho: 'tenho clínica' } })),
        { custom_id: 'c2', tipo: 'errored' },
        { custom_id: 'c3', tipo: 'succeeded', parou: 'max_tokens', texto: '{"graduacao"', entrada: 50, saida: 4000 },
        { custom_id: 'c4', tipo: 'succeeded', parou: 'end_turn', texto: 'não é json', entrada: 10, saida: 3 },
        { custom_id: 'estranho', tipo: 'succeeded', parou: 'end_turn', texto: '{}' },
      ]),
    })
    const f = await recolherLote(d, 'msgbatch_1')

    expect(f).toEqual({ status: 'recolhido', gravadas: 4, sem_resultado: 3, descartados: 1, tokens_entrada: 160, tokens_saida: 4023 })
    expect(d.gravar).toHaveBeenCalledWith('msgbatch_1', [
      { id: 1, ok: true, campos: { graduacao: { valor: 'Zootecnia', trecho: 'Sou zootecnista' } }, objecoes: [], descartados: 1 },
      { id: 2, ok: false }, { id: 3, ok: false }, { id: 4, ok: false },
    ])
    expect(d.fechar).toHaveBeenCalledWith('msgbatch_1', f)
  })

  it('conversa que sumiu do banco não vira ficha em branco', async () => {
    const d = deps({ resultados: vi.fn(async () => [sucesso(1, ficha())]), falas: vi.fn(async () => new Map<number, string>()) })
    expect(await recolherLote(d, 'x')).toMatchObject({ sem_resultado: 1 })
    expect(d.gravar).toHaveBeenCalledWith('x', [{ id: 1, ok: false }])
  })

  it('busca as falas em blocos', async () => {
    const d = deps({ resultados: vi.fn(async () => Array.from({ length: BLOCO + 5 }, (_, i) => sucesso(i + 1, ficha()))) })
    await recolherLote(d, 'x')
    expect(d.falas).toHaveBeenCalledTimes(2)
  })
})

describe('rodar', () => {
  it('desligada: recolhe o que terminou e não envia', async () => {
    const d = deps({ resultados: vi.fn(async () => [sucesso(1, ficha())]) }, estadoPadrao({ ligada: false, abertos: ['msgbatch_a'] }))
    const r = await rodar(d)
    expect(r).toMatchObject({ tocadas: 7, enviado: null, motivo_sem_envio: 'desligada' })
    expect(r.recolhidos).toHaveLength(1)
    expect(d.proximas).not.toHaveBeenCalled()
    expect(d.criarLote).not.toHaveBeenCalled()
  })

  it('três lotes abertos e nenhum pronto: espera', async () => {
    const d = deps({ loteTerminou: vi.fn(async () => false) }, estadoPadrao({ abertos: ['a', 'b', 'c'] }))
    expect(await rodar(d)).toMatchObject({ enviado: null, motivo_sem_envio: 'lotes_abertos', recolhidos: [] })
    expect(d.criarLote).not.toHaveBeenCalled()
  })

  it('lote com problema não trava os outros nem vaza a mensagem do erro', async () => {
    const d = deps({
      loteTerminou: vi.fn(async (lote: string) => {
        if (lote === 'a') throw new Falha('LOTE_STATUS')
        if (lote === 'b') throw new Error('texto de conversa do lead')
        return true
      }),
    }, estadoPadrao({ ligada: false, abertos: ['a', 'b', 'c'] }))
    const r = await rodar(d)
    expect(r.nao_recolhidos).toEqual([{ lote: 'a', erro: 'LOTE_STATUS' }, { lote: 'b', erro: 'OPERACAO_INCOMPLETA' }])
    expect(r.recolhidos.map((x) => x.lote)).toEqual(['c'])
  })

  it('chegou no limite das 24 horas: não envia', async () => {
    const d = deps({}, estadoPadrao({ limite_24h: 1000, enviadas_24h: 1000 }))
    expect(await rodar(d)).toMatchObject({ enviado: null, motivo_sem_envio: 'limite_24h' })
    expect(d.proximas).not.toHaveBeenCalled()
  })

  it('poucas esperando: junta até 100, mas a primeira rodada da hora envia o que houver', async () => {
    const poucas = estadoPadrao({ pendentes: 12 })
    expect(await rodar(deps({}, poucas))).toMatchObject({ enviado: null, motivo_sem_envio: 'poucas_esperando' })

    const d = deps({ primeiraRodadaDaHora: true }, poucas)
    expect(await rodar(d)).toMatchObject({ enviado: { lote: 'msgbatch_novo', conversas: 12 } })
    expect(d.proximas).toHaveBeenCalledWith(12)
  })

  it('envia um lote cheio, em blocos, e registra cada conversa com a fala até onde leu', async () => {
    const d = deps()
    const r = await rodar(d)
    expect(r.enviado).toEqual({ lote: 'msgbatch_novo', conversas: TAMANHO_LOTE })
    expect(d.proximas).toHaveBeenCalledTimes(TAMANHO_LOTE / BLOCO)
    const pedidos = (d.criarLote as ReturnType<typeof vi.fn>).mock.calls[0][0]
    expect(pedidos).toHaveLength(TAMANHO_LOTE)
    expect(pedidos[0]).toMatchObject({ custom_id: 'c1', params: { model: MODELO } })
    const registrados = (d.registrar as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(registrados[0]).toBe('msgbatch_novo')
    expect(registrados[1][0]).toEqual({ id: 1, fala_id: 901 })
  })

  it('o lote não passa do que sobra do limite das 24 horas', async () => {
    const d = deps({}, estadoPadrao({ limite_24h: 1000, enviadas_24h: 850 }))
    expect((await rodar(d)).enviado).toEqual({ lote: 'msgbatch_novo', conversas: 150 })
  })

  it('fila que esvaziou no caminho: não cria lote vazio', async () => {
    const d = deps({ proximas: vi.fn(async () => []) })
    expect(await rodar(d)).toMatchObject({ enviado: null, motivo_sem_envio: 'nada_a_enviar' })
    expect(d.criarLote).not.toHaveBeenCalled()
  })

  it('a Anthropic recusou o lote: nada é registrado (as conversas voltam à fila sozinhas)', async () => {
    const d = deps({ criarLote: vi.fn(async () => { throw new Falha('SEM_CREDITO') }) })
    await expect(rodar(d)).rejects.toMatchObject({ codigo: 'SEM_CREDITO' })
    expect(d.registrar).not.toHaveBeenCalled()
  })

  it('acabou o tempo da rodada: não começa a enviar', async () => {
    const d = deps({ agoraMs: () => 2000 }, estadoPadrao({ abertos: ['a'] }))
    expect(await rodar(d)).toMatchObject({ enviado: null, motivo_sem_envio: 'sem_tempo', recolhidos: [] })
    expect(d.loteTerminou).not.toHaveBeenCalled()
  })
})

describe('o WhatsApp Web do vendedor no banco (20261230110000)', () => {
  const sql = readFileSync(new URL('../../migrations/20261230110000_crm_ficha_le_whatsapp_web.sql', import.meta.url), 'utf8')

  it('não repete o que a memória da IA já tem e não escreve nela', () => {
    expect(sql).toContain('not exists (select 1 from public.cliente_ppg_mensagens_sdr s where s.crm_mensagem_origem_id = w.id)')
    expect(sql).not.toMatch(/(insert into|update|delete from) public\.(cliente_ppg_|crm_whatsapp_messages)/i)
    expect(sql).not.toMatch(/create (or replace )?trigger|crm_sdr_espelhar_mensagem_humana\(/i)
  })

  it('a fila contada e a fila enviada usam a mesma regra de "tem fala nova"', () => {
    const regra = /e\.ultima_fala_id > coalesce\(e\.extraido_fala_id, 0\)\s+or e\.ultima_web_em > coalesce\(e\.extraido_web_em, '-infinity'\)/g
    expect(sql.match(regra)).toHaveLength(2)
  })

  it('a varredura de 5 em 5 minutos só consulta o WhatsApp Web de quem mudou', () => {
    expect(sql).toMatch(/where t\.web or a\.ultima_fala_id is distinct from c\.ultima\s+\), cont as \(/)
    expect(sql).toMatch(/from mudou c\s+cross join lateral \([\s\S]*?crm_ficha_linhas_web\(c\.remotejid\)/)
  })

  it('a varredura desligada (web_varrido_ate nulo) não se liga sozinha: o least ignora nulo', () => {
    expect(sql).toContain("case when v_web_de is not null then least(now(), v_web_de + interval '1 hour') end")
  })
})
