// Tráfego Pago, fase 3 (09/12/2026): o botão "Subir na Meta" da Esteira. Pedido do diretor: quando o
// pedido chega em "Aprovados, para subir", o gestor de tráfego (o Jean) clica, o sistema sobe tudo no
// conjunto certo e ele só confere.
//
// Para cada peça na fila (a fila é do banco: `trafego_pedir_subida` põe, `trafego_subida_pegar` tira
// com trava de 4 min por peça):
//   1. o CONJUNTO: o do pedido; se o pedido é de conjunto novo, uma cópia do conjunto modelo (público,
//      otimização e posicionamentos) com o nome e a verba do pedido, criada UMA vez por pedido. Se o
//      pedido é de CAMPANHA NOVA, antes vem a campanha: cópia da campanha modelo sem os conjuntos e os
//      anúncios dela, com o nome e a verba do pedido, e o conjunto novo é copiado para dentro dela;
//   2. o ANÚNCIO DE REFERÊNCIA: um anúncio de imagem ou vídeo do conjunto (no conjunto novo, do
//      modelo). Dele vêm a página, o Instagram, o link, o botão, os UTMs e os ajustes de Advantage+
//      (os nossos estão quase todos desligados, e um criativo novo nasceria com eles LIGADOS);
//   3. a MÍDIA na conta: imagem por upload (vira hash), vídeo por link (a Meta baixa e processa);
//   4. o CRIATIVO: o da referência com a peça nova e o que o pedido pediu (texto, título, descrição,
//      botão e, para página ou conversão no site, o link);
//   5. o ANÚNCIO, com o nome reservado. Nasce SEMPRE pausado, é CONFERIDO (lido de volta da Meta: nome,
//      mídia, texto, botão, destino e UTMs) e só então é ligado, se o pedido já começou; senão a agenda
//      (`trafego_agenda_devida`) liga no dia e pausa no fim do dia da parada.
//
// 11/12/2026 (MD "PPG — Subir criativo novo, modelo infinita", entregue pelo diretor): o conjunto novo nasce
// com a OTIMIZAÇÃO do pedido (lead ou lead qualificado; ver `otimizacaoDoConjunto`), campanha infinita não
// dá data de fim ao conjunto, o conjunto cheio (50 anúncios) para a peça com a explicação, o texto nunca
// sobe vazio, e os ajustes de Advantage+ seguem a régua do MD.
// Cada id da Meta é gravado na peça na hora em que nasce: a tentativa seguinte continua de onde
// parou, e o anúncio é procurado pelo nome antes de ser criado (nunca dois com o mesmo nome).
//
// 17/12/2026 (verba da aula, pedido do diretor): com as duas partes da verba no pedido, a campanha (ou o
// conjunto, quando a verba é dele) nasce com a verba por dia da 1ª parte (`orcamento_diario`, derivado no
// banco) ou, subindo já na última semana, com a dela; e a agenda (`cumprirVerba`) troca para a da última
// semana à 0h de Brasília do 1º dos últimos 7 dias (`trafego_verba_devida`).
//
// Erro passageiro (limite de chamadas, Meta fora do ar, tempo esgotado) volta para a fila e tenta de
// novo na próxima rodada do cron (a trava de 4 min é o intervalo); erro de verdade (link recusado,
// imagem fora do padrão, sem permissão) para a peça com a mensagem da Meta para quem clicou ver.
//
// Sem import por URL: carrega no vitest. O banco, o Storage e o Drive entram por `Dependencias`.

import { contaSemPrefixo, mensagemDaMeta } from "../trafego-gerenciador/handler.ts";

export const API = "https://graph.facebook.com/v26.0";
/** Tempo máximo de UMA chamada à Meta. */
export const LIMITE_CHAMADA_MS = 25_000;
/** Erros passageiros seguidos antes de a peça parar com erro (com a trava de 4 min: ~30 min). */
export const MAX_TENTATIVAS = 8;
/** Vídeo ainda processando na Meta: conferido a cada rodada por até ~2 h antes de desistir. */
export const MAX_CONFERENCIAS_VIDEO = 30;
/** A rodada para de pegar peça nova quando falta isto para o prazo. */
const FOLGA_MS = 15_000;

export type Tipo = "imagem" | "video";
/** O que o conjunto novo procura: 'reuniao' = lead qualificado (evento do CRM crm_reuniao_agendada), 'lead' = cadastro. */
export type Otimizacao = "reuniao" | "lead";

/** O pixel da PPGVET (conjunto de dados 5865): o evento Lead dos sites. */
export const PIXEL_PPGVET = "328582603655865";
/** Teto da Meta por conjunto (subcódigo 2490588): pausado também conta, e anúncio nunca é apagado para abrir vaga. */
export const MAXIMO_POR_CONJUNTO = 50;
/**
 * Os UTMs da casa, para quando o anúncio de referência não tem. O `utm_content={{ad.name}}` é o que liga o
 * lead ao criativo (Dashboard por Pós, Melhores Criativos). UTM mora sempre aqui, nunca no link.
 */
export const UTM_PADRAO =
  "utm_source=meta&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}"
  + "&utm_placement={{placement}}&utm_platform={{site_source_name}}&utm_id={{campaign.id}}&utm_adset_id={{adset.id}}&utm_ad_id={{ad.id}}";
export type StatusInicial = "ACTIVE" | "PAUSED";

export interface PedidoDaPeca {
  ad_account_id: string | null;
  campanha_modo: string | null;
  conjunto_modo: string | null;
  meta_campaign_id: string | null;
  /** Campanha nova: o nome do pedido, a campanha que vai ser copiada e a que a subida já criou. */
  campanha_nome?: string | null;
  meta_campanha_modelo_id?: string | null;
  meta_campanha_criada_id?: string | null;
  meta_adset_id: string | null;
  meta_adset_modelo_id: string | null;
  meta_adset_criado_id: string | null;
  conjunto_nome: string | null;
  orcamento_diario: number | string | null;
  data_inicio: string | null;
  data_parada: string | null;
  destino: string | null;
  texto_principal: string | null;
  titulo: string | null;
  descricao: string | null;
  chamada: string | null;
  link_destino: string | null;
  subida_pedida_por?: string | null;
  /** Conjunto novo: 'reuniao' = lead qualificado, 'lead' = lead simples; null = copia o modelo como ele é. */
  otimizacao?: Otimizacao | null;
  /**
   * 17/12/2026, verba da aula: a verba por dia da última semana (R$ ÷ 7, do banco). Subindo nela (a partir da 0h
   * do 6º dia antes da parada), a campanha/conjunto já nasce com esta. null = pedido sem a programação.
   */
  verba_ultima_semana_dia?: number | string | null;
  /**
   * 12/12/2026, "Refazer a subida": ids (campanha, conjunto, anúncio) que subiram no lugar errado e foram
   * descartados. A busca pelo nome não os reaproveita (o anúncio novo tem o mesmo nome reservado).
   */
  meta_descartados?: string[] | null;
}

const descartadosDe = (p: PedidoDaPeca) => new Set((p.meta_descartados ?? []).map(String));

export interface PecaNaFila {
  criativo_id: string;
  pedido_id: string;
  task_id: string | null;
  tipo: Tipo;
  origem: "upload" | "anexo" | "drive";
  url: string;
  storage_path: string | null;
  nome_original: string | null;
  nome_final: string;
  so_ultimo_dia: boolean;
  subida_status: "na_fila" | "video_processando";
  tentativas: number;
  meta_image_hash: string | null;
  meta_video_id: string | null;
  meta_creative_id: string | null;
  meta_ad_id: string | null;
  /** 12/12/2026: outro conjunto da campanha só para esta peça (o pedido dividido); null = o do pedido. */
  conjunto_destino_id?: string | null;
  pedido: PedidoDaPeca;
}

export interface AcaoDaAgenda {
  criativo_id: string;
  pedido_id: string;
  task_id: string | null;
  meta_ad_id: string;
  ad_account_id: string | null;
  nome: string | null;
  acao: "ligar" | "pausar";
}

/** A troca da verba da última semana (verba da aula, 17/12/2026), de `trafego_verba_devida`. */
export interface VerbaDevida {
  pedido_id: string;
  task_id: string | null;
  ad_account_id: string | null;
  /** O que o "Subir na Meta" criou: a verba mora na campanha (verba na campanha) ou no conjunto. */
  campanha_id: string | null;
  conjunto_id: string | null;
  /** A verba por dia da última semana, em reais. */
  verba: number | string;
  /** O 1º dos últimos 7 dias (`aaaa-mm-dd`). */
  virada: string;
}

export interface Midia {
  bytes: Uint8Array;
  nome: string;
  mime?: string | null;
}

export interface RegistroDeAcao {
  ad_account_id: string;
  nivel: "campanha" | "conjunto" | "anuncio";
  objeto_id: string;
  acao: "pausar" | "ativar" | "criar";
  objeto_nome?: string | null;
  status_depois?: string | null;
  erro?: string | null;
  feito_por?: string | null;
}

