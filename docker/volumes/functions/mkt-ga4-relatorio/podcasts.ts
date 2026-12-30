// Podcasts e patrocinadores nos sites (dashboard de Podcasts, pedido do dono, 30/12/2026): quantas vezes cada página em que o
// podcast aparece foi vista e quantos cliques cada patrocinador recebeu. Mesmo filtro de robô e de teste do painel Landing
// Pages (`semRoboNemTeste`, ga4.ts). Sem Deno.* de propósito: roda no vitest. Doc: docs/Marketing — Podcasts.md.
import { ACADEMY, ESCOLA_ANTIGA } from "../_shared/mktAnalytics.ts";
import { algum, filtroCampo, linhas, naUrl, post, type RelatorioGa4, semRoboNemTeste, todos } from "./ga4.ts";

export const PPGVET = "site.ppgvet.com.br";
export const LINKS = "links.ppgvet.com.br";
export type SiteDoPodcast = "ppgvet" | "linktree" | "escola";

/**
 * Página do podcast (o mesmo caminho na PPGVET e no Linktree), canal do YouTube (a chave do dashboard) e as pós da Escola
 * que mostram a seção de podcast com os patrocinadores dele. Dono das pós: `podcast:` em pos-registry.tsx do ppgvetacademy.
 * A seção só existe na página ABERTA da pós. Até 30/11/2026 ela era pública (/ee-<sigla>); desde 01/12 fica na área do aluno
 * (/escola/passaporte/<sigla>), que só tem a tag do Google desde 30/12 (`comGa4DoAluno` no ppgvetacademy). De 01 a 29/12 não há
 * medição. A pública /escola/<sigla> só tem o formulário: não conta aqui.
 */
export const PODCASTS = [
  { slug: "oaviario", canal: "UCqlrJUVWoiL3OR0aRPtVcDQ", escola: ["sa", "qsaoa", "gpera"] },
  { slug: "suinocast", canal: "UCYuW646nKFKfTI7oZ9Z3gnQ", escola: ["ps", "qsaoa", "gpera"] },
  { slug: "maisrumen", canal: "UCiVOioHPrfqKjTMOu5gMygg", escola: ["rngb", "ngb", "cmcb"] },
  { slug: "mundopet", canal: "UCvDAErl1ZtaRYnsNpnSqeIg", escola: ["suz", "cbea", "cmmv"] },
] as const;
/** O Pet Food virou Mundo Pet em 30/12/2026 (301): a visita e o clique de antes contam no mesmo podcast. */
const SLUG_ANTIGO: Record<string, string> = { petfood: "mundopet" };

/** Escola: último dia da página pública medida e o dia em que a tag entrou na pós aberta do aluno. */
export const ESCOLA_MEDIDA_ATE = "2026-11-30";
export const ESCOLA_ALUNO_DESDE = "2026-12-30";

export interface PodcastNosSites {
  canal: string;
  ppgvet: { visualizacoes: number; pessoas: number };
  linktree: { visualizacoes: number; pessoas: number };
  patrocinadores: Patrocinador[];
}
export interface Patrocinador {
  /** O endereço da marca (`chaveDoLink`): a mesma empresa em dois podcasts é uma só. */
  chave: string;
  nome: string;
}
export interface CliqueNoPatrocinador {
  chave: string;
  site: SiteDoPodcast;
  /** Podcasts em que o clique pode ter sido: um só, menos na página da Escola com dois podcasts. */
  canais: string[];
  /** Escola: a pós da página. */
  sigla?: string;
  cliques: number;
}
/** Uma pós da Escola que mostra podcast e patrocinadores: vezes que a página dela foi aberta e por quantas pessoas. */
export interface PosDaEscola { sigla: string; canais: string[]; visualizacoes: number; pessoas: number }
export interface RespostaPodcasts {
  podcasts: PodcastNosSites[];
  /** links.ppgvet.com.br/podcasts: a lista com os 4 podcasts, sem patrocinador. */
  lista_do_linktree: { visualizacoes: number; pessoas: number };
  /** Todas as pós da Escola com podcast (ver PODCASTS), também as zeradas. null = nenhum dia do período foi medido. */
  escola: PosDaEscola[] | null;
  /** O período pega dias sem medição da Escola (01 a 29/12/2026). */
  escola_incompleta: boolean;
  cliques: CliqueNoPatrocinador[];
  /** false = a página de algum podcast não respondeu e a lista de patrocinadores dele veio vazia. */
  patrocinadores_completos: boolean;
}

