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
//   5. o ANÚNCIO, com o nome reservado. Nasce LIGADO se o pedido já começou e PAUSADO se não: a
//      agenda (`trafego_agenda_devida`) liga no dia e pausa no fim do dia da parada.
// Cada id da Meta é gravado na peça na hora em que nasce: a tentativa seguinte continua de onde
// parou, e o anúncio é procurado pelo nome antes de ser criado (nunca dois com o mesmo nome).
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
}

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

/** Início e fim do conjunto novo (unix, em segundos): do início do pedido até o fim do dia da parada. */
export function agendaDoConjunto(p: PedidoDaPeca, agora: number): { start_time: number; end_time?: number } {
  const inicio = p.data_inicio ? meiaNoiteEmBrasilia(p.data_inicio) : null;
  const start = Math.max(agora + 60_000, inicio ?? 0);
  const fim = p.data_parada ? meiaNoiteEmBrasilia(p.data_parada, 1) : null;
  return { start_time: Math.floor(start / 1000), ...(fim && fim > start ? { end_time: Math.floor(fim / 1000) } : {}) };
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
  };
}

export interface Referencia {
  anuncio_id: string;
  nome: string | null;
  tipo: Tipo;
  historia: HistoriaDoAnuncio;
  url_tags: string | null;
  /** Os ajustes de Advantage+ do anúncio (degrees_of_freedom_spec), copiados como estão. */
  ajustes: Record<string, unknown> | null;
}

/** Só serve de referência anúncio de UMA imagem ou UM vídeo com página (carrossel e post pronto não). */
function tipoDaHistoria(h: HistoriaDoAnuncio | undefined): Tipo | null {
  if (!h?.page_id) return null;
  if (h.video_data) return "video";
  if (h.link_data && !(h.link_data.child_attachments?.length)) return "imagem";
  return null;
}

/** O melhor modelo para a peça: ligado antes de pausado, mesmo tipo (imagem/vídeo) antes de outro. */
export function escolherReferencia(anuncios: AnuncioDaMeta[], tipo: Tipo): Referencia | null {
  let melhor: { a: AnuncioDaMeta; t: Tipo; nota: number } | null = null;
  for (const a of anuncios) {
    const t = tipoDaHistoria(a.creative?.object_story_spec);
    if (!t) continue;
    const nota = (a.effective_status === "ACTIVE" ? 2 : 0) + (t === tipo ? 1 : 0);
    if (!melhor || nota > melhor.nota) melhor = { a, t, nota };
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
  };
}

const limpo = (v: string | null | undefined) => {
  const t = (v ?? "").trim();
  return t ? t : null;
};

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
  const link = usaLinkDoPedido ? limpo(p.link_destino)! : linkRef;
  const texto = limpo(p.texto_principal) ?? limpo(ld.message) ?? limpo(vd.message);
  const titulo = limpo(p.titulo) ?? limpo(ld.name) ?? limpo(vd.title);
  const descricao = limpo(p.descricao) ?? limpo(ld.description) ?? limpo(vd.link_description);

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
    url_tags: ref.url_tags,
    degrees_of_freedom_spec: ref.ajustes ? JSON.parse(JSON.stringify(ref.ajustes)) : null,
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
// A subida de uma peça
// ---------------------------------------------------------------------------------------------

interface Rodada {
  tokens: Map<string, string | null>;
  campanhas: Map<string, string>;
  conjuntos: Map<string, string>;
  anunciosDoConjunto: Map<string, AnuncioDaMeta[]>;
}

const novaRodada = (): Rodada => ({ tokens: new Map(), campanhas: new Map(), conjuntos: new Map(), anunciosDoConjunto: new Map() });

const CAMPOS_REFERENCIA = "id,name,effective_status,creative{id,object_story_spec,url_tags,degrees_of_freedom_spec}";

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
  const conjuntoDeReferencia = p.conjunto_modo === "novo" ? (p.meta_adset_modelo_id ?? alvo) : alvo;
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
async function acharPorNome(deps: Dependencias, token: string, conta: string, caminho: string, nome: string): Promise<string | null> {
  const j = await chamarMeta<{ data?: { id: string; name?: string }[] }>(
    deps, token, "GET", caminho,
    { fields: "id,name", filtering: [{ field: "name", operator: "EQUAL", value: nome }], limit: 10 },
    conta,
  );
  return (j.data ?? []).find((o) => o.name === nome)?.id ?? null;
}