export interface Dependencias {
  fetch: typeof fetch;
  agora?: () => number;
  tokenDaConta: (conta: string) => Promise<string | null>;
  pegarFila: (pedidoId: string | null, limite: number) => Promise<PecaNaFila[]>;
  /** true = esta rodada cria o conjunto novo do pedido, e antes a campanha nova se houver (as outras esperam). */
  pegarConjunto: (pedidoId: string) => Promise<boolean>;
  gravarPeca: (criativoId: string, campos: Record<string, unknown>) => Promise<void>;
  gravarPedido: (pedidoId: string, campos: Record<string, unknown>) => Promise<void>;
  statusInicial: (criativoId: string) => Promise<StatusInicial>;
  agendaDevida: () => Promise<AcaoDaAgenda[]>;
  /** As trocas de verba da última semana que já venceram (verba da aula). */
  verbaDevida: () => Promise<VerbaDevida[]>;
  registrarAcao: (a: RegistroDeAcao) => Promise<void>;
  registrarEvento: (pedidoId: string, taskId: string | null, tipo: string, detalhe: Record<string, unknown>) => Promise<void>;
  /** Os bytes da imagem (Storage, anexo ou Drive). */
  midiaDaPeca: (peca: PecaNaFila) => Promise<Midia>;
  /** Um link que a Meta consegue baixar (vídeo do Drive é copiado para o Storage antes). */
  urlDoVideo: (peca: PecaNaFila) => Promise<string>;
}

// ---------------------------------------------------------------------------------------------
// Erros
// ---------------------------------------------------------------------------------------------

export interface ErroDaMeta {
  message?: string;
  type?: string;
  code?: number;
  error_subcode?: number;
  error_user_title?: string;
  error_user_msg?: string;
  is_transient?: boolean;
}

/** `transitorio`: tenta de novo na próxima rodada. `pausaDaMeta`: limite de chamadas, a rodada para. */
export class ErroSubida extends Error {
  constructor(
    mensagem: string,
    readonly transitorio: boolean,
    readonly meta?: ErroDaMeta,
    readonly pausaDaMeta = false,
  ) {
    super(mensagem);
    this.name = "ErroSubida";
  }
}

const LIMITE_DE_CHAMADAS = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);
const PASSAGEIROS = new Set([1, 2]);

export function ehLimiteDeChamadas(e: ErroDaMeta | undefined): boolean {
  return e?.code !== undefined && LIMITE_DE_CHAMADAS.has(e.code);
}

export function ehPassageiro(e: ErroDaMeta | undefined, http: number): boolean {
  if (!e) return http === 0 || http >= 500;
  if (e.is_transient) return true;
  if (ehLimiteDeChamadas(e)) return true;
  return e.code !== undefined && PASSAGEIROS.has(e.code);
}

/** A mensagem da Meta como a pessoa entende (título + explicação quando a Meta manda os dois). */
export function textoDoErro(e: ErroDaMeta | undefined, conta: string): string {
  const base = mensagemDaMeta(e, conta);
  if (e?.error_user_title && e.error_user_msg && base === e.error_user_msg) return `${e.error_user_title}: ${e.error_user_msg}`;
  return base;
}

// ---------------------------------------------------------------------------------------------
// Chamada à Meta
// ---------------------------------------------------------------------------------------------

type Params = Record<string, unknown>;

const paraTexto = (v: unknown) => (typeof v === "object" && v !== null ? JSON.stringify(v) : String(v));

export async function chamarMeta<T>(
  deps: Dependencias,
  token: string,
  metodo: "GET" | "POST",
  caminho: string,
  params: Params | FormData | undefined,
  conta: string,
): Promise<T> {
  const url = new URL(`${API}/${caminho.replace(/^\//, "")}`);
  let body: BodyInit | undefined;
  if (metodo === "GET") {
    for (const [k, v] of Object.entries((params as Params) ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, paraTexto(v));
  } else if (params instanceof FormData) {
    body = params;
  } else {
    const f = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v !== undefined && v !== null) f.set(k, paraTexto(v));
    body = f;
  }
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), LIMITE_CHAMADA_MS);
  let r: Response;
  try {
    r = await deps.fetch(url.toString(), { method: metodo, headers: { Authorization: `Bearer ${token}` }, body, signal: controle.signal });
  } catch (e) {
    throw new ErroSubida(
      controle.signal.aborted
        ? `A Meta demorou mais de ${LIMITE_CHAMADA_MS / 1000} s para responder.`
        : `Não deu para falar com a Meta (${e instanceof Error ? e.message : String(e)}).`,
      true,
    );
  } finally {
    clearTimeout(relogio);
  }
  const j = (await r.json().catch(() => ({}))) as { error?: ErroDaMeta };
  if (!r.ok || j.error) {
    const e = j.error;
    throw new ErroSubida(textoDoErro(e, conta), ehPassageiro(e, r.status), e, ehLimiteDeChamadas(e));
  }
  return j as T;
}

// ---------------------------------------------------------------------------------------------
// Datas (Brasília, sem horário de verão)
// ---------------------------------------------------------------------------------------------

/** `yyyy-mm-dd` → instante da meia-noite em Brasília (UTC−3), em ms. */
export function meiaNoiteEmBrasilia(ymd: string, maisDias = 0): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd ?? "");
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + maisDias, 3, 0, 0);
}

/**
 * Início e fim do conjunto novo (unix, em segundos): do início do pedido até o fim do dia da parada.
 * `semFim`: conjunto de campanha infinita não termina (quem para é o anúncio, pela agenda).
 */
export function agendaDoConjunto(p: PedidoDaPeca, agora: number, semFim = false): { start_time: number; end_time?: number } {
  const inicio = p.data_inicio ? meiaNoiteEmBrasilia(p.data_inicio) : null;
  const start = Math.max(agora + 60_000, inicio ?? 0);
  const fim = p.data_parada && !semFim ? meiaNoiteEmBrasilia(p.data_parada, 1) : null;
  return { start_time: Math.floor(start / 1000), ...(fim && fim > start ? { end_time: Math.floor(fim / 1000) } : {}) };
}

/** Campanha do modelo infinita (`FORM_LEAD_POS-NUTRICAO-COMERCIAL_infinita`): conjunto sem fim e sem verba. */
export function ehInfinita(nomeDaCampanha: string | null | undefined): boolean {
  return /_infinita/i.test(nomeDaCampanha ?? "");
}

// ---------------------------------------------------------------------------------------------
// A otimização do conjunto
// ---------------------------------------------------------------------------------------------

export interface ConjuntoDaMeta {
  id: string;
  name?: string;
  campaign_id?: string;
  campaign?: { name?: string };
  daily_budget?: string;
  lifetime_budget?: string;
  optimization_goal?: string;
  billing_event?: string;
  destination_type?: string;
  promoted_object?: Record<string, unknown>;
  targeting?: Record<string, unknown>;
}

/**
 * O que o conjunto procura, lido como ele está na Meta (conferido em 11/12/2026 nas infinitas):
 *   - site, lead qualificado: OFFSITE_CONVERSIONS + Lead do pixel + `lead_ads_custom_event_str: crm_reuniao_agendada`;
 *   - formulário, lead qualificado: QUALITY_LEAD + `custom_event_str: crm_reuniao_agendada`;
 *   - site, lead: OFFSITE_CONVERSIONS + Lead do pixel, sem as chaves lead_ads_*;
 *   - formulário, lead: LEAD_GENERATION.
 */
export function otimizacaoDoConjunto(c: Pick<ConjuntoDaMeta, "optimization_goal" | "promoted_object">): Otimizacao | null {
  const po = c.promoted_object ?? {};
  const evento = String(po.lead_ads_custom_event_str ?? po.custom_event_str ?? "");
  if (c.optimization_goal === "QUALITY_LEAD" || /reuniao/i.test(evento)) return "reuniao";
  if (c.optimization_goal === "LEAD_GENERATION") return "lead";
  if (c.optimization_goal === "OFFSITE_CONVERSIONS" && po.custom_event_type === "LEAD") return "lead";
  return null;
}

/**
 * O conjunto de LEAD criado do zero a partir do modelo (o objeto otimizado não muda depois de criado,
 * subcódigo 1885090, então a cópia de um conjunto de lead qualificado não serve). Vem do modelo o
 * público inteiro e os posicionamentos; a expansão de público sai desligada (o conjunto criado pela
 * API nasce com `custom_audience: 1`, armadilha do MD). `verba` em centavos só quando a verba é do conjunto.
 */
/**
 * Posicionamentos que a Meta não aceita mais em conjunto NOVO. A cópia herda o do modelo sem reclamar; o
 * conjunto criado do zero é recusado (subcódigo 2490589, "O posicionamento Explorar do Instagram está
 * obsoleto"): pego no teste real de 11/12/2026, o 00_QUENTE GERAL da LP da NGB ainda tem "explore".
 */
