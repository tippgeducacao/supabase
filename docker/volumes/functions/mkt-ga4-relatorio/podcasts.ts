// Podcasts e patrocinadores nos sites (dashboard de Podcasts, pedido do dono, 30/12/2026): quantas vezes cada página em que o
// podcast aparece foi vista e quantos cliques cada patrocinador recebeu. Mesmo filtro de robô e de teste do painel Landing
// Pages (`semRoboNemTeste`, ga4.ts). Sem Deno.* de propósito: roda no vitest. Doc: docs/Marketing — Podcasts.md.
import { ESCOLA_ANTIGA } from "../_shared/mktAnalytics.ts";
import { algum, filtroCampo, linhas, naUrl, post, type RelatorioGa4, semRoboNemTeste, todos } from "./ga4.ts";

export const PPGVET = "site.ppgvet.com.br";
export const LINKS = "links.ppgvet.com.br";
export type SiteDoPodcast = "ppgvet" | "linktree" | "escola";

/**
 * Página do podcast (o mesmo caminho na PPGVET e no Linktree), canal do YouTube (a chave do dashboard) e as pós da Escola
 * que mostram a seção de podcast com os patrocinadores dele. Dono das pós: `podcast:` em pos-registry.tsx do ppgvetacademy.
 * A seção só existe na página ABERTA da pós. Até 30/11/2026 ela era pública (/ee-<sigla>); desde 01/12 fica na área do aluno
 * (/escola/passaporte/<sigla>), que não tem GA4 de propósito, e a pública /escola/<sigla> só tem o formulário: não conta.
 */
export const PODCASTS = [
  { slug: "oaviario", canal: "UCqlrJUVWoiL3OR0aRPtVcDQ", escola: ["sa", "qsaoa", "gpera"] },
  { slug: "suinocast", canal: "UCYuW646nKFKfTI7oZ9Z3gnQ", escola: ["ps", "qsaoa", "gpera"] },
  { slug: "maisrumen", canal: "UCiVOioHPrfqKjTMOu5gMygg", escola: ["rngb", "ngb", "cmcb"] },
  { slug: "petfood", canal: "UCvDAErl1ZtaRYnsNpnSqeIg", escola: ["suz", "cbea", "cmmv"] },
] as const;

/**
 * 1º dia inteiro do carrossel de patrocinadores no Linktree: antes disso a visita viu o podcast, mas nenhuma marca, e não conta
 * como exposição de patrocinador. Conferir com a data em que o carrossel foi ao ar; enquanto a página no ar não tiver o
 * carrossel (`temCarrossel`), nada conta.
 */
export const PATROCINADOR_NO_LINKTREE_DESDE = "2026-12-31";

/** Último dia da página aberta e medida da Escola. */
export const ESCOLA_MEDIDA_ATE = "2026-11-30";

export interface PodcastNosSites {
  canal: string;
  ppgvet: { visualizacoes: number; pessoas: number };
  linktree: { visualizacoes: number; pessoas: number };
  /** As visualizações do Linktree com o carrossel de patrocinadores no ar. */
  linktree_com_patrocinador: number;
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
  cliques: number;
}
export interface RespostaPodcasts {
  podcasts: PodcastNosSites[];
  /** links.ppgvet.com.br/podcasts: a lista com os 4 podcasts, sem patrocinador. */
  lista_do_linktree: { visualizacoes: number; pessoas: number };
  /**
   * Visualizações da página aberta de cada pós da Escola (ver PODCASTS), com os podcasts dela: a seção fica no fim da página,
   * então não prova que a pessoa a viu. null = período todo depois de ESCOLA_MEDIDA_ATE, sem medição.
   */
  escola: { canais: string[]; visualizacoes: number }[] | null;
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

/** O carrossel está no ar? Os links dele são `sponsored`. */
export const temCarrossel = (html: string) => /<a\s[^>]*rel="[^"]*\bsponsored\b/.test(html);

const nas = (campo: "slug" | "escola") => [...new Set(PODCASTS.flatMap((p) => p[campo]))].join("|");
const ondeAparece = algum(
  naUrl(PPGVET, `/(${nas("slug")})/*`),
  naUrl(LINKS, `/(${nas("slug")}|podcasts)/*`),
  // /form-<sigla> era só o formulário, sem a seção.
  naUrl(ESCOLA_ANTIGA, `/ee-(${nas("escola")})/*`),
);