/** A verba por dia do pedido em centavos (a Meta conta na menor unidade da moeda). null = sem verba. */
function verbaEmCentavos(p: PedidoDaPeca): number | null {
  const verba = Number(p.orcamento_diario);
  return Number.isFinite(verba) && verba > 0 ? Math.round(verba * 100) : null;
}

/**
 * A campanha nova: cópia da campanha modelo SEM os conjuntos e os anúncios dela (objetivo, categoria
 * especial, lance e o jeito da verba vêm do modelo), com o nome do pedido e, se a verba é da campanha,
 * a verba por dia do pedido.
 */
async function criarCampanha(deps: Dependencias, token: string, conta: string, p: PedidoDaPeca): Promise<string> {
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
  const ja = await acharPorNome(deps, token, conta, `act_${conta}/campaigns`, nome);
  if (ja) return ja;
  const copia = await chamarMeta<{ copied_campaign_id?: string }>(
    deps, token, "POST", `${modelo}/copies`, { deep_copy: false, status_option: "ACTIVE" }, conta,
  );
  const id = copia.copied_campaign_id;
  if (!id) throw new ErroSubida("A Meta copiou a campanha mas não devolveu o código dela. Confira no Gerenciador antes de tentar de novo.", false);
  const ajuste: Params = { name: nome };
  // Verba na campanha só quando o modelo tem verba na campanha (sem ela, a verba vai no conjunto).
  const centavos = verbaEmCentavos(p);
  if (Number(m.daily_budget) > 0 && centavos) ajuste.daily_budget = centavos;
  await chamarMeta(deps, token, "POST", id, ajuste, conta);
  return id;
}

/** A campanha nova do pedido: a já criada (nesta rodada ou gravada) ou uma cópia nova do modelo. */
async function campanhaNova(deps: Dependencias, r: Rodada, token: string, conta: string, peca: PecaNaFila): Promise<string> {
  const p = peca.pedido;
  const conhecida = r.campanhas.get(peca.pedido_id) ?? limpo(p.meta_campanha_criada_id);
  if (conhecida) return conhecida;
  const id = await criarCampanha(deps, token, conta, p);
  await deps.gravarPedido(peca.pedido_id, { meta_campanha_criada_id: id });
  r.campanhas.set(peca.pedido_id, id);
  await deps.registrarAcao({
    ad_account_id: conta, nivel: "campanha", objeto_id: id, acao: "criar",
    objeto_nome: p.campanha_nome ?? null, status_depois: "ACTIVE", feito_por: p.subida_pedida_por ?? null,
  });
  await deps.registrarEvento(peca.pedido_id, peca.task_id, "campanha_criada", { campaign_id: id, nome: p.campanha_nome, modelo: p.meta_campanha_modelo_id });
  return id;
}

/** O conjunto novo: cópia do conjunto modelo. `destino` = a campanha nova (senão fica na campanha do modelo). */
async function criarConjunto(deps: Dependencias, token: string, conta: string, p: PedidoDaPeca, agora: number, destino?: string): Promise<string> {
  const modelo = limpo(p.meta_adset_modelo_id);
  const nome = limpo(p.conjunto_nome);
  if (!modelo) throw new ErroSubida("Escolha no pedido o conjunto de onde copiar o público.", false);
  if (!nome) throw new ErroSubida("O pedido está sem o nome do conjunto novo.", false);

  const m = await chamarMeta<{ id: string; campaign_id?: string; daily_budget?: string; lifetime_budget?: string }>(
    deps, token, "GET", modelo, { fields: "id,campaign_id,daily_budget,lifetime_budget" }, conta,
  );
  // Na campanha nova o conjunto tem de ser da campanha modelo: a cópia segue as regras de verba e de
  // objetivo da campanha onde entra, e só a campanha modelo garante que são as mesmas do conjunto.
  const campanhaModelo = limpo(p.meta_campanha_modelo_id);
  if (destino && campanhaModelo && m.campaign_id && m.campaign_id !== campanhaModelo) {
    throw new ErroSubida("O conjunto de onde copiar o público precisa ser da campanha modelo. Troque no pedido (ele volta para a aprovação).", false);
  }
  const campanha = destino ?? m.campaign_id ?? p.meta_campaign_id;
  // Uma rodada anterior criou e caiu antes de gravar? Usa o que já está lá.
  if (campanha) {
    const ja = await acharPorNome(deps, token, conta, `${campanha}/adsets`, nome);
    if (ja) return ja;
  }
  const copia = await chamarMeta<{ copied_adset_id?: string }>(
    deps, token, "POST", `${modelo}/copies`,
    { deep_copy: false, status_option: "ACTIVE", ...agendaDoConjunto(p, agora), ...(destino ? { campaign_id: destino } : {}) },
    conta,
  );
  const id = copia.copied_adset_id;
  if (!id) throw new ErroSubida("A Meta copiou o conjunto mas não devolveu o código dele. Confira no Gerenciador antes de tentar de novo.", false);
  const ajuste: Params = { name: nome };
  // Verba no conjunto só quando o modelo tem verba no conjunto (com verba na campanha, quem manda é ela).
  const centavos = verbaEmCentavos(p);
  if (Number(m.daily_budget) > 0 && centavos) ajuste.daily_budget = centavos;
  await chamarMeta(deps, token, "POST", id, ajuste, conta);
  return id;
}