const POSICOES_OBSOLETAS: Record<string, string[]> = { instagram_positions: ["explore"] };

/** O conjunto já diz se o público Advantage está ligado ou desligado (0 ou 1). Conjunto antigo não diz. */
export function temEscolhaDoAdvantage(m: Pick<ConjuntoDaMeta, "targeting">): boolean {
  const auto = (m.targeting ?? {}).targeting_automation as { advantage_audience?: unknown } | undefined;
  const v = auto?.advantage_audience;
  return v !== undefined && v !== null && v !== "" && (Number(v) === 0 || Number(v) === 1);
}

export function conjuntoDeLead(
  m: ConjuntoDaMeta,
  nome: string,
  campanha: string,
  agenda: { start_time: number; end_time?: number },
  verba: number | null,
): Record<string, unknown> {
  const noSite = m.destination_type === "WEBSITE" || m.optimization_goal === "OFFSITE_CONVERSIONS";
  const po = m.promoted_object ?? {};
  if (!noSite && !po.page_id) {
    throw new ErroSubida("O conjunto de onde copiar não diz de qual página é o formulário. Escolha outro conjunto modelo.", false);
  }
  const targeting: Record<string, unknown> = JSON.parse(JSON.stringify(m.targeting ?? {}));
  for (const [campo, fora] of Object.entries(POSICOES_OBSOLETAS)) {
    const lista = targeting[campo];
    if (Array.isArray(lista)) targeting[campo] = lista.filter((x) => !fora.includes(String(x)));
  }
  targeting.targeting_relaxation_types = { lookalike: 0, custom_audience: 0 };
  targeting.targeting_automation = { advantage_audience: 0 };
  const params: Record<string, unknown> = {
    name: nome,
    campaign_id: campanha,
    status: "ACTIVE",
    billing_event: "IMPRESSIONS",
    optimization_goal: noSite ? "OFFSITE_CONVERSIONS" : "LEAD_GENERATION",
    destination_type: noSite ? "WEBSITE" : (m.destination_type || "ON_AD"),
    promoted_object: noSite
      ? { pixel_id: String(po.pixel_id ?? PIXEL_PPGVET), custom_event_type: "LEAD" }
      : { page_id: String(po.page_id) },
    targeting,
    ...agenda,
  };
  if (verba) {
    params.daily_budget = verba;
    params.bid_strategy = "LOWEST_COST_WITHOUT_CAP";
  }
  return params;
}

// ---------------------------------------------------------------------------------------------
// Anúncio de referência e o criativo novo
// ---------------------------------------------------------------------------------------------

interface ChamadaMeta {
  type?: string;
  value?: Record<string, unknown>;
}

interface DadosDeLink {
  link?: string;
  message?: string;
  name?: string;
  description?: string;
  caption?: string;
  call_to_action?: ChamadaMeta;
  child_attachments?: unknown[];
  [k: string]: unknown;
}

interface DadosDeVideo {
  message?: string;
  title?: string;
  link_description?: string;
  call_to_action?: ChamadaMeta;
  [k: string]: unknown;
}

export interface HistoriaDoAnuncio {
  page_id?: string;
  instagram_user_id?: string;
  link_data?: DadosDeLink;
  video_data?: DadosDeVideo;
  [k: string]: unknown;
}

export interface AnuncioDaMeta {
  id: string;
  name?: string;
  effective_status?: string;
  creative?: {
    id?: string;
    object_story_spec?: HistoriaDoAnuncio;
    url_tags?: string;
    degrees_of_freedom_spec?: { creative_features_spec?: Record<string, unknown>; [k: string]: unknown };
    /** Anúncio com várias opções de texto (Advantage+): o texto mora aqui, não no link_data. */
    asset_feed_spec?: { bodies?: { text?: string }[]; titles?: { text?: string }[]; descriptions?: { text?: string }[] };
  };
}

/** Os textos do anúncio: o do link/vídeo e, na falta, a 1ª opção do asset_feed_spec (regra do MD). */
export interface TextosDoAnuncio {
  texto: string | null;
  titulo: string | null;
  descricao: string | null;
}

export interface Referencia {
  anuncio_id: string;
  nome: string | null;
  tipo: Tipo;
  historia: HistoriaDoAnuncio;
  url_tags: string | null;
  /** Os ajustes de Advantage+ do anúncio (degrees_of_freedom_spec), passados por `ajustesDoCriativo`. */
  ajustes: Record<string, unknown> | null;
  textos: TextosDoAnuncio;
}

/** Só serve de referência anúncio de UMA imagem ou UM vídeo com página (carrossel e post pronto não). */
function tipoDaHistoria(h: HistoriaDoAnuncio | undefined): Tipo | null {
  if (!h?.page_id) return null;
  if (h.video_data) return "video";
  if (h.link_data && !(h.link_data.child_attachments?.length)) return "imagem";
  return null;
}

const limpo = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

export function textosDoAnuncio(a: AnuncioDaMeta): TextosDoAnuncio {
  const h = a.creative?.object_story_spec;
  const f = a.creative?.asset_feed_spec;
  const ld = h?.link_data;
  const vd = h?.video_data;
  return {
    texto: limpo(ld?.message) ?? limpo(vd?.message) ?? limpo(f?.bodies?.[0]?.text),
    titulo: limpo(ld?.name) ?? limpo(vd?.title) ?? limpo(f?.titles?.[0]?.text),
    descricao: limpo(ld?.description) ?? limpo(vd?.link_description) ?? limpo(f?.descriptions?.[0]?.text),
  };
}

/**
 * O melhor modelo para a peça: COM TEXTO antes de sem (o MD: "doador = um anúncio do mesmo conjunto que
 * tem texto de verdade"; em 10/12 as peças da aula da NGB copiaram um anúncio sem texto e subiram sem
 * texto), ligado antes de pausado, mesmo tipo (imagem/vídeo) antes de outro.
 */
export function escolherReferencia(anuncios: AnuncioDaMeta[], tipo: Tipo): Referencia | null {
  let melhor: { a: AnuncioDaMeta; t: Tipo; nota: number; textos: TextosDoAnuncio } | null = null;
  for (const a of anuncios) {
    const t = tipoDaHistoria(a.creative?.object_story_spec);
    if (!t) continue;
    const textos = textosDoAnuncio(a);
    const nota = (textos.texto ? 4 : 0) + (a.effective_status === "ACTIVE" ? 2 : 0) + (t === tipo ? 1 : 0);
    if (!melhor || nota > melhor.nota) melhor = { a, t, nota, textos };
  }
  if (!melhor) return null;
  const c = melhor.a.creative!;
  return {
    anuncio_id: melhor.a.id,
    nome: melhor.a.name ?? null,
    tipo: melhor.t,
    historia: c.object_story_spec!,
    url_tags: c.url_tags ?? null,
    ajustes: c.degrees_of_freedom_spec ?? null,
    textos: melhor.textos,
  };
}

/** Recursos de Advantage+ que ficam SEMPRE desligados no criativo novo (régua do MD). */
const SEMPRE_DESLIGADOS = ["audio", "enhance_cta", "show_destination_blurbs", "image_touchups"];
/** A Meta devolve na leitura e recusa na criação (erro 3858504). */
const NUNCA_ENVIAR = ["standard_enhancements", "standard_enhancements_catalog"];

/** Os ajustes de Advantage+ do anúncio de referência, sem os que a Meta recusa e com os quatro do MD desligados. */
export function ajustesDoCriativo(ajustes: Record<string, unknown> | null): Record<string, unknown> {
  const dof: Record<string, unknown> = ajustes ? JSON.parse(JSON.stringify(ajustes)) : {};
  const spec = { ...((dof.creative_features_spec as Record<string, unknown> | undefined) ?? {}) };
  for (const n of NUNCA_ENVIAR) delete spec[n];
  for (const n of SEMPRE_DESLIGADOS) spec[n] = { enroll_status: "OPT_OUT" };
  dof.creative_features_spec = spec;
  return dof;
}

/** Tira os utm_* do link: os UTMs vão no `url_tags` do criativo, nunca no endereço (regra do MD). */
export function semUtm(link: string): string {
  try {
    const u = new URL(link);
    const tirar = [...u.searchParams.keys()].filter((k) => /^utm_/i.test(k));
    if (!tirar.length) return link;
    for (const k of tirar) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return link;
  }
}

function semVazios<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && v !== "")) as T;
}

/** Destinos em que o link do pedido manda (formulário da Meta e WhatsApp usam o do anúncio de referência). */
const DESTINOS_COM_LINK = new Set(["pagina", "conversao"]);

export interface MidiaNaMeta {
  image_hash?: string;
  video_id?: string;
  miniatura?: string;
}

/**
 * O criativo da peça: a referência com a mídia nova e o que o pedido pediu. Vale o que o pedido
 * preencheu; o que ficou em branco vem do anúncio de referência (é o combinado da fase 2: "em branco
 * = o texto do anúncio de referência").
 */
