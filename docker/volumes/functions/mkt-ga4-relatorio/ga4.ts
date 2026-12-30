// GA4 Data API (v1beta) para o Analytics do Portal Marketing: só leitura, propriedade
// "Sites PPGVET e PPG". Doc: developers.google.com/analytics/devguides/reporting/data/v1
// (batchRunReports aceita até 5 relatórios; o de experimento vai à parte porque a dimensão
// exp_variant_string pode não existir, e um erro derrubaria o lote inteiro).
// Sem Deno.* de propósito: roda no vitest e na prévia local (Node).
import { AULA_ANTIGA, AULAS, BLOG, caminhoNaEscolaDeHoje, ESCOLA, ESCOLA_ANTIGA, SIGLAS_DA_ESCOLA_ANTIGA } from "../_shared/mktAnalytics.ts";

export const PROPRIEDADE_GA4 = "559939938";
export const ESCOPO_GA4 = "https://www.googleapis.com/auth/analytics.readonly";
const API = `https://analyticsdata.googleapis.com/v1beta/properties/${PROPRIEDADE_GA4}`;
const LEAD = "keyEvents:generate_lead";
/** % das PESSOAS com pelo menos um generate_lead (a taxa por pessoa, como no Optimizely). */
const TAXA_PESSOA = "userKeyEventRate:generate_lead";

/**
 * Sites que não são captação de aluno: contratação (saiu do GA4 em 16/11/2026) e fórum e curso
 * presencial (saíram em 18/11/2026). Ficam fora dos números e da lista mesmo no histórico.
 * O CRM tira os mesmos em mkt_analytics_crm (régua de candidato + host). Mudou aqui, mude lá.
 * Exceção: o site de teste `ppgteste` (11 visitas até 10/11/2026) nunca teve lead, então só sai daqui.
 */
export const FORA_DO_ANALYTICS = [
  "professores.ppgvet.com.br",
  "centraldetalentos.ppgvet.com.br",
  "forum.ppgvet.com.br",
  "cursoampere.ppgvet.com.br",
  "ppgteste.ppgvet.com.br",
];

/** Visitas de verificação feitas por nós (utm_source=teste_claude, 21 a 27/10/2026): nunca contam (pedido de 19/11/2026). */
export const ORIGENS_DE_TESTE = ["teste_claude"];
const MAX_DIAS = 400;

export interface PedidoGa4 {
  inicio: string;
  fim: string;
  /** hostName exato (ex.: site.ppgvet.com.br); null = todos os sites. */
  site: string | null;
  /**
   * Uma página do site (o `slug` da aba Páginas, `slugDaPagina`): filtra por quem PASSOU pela página (`pagePath`, 30/12/2026;
   * antes, pela de entrada: o podcast, aberto pelo menu, mostrava 7 das 20 pessoas e mais leads do que gente). Só com `site`
   * (a home de cada site tem o mesmo slug do subdomínio). null = o site inteiro (23/11/2026).
   */
  pagina?: string | null;
  /**
   * Aba Testes A/B (e o aviso das 8h): SÓ a parte dos testes, ou seja quem viu cada versão, acumulado por dia, por
   * página, por aparelho e hoje, e o form_start por versão. Sem UTM, página, canal, período anterior e sites (19/11).
   */
  detalhe?: boolean;
}

const ehData = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