/** Marca que trocou de endereço na página: o clique de antes conta na mesma empresa. */
const ENDERECO_ANTIGO: Record<string, string> = { "ndsamericas.com": "rumen.it" }; // NDS Professional, 16/12/2026

/** Rede em que cada empresa é um perfil: a marca é o caminho, não o domínio. */
const REDE = /^(instagram|facebook|linkedin|youtube|tiktok)\.com$/;

/** "https://www.elanco.com/pt-br?x" → "elanco.com"; "https://www.instagram.com/risantroncos/" → "instagram.com/risantroncos". */
export function chaveDoLink(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (/(^|\.)(ppgvet|ppgeducacao)\.com\.br$/.test(host)) return null;
    return REDE.test(host) ? `${host}${u.pathname.toLowerCase().replace(/\/+$/, "")}` : ENDERECO_ANTIGO[host] ?? host;
  } catch {
    return null; // "/" (a própria PPGVET, que produz os podcasts e não é patrocinador)
  }
}

/** Os patrocinadores que a página do podcast mostra: o site é o dono da lista (podcastsPaginas.ts do paginappgvet). */
export function patrocinadoresDaPagina(html: string): Patrocinador[] {
  const out = new Map<string, string>();
  for (const [a] of html.matchAll(/<a\s[^>]*data-track-label="apoiador [^"]+"[^>]*>/g)) {
    const chave = chaveDoLink((a.match(/href="([^"]+)"/)?.[1] ?? "").replace(/&amp;/g, "&"));
    const nome = (a.match(/data-track-label="apoiador ([^"]+)"/)?.[1] ?? "").replace(/&amp;/g, "&").replace(/&#x27;/g, "'");
    if (chave && !out.has(chave)) out.set(chave, nome);
  }
  return [...out].map(([chave, nome]) => ({ chave, nome }));
}

const nas = (campo: "slug" | "escola") => [...new Set(PODCASTS.flatMap((p) => p[campo]))].join("|");
const PAGINAS = [nas("slug"), ...Object.keys(SLUG_ANTIGO)].join("|");
const ondeAparece = (fim: string) => algum(
  naUrl(PPGVET, `/(${PAGINAS})/*`),
  naUrl(LINKS, `/(${PAGINAS}|podcasts)/*`),
  // /form-<sigla> era só o formulário, sem a seção.
  naUrl(ESCOLA_ANTIGA, `/ee-(${nas("escola")})/*`),
  // Antes da tag na pós aberta, só visita perdida de quem veio de outra página: não é medição.
  ...(fim >= ESCOLA_ALUNO_DESDE ? [naUrl(ACADEMY, `/escola/passaporte/(${nas("escola")})/*`)] : []),
);

export function relatoriosDosPodcasts({ inicio, fim }: { inicio: string; fim: string }) {
  const m = (...nomes: string[]) => nomes.map((name) => ({ name }));
  const vistas = {
    dateRanges: [{ startDate: inicio, endDate: fim }],
    dimensions: m("hostName", "pagePath"),
    metrics: m("screenPageViews", "totalUsers"),
    dimensionFilter: todos(ondeAparece(fim), semRoboNemTeste),
    limit: 1000,
  };
  // `click` = clique de saída que o GA4 mede sozinho, com o endereço do destino: vale para os três sites, sem código neles.
  const cliques = {
    dateRanges: [{ startDate: inicio, endDate: fim }],
    dimensions: m("hostName", "pagePath", "linkUrl"),
    metrics: m("eventCount"),
    dimensionFilter: todos(filtroCampo("eventName", "click"), ondeAparece(fim), semRoboNemTeste),
    limit: 5000,
  };
  return [vistas, cliques];
}

const canaisDaPos = (sigla: string) => PODCASTS.filter((p) => (p.escola as readonly string[]).includes(sigla)).map((p) => p.canal);

/** Onde a linha do GA4 foi: site e podcasts daquela página. null = a lista do Linktree. */
function lugar(host: unknown, caminho: unknown): { site: SiteDoPodcast; canais: string[]; sigla?: string } | null {
  const fim = String(caminho).toLowerCase().replace(/\/+$/, "").slice(1);
  if (host === ESCOLA_ANTIGA || host === ACADEMY) { const sigla = fim.replace(/^(ee-|escola\/passaporte\/)/, ""); return { site: "escola", canais: canaisDaPos(sigla), sigla }; }
  const p = PODCASTS.find((x) => x.slug === (SLUG_ANTIGO[fim] ?? fim));
  return p ? { site: host === LINKS ? "linktree" : "ppgvet", canais: [p.canal] } : null;
}

export function montarResposta({ inicio, fim }: { inicio: string; fim: string }, relatorios: RelatorioGa4[], listas: (Patrocinador[] | null)[]): RespostaPodcasts {
  const [vistas, cliques] = relatorios;
  const zero = () => ({ visualizacoes: 0, pessoas: 0 });
  const podcasts: PodcastNosSites[] = PODCASTS.map((p, i) => ({
    canal: p.canal, ppgvet: zero(), linktree: zero(), patrocinadores: listas[i] ?? [],
  }));
  const porCanal = new Map(podcasts.map((p) => [p.canal, p]));
  const lista = zero();
  const escola = new Map<string, PosDaEscola>([...new Set(PODCASTS.flatMap((p) => p.escola as readonly string[]))]
    .map((sigla) => [sigla, { sigla, canais: canaisDaPos(sigla), visualizacoes: 0, pessoas: 0 }]));
  const somarNaEscola = (sigla: string, n: number, pessoas: number) => {
    const e = escola.get(sigla);
    if (e) { e.visualizacoes += n; e.pessoas += pessoas; }
  };
  for (const l of linhas(vistas ?? {})) {
    const onde = lugar(l.host, l.caminho);
    const n = Number(l.vistas ?? 0), pessoas = Number(l.usuarios ?? 0);
    if (!onde) { lista.visualizacoes += n; lista.pessoas += pessoas; continue; }
    if (onde.site === "escola") { somarNaEscola(onde.sigla!, n, pessoas); continue; }
    const p = porCanal.get(onde.canais[0])!;
    p[onde.site].visualizacoes += n;
    p[onde.site].pessoas += pessoas;
  }
  const soma = new Map<string, CliqueNoPatrocinador>();
  const contarClique = (onde: ReturnType<typeof lugar>, chave: string | null, n: number) => {
    // Só link de patrocinador: YouTube, Spotify e redes do próprio podcast saem aqui.
    const canais = onde?.canais.filter((c) => porCanal.get(c)!.patrocinadores.some((p) => p.chave === chave)) ?? [];
    if (!onde || !chave || !canais.length) return;
    const id = `${chave}|${onde.site}|${onde.sigla ?? ""}|${canais.join()}`;
    const s = soma.get(id) ?? { chave, site: onde.site, canais, ...(onde.sigla ? { sigla: onde.sigla } : {}), cliques: 0 };
    s.cliques += n;
    soma.set(id, s);
  };
  for (const l of linhas(cliques ?? {})) contarClique(lugar(l.host, l.caminho), chaveDoLink(String(l.linkUrl ?? "")), Number(l.eventCount ?? 0));
  return {
    podcasts,
    lista_do_linktree: lista,
    escola: inicio <= ESCOLA_MEDIDA_ATE || fim >= ESCOLA_ALUNO_DESDE ? [...escola.values()] : null,
    escola_incompleta: inicio < ESCOLA_ALUNO_DESDE && fim > ESCOLA_MEDIDA_ATE,
    cliques: [...soma.values()], patrocinadores_completos: listas.every((x) => x !== null),
  };
}

export async function consultarPodcasts(token: string, p: { inicio: string; fim: string }, buscar: typeof fetch = fetch): Promise<RespostaPodcasts> {
  const pagina = async (slug: string) => {
    const r = await buscar(`https://${PPGVET}/${slug}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    return r?.ok ? patrocinadoresDaPagina(await r.text()) : null;
  };
  const [ga4, ...listas] = await Promise.all([
    post(token, "batchRunReports", { requests: relatoriosDosPodcasts(p) }),
    ...PODCASTS.map((x) => pagina(x.slug)),
  ]);
  return montarResposta(p, (ga4.reports ?? []) as RelatorioGa4[], listas);
}