export function montarCriativo(ref: Referencia, peca: PecaNaFila, midia: MidiaNaMeta): Record<string, unknown> {
  const p = peca.pedido;
  const ld = ref.historia.link_data ?? {};
  const vd = ref.historia.video_data ?? {};
  const ctaRef = ld.call_to_action ?? vd.call_to_action ?? null;
  const linkRef = limpo(ld.link) ?? limpo(ctaRef?.value?.link as string | undefined);

  const usaLinkDoPedido = DESTINOS_COM_LINK.has(p.destino ?? "") && !!limpo(p.link_destino);
  const linkBruto = usaLinkDoPedido ? limpo(p.link_destino)! : linkRef;
  const link = linkBruto ? semUtm(linkBruto) : null;
  const texto = limpo(p.texto_principal) ?? ref.textos.texto;
  const titulo = limpo(p.titulo) ?? ref.textos.titulo;
  const descricao = limpo(p.descricao) ?? ref.textos.descricao;
  // O MD confere "mensagem não vazia" antes de ligar: anúncio sem texto não sobe.
  if (!texto) {
    throw new ErroSubida(
      "Sem texto principal: o pedido não tem e nenhum anúncio do conjunto tem para copiar. Escreva o texto principal na pasta (Ajustar) e suba de novo.",
      false,
    );
  }

  let cta: ChamadaMeta | null = ctaRef ? JSON.parse(JSON.stringify(ctaRef)) : null;
  if (limpo(p.chamada)) cta = { ...(cta ?? {}), type: limpo(p.chamada)! };
  if (cta && usaLinkDoPedido) cta.value = { ...(cta.value ?? {}), link };
  if (cta && !cta.value && link) cta.value = { link };

  const historia: HistoriaDoAnuncio = { page_id: ref.historia.page_id };
  if (ref.historia.instagram_user_id) historia.instagram_user_id = ref.historia.instagram_user_id;
  if (peca.tipo === "imagem") {
    if (!midia.image_hash) throw new ErroSubida("A imagem ainda não foi enviada para a Meta.", true);
    if (!link) throw new ErroSubida(`O anúncio de referência (${ref.nome ?? ref.anuncio_id}) não tem link e o pedido também não.`, false);
    historia.link_data = semVazios({
      link,
      message: texto,
      name: titulo,
      description: descricao,
      caption: limpo(ld.caption),
      call_to_action: cta,
      image_hash: midia.image_hash,
    } as DadosDeLink);
  } else {
    if (!midia.video_id || !midia.miniatura) throw new ErroSubida("O vídeo ainda não está pronto na Meta.", true);
    historia.video_data = semVazios({
      video_id: midia.video_id,
      image_url: midia.miniatura,
      message: texto,
      title: titulo,
      link_description: descricao,
      call_to_action: cta,
    } as DadosDeVideo);
  }

  return semVazios({
    name: peca.nome_final,
    object_story_spec: historia,
    url_tags: limpo(ref.url_tags) ?? UTM_PADRAO,
    degrees_of_freedom_spec: ajustesDoCriativo(ref.ajustes),
  });
}

/** Ajustes de Advantage+ que a Meta citou no erro (alguns que ela devolve na leitura não aceita na criação). */
export function ajustesCitados(erro: ErroDaMeta | undefined, criativo: Record<string, unknown>): string[] {
  const dof = criativo.degrees_of_freedom_spec as { creative_features_spec?: Record<string, unknown> } | undefined;
  const nomes = Object.keys(dof?.creative_features_spec ?? {});
  const texto = `${erro?.message ?? ""} ${erro?.error_user_title ?? ""} ${erro?.error_user_msg ?? ""}`;
  return nomes.filter((n) => new RegExp(`(^|[^a-z0-9_])${n}([^a-z0-9_]|$)`, "i").test(texto));
}

// ---------------------------------------------------------------------------------------------
// A conferência do anúncio criado (o MD: "{success:true} não prova nada")
// ---------------------------------------------------------------------------------------------

export interface AnuncioLido {
  id?: string;
  name?: string;
  status?: string;
  creative?: { object_story_spec?: HistoriaDoAnuncio; url_tags?: string };
}

/**
 * O que não bate entre o anúncio lido de volta e o criativo enviado. Vazio = conferido. Confere nome,
 * mídia (hash da imagem / id do vídeo), texto principal não vazio, título e botão quando foram enviados,
 * destino (link ou formulário) e UTMs.
 */
export function problemasDoAnuncio(lido: AnuncioLido, nome: string, criativo: Record<string, unknown>): string[] {
  const enviado = (criativo.object_story_spec ?? {}) as HistoriaDoAnuncio;
  const h = lido.creative?.object_story_spec ?? {};
  const e = enviado.link_data ?? enviado.video_data ?? {};
  const l = h.link_data ?? h.video_data ?? {};
  const out: string[] = [];
  if (lido.name !== nome) out.push(`o nome (${lido.name ?? "vazio"})`);
  if (enviado.link_data && h.link_data?.image_hash !== enviado.link_data.image_hash) out.push("a imagem");
  if (enviado.video_data && String(h.video_data?.video_id ?? "") !== String(enviado.video_data.video_id ?? "")) out.push("o vídeo");
  if (!limpo(l.message as string | undefined)) out.push("o texto principal (veio vazio)");
  const tituloEnviado = (e as DadosDeLink).name ?? (e as DadosDeVideo).title;
  const tituloLido = (l as DadosDeLink).name ?? (l as DadosDeVideo).title;
  if (tituloEnviado && !limpo(tituloLido as string | undefined)) out.push("o título (veio vazio)");
  const ctaEnviado = e.call_to_action as ChamadaMeta | undefined;
  const ctaLido = l.call_to_action as ChamadaMeta | undefined;
  if (ctaEnviado?.type && ctaLido?.type !== ctaEnviado.type) out.push("o botão");
  const destinoEnviado = ctaEnviado?.value?.lead_gen_form_id ?? (e as DadosDeLink).link ?? ctaEnviado?.value?.link;
  const destinoLido = ctaLido?.value?.lead_gen_form_id ?? (l as DadosDeLink).link ?? ctaLido?.value?.link;
  if (destinoEnviado && !destinoLido) out.push("o destino (link ou formulário)");
  if (criativo.url_tags && lido.creative?.url_tags !== criativo.url_tags) out.push("os UTMs");
  return out;
}

/** "O conjunto 00_QUENTE GERAL já tem 50 anúncios…" (o teto da Meta; anúncio pausado também conta). */
/**
 * Campanha com verba na campanha e lance de menor custo: a Meta exige a MESMA otimização em todos os
 * conjuntos (subcódigo 1885760). No site o lead e o lead qualificado são os dois OFFSITE_CONVERSIONS e
 * convivem; no formulário são QUALITY_LEAD e LEAD_GENERATION e não. Pego no teste real de 11/12/2026, na
 * FORM_LEAD_POS-NUTRICAO-COMERCIAL_infinita.
 */
export const OTIMIZACAO_MISTURADA = 1885760;
export function textoOtimizacaoMisturada(): string {
  return "Nesta campanha a verba é da campanha, e a Meta exige a mesma otimização em todos os conjuntos: os que já estão nela otimizam por lead qualificado. "
    + "Para subir por Lead, troque a campanha para Nova na pasta (Ajustar), ou escolha um conjunto de onde copiar que já otimize por lead.";
}

export function textoConjuntoCheio(ocupados: number): string {
  return `O conjunto já tem ${ocupados} anúncios, o máximo da Meta é ${MAXIMO_POR_CONJUNTO} (pausado também conta, e nenhum anúncio é apagado para abrir vaga). `
    + "Mande esta peça para outro conjunto da campanha na pasta (Ajustar › Peças por conjunto), ou abra o próximo conjunto no Gerenciador (00_, 01_, 02_…), e suba de novo.";
}

const EM_USO = ["ACTIVE", "PAUSED", "PENDING_REVIEW", "DISAPPROVED", "PREAPPROVED", "PENDING_BILLING_INFO", "CAMPAIGN_PAUSED", "ADSET_PAUSED", "IN_PROCESS", "WITH_ISSUES"];

async function ocupacaoDo(deps: Dependencias, r: Rodada, token: string, conta: string, conjunto: string): Promise<number> {
  const ja = r.ocupacao.get(conjunto);
  if (ja !== undefined) return ja;
  const j = await chamarMeta<{ data?: unknown[]; summary?: { total_count?: number } }>(
    deps, token, "GET", `${conjunto}/ads`, { fields: "id", limit: 1, summary: true, effective_status: EM_USO }, conta,
  );
  const n = Number(j.summary?.total_count ?? j.data?.length ?? 0);
  r.ocupacao.set(conjunto, n);
  return n;
}