export function validarPedido(corpo: unknown): PedidoGa4 {
  const c = (corpo ?? {}) as Record<string, unknown>;
  if (!ehData(c.inicio) || !ehData(c.fim)) throw new Error("inicio e fim em AAAA-MM-DD");
  const dias = (Date.parse(c.fim) - Date.parse(c.inicio)) / 864e5;
  if (dias < 0 || dias > MAX_DIAS) throw new Error(`Período de 1 a ${MAX_DIAS + 1} dias`);
  const site = c.site == null || c.site === "" ? null : String(c.site).toLowerCase();
  if (site !== null && !/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[a-z0-9-]+)?$/.test(site)) throw new Error("site inválido");
  const pagina = c.pagina == null || c.pagina === "" ? null : String(c.pagina).toLowerCase();
  if (pagina !== null && (site === null || pagina.length > 200 || /[/?#\s]/.test(pagina))) throw new Error("página inválida");
  return { inicio: c.inicio, fim: c.fim, site, pagina, detalhe: c.detalhe === true };
}

/** Nome curto de cada campo do GA4 na resposta. */
const NOME: Record<string, string> = {
  date: "dia",
  sessionManualSource: "source",
  sessionManualMedium: "medium",
  sessionManualCampaignName: "campaign",
  sessionManualAdContent: "content",
  sessionManualTerm: "term",
  hostName: "host",
  sessionDefaultChannelGroup: "canal",
  landingPage: "pagina",
  pagePath: "caminho",
  pageTitle: "titulo",
  screenPageViews: "vistas",
  deviceCategory: "aparelho",
  "customEvent:exp_variant_string": "exp",
  sessions: "sessoes",
  totalUsers: "usuarios",
  [LEAD]: "leads",
  [TAXA_PESSOA]: "taxa_pessoa",
  bounceRate: "rejeicao",
};

type Filtro = Record<string, unknown>;

/**
 * As páginas de entrada que viram o mesmo `slug` (espelho de `slugDaPagina`, _shared/mktAnalytics.ts): o último pedaço
 * do caminho, sem extensão e sem barra final; a home ("/") é o subdomínio. Regex RE2 do GA4, sem maiúscula/minúscula.
 */
export function regexDaPagina(site: string, slug: string): string {
  const esc = slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pedaco = `(.*/)?${esc}(\\.[a-z0-9]+)?/*`;
  return site.split(".")[0] === slug ? `/*|${pedaco}` : pedaco;
}
const filtroCampo = (campo: string, valor: string): Filtro => ({
  filter: { fieldName: campo, stringFilter: { matchType: "EXACT", value: valor } },
});
/** `landingPage` = por onde a visita entrou; `pagePath` = a página em que a pessoa esteve. */
type CampoPagina = "landingPage" | "pagePath";
/** O site do menu. A Escola e a aula gratuita somam o endereço antigo (ver `ESCOLA` e `AULAS`, _shared/mktAnalytics.ts). */
export function filtroDoSite(site: string, campo: CampoPagina = "landingPage"): Filtro {
  if (site === AULAS) return { orGroup: { expressions: [filtroCampo("hostName", AULAS), filtroCampo("hostName", AULA_ANTIGA)] } };
  if (site !== ESCOLA) return filtroCampo("hostName", site);
  const naAcademy = { fieldName: campo, stringFilter: { matchType: "FULL_REGEXP", value: "/escola([/?#].*)?", caseSensitive: false } };
  return {
    orGroup: {
      expressions: [
        filtroCampo("hostName", "escoladeespecializacao.ppgvet.com.br"),
        { andGroup: { expressions: [filtroCampo("hostName", "academy.ppgvet.com.br"), { filter: naAcademy }] } },
      ],
    },
  };
}

/**
 * Uma página escolhida (`slug`): quem passou por ela, o mesmo que o CRM (o lead conta na página do formulário). Na Escola, a página de hoje soma o endereço antigo que
 * redireciona para ela (`caminhoNaEscolaDeHoje`): /escola/coop ← /ee-coop e /form-coop; /escola ← o resto do antigo.
 */
export function filtroDaPagina(site: string, slug: string): Filtro {
  const entrada = (regex: string): Filtro => ({ filter: { fieldName: "pagePath", stringFilter: { matchType: "FULL_REGEXP", value: regex, caseSensitive: false } } });
  const hoje = entrada(regexDaPagina(site, slug));
  if (site !== ESCOLA) return hoje;
  const doAntigo = (f: Filtro): Filtro => ({ andGroup: { expressions: [filtroCampo("hostName", ESCOLA_ANTIGA), f] } });
  const posAntiga = (siglas: string) => entrada(`/(form|ee)-(${siglas})/*`);
  if (SIGLAS_DA_ESCOLA_ANTIGA.includes(slug)) return { orGroup: { expressions: [hoje, doAntigo(posAntiga(slug))] } };
  if (slug === "escola") return { orGroup: { expressions: [hoje, doAntigo({ notExpression: posAntiga(SIGLAS_DA_ESCOLA_ANTIGA.join("|")) })] } };
  return hoje;
}

/**
 * O período da comparação "↑↓ contra o anterior" (decisão do usuário, 18/11/2026). Dono único: o CRM usa as mesmas datas.
 * - Mês inteiro (1 ao último dia) → o mês inteiro antes (outubro → setembro).
 * - Começa no dia 1 sem fechar o mês (Este mês) → os mesmos dias do mês anterior (1–17/11 → 1–17/10; o dia que o mês
 *   anterior não tem para no último dia dele).
 * - O resto (7 dias, calendário) → o mesmo número de dias, logo antes.
 */
export function periodoAnterior(p: PedidoGa4): { inicio: string; fim: string } {
  const dia = 864e5;
  const ini = new Date(`${p.inicio}T00:00:00Z`), fim = new Date(`${p.fim}T00:00:00Z`);
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const ultimoDia = (ano: number, mes: number) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const mesmoMes = ini.getUTCFullYear() === fim.getUTCFullYear() && ini.getUTCMonth() === fim.getUTCMonth();
  if (ini.getUTCDate() === 1 && mesmoMes) {
    const ano = ini.getUTCFullYear(), mes = ini.getUTCMonth() - 1;
    const fimDoMes = fim.getUTCDate() === ultimoDia(ini.getUTCFullYear(), ini.getUTCMonth());
    const ate = fimDoMes ? ultimoDia(ano, mes) : Math.min(fim.getUTCDate(), ultimoDia(ano, mes));
    return { inicio: ymd(new Date(Date.UTC(ano, mes, 1))), fim: ymd(new Date(Date.UTC(ano, mes, ate))) };
  }
  return { inicio: ymd(new Date(ini.getTime() - (fim.getTime() - ini.getTime()) - dia)), fim: ymd(new Date(ini.getTime() - dia)) };
}

export function montarRelatorios(p: PedidoGa4) {
  const dateRanges = [{ startDate: p.inicio, endDate: p.fim }];
  const ant = periodoAnterior(p);
  const dateRangesAnt = [{ startDate: ant.inicio, endDate: ant.fim }];
  const semTeste: Filtro = { notExpression: { filter: { fieldName: "sessionManualSource", inListFilter: { values: ORIGENS_DE_TESTE } } } };
  const semForaDoAnalytics: Filtro = {
    andGroup: { expressions: [{ notExpression: { filter: { fieldName: "hostName", inListFilter: { values: FORA_DO_ANALYTICS } } } }, semTeste] },
  };
  const campo: CampoPagina = p.site && p.pagina ? "pagePath" : "landingPage";
  const daPagina: Filtro[] = p.site && p.pagina ? [filtroDaPagina(p.site, p.pagina)] : [];
  const doSite: Filtro = p.site ? { andGroup: { expressions: [filtroDoSite(p.site, campo), semTeste, ...daPagina] } } : semForaDoAnalytics;
  const m = (...nomes: string[]) => nomes.map((name) => ({ name }));
  const porSessoes = [{ metric: { metricName: "sessions" }, desc: true }];
  const lote = {
    requests: [
      { dateRanges, metrics: m("sessions", "totalUsers", LEAD, TAXA_PESSOA), dimensionFilter: doSite },
      {
        dateRanges,
        dimensions: m("date"),
        metrics: m("sessions", "totalUsers", LEAD, TAXA_PESSOA),
        dimensionFilter: doSite,
        orderBys: [{ dimension: { dimensionName: "date" } }],
        limit: 1000,
      },
      {
        dateRanges,
        // sessionManual*: só o que veio da UTM do link (o resto é "(not set)"), o mesmo que o CRM guarda.
        dimensions: m("sessionManualSource", "sessionManualMedium", "sessionManualCampaignName", "sessionManualAdContent", "sessionManualTerm"),
        metrics: m("sessions", "totalUsers", LEAD, TAXA_PESSOA),
        dimensionFilter: doSite,
        orderBys: porSessoes,
        limit: 2000,
      },
      // bounceRate = visitas não engajadas (menos de 10 s, 1 página e sem evento-chave), em fração. Aba Páginas, 19/11.
      { dateRanges, dimensions: m("hostName", campo), metrics: m("sessions", "totalUsers", LEAD, TAXA_PESSOA, "bounceRate"), dimensionFilter: doSite, orderBys: porSessoes, limit: 2000 },
      { dateRanges, dimensions: m("sessionDefaultChannelGroup"), metrics: m("sessions", "totalUsers", LEAD, TAXA_PESSOA), dimensionFilter: doSite, orderBys: porSessoes },
    ],
  };
  // Quem começou um formulário (form_start; não é evento-chave, então vai em relatório à parte), nos dois períodos.
  const comecou = (dr: typeof dateRanges) => ({
    dateRanges: dr,
    metrics: m("totalUsers"),
    dimensionFilter: { andGroup: { expressions: [filtroCampo("eventName", "form_start"), doSite] } },
  });
  // O período anterior: só o total e o dia a dia, para a comparação e a linha fraca do gráfico; o form_start dos dois;
  // e o form_start por página de entrada (aba Páginas, 19/11), que cabe aqui como o 5º (limite do batchRunReports).
  const anterior = {
    requests: [
      ...[lote.requests[0], lote.requests[1]].map((r) => ({ ...r, dateRanges: dateRangesAnt })), comecou(dateRanges), comecou(dateRangesAnt),
      { ...comecou(dateRanges), dimensions: m("hostName", campo), limit: 2000 },
    ],
  };
  const doEvento = filtroCampo("eventName", "experience_impression");
  const experimentos = {
    dateRanges,
    dimensions: m("customEvent:exp_variant_string"),
    metrics: m("totalUsers"),
    dimensionFilter: { andGroup: { expressions: [doEvento, doSite] } },
    limit: 1000,
  };
  // Detalhe do teste (só a aba Testes A/B pede: cada relatório gasta cota da propriedade).
  // form_start por versão: a tag do GTM lê exp_variant_string do dataLayer, que guarda o último valor
  // (variável v2), então o form_start da página em teste sai com a versão vista. Só nas páginas de pós,
  // para não contar o valor que sobra depois de navegar para fora do teste.
  const naPos: Filtro = { filter: { fieldName: "pagePath", stringFilter: { matchType: "FULL_REGEXP", value: "^/pos-[a-z0-9]+/?$" } } };
  const dias = p.detalhe ? pontosAcumulados(p.inicio, p.fim) : [];
  const detalheTeste = p.detalhe
    ? {
        extras: {
          requests: [
            { ...experimentos, dimensions: m("customEvent:exp_variant_string", "pagePath") },
            { ...experimentos, dimensions: m("customEvent:exp_variant_string", "deviceCategory") },
            {
              dateRanges,
              dimensions: m("customEvent:exp_variant_string"),
              metrics: m("totalUsers"),
              dimensionFilter: { andGroup: { expressions: [filtroCampo("eventName", "form_start"), naPos, doSite] } },
              limit: 1000,
            },
            // Hoje: "versão sem ninguém hoje" (saúde do teste).
            { ...experimentos, dateRanges: [{ startDate: p.fim, endDate: p.fim }] },
          ],
        },
        // Pessoa não se soma de um dia para o outro no GA4: cada ponto acumulado é uma consulta do início até
        // aquele dia (como o `ab.mjs ga4`).
        pontoAcumulado: (dia: string) => ({ ...experimentos, dateRanges: [{ startDate: p.inicio, endDate: dia }] }),
        dias,
      }
    : null;
  // Onde cada visita começou de verdade (site + caminho + título): o landingPage do GA4 é só o caminho, sem o site, e a visita
  // que entra por links.ppgvet.com.br/podcasts e passa pelo site.ppgvet.com.br virava "site.ppgvet.com.br/podcasts" (03/12/2026).
  const entradas = {
    dateRanges,
    dimensions: m("hostName", "pagePath", "pageTitle"),
    metrics: m("eventCount"),
    dimensionFilter: { andGroup: { expressions: [filtroCampo("eventName", "session_start"), doSite] } },
    limit: 10000,
  };
  return { lote, anterior, experimentos, detalheTeste, entradas };
}

const PAGINA_NAO_ENCONTRADA = /^p[áa]gina n[ãa]o encontrada/i;

/**
 * Linhas por página de entrada (`host` + `pagina`) só onde houve entrada naquele site, fora as que caíram na página
 * não encontrada (404). `entradas` null (o GA4 falhou nesse relatório): devolve tudo, como antes.
 */
export function soEntradasReais(porPagina: LinhaGa4[], entradas: LinhaGa4[] | null): LinhaGa4[] {
  if (!entradas) return porPagina;
  const reais = new Set(
    entradas.filter((e) => !PAGINA_NAO_ENCONTRADA.test(String(e.titulo ?? ""))).map((e) => `${e.host}|${e.caminho}`),
  );
  return porPagina.filter((l) => reais.has(`${l.host}|${l.pagina}`));
}

/** A linha do endereço antigo da Escola vira a página de hoje para onde ele redireciona (`caminhoNaEscolaDeHoje`). */
export function naEscolaDeHoje(l: LinhaGa4): LinhaGa4 {
  if (String(l.host ?? "").toLowerCase().replace(/^www\./, "") !== ESCOLA_ANTIGA || l.pagina === "(not set)") return l;
  return { ...l, host: "academy.ppgvet.com.br", pagina: caminhoNaEscolaDeHoje(String(l.pagina ?? "")) };
}

/** shortcut: confere no máximo 300 endereços por abertura do menu; site com mais páginas fora do sitemap, subir. */
const MAX_A_CONFERIR = 300;

/**
 * Menu "Página" com todas as páginas no ar (pedido do usuário, 03/12/2026): além do sitemap, cada caminho que o site
 * teve no último ano (`titulos`) e que ainda abre. Sai só o que o site diz que não existe: 404/410 ou redirecionamento.
 * Erro de rede, tempo esgotado ou desafio de robô (403/429) mantém a página: na dúvida, não some com página real.
 * Blog: só as páginas fixas (um pedaço no endereço), sem os posts; Escola: só /escola.
 */
export async function paginasNoAr(site: string, titulos: LinhaGa4[], sitemap: string[], buscar: typeof fetch = fetch): Promise<string[]> {
  const host = site.split("/")[0];
  const sem = (c: string) => c.replace(/\/+$/, "") || "/";
  const ja = new Set(sitemap.map(sem));
  const candidatos = [...new Set(
    titulos
      .filter((t) => !PAGINA_NAO_ENCONTRADA.test(String(t.titulo ?? "")))
      .map((t) => sem(String(t.caminho ?? "")))
      .filter((c) => c.startsWith("/") && !ja.has(c))
      .filter((c) => site !== ESCOLA || /^\/escola(\/|$)/.test(c))
      .filter((c) => site !== BLOG || c.split("/").filter(Boolean).length <= 1),
  )].slice(0, MAX_A_CONFERIR);
  const vivas: string[] = [];
  for (let i = 0; i < candidatos.length; i += 10) {
    await Promise.all(candidatos.slice(i, i + 10).map(async (c) => {
      const r = await buscar(new URL(c, `https://${host}`).href, { redirect: "manual", signal: AbortSignal.timeout(5000) }).catch(() => null);
      await r?.body?.cancel().catch(() => {});
      const sumiu = !!r && (r.status === 404 || r.status === 410 || (r.status >= 300 && r.status < 400));
      if (!sumiu) vivas.push(c);
    }));
  }
  return vivas;
}

/**
 * Os dias da série acumulada, do início ao fim. shortcut: no máximo 30 pontos (teste longo pula dias, sempre com o
 * último), para não passar de 6 chamadas ao GA4 por abertura da aba; mais pontos se a cota sobrar.
 */
export function pontosAcumulados(inicio: string, fim: string, max = 30): string[] {
  const dias: string[] = [];
  for (let t = Date.parse(`${inicio}T00:00:00Z`); t <= Date.parse(`${fim}T00:00:00Z`); t += 864e5) dias.push(new Date(t).toISOString().slice(0, 10));
  const passo = Math.ceil(dias.length / max);
  return passo <= 1 ? dias : dias.filter((_, i) => (dias.length - 1 - i) % passo === 0);
}

/**
 * Ponto da curva que o GA4 já fechou e pode ser guardado. Doc do GA4 ("Data freshness",
 * support.google.com/analytics/answer/11198161): "Data processing can take 24-48 hours. During that time, data in
 * your reports may change." Com 3 dias de folga, o dia guardado não muda mais. Pelo relógio, não pelo `fim` do pedido.
 */
export function diaFechado(dia: string, agora = new Date()): boolean {
  return Date.parse(`${dia}T00:00:00Z`) <= agora.getTime() - 3 * 864e5;
}

/**
 * Onde ficam os pontos fechados da curva (tabela `mkt_ga4_teste_acumulado`, `guardado.ts`): cada abertura só pede ao GA4 os dias novos.
 * shortcut: o ponto guardado não sabe com que filtro foi contado; mudou FORA_DO_ANALYTICS, ORIGENS_DE_TESTE ou o
 * `experimentos`, apagar a tabela (`delete from mkt_ga4_teste_acumulado`) na mesma mudança.
 */
export interface Guardado {
  ler(chave: { inicio: string; site: string }, dias: string[]): Promise<Map<string, LinhaGa4[]>>;
  gravar(chave: { inicio: string; site: string }, pontos: Map<string, LinhaGa4[]>): Promise<void>;
}

interface RelatorioGa4 {
  dimensionHeaders?: { name: string }[];
  metricHeaders?: { name: string }[];
  /** Relatório sem dimensão (o total) vem sem dimensionValues. */
  rows?: { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] }[];
  rowCount?: number;
}

export type LinhaGa4 = Record<string, string | number>;

/** Linhas do GA4 com nome curto; data vira AAAA-MM-DD e métrica vira número. */
export function linhas(r: RelatorioGa4): LinhaGa4[] {
  const dims = (r.dimensionHeaders ?? []).map((h) => NOME[h.name] ?? h.name);
  const mets = (r.metricHeaders ?? []).map((h) => NOME[h.name] ?? h.name);
  return (r.rows ?? []).map((row) => {
    const o: LinhaGa4 = {};
    (row.dimensionValues ?? []).forEach((v, i) => {
      o[dims[i]] = dims[i] === "dia" ? `${v.value.slice(0, 4)}-${v.value.slice(4, 6)}-${v.value.slice(6, 8)}` : v.value;
    });
    (row.metricValues ?? []).forEach((v, i) => (o[mets[i]] = Number(v.value)));
    // Pessoas que viraram lead: a taxa por pessoa × as pessoas da linha (o GA4 não dá a contagem pronta).
    if (typeof o.taxa_pessoa === "number" && typeof o.usuarios === "number") o.pessoas_lead = Math.round(o.taxa_pessoa * o.usuarios);
    return o;
  });
}

export interface Resumo {
  sessoes: number;
  usuarios: number;
  /** generate_lead enviados (a mesma pessoa pode mandar duas vezes). */
  leads: number;
  /** Pessoas com pelo menos um generate_lead. */
  pessoas_lead: number;
  /** Pessoas que começaram um formulário (form_start). */
  comecou: number;
}

export interface RespostaGa4 {
  resumo: Resumo;
  /** O mesmo, no período de mesmo tamanho logo antes (`periodo_anterior`; o CRM usa as mesmas datas). */
  resumo_anterior: Resumo;
  periodo_anterior: { inicio: string; fim: string };
  por_dia_anterior: LinhaGa4[];
  por_dia: LinhaGa4[];
  por_utm: LinhaGa4[];
  por_pagina: LinhaGa4[];
  /** Pessoas que começaram um formulário, por página de entrada (aba Páginas). */
  comecou_por_pagina: LinhaGa4[];
  /** Agrupamento padrão de canais do GA4 (orgânico, pago, direto…). */
  por_canal: LinhaGa4[];
  /** Mais linhas do que o limite: a tabela mostra só as de mais sessões. */
  cortado: { por_utm: boolean; por_pagina: boolean };
  /** null quando o GA4 não tem a dimensão exp_variant_string (ver aviso_experimentos). */
  experimentos: LinhaGa4[] | null;
  aviso_experimentos: string | null;
  /**
   * Só com `detalhe`: quem viu cada versão do início até cada dia (`acumulado`, com `dia`), por página, por aparelho e hoje,
   * e quem começou o formulário. null = não pedido ou o GA4 falhou.
   */
  experimentos_detalhe: {
    acumulado: LinhaGa4[]; por_pagina: LinhaGa4[]; por_aparelho: LinhaGa4[]; form_start: LinhaGa4[]; hoje: LinhaGa4[];
  } | null;
  /**
   * Menu "Página" (só com site e sem página escolhida, 02/12/2026): o título que cada caminho teve no último ano (`caminho`,
   * `titulo`, da mais vista à menos) e os caminhos do sitemap do site mais os do último ano que ainda abrem
   * (`paginasNoAr`, 03/12/2026), para listar também as páginas sem visita.
   */
  titulos: LinhaGa4[];
  paginas_do_site: string[];
}

/** Caminhos do sitemap do site no ar (só os do próprio site; a Escola, só /escola). Falhou ou não tem: []. */
export async function paginasDoSitemap(site: string, buscar: typeof fetch = fetch): Promise<string[]> {
  const host = site.split("/")[0];
  const r = await buscar(`https://${host}/sitemap.xml`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  const xml = r?.ok ? await r.text() : "";
  const out = new Set<string>();
  for (const m of xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)) {
    try {
      const u = new URL(m[1]);
      if (u.hostname !== host) continue;
      if (site === ESCOLA && !/^\/escola(\/|$)/.test(u.pathname)) continue;
      out.add(u.pathname);
    } catch { /* loc inválido no sitemap: ignora a linha */ }
  }
  return [...out];
}

async function post(token: string, metodo: string, corpo: unknown) {
  const resp = await fetch(`${API}:${metodo}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  const r = await resp.json().catch(() => ({}));
  if (!resp.ok || r.error) throw new Error(r.error?.message ?? `GA4 HTTP ${resp.status}`);
  return r;
}

/** Quem viu cada versão no período e o aviso quando a dimensão falta ou o GA4 falha. */
function lerExperimentos(e: RelatorioGa4 | Error): Pick<RespostaGa4, "experimentos" | "aviso_experimentos"> {
  if (!(e instanceof Error)) return { experimentos: linhas(e), aviso_experimentos: null };
  return {
    experimentos: null,
    aviso_experimentos: e.message.includes("exp_variant_string")
      ? "Falta a dimensão personalizada exp_variant_string no GA4: sem ela não dá para contar quem viu cada versão."
      : `O GA4 não respondeu sobre os testes: ${e.message}`,
  };
}

const RESUMO_VAZIO: Resumo = { sessoes: 0, usuarios: 0, leads: 0, pessoas_lead: 0, comecou: 0 };

export async function consultarGa4(token: string, p: PedidoGa4, guardado?: Guardado): Promise<RespostaGa4> {
  const { lote, anterior, experimentos, detalheTeste, entradas } = montarRelatorios(p);
  if (detalheTeste) {
    // Aba Testes A/B: só o que ela usa (o resto gastava cota e esperava à toa).
    const [e, d] = await Promise.all([
      post(token, "runReport", experimentos).catch((err: Error) => err),
      detalhar(token, detalheTeste, { inicio: p.inicio, site: p.site ?? "" }, guardado).catch((err: Error) => err),
    ]);
    return {
      resumo: RESUMO_VAZIO, resumo_anterior: RESUMO_VAZIO, periodo_anterior: periodoAnterior(p),
      por_dia_anterior: [], por_dia: [], por_utm: [], por_pagina: [], comecou_por_pagina: [], por_canal: [],
      cortado: { por_utm: false, por_pagina: false },
      ...lerExperimentos(e),
      experimentos_detalhe: d instanceof Error ? null : d,
      titulos: [], paginas_do_site: [],
    };
  }
  // Nomes e páginas do menu: só na consulta do site inteiro (a com página escolhida não monta o menu). Falhar não derruba.
  const doMenu = !!p.site && !p.pagina;
  const [l, a, e, t, sitemap, ent] = await Promise.all([
    post(token, "batchRunReports", lote),
    post(token, "batchRunReports", anterior),
    post(token, "runReport", experimentos).catch((err: Error) => err),
    doMenu ? post(token, "runReport", titulosDoSite(p.site!)).catch(() => null) : null,
    doMenu ? paginasDoSitemap(p.site!).catch(() => []) : [],
    post(token, "runReport", entradas).catch(() => null),
  ]);
  const reais = ent ? linhas(ent as RelatorioGa4) : null;
  const titulosDoMenu = t ? linhas(t as RelatorioGa4) : [];
  const noAr = doMenu ? await paginasNoAr(p.site!, titulosDoMenu, sitemap).catch(() => []) : [];
  // Com página escolhida a linha é a própria página (`pagePath`), tenha a visita entrado por ela ou não.
  const porEntrada = (r: RelatorioGa4 | undefined) =>
    (p.pagina ? linhas(r ?? {}).map(({ caminho, ...l }) => ({ ...l, pagina: caminho })) : soEntradasReais(linhas(r ?? {}), reais)).map(naEscolaDeHoje);
  const [resumo, porDia, porUtm, porPagina, porCanal] = (l.reports ?? []) as RelatorioGa4[];
  const [resumoAnt, porDiaAnt, comecouAtual, comecouAnt, comecouPag] = (a.reports ?? []) as RelatorioGa4[];
  const total = (r: RelatorioGa4 | undefined, c: RelatorioGa4 | undefined): Resumo => {
    const t = linhas(r ?? {})[0] ?? {};
    return {
      sessoes: Number(t.sessoes ?? 0), usuarios: Number(t.usuarios ?? 0), leads: Number(t.leads ?? 0), pessoas_lead: Number(t.pessoas_lead ?? 0),
      comecou: Number(linhas(c ?? {})[0]?.usuarios ?? 0),
    };
  };
  return {
    resumo: total(resumo, comecouAtual),
    resumo_anterior: total(resumoAnt, comecouAnt),
    periodo_anterior: periodoAnterior(p),
    por_dia_anterior: linhas(porDiaAnt ?? {}),
    por_dia: linhas(porDia ?? {}),
    por_utm: linhas(porUtm ?? {}),
    por_pagina: porEntrada(porPagina),
    comecou_por_pagina: porEntrada(comecouPag),
    por_canal: linhas(porCanal ?? {}),
    cortado: { por_utm: (porUtm?.rowCount ?? 0) > 2000, por_pagina: (porPagina?.rowCount ?? 0) > 2000 },
    ...lerExperimentos(e),
    experimentos_detalhe: null,
    titulos: titulosDoMenu,
    paginas_do_site: [...sitemap, ...noAr],
  };
}

/** O título de cada caminho do site no último ano, do mais visto ao menos (o nome das páginas no menu). */
export function titulosDoSite(site: string) {
  return {
    dateRanges: [{ startDate: "365daysAgo", endDate: "today" }],
    dimensions: [{ name: "pagePath" }, { name: "pageTitle" }],
    metrics: [{ name: "screenPageViews" }],
    dimensionFilter: filtroDoSite(site),
    orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
    limit: 2000,
  };
}

/**
 * O detalhe do teste: os extras num lote e a série acumulada. Os pontos fechados vêm do `guardado`; só os que faltam
 * vão ao GA4, 5 por lote (limite do batchRunReports), um lote depois do outro (sem estourar as chamadas simultâneas).
 * O guardado falhar nunca derruba a aba: pede tudo ao GA4, como antes.
 */
export async function detalhar(
  token: string, d: NonNullable<ReturnType<typeof montarRelatorios>["detalheTeste"]>,
  chave: { inicio: string; site: string }, guardado?: Guardado, enviar = post,
): Promise<RespostaGa4["experimentos_detalhe"]> {
  const fechados = d.dias.filter((dia) => diaFechado(dia));
  const prontos = guardado && fechados.length ? await guardado.ler(chave, fechados).catch(() => new Map<string, LinhaGa4[]>()) : new Map<string, LinhaGa4[]>();
  const faltam = d.dias.filter((dia) => !prontos.has(dia));
  const serie = async () => {
    const novos = new Map<string, LinhaGa4[]>();
    for (let i = 0; i < faltam.length; i += 5) {
      const parte = faltam.slice(i, i + 5);
      const r = await enviar(token, "batchRunReports", { requests: parte.map(d.pontoAcumulado) });
      parte.forEach((dia, j) => novos.set(dia, linhas(((r.reports ?? []) as RelatorioGa4[])[j] ?? {})));
    }
    const paraGuardar = new Map([...novos].filter(([dia]) => diaFechado(dia)));
    // shortcut: gravar que falha só faz a próxima abertura pedir de novo ao GA4; sem log aqui (ga4.ts roda no vitest).
    if (guardado && paraGuardar.size) await guardado.gravar(chave, paraGuardar).catch(() => {});
    return d.dias.flatMap((dia) => (prontos.get(dia) ?? novos.get(dia) ?? []).map((l) => ({ ...l, dia })));
  };
  const [extras, acumulado] = await Promise.all([enviar(token, "batchRunReports", d.extras), serie()]);
  const [pagina, aparelho, form, hoje] = (extras.reports ?? []) as RelatorioGa4[];
  return { acumulado, por_pagina: linhas(pagina ?? {}), por_aparelho: linhas(aparelho ?? {}), form_start: linhas(form ?? {}), hoje: linhas(hoje ?? {}) };
}
