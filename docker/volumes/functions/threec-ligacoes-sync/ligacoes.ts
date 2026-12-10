// Ligações do 3C por telefone (10/12/2026): a peça que faltava para a Jornada do Lead.
//
// Até aqui o sistema guardava o TOTAL de ligações por campanha e dia (`threec_campanha_dia`) e quando o lead
// entrou no discador (`threec_mailing_envios`). Não dava para responder "quantas vezes ligamos para esta
// pessoa, ela atendeu, em que horário?". Este módulo lê o histórico de chamadas (`GET /calls`) e guarda uma
// linha enxuta por chamada em `threec_ligacoes`, ligada ao lead pelo telefone (DDD + 8 últimos dígitos).
//
// Dois sentidos, um cursor para cada (tabela `threec_ligacoes_sync`):
//   recente: do cursor para a frente; depois relê o trecho anterior ao cursor (15 min em toda rodada, 2 h na
//            primeira rodada de cada hora), porque a ligação só aparece quando termina e a qualificação do
//            agente entra depois dela
//   retro:   de hoje para trás, até o piso (o registro mais antigo do 3C é de 02/06/2026); para sozinho
//
// O que a API devolve (conferido em 10/12/2026 com 500 chamadas das 15h de 09/12):
//   - start_date/end_date em horário de Brasília, `Y-m-d H:i:s`
//   - simple_paginate=1 com per_page=500 funciona; segue enquanto `meta.pagination.links.next` existir
//   - de 500 chamadas, 260 caíram em caixa postal antes de atender, 203 falharam, 27 foram caixa postal
//     depois de atender, 9 falaram com alguém do time e 1 foi abandonada. Só as 9 tinham
//     `speaking_with_agent_time` maior que zero: é esse o "atendeu" desta tabela.
//
// Cada rodada é curta de propósito: o pg_net processa a fila em lotes e um pedido lento segura os outros
// crons. Por isso o orçamento de páginas e de tempo, e o cursor que só anda até a última janela lida inteira.

export type Registro = Record<string, unknown>

export interface Linha {
  id: string
  numero: string
  ligada_em: string
  campanha_id: number | null
  modo: string | null
  status: string | null
  amd: string | null
  qualificacao: string | null
  agente_id: number | null
  agente: string | null
  atendida: boolean
  falou_segundos: number
}

export const MINUTO = 60_000
export const JANELA_MS = 30 * MINUTO
export const RELEITURA_CURTA_MS = 15 * MINUTO
export const RELEITURA_LONGA_MS = 120 * MINUTO
const POR_PAGINA = 500
const MAX_PAGINAS_POR_JANELA = 60

const objeto = (v: unknown): v is Registro => !!v && typeof v === 'object' && !Array.isArray(v)
const texto = (v: unknown): string | null => {
  if (typeof v !== 'string' && typeof v !== 'number') return null
  const t = String(v).trim()
  return t === '' || t === '-' ? null : t
}
const inteiro = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

/** "00:01:18" → 78. Qualquer outro formato vale zero. */
export function segundos(v: unknown): number {
  if (typeof v !== 'string') return 0
  const m = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(v.trim())
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0
}