// ---------------------------------------------------------------------------------------------
// A subida de uma peça
// ---------------------------------------------------------------------------------------------

interface Rodada {
  tokens: Map<string, string | null>;
  campanhas: Map<string, string>;
  conjuntos: Map<string, string>;
  anunciosDoConjunto: Map<string, AnuncioDaMeta[]>;
  /** Quantos anúncios cada conjunto tem (o teto da Meta é 50), contado uma vez por rodada. */
  ocupacao: Map<string, number>;
}

const novaRodada = (): Rodada => ({
  tokens: new Map(), campanhas: new Map(), conjuntos: new Map(), anunciosDoConjunto: new Map(), ocupacao: new Map(),
});

const CAMPOS_REFERENCIA =
  "id,name,effective_status,creative{id,object_story_spec,url_tags,degrees_of_freedom_spec,asset_feed_spec{bodies,titles,descriptions}}";

async function anunciosDe(deps: Dependencias, r: Rodada, token: string, conta: string, origem: string): Promise<AnuncioDaMeta[]> {
  const ja = r.anunciosDoConjunto.get(origem);
  if (ja) return ja;
  const j = await chamarMeta<{ data?: AnuncioDaMeta[] }>(deps, token, "GET", `${origem}/ads`, { fields: CAMPOS_REFERENCIA, limit: 25 }, conta);
  const lista = j.data ?? [];
  r.anunciosDoConjunto.set(origem, lista);
  return lista;
}

async function referenciaDaPeca(deps: Dependencias, r: Rodada, token: string, conta: string, peca: PecaNaFila, alvo: string): Promise<Referencia> {
  const p = peca.pedido;
  // A peça mandada para outro conjunto (que já existe) copia de um anúncio DELE.
  const conjuntoDeReferencia = limpo(peca.conjunto_destino_id) ? alvo : p.conjunto_modo === "novo" ? (p.meta_adset_modelo_id ?? alvo) : alvo;
  let ref = escolherReferencia(await anunciosDe(deps, r, token, conta, conjuntoDeReferencia), peca.tipo);
  // sem anúncio que sirva no conjunto: um da campanha (na campanha nova, da campanha modelo, que tem os anúncios)
  const campanhaDeReferencia = limpo(p.campanha_modo === "nova" ? p.meta_campanha_modelo_id : p.meta_campaign_id);
  if (!ref && campanhaDeReferencia) ref = escolherReferencia(await anunciosDe(deps, r, token, conta, campanhaDeReferencia), peca.tipo);
  if (!ref) {
    throw new ErroSubida(
      "O conjunto não tem um anúncio de imagem ou de vídeo para servir de modelo (página, Instagram, link e botão vêm dele). Suba um anúncio à mão nele e tente de novo.",
      false,
    );
  }
  return ref;
}

/** Acha pelo nome exato numa lista da Meta (campanhas da conta, conjuntos da campanha, anúncios do conjunto). */
async function acharPorNome(deps: Dependencias, token: string, conta: string, caminho: string, nome: string, ignorar?: Set<string>): Promise<string | null> {
  const j = await chamarMeta<{ data?: { id: string; name?: string }[] }>(
    deps, token, "GET", caminho,
    { fields: "id,name", filtering: [{ field: "name", operator: "EQUAL", value: nome }], limit: 10 },
    conta,
  );
  return (j.data ?? []).find((o) => o.name === nome && !ignorar?.has(o.id))?.id ?? null;
}

/**
 * A verba por dia do pedido em centavos (a Meta conta na menor unidade da moeda). null = sem verba.
 * Verba da aula (17/12/2026): a partir da 0h (Brasília) do 1º dos últimos 7 dias, a da última semana.
 */
export function verbaEmCentavos(p: PedidoDaPeca, agora: number): number | null {
  const final = Number(p.verba_ultima_semana_dia);
  const virada = p.data_parada ? meiaNoiteEmBrasilia(p.data_parada, -6) : null;
  if (p.verba_ultima_semana_dia != null && Number.isFinite(final) && final > 0 && virada !== null && agora >= virada) {
    return Math.round(final * 100);
  }
  const verba = Number(p.orcamento_diario);
  return Number.isFinite(verba) && verba > 0 ? Math.round(verba * 100) : null;
}

/**
 * A campanha nova: cópia da campanha modelo SEM os conjuntos e os anúncios dela (objetivo, categoria
 * especial, lance e o jeito da verba vêm do modelo), com o nome do pedido e, se a verba é da campanha,
 * a verba por dia do pedido.
 */
async function criarCampanha(deps: Dependencias, token: string, conta: string, p: PedidoDaPeca, agora: number): Promise<string> {
  const modelo = limpo(p.meta_campanha_modelo_id);
  const nome = limpo(p.campanha_nome);
  if (!modelo) throw new ErroSubida("Escolha no pedido de qual campanha copiar a campanha nova.", false);
  if (!nome) throw new ErroSubida("O pedido está sem o nome da campanha nova.", false);

  const m = await chamarMeta<{ id: string; daily_budget?: string; lifetime_budget?: string }>(
    deps, token, "GET", modelo, { fields: "id,daily_budget,lifetime_budget" }, conta,
  );
  if (Number(m.lifetime_budget) > 0) {
    throw new ErroSubida("A campanha modelo usa verba total, e o pedido é de verba por dia. Escolha no pedido uma campanha com verba por dia.", false);
  }
  // Uma rodada anterior criou e caiu antes de gravar? Usa a que já está lá.
  const ja = await acharPorNome(deps, token, conta, `act_${conta}/campaigns`, nome, descartadosDe(p));
  if (ja) return ja;
  const copia = await chamarMeta<{ copied_campaign_id?: string }>(
    deps, token, "POST", `${modelo}/copies`, { deep_copy: false, status_option: "ACTIVE" }, conta,
  );
  const id = copia.copied_campaign_id;
  if (!id) throw new ErroSubida("A Meta copiou a campanha mas não devolveu o código dela. Confira no Gerenciador antes de tentar de novo.", false);
  const ajuste: Params = { name: nome };
  // Verba na campanha só quando o modelo tem verba na campanha (sem ela, a verba vai no conjunto).
  const centavos = verbaEmCentavos(p, agora);
  if (Number(m.daily_budget) > 0 && centavos) ajuste.daily_budget = centavos;
  await chamarMeta(deps, token, "POST", id, ajuste, conta);
  return id;
}

/** A campanha nova do pedido: a já criada (nesta rodada ou gravada) ou uma cópia nova do modelo. */
async function campanhaNova(deps: Dependencias, r: Rodada, token: string, conta: string, peca: PecaNaFila, agora: number): Promise<string> {
  const p = peca.pedido;
  const conhecida = r.campanhas.get(peca.pedido_id) ?? limpo(p.meta_campanha_criada_id);
  if (conhecida) return conhecida;
  const id = await criarCampanha(deps, token, conta, p, agora);
  await deps.gravarPedido(peca.pedido_id, { meta_campanha_criada_id: id });
  r.campanhas.set(peca.pedido_id, id);
  await deps.registrarAcao({
    ad_account_id: conta, nivel: "campanha", objeto_id: id, acao: "criar",
    objeto_nome: p.campanha_nome ?? null, status_depois: "ACTIVE", feito_por: p.subida_pedida_por ?? null,
  });
  await deps.registrarEvento(peca.pedido_id, peca.task_id, "campanha_criada", { campaign_id: id, nome: p.campanha_nome, modelo: p.meta_campanha_modelo_id });
  return id;
}

export type JeitoDoConjunto = "copia" | "do_zero";

/**
 * O conjunto novo. `destino` = a campanha nova (senão fica na campanha do modelo).
 *   - otimização do pedido igual à do modelo (ou pedido antigo, sem otimização): CÓPIA do modelo, que leva
 *     público, otimização e posicionamentos;
 *   - pedido de LEAD com modelo de lead qualificado: conjunto criado DO ZERO com o público e os
 *     posicionamentos do modelo e a otimização de lead (`conjuntoDeLead`);
 *   - pedido de LEAD QUALIFICADO com modelo de lead: para, com a explicação (a Meta não deixa o sistema
 *     escrever o evento do CRM no conjunto, erro 2490291; o caminho é copiar um que já tem);
 *   - modelo de LEAD sem a escolha do público Advantage (conjunto antigo): DO ZERO também, porque a cópia
 *     é recusada ("A sinalização de público Advantage é obrigatória", pasta Genéricos da Escola, 12/12/2026).
 * Campanha infinita: o conjunto nasce sem data de fim.
 */