/** O conjunto onde a peça entra. null = outra rodada está criando o conjunto novo agora: espere. */
async function conjuntoAlvo(deps: Dependencias, r: Rodada, token: string, conta: string, peca: PecaNaFila, agora: number): Promise<string | null> {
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
    const destino = p.campanha_modo === "nova" ? await campanhaNova(deps, r, token, conta, peca) : undefined;
    const id = await criarConjunto(deps, token, conta, p, agora, destino);
    await deps.gravarPedido(peca.pedido_id, { meta_adset_criado_id: id, conjunto_criando_em: null });
    r.conjuntos.set(peca.pedido_id, id);
    await deps.registrarAcao({
      ad_account_id: conta, nivel: "conjunto", objeto_id: id, acao: "criar",
      objeto_nome: p.conjunto_nome, status_depois: "ACTIVE", feito_por: p.subida_pedida_por ?? null,
    });
    await deps.registrarEvento(peca.pedido_id, peca.task_id, "conjunto_criado", { adset_id: id, nome: p.conjunto_nome, modelo: p.meta_adset_modelo_id });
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
    }

    // Criativo
    let criativoId = peca.meta_creative_id;
    if (!criativoId) {
      const ref = await referenciaDaPeca(deps, r, token, conta, peca, alvo);
      const criativo = montarCriativo(ref, peca, { image_hash: hash ?? undefined, video_id: videoId ?? undefined, miniatura });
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

    // Anúncio (procurado pelo nome antes: nunca dois com o mesmo nome no conjunto)
    const statusInicial = await deps.statusInicial(id);
    let adId = await acharPorNome(deps, token, conta, `${alvo}/ads`, peca.nome_final);
    let criouAgora = false;
    if (!adId) {
      const a = await chamarMeta<{ id?: string }>(
        deps, token, "POST", `act_${conta}/ads`,
        { name: peca.nome_final, adset_id: alvo, creative: { creative_id: criativoId }, status: statusInicial },
        conta,
      );
      if (!a.id) throw new ErroSubida("A Meta não devolveu o código do anúncio. Confira no Gerenciador antes de tentar de novo.", false);
      adId = a.id;
      criouAgora = true;
    }
    const agoraIso = new Date(deps.agora?.() ?? Date.now()).toISOString();
    await deps.gravarPeca(id, {
      subida_status: "criado",
      meta_ad_id: adId,
      meta_adset_id: alvo,
      subido_em: agoraIso,
      subida_erro: null,
      subida_lock_em: null,
      // nasceu ligado = a agenda não precisa ligar
      ...(statusInicial === "ACTIVE" ? { agenda_ligado_em: agoraIso } : {}),
    });
    if (criouAgora) {
      await deps.registrarAcao({
        ad_account_id: conta, nivel: "anuncio", objeto_id: adId, acao: "criar",
        objeto_nome: peca.nome_final, status_depois: statusInicial, feito_por: peca.pedido.subida_pedida_por ?? null,
      });
    }
    return { status: "criado", ad_id: adId, status_meta: statusInicial };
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
// A rodada
// ---------------------------------------------------------------------------------------------

export async function rodar(deps: Dependencias, opcoes: { pedidoId?: string | null; prazoMs?: number } = {}): Promise<ResumoDaRodada> {
  const relogio = () => deps.agora?.() ?? Date.now();
  const prazo = relogio() + (opcoes.prazoMs ?? 45_000);
  const r = novaRodada();
  const resumo: ResumoDaRodada = {
    agenda: { ligados: 0, pausados: 0, erros: 0 },
    pecas: { criados: 0, processando: 0, esperando: 0, tentar_de_novo: 0, erros: 0 },
    erros: [],
    parouPorLimite: false,
  };

  await cumprirAgenda(deps, r, resumo);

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