/** Instante → "AAAA-MM-DD HH:mm:ss" no horário de Brasília (UTC−03:00, sem horário de verão desde 2019). */
export const dataBRT = (ms: number): string => new Date(ms - 3 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ')

function instante(c: Registro): string | null {
  const rfc = texto(c.call_date_rfc3339)
  const simples = texto(c.call_date)
  const bruto = rfc ?? (simples ? simples.replace(' ', 'T') + '-03:00' : null)
  if (!bruto) return null
  const ms = Date.parse(bruto)
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/** Uma chamada do 3C → a linha de `threec_ligacoes`. Sem id, sem número ou sem data não vira linha. */
export function linhaDaChamada(c: Registro): Linha | null {
  const id = texto(c.id)
  const numero = texto(c.number)?.replace(/\D/g, '') ?? null
  const ligada_em = instante(c)
  if (!id || !numero || !ligada_em) return null
  const falou = segundos(c.speaking_with_agent_time)
  return {
    id,
    numero,
    ligada_em,
    campanha_id: inteiro(c.campaign_id),
    modo: texto(c.mode),
    status: texto(c.readable_status_text),
    amd: texto(c.readable_amd_status_text),
    qualificacao: texto(c.qualification),
    agente_id: inteiro(c.agent_id),
    agente: texto(c.agent),
    atendida: falou > 0,
    falou_segundos: falou,
  }
}

export class FalhaLeitura extends Error {
  constructor(public codigo: string) { super(`Falha ao ler ligações do 3C (${codigo})`) }
}

export interface Orcamento {
  /** Páginas que ainda podem ser pedidas nesta rodada. */
  paginas: number
  /** Instante (ms) depois do qual a rodada não começa pedido novo. */
  ateMs: number
}

type Buscar = (url: string, init: { method: 'GET'; headers: Record<string, string>; signal: AbortSignal }) => Promise<Response>

/**
 * Lê UMA janela inteira ([deMs, ateMs), precisão de segundo). Devolve `null` quando o orçamento acaba antes
 * do fim da janela: nesse caso nada dela é gravado, e a próxima rodada começa na mesma janela.
 */
export async function lerJanela(o: {
  base: string; token: string; deMs: number; ateMs: number
  orcamento: Orcamento; buscar: Buscar; agoraMs: () => number
}): Promise<Linha[] | null> {
  let origem: URL
  try { origem = new URL(o.base.endsWith('/') ? o.base : o.base + '/') } catch { throw new FalhaLeitura('URL_INVALIDA') }
  if (!o.token || !['http:', 'https:'].includes(origem.protocol)) throw new FalhaLeitura('CONFIGURACAO')
  const linhas = new Map<string, Linha>()
  for (let pagina = 1; pagina <= MAX_PAGINAS_POR_JANELA; pagina++) {
    if (o.orcamento.paginas <= 0 || o.agoraMs() >= o.orcamento.ateMs) return null
    o.orcamento.paginas--
    // A URL é sempre montada aqui: a de `links.next` pode trazer token ou outro host e nunca é seguida.
    const url = new URL('calls', origem)
    url.searchParams.set('api_token', o.token)
    url.searchParams.set('start_date', dataBRT(o.deMs))
    url.searchParams.set('end_date', dataBRT(o.ateMs - 1000))
    url.searchParams.set('simple_paginate', '1')
    url.searchParams.set('per_page', String(POR_PAGINA))
    url.searchParams.set('page', String(pagina))
    const controle = new AbortController()
    const prazo = setTimeout(() => controle.abort(), 20_000)
    let corpo: unknown
    try {
      let resposta: Response
      try {
        resposta = await o.buscar(url.toString(), { method: 'GET', headers: { Accept: 'application/json' }, signal: controle.signal })
      } catch { throw new FalhaLeitura('TRANSPORTE') } // a exceção do fetch pode trazer a URL com o token
      if (!resposta.ok) throw new FalhaLeitura(`HTTP_${resposta.status}`)
      try { corpo = await resposta.json() } catch { throw new FalhaLeitura('JSON_INVALIDO') }
    } finally { clearTimeout(prazo) }
    if (!objeto(corpo) || !Array.isArray(corpo.data)) throw new FalhaLeitura('FORMATO_INVALIDO')
    for (const c of corpo.data) {
      const linha = objeto(c) ? linhaDaChamada(c) : null
      if (linha) linhas.set(linha.id, linha)
    }
    const meta = objeto(corpo.meta) ? corpo.meta : {}
    const pag = objeto(meta.pagination) ? meta.pagination : {}
    const links = objeto(pag.links) ? pag.links : {}
    if (!links.next || corpo.data.length === 0) return [...linhas.values()]
  }
  throw new FalhaLeitura('LIMITE_PAGINAS')
}

export interface Estado {
  cursor_em: string | null
  retro_ate: string | null
  retro_piso: string | null
  retro_concluida_em: string | null
}

export interface Resultado {
  modo: 'recente' | 'retro'
  janelas: number
  chamadas: number
  gravadas: number
  /** Até onde esta rodada leu (recente: fim; retro: começo). `null` = não andou. */
  cursor: string | null
  /** Ainda há o que ler neste sentido. */
  parcial: boolean
  /** Janelas relidas antes do cursor (só no recente). */
  relidas?: number
  concluido?: boolean
}

interface Dependencias {
  estado: Estado
  agoraMs: () => number
  orcamento: Orcamento
  ler: (deMs: number, ateMs: number) => Promise<Linha[] | null>
  gravar: (linhas: Linha[]) => Promise<number>
  /** Grava o cursor do sentido da rodada. Só é chamado quando ao menos uma janela foi lida inteira. */
  checkpoint: (campo: 'cursor' | 'retro', ate: string) => Promise<void>
  maxJanelas?: number
  /** Quanto reler antes do cursor (só no recente). */
  releituraMs?: number
}

/**
 * Primeiro o que é novo: do cursor até agora, e o cursor anda. Só depois, com o orçamento que sobrar, relê o
 * trecho ANTES do cursor. Nessa ordem o pico não trava o cursor: em 09/12/2026 foram cerca de 2.700 ligações
 * por hora, e reler 90 minutos antes de avançar gastava a rodada inteira sem sair do lugar.
 */
export async function sincronizarRecente(d: Dependencias): Promise<Resultado> {
  const agora = d.agoraMs()
  const guardado = d.estado.cursor_em ? Date.parse(d.estado.cursor_em) : NaN
  const cursor = Number.isFinite(guardado) ? Math.min(guardado, agora) : agora
  const max = d.maxJanelas ?? 48
  let janelas = 0, relidas = 0, chamadas = 0, gravadas = 0
  let lidoAte = cursor
  let semOrcamento = false
  for (let inicio = cursor; inicio < agora && janelas < max;) {
    const fim = Math.min(agora, inicio + JANELA_MS)
    const linhas = await d.ler(inicio, fim)
    if (linhas === null) { semOrcamento = true; break }
    chamadas += linhas.length
    if (linhas.length) gravadas += await d.gravar(linhas)
    lidoAte = fim
    janelas++
    inicio = fim
  }
  // O cursor é gravado antes da releitura: se ela falhar, o que já foi lido não é pedido de novo.
  const novo = lidoAte > cursor || !Number.isFinite(guardado) ? new Date(lidoAte).toISOString() : null
  if (novo) await d.checkpoint('cursor', novo)
  const piso = cursor - (d.releituraMs ?? RELEITURA_CURTA_MS)
  for (let ate = cursor; !semOrcamento && ate > piso && janelas + relidas < max;) {
    const de = Math.max(piso, ate - JANELA_MS)
    const linhas = await d.ler(de, ate)
    if (linhas === null) break
    chamadas += linhas.length
    if (linhas.length) gravadas += await d.gravar(linhas)
    relidas++
    ate = de
  }
  return { modo: 'recente', janelas, relidas, chamadas, gravadas, cursor: novo, parcial: lidoAte < agora }
}

/** De `retro_ate` para trás, até o piso. Quando chega nele, o checkpoint do banco desliga o cron. */
export async function sincronizarRetro(d: Dependencias): Promise<Resultado> {
  const vazio = { modo: 'retro' as const, janelas: 0, chamadas: 0, gravadas: 0, cursor: null }
  const piso = d.estado.retro_piso ? Date.parse(d.estado.retro_piso) : NaN
  let ate = d.estado.retro_ate ? Date.parse(d.estado.retro_ate) : NaN
  if (d.estado.retro_concluida_em || !Number.isFinite(piso) || !Number.isFinite(ate) || ate <= piso) {
    return { ...vazio, parcial: false, concluido: true }
  }
  let lidoDesde: number | null = null
  let janelas = 0, chamadas = 0, gravadas = 0
  const max = d.maxJanelas ?? 24
  while (ate > piso && janelas < max) {
    const de = Math.max(piso, ate - JANELA_MS)
    const linhas = await d.ler(de, ate)
    if (linhas === null) break
    chamadas += linhas.length
    if (linhas.length) gravadas += await d.gravar(linhas)
    lidoDesde = de
    janelas++
    ate = de
  }
  const novo = lidoDesde !== null ? new Date(lidoDesde).toISOString() : null
  if (novo) await d.checkpoint('retro', novo)
  return { modo: 'retro', janelas, chamadas, gravadas, cursor: novo, parcial: ate > piso, concluido: ate <= piso }
}