async function criarConjunto(
  deps: Dependencias, token: string, conta: string, p: PedidoDaPeca, agora: number, destino?: string,
): Promise<{ id: string; jeito: JeitoDoConjunto }> {
  const modelo = limpo(p.meta_adset_modelo_id);
  const nome = limpo(p.conjunto_nome);
  if (!modelo) throw new ErroSubida("Escolha no pedido o conjunto de onde copiar o público.", false);
  if (!nome) throw new ErroSubida("O pedido está sem o nome do conjunto novo.", false);

  const m = await chamarMeta<ConjuntoDaMeta>(
    deps, token, "GET", modelo,
    { fields: "id,campaign_id,campaign{name},daily_budget,lifetime_budget,optimization_goal,billing_event,destination_type,promoted_object,targeting" },
    conta,
  );
  // Na campanha nova o conjunto tem de ser da campanha modelo: a cópia segue as regras de verba e de
  // objetivo da campanha onde entra, e só a campanha modelo garante que são as mesmas do conjunto.
  const campanhaModelo = limpo(p.meta_campanha_modelo_id);
  if (destino && campanhaModelo && m.campaign_id && m.campaign_id !== campanhaModelo) {
    throw new ErroSubida("O conjunto de onde copiar o público precisa ser da campanha modelo. Troque no pedido (ele volta para a aprovação).", false);
  }
  const campanha = destino ?? m.campaign_id ?? p.meta_campaign_id;
  if (!campanha) throw new ErroSubida("Não achei a campanha do conjunto de onde copiar.", false);
  const agenda = agendaDoConjunto(p, agora, ehInfinita(destino ? p.campanha_nome : m.campaign?.name));
  // Uma rodada anterior criou e caiu antes de gravar? Usa o que já está lá.
  const ja = await acharPorNome(deps, token, conta, `${campanha}/adsets`, nome, descartadosDe(p));
  if (ja) return { id: ja, jeito: "copia" };

  const centavos = verbaEmCentavos(p, agora);
  // Verba no conjunto só quando o modelo tem verba no conjunto (com verba na campanha, quem manda é ela).
  const verbaNoConjunto = Number(m.daily_budget) > 0;
  const doModelo = otimizacaoDoConjunto(m);
  const pedida = p.otimizacao ?? null;

  // Conjunto antigo sem a escolha do público Advantage: a Meta passou a exigir essa escolha em todo conjunto
  // novo e a cópia não deixa informar, então o de lead nasce do zero (com ela desligada, régua do MD).
  const leadAntigo = pedida !== "reuniao" && doModelo === "lead" && !temEscolhaDoAdvantage(m);
  if ((pedida === "lead" && doModelo !== "lead") || leadAntigo) {
    const verba = verbaNoConjunto ? (centavos ?? Number(m.daily_budget)) : null;
    let c: { id?: string };
    try {
      c = await chamarMeta<{ id?: string }>(
        deps, token, "POST", `act_${conta}/adsets`, conjuntoDeLead(m, nome, campanha, agenda, verba), conta,
      );
    } catch (e) {
      if (e instanceof ErroSubida && e.meta?.error_subcode === OTIMIZACAO_MISTURADA) {
        throw new ErroSubida(textoOtimizacaoMisturada(), false, e.meta);
      }
      throw e;
    }
    if (!c.id) throw new ErroSubida("A Meta criou o conjunto mas não devolveu o código dele. Confira no Gerenciador antes de tentar de novo.", false);
    return { id: c.id, jeito: "do_zero" };
  }
  if (pedida === "reuniao" && doModelo !== "reuniao") {
    throw new ErroSubida(
      "Para lead qualificado, o conjunto de onde copiar precisa ser um que já otimiza por reunião agendada (a Meta não deixa o sistema criar essa otimização). Troque o conjunto de onde copiar na pasta (Ajustar).",
      false,
    );
  }

  const copia = await chamarMeta<{ copied_adset_id?: string }>(
    deps, token, "POST", `${modelo}/copies`,
    { deep_copy: false, status_option: "ACTIVE", ...agenda, ...(destino ? { campaign_id: destino } : {}) },
    conta,
  );
  const id = copia.copied_adset_id;
  if (!id) throw new ErroSubida("A Meta copiou o conjunto mas não devolveu o código dele. Confira no Gerenciador antes de tentar de novo.", false);
  const ajuste: Params = { name: nome };
  if (verbaNoConjunto && centavos) ajuste.daily_budget = centavos;
  await chamarMeta(deps, token, "POST", id, ajuste, conta);
  return { id, jeito: "copia" };
}

/**
 * O conjunto onde a peça entra. null = outra rodada está criando o conjunto novo agora: espere.
 * Peça com conjunto próprio (o pedido dividido entre conjuntos, 12/12/2026) vai direto para ele: o banco
 * (`trafego_dividir_pecas`) já conferiu que é da campanha do pedido.
 */
async function conjuntoAlvo(deps: Dependencias, r: Rodada, token: string, conta: string, peca: PecaNaFila, agora: number): Promise<string | null> {
  const proprio = limpo(peca.conjunto_destino_id);
  if (proprio) return proprio;
  const p = peca.pedido;
  if (p.conjunto_modo !== "novo") {
    const id = limpo(p.meta_adset_id);
    if (!id) throw new ErroSubida("O pedido está sem conjunto.", false);
    return id;
  }
  const conhecido = r.conjuntos.get(peca.pedido_id) ?? limpo(p.meta_adset_criado_id);
  if (conhecido) return conhecido;
  if (!(await deps.pegarConjunto(peca.pedido_id))) return null;
  try {
    // Campanha nova: criada debaixo da mesma trava do conjunto, antes dele.
    const destino = p.campanha_modo === "nova" ? await campanhaNova(deps, r, token, conta, peca, agora) : undefined;
    const { id, jeito } = await criarConjunto(deps, token, conta, p, agora, destino);
    await deps.gravarPedido(peca.pedido_id, { meta_adset_criado_id: id, conjunto_criando_em: null });
    r.conjuntos.set(peca.pedido_id, id);
    await deps.registrarAcao({
      ad_account_id: conta, nivel: "conjunto", objeto_id: id, acao: "criar",
      objeto_nome: p.conjunto_nome, status_depois: "ACTIVE", feito_por: p.subida_pedida_por ?? null,
    });
    // O público salvo não vem pela API (nem se lê nem se grava: #100/#10): a pasta avisa o gestor para
    // vincular no Gerenciador (Editar › Público › Usar um público salvo › Publicar).
    await deps.registrarEvento(peca.pedido_id, peca.task_id, "conjunto_criado", {
      adset_id: id, nome: p.conjunto_nome, modelo: p.meta_adset_modelo_id, otimizacao: p.otimizacao ?? null, jeito,
    });
    return id;
  } catch (e) {
    await deps.gravarPedido(peca.pedido_id, { conjunto_criando_em: null }).catch(() => {});
    throw e;
  }
}

async function enviarImagem(deps: Dependencias, token: string, conta: string, peca: PecaNaFila): Promise<string> {
  const m = await deps.midiaDaPeca(peca);
  const form = new FormData();
  form.append("filename", new Blob([new Uint8Array(m.bytes)], { type: m.mime || "application/octet-stream" }), m.nome);
  const j = await chamarMeta<{ images?: Record<string, { hash?: string }> }>(deps, token, "POST", `act_${conta}/adimages`, form, conta);
  const hash = Object.values(j.images ?? {})[0]?.hash;
  if (!hash) throw new ErroSubida("A Meta recebeu a imagem mas não devolveu o código dela.", true);
  return hash;
}

/** A miniatura que a Meta escolheu para o vídeo (o criativo de vídeo exige uma). */
async function miniaturaDoVideo(deps: Dependencias, token: string, conta: string, videoId: string): Promise<string | null> {
  const j = await chamarMeta<{ data?: { uri?: string; is_preferred?: boolean }[] }>(
    deps, token, "GET", `${videoId}/thumbnails`, { fields: "uri,is_preferred" }, conta,
  );
  const lista = j.data ?? [];
  return (lista.find((t) => t.is_preferred) ?? lista[0])?.uri ?? null;
}

export type ResultadoDaPeca =
  | { status: "criado"; ad_id: string; status_meta: StatusInicial }
  | { status: "video_processando" }
  | { status: "esperando_conjunto" }
  | { status: "tentar_de_novo"; erro: string; pausaDaMeta: boolean }
  | { status: "erro"; erro: string };

async function tokenDa(deps: Dependencias, r: Rodada, conta: string): Promise<string | null> {
  if (!r.tokens.has(conta)) r.tokens.set(conta, await deps.tokenDaConta(conta));
  return r.tokens.get(conta) ?? null;
}