export function relatoriosDosPodcasts({ inicio, fim }: { inicio: string; fim: string }) {
  const m = (...nomes: string[]) => nomes.map((name) => ({ name }));
  const vistas = (de: string) => ({
    dateRanges: [{ startDate: de, endDate: fim }],
    dimensions: m("hostName", "pagePath"),
    metrics: m("screenPageViews", "totalUsers"),
    dimensionFilter: todos(ondeAparece, semRoboNemTeste),
    limit: 1000,
  });
  // `click` = clique de saída que o GA4 mede sozinho, com o endereço do destino: vale para os três sites, sem código neles.
  const cliques = {
    dateRanges: [{ startDate: inicio, endDate: fim }],
    dimensions: m("hostName", "pagePath", "linkUrl"),
    metrics: m("eventCount"),
    dimensionFilter: todos(filtroCampo("eventName", "click"), ondeAparece, semRoboNemTeste),
    limit: 5000,
  };
  const comCarrossel = inicio > PATROCINADOR_NO_LINKTREE_DESDE ? inicio : PATROCINADOR_NO_LINKTREE_DESDE;
  return [vistas(inicio), cliques, ...(comCarrossel <= fim ? [vistas(comCarrossel)] : [])];
}

/** Onde a linha do GA4 foi: site e podcasts daquela página. null = a lista do Linktree. */
function lugar(host: unknown, caminho: unknown): { site: SiteDoPodcast; canais: string[] } | null {
  const fim = String(caminho).toLowerCase().replace(/\/+$/, "").slice(1);
  if (host === ESCOLA_ANTIGA) return { site: "escola", canais: PODCASTS.filter((p) => (p.escola as readonly string[]).includes(fim.replace("ee-", ""))).map((p) => p.canal) };
  const p = PODCASTS.find((x) => x.slug === fim);
  return p ? { site: host === LINKS ? "linktree" : "ppgvet", canais: [p.canal] } : null;
}

export function montarResposta(inicio: string, relatorios: RelatorioGa4[], listas: (Patrocinador[] | null)[]): RespostaPodcasts {
  const [vistas, cliques, comCarrossel] = relatorios;
  const zero = () => ({ visualizacoes: 0, pessoas: 0 });
  const podcasts: PodcastNosSites[] = PODCASTS.map((p, i) => ({
    canal: p.canal, ppgvet: zero(), linktree: zero(), linktree_com_patrocinador: 0, patrocinadores: listas[i] ?? [],
  }));
  const porCanal = new Map(podcasts.map((p) => [p.canal, p]));
  const lista = zero();
  const escola: { canais: string[]; visualizacoes: number }[] = [];
  for (const l of linhas(vistas ?? {})) {
    const onde = lugar(l.host, l.caminho);
    const n = Number(l.vistas ?? 0), pessoas = Number(l.usuarios ?? 0);
    if (!onde) { lista.visualizacoes += n; lista.pessoas += pessoas; continue; }
    if (onde.site === "escola") { escola.push({ canais: onde.canais, visualizacoes: n }); continue; }
    const p = porCanal.get(onde.canais[0])!;
    p[onde.site].visualizacoes += n;
    p[onde.site].pessoas += pessoas;
  }
  for (const l of linhas(comCarrossel ?? {})) {
    const onde = lugar(l.host, l.caminho);
    if (onde?.site === "linktree") porCanal.get(onde.canais[0])!.linktree_com_patrocinador += Number(l.vistas ?? 0);
  }
  const soma = new Map<string, CliqueNoPatrocinador>();
  for (const l of linhas(cliques ?? {})) {
    const onde = lugar(l.host, l.caminho), chave = chaveDoLink(String(l.linkUrl ?? ""));
    // Só link de patrocinador: YouTube, Spotify e redes do próprio podcast saem aqui.
    const canais = onde?.canais.filter((c) => porCanal.get(c)!.patrocinadores.some((p) => p.chave === chave)) ?? [];
    if (!onde || !chave || !canais.length) continue;
    const id = `${chave}|${onde.site}|${canais.join()}`;
    const s = soma.get(id) ?? { chave, site: onde.site, canais, cliques: 0 };
    s.cliques += Number(l.eventCount ?? 0);
    soma.set(id, s);
  }
  return { podcasts, lista_do_linktree: lista, escola: inicio <= ESCOLA_MEDIDA_ATE ? escola : null, cliques: [...soma.values()], patrocinadores_completos: listas.every((x) => x !== null) };
}

export async function consultarPodcasts(token: string, p: { inicio: string; fim: string }, buscar: typeof fetch = fetch): Promise<RespostaPodcasts> {
  const pagina = async (slug: string) => {
    const r = await buscar(`https://${PPGVET}/${slug}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    return r?.ok ? patrocinadoresDaPagina(await r.text()) : null;
  };
  const noLinktree = async () => {
    const r = await buscar(`https://${LINKS}/${PODCASTS[0].slug}`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
    return !!r?.ok && temCarrossel(await r.text());
  };
  const [ga4, carrossel, ...listas] = await Promise.all([
    post(token, "batchRunReports", { requests: relatoriosDosPodcasts(p) }),
    noLinktree(),
    ...PODCASTS.map((x) => pagina(x.slug)),
  ]);
  const relatorios = (ga4.reports ?? []) as RelatorioGa4[];
  return montarResposta(p.inicio, carrossel ? relatorios : relatorios.slice(0, 2), listas);
}