export async function subirPeca(deps: Dependencias, r: Rodada, peca: PecaNaFila): Promise<ResultadoDaPeca> {
  const agora = deps.agora?.() ?? Date.now();
  const conta = contaSemPrefixo(peca.pedido.ad_account_id ?? "");
  const id = peca.criativo_id;
  try {
    if (!conta) throw new ErroSubida("O pedido está sem conta de anúncio.", false);
    const token = await tokenDa(deps, r, conta);
    if (!token) throw new ErroSubida(`A conta ${conta} não está ligada ao sistema (sem token ativo).`, false);

    const alvo = await conjuntoAlvo(deps, r, token, conta, peca, agora);
    if (!alvo) return { status: "esperando_conjunto" };

    // Mídia
    let hash = peca.meta_image_hash;
    let videoId = peca.meta_video_id;
    let miniatura: string | undefined;
    if (peca.tipo === "imagem") {
      if (!hash) {
        hash = await enviarImagem(deps, token, conta, peca);
        await deps.gravarPeca(id, { meta_image_hash: hash });
      }
    } else if (!peca.meta_creative_id) {
      if (!videoId) {
        const url = await deps.urlDoVideo(peca);
        const v = await chamarMeta<{ id?: string }>(deps, token, "POST", `act_${conta}/advideos`, { file_url: url, name: peca.nome_final }, conta);
        if (!v.id) throw new ErroSubida("A Meta recebeu o vídeo mas não devolveu o código dele.", true);
        videoId = v.id;
        await deps.gravarPeca(id, { meta_video_id: videoId, subida_status: "video_processando", subida_tentativas: 0, subida_erro: null });
        peca = { ...peca, subida_status: "video_processando", tentativas: 0 };
      }
      const st = await chamarMeta<{ status?: { video_status?: string } }>(deps, token, "GET", videoId, { fields: "status" }, conta);
      const vs = st.status?.video_status;
      if (vs === "error") {
        throw new ErroSubida("A Meta não conseguiu processar o vídeo. Confira o arquivo (MP4 ou MOV) e tente de novo.", false);
      }
      if (vs !== "ready") {
        const conferencias = (peca.tentativas ?? 0) + 1;
        if (conferencias >= MAX_CONFERENCIAS_VIDEO) {
          throw new ErroSubida("O vídeo ficou mais de 2 horas processando na Meta. Confira no Gerenciador e tente de novo.", false);
        }
        // Segue travada: a próxima conferência é depois que a trava vence (4 min).
        await deps.gravarPeca(id, { subida_status: "video_processando", subida_tentativas: conferencias });
        return { status: "video_processando" };
      }
      miniatura = (await miniaturaDoVideo(deps, token, conta, videoId)) ?? undefined;
      if (!miniatura) throw new ErroSubida("O vídeo está pronto, mas a Meta ainda não gerou a miniatura dele.", true);
    } else if (videoId) {
      // criativo já criado numa tentativa anterior: a miniatura só serve para montar o que é conferido
      miniatura = (await miniaturaDoVideo(deps, token, conta, videoId)) ?? "-";
    }

    // Criativo (montado mesmo quando já existe: é com ele que o anúncio é conferido)
    const ref = await referenciaDaPeca(deps, r, token, conta, peca, alvo);
    const criativo = montarCriativo(ref, peca, { image_hash: hash ?? undefined, video_id: videoId ?? undefined, miniatura });
    let criativoId = peca.meta_creative_id;
    if (!criativoId) {
      for (let volta = 0; ; volta++) {
        try {
          const c = await chamarMeta<{ id?: string }>(deps, token, "POST", `act_${conta}/adcreatives`, criativo, conta);
          if (!c.id) throw new ErroSubida("A Meta não devolveu o código do criativo.", true);
          criativoId = c.id;
          break;
        } catch (e) {
          // Ajuste de Advantage+ que a Meta devolve na leitura mas recusa na criação: tira só ele.
          const citados = e instanceof ErroSubida && !e.transitorio && volta < 4 ? ajustesCitados(e.meta, criativo) : [];
          if (!citados.length) throw e;
          const spec = (criativo.degrees_of_freedom_spec as { creative_features_spec: Record<string, unknown> }).creative_features_spec;
          for (const n of citados) delete spec[n];
        }
      }
      await deps.gravarPeca(id, { meta_creative_id: criativoId, subida_status: "na_fila" });
    }

    // Anúncio (procurado pelo nome antes: nunca dois com o mesmo nome no conjunto). Nasce SEMPRE pausado.
    const statusInicial = await deps.statusInicial(id);
    let adId = await acharPorNome(deps, token, conta, `${alvo}/ads`, peca.nome_final, descartadosDe(peca.pedido));
    let criouAgora = false;
    if (!adId) {
      const ocupados = await ocupacaoDo(deps, r, token, conta, alvo);
      if (ocupados >= MAXIMO_POR_CONJUNTO) throw new ErroSubida(textoConjuntoCheio(ocupados), false);
      let a: { id?: string };
      try {
        a = await chamarMeta<{ id?: string }>(
          deps, token, "POST", `act_${conta}/ads`,
          { name: peca.nome_final, adset_id: alvo, creative: { creative_id: criativoId }, status: "PAUSED" },
          conta,
        );
      } catch (e) {
        if (e instanceof ErroSubida && e.meta?.error_subcode === 2490588) throw new ErroSubida(textoConjuntoCheio(MAXIMO_POR_CONJUNTO), false, e.meta);
        throw e;
      }
      if (!a.id) throw new ErroSubida("A Meta não devolveu o código do anúncio. Confira no Gerenciador antes de tentar de novo.", false);
      adId = a.id;
      criouAgora = true;
      r.ocupacao.set(alvo, ocupados + 1);
    }
    const agoraIso = () => new Date(deps.agora?.() ?? Date.now()).toISOString();
    if (criouAgora) {
      await deps.gravarPeca(id, { meta_ad_id: adId, meta_adset_id: alvo });
      await deps.registrarAcao({
        ad_account_id: conta, nivel: "anuncio", objeto_id: adId, acao: "criar",
        objeto_nome: peca.nome_final, status_depois: "PAUSED", feito_por: peca.pedido.subida_pedida_por ?? null,
      });
    }

    // Conferência: lido de volta da Meta. Não bateu = fica PAUSADO, e a agenda não liga.
    const lido = await chamarMeta<AnuncioLido>(
      deps, token, "GET", adId, { fields: "id,name,status,creative{object_story_spec,url_tags}" }, conta,
    );
    const problemas = problemasDoAnuncio(lido, peca.nome_final, criativo);
    if (problemas.length) {
      const erro = `O anúncio foi criado PAUSADO e não vai ligar: a conferência na Meta não bateu ${problemas.join(", ")}. Corrija no Gerenciador.`;
      await deps.gravarPeca(id, {
        subida_status: "criado", meta_ad_id: adId, meta_adset_id: alvo, subido_em: agoraIso(), subida_erro: erro,
        subida_lock_em: null, agenda_ligado_em: agoraIso(),
      });
      await deps.registrarEvento(peca.pedido_id, peca.task_id, "subida_erro", { criativo_id: id, nome: peca.nome_final, erro }).catch(() => {});
      return { status: "erro", erro };
    }

    // Conferido: liga agora se o pedido já começou (senão a agenda liga no dia).
    let statusFinal: StatusInicial = "PAUSED";
    if (statusInicial === "ACTIVE") {
      if (lido.status !== "ACTIVE") {
        await chamarMeta(deps, token, "POST", adId, { status: "ACTIVE" }, conta);
        const depois = await chamarMeta<AnuncioLido>(deps, token, "GET", adId, { fields: "status" }, conta);
        if (depois.status !== "ACTIVE") throw new ErroSubida("A Meta aceitou ligar o anúncio, mas ele continua pausado. Tentando de novo.", true);
        await deps.registrarAcao({
          ad_account_id: conta, nivel: "anuncio", objeto_id: adId, acao: "ativar",
          objeto_nome: peca.nome_final, status_depois: "ACTIVE", feito_por: peca.pedido.subida_pedida_por ?? null,
        });
      }
      statusFinal = "ACTIVE";
    }
    await deps.gravarPeca(id, {
      subida_status: "criado",
      meta_ad_id: adId,
      meta_adset_id: alvo,
      subido_em: agoraIso(),
      subida_erro: null,
      subida_lock_em: null,
      // ligado na subida = a agenda não precisa ligar
      ...(statusFinal === "ACTIVE" ? { agenda_ligado_em: agoraIso() } : {}),
    });
    return { status: "criado", ad_id: adId, status_meta: statusFinal };
  } catch (e) {
    const erro = e instanceof ErroSubida ? e : new ErroSubida(e instanceof Error ? e.message : String(e), true);
    const tentativas = (peca.tentativas ?? 0) + 1;
    const limite = peca.subida_status === "video_processando" ? MAX_CONFERENCIAS_VIDEO : MAX_TENTATIVAS;
    if (erro.transitorio && tentativas < limite) {
      // Segue travada (a trava de 4 min é o intervalo até a próxima tentativa).
      await deps.gravarPeca(id, { subida_tentativas: tentativas, subida_erro: erro.message });
      return { status: "tentar_de_novo", erro: erro.message, pausaDaMeta: erro.pausaDaMeta };
    }
    await deps.gravarPeca(id, { subida_status: "erro", subida_erro: erro.message, subida_tentativas: tentativas, subida_lock_em: null });
    await deps.registrarEvento(peca.pedido_id, peca.task_id, "subida_erro", { criativo_id: id, nome: peca.nome_final, erro: erro.message }).catch(() => {});
    return { status: "erro", erro: erro.message };
  }
}

// ---------------------------------------------------------------------------------------------
// A agenda: liga no dia e pausa no fim do dia da parada
// ---------------------------------------------------------------------------------------------

export interface ResumoDaRodada {
  agenda: { ligados: number; pausados: number; erros: number };
  /** Verba da aula: trocas da verba da última semana feitas nesta rodada. */
  verba: { trocadas: number; erros: number };
  pecas: { criados: number; processando: number; esperando: number; tentar_de_novo: number; erros: number };
  erros: string[];
  parouPorLimite: boolean;
}

export async function cumprirAgenda(deps: Dependencias, r: Rodada, resumo: ResumoDaRodada): Promise<void> {
  const devidas = await deps.agendaDevida();
  for (const a of devidas) {
    const conta = contaSemPrefixo(a.ad_account_id ?? "");
    const ligar = a.acao === "ligar";
    const campoFeito = ligar ? "agenda_ligado_em" : "agenda_pausado_em";
    const status = ligar ? "ACTIVE" : "PAUSED";
    const registro: RegistroDeAcao = { ad_account_id: conta, nivel: "anuncio", objeto_id: a.meta_ad_id, acao: ligar ? "ativar" : "pausar", objeto_nome: a.nome };
    try {
      const token = await tokenDa(deps, r, conta);
      if (!token) throw new ErroSubida(`A conta ${conta} não está ligada ao sistema (sem token ativo).`, false);
      await chamarMeta(deps, token, "POST", a.meta_ad_id, { status }, conta);
      await deps.gravarPeca(a.criativo_id, { [campoFeito]: new Date(deps.agora?.() ?? Date.now()).toISOString() });
      await deps.registrarAcao({ ...registro, status_depois: status });
      if (ligar) resumo.agenda.ligados++; else resumo.agenda.pausados++;
    } catch (e) {
      const erro = e instanceof ErroSubida ? e : new ErroSubida(e instanceof Error ? e.message : String(e), true);
      resumo.agenda.erros++;
      resumo.erros.push(`${a.nome ?? a.meta_ad_id}: ${erro.message}`);
      await deps.registrarAcao({ ...registro, erro: erro.message }).catch(() => {});
      if (erro.pausaDaMeta) { resumo.parouPorLimite = true; return; }
      // Erro de verdade (anúncio apagado, sem permissão): o passo é dado por encerrado e o motivo fica
      // na peça. Sem isso, o cron tentaria a cada 2 minutos para sempre.
      if (!erro.transitorio) {
        await deps.gravarPeca(a.criativo_id, {
          [campoFeito]: new Date(deps.agora?.() ?? Date.now()).toISOString(),
          subida_erro: `A agenda não conseguiu ${ligar ? "ligar" : "pausar"} o anúncio: ${erro.message}`,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Verba da aula (17/12/2026): a troca da verba na última semana
// ---------------------------------------------------------------------------------------------

/**
 * À 0h (Brasília) do 1º dos últimos 7 dias, a verba por dia da campanha que o sistema criou (verba na
 * campanha) ou do conjunto que ele criou (verba no conjunto) passa a ser a da última semana. Uma vez por
 * campanha/conjunto (`verba_final_objeto`): quem mexer na verba depois, no Gerenciador, não é desfeito.
 * Sem verba nem na campanha nem no conjunto criados (conjunto novo numa campanha que já existia, com a verba
 * nela), o sistema não mexe e diz por quê. Erro de verdade encerra a troca com o motivo; passageiro tenta na
 * próxima rodada.
 */
export async function cumprirVerba(deps: Dependencias, r: Rodada, resumo: ResumoDaRodada): Promise<void> {
  const devidas = await deps.verbaDevida();
  for (const v of devidas) {
    const conta = contaSemPrefixo(v.ad_account_id ?? "");
    const centavos = Math.round(Number(v.verba) * 100);
    const agoraIso = () => new Date(deps.agora?.() ?? Date.now()).toISOString();
    let alvo: { nivel: "campanha" | "conjunto"; id: string } | null = null;
    try {
      if (!conta) throw new ErroSubida("O pedido está sem conta de anúncio.", false);
      if (!(centavos > 0)) throw new ErroSubida("O pedido está sem a verba da última semana.", false);
      const token = await tokenDa(deps, r, conta);
      if (!token) throw new ErroSubida(`A conta ${conta} não está ligada ao sistema (sem token ativo).`, false);
      let antes = 0;
      for (const [nivel, id] of [["campanha", limpo(v.campanha_id)], ["conjunto", limpo(v.conjunto_id)]] as const) {
        if (!id) continue;
        const o = await chamarMeta<{ daily_budget?: string; lifetime_budget?: string }>(
          deps, token, "GET", id, { fields: "daily_budget,lifetime_budget" }, conta,
        );
        if (Number(o.daily_budget) > 0) { alvo = { nivel, id }; antes = Number(o.daily_budget); break; }
        if (Number(o.lifetime_budget) > 0) {
          alvo = { nivel, id };
          throw new ErroSubida(`${nivel === "campanha" ? "A campanha" : "O conjunto"} usa verba total, e a verba da aula é por dia. Mude a verba direto no Gerenciador.`, false);
        }
      }
      if (!alvo) {
        throw new ErroSubida("A verba não está na campanha nem no conjunto que o sistema criou (é a da campanha que já existia): mude direto no Gerenciador.", false);
      }
      if (antes !== centavos) await chamarMeta(deps, token, "POST", alvo.id, { daily_budget: centavos }, conta);
      await deps.gravarPedido(v.pedido_id, { verba_final_em: agoraIso(), verba_final_objeto: alvo.id, verba_final_erro: null });
      await deps.registrarEvento(v.pedido_id, v.task_id, "verba_ultima_semana", {
        nivel: alvo.nivel, objeto_id: alvo.id, antes: antes / 100, depois: centavos / 100, virada: v.virada,
      });
      resumo.verba.trocadas++;
    } catch (e) {
      const erro = e instanceof ErroSubida ? e : new ErroSubida(e instanceof Error ? e.message : String(e), true);
      resumo.verba.erros++;
      resumo.erros.push(`verba da última semana (${v.pedido_id}): ${erro.message}`);
      if (erro.pausaDaMeta) { resumo.parouPorLimite = true; return; }
      if (!erro.transitorio) {
        const objeto = alvo?.id ?? limpo(v.campanha_id) ?? limpo(v.conjunto_id);
        await deps.gravarPedido(v.pedido_id, { verba_final_em: agoraIso(), verba_final_objeto: objeto, verba_final_erro: erro.message });
        await deps.registrarEvento(v.pedido_id, v.task_id, "verba_ultima_semana", { erro: erro.message, objeto_id: objeto, virada: v.virada }).catch(() => {});
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// A rodada
// ---------------------------------------------------------------------------------------------

export async function rodar(deps: Dependencias, opcoes: { pedidoId?: string | null; prazoMs?: number } = {}): Promise<ResumoDaRodada> {
  const relogio = () => deps.agora?.() ?? Date.now();
  const prazo = relogio() + (opcoes.prazoMs ?? 45_000);
  const r = novaRodada();
  const resumo: ResumoDaRodada = {
    agenda: { ligados: 0, pausados: 0, erros: 0 },
    verba: { trocadas: 0, erros: 0 },
    pecas: { criados: 0, processando: 0, esperando: 0, tentar_de_novo: 0, erros: 0 },
    erros: [],
    parouPorLimite: false,
  };

  await cumprirAgenda(deps, r, resumo);
  if (!resumo.parouPorLimite) await cumprirVerba(deps, r, resumo);

  while (!resumo.parouPorLimite && relogio() < prazo - FOLGA_MS) {
    const lote = await deps.pegarFila(opcoes.pedidoId ?? null, 2);
    if (!lote.length) break;
    for (let i = 0; i < lote.length; i++) {
      const peca = lote[i];
      // Sem tempo ou com a Meta pedindo pausa: devolve à fila na hora, sem gastar tentativa.
      if (resumo.parouPorLimite || relogio() > prazo - FOLGA_MS / 2) {
        await deps.gravarPeca(peca.criativo_id, { subida_lock_em: null });
        continue;
      }
      const res = await subirPeca(deps, r, peca);
      if (res.status === "criado") resumo.pecas.criados++;
      else if (res.status === "video_processando") resumo.pecas.processando++;
      else if (res.status === "esperando_conjunto") resumo.pecas.esperando++;
      else if (res.status === "tentar_de_novo") {
        resumo.pecas.tentar_de_novo++;
        if (res.pausaDaMeta) resumo.parouPorLimite = true;
      } else {
        resumo.pecas.erros++;
        resumo.erros.push(`${peca.nome_final}: ${res.erro}`);
      }
    }
  }
  return resumo;
}
