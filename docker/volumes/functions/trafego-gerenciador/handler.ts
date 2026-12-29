// Tráfego Pago › Campanhas (o Gerenciador dentro do sistema, pedido do diretor de 04/12/2026).
//
// Três ações:
//   - "metricas": campanhas, conjuntos e anúncios de cada conta com os números do período, AO VIVO
//     da Insights API. Ao vivo, e não de uma tabela somada dia a dia, porque alcance e frequência
//     não somam: só o pedido do período inteiro bate com o Gerenciador de Anúncios. Vem junto o
//     período anterior (mesmo tamanho, logo antes) por anúncio, para a tela comparar.
//   - "status": pausa ou ativa uma campanha, um conjunto ou um anúncio. Antes confere, na própria
//     Meta, que o objeto é da conta informada (o token de uma conta não mexe em outra).
//   - "orcamento" (29/12/2026): troca o orçamento diário ou total de uma campanha ou de um conjunto,
//     com a mesma conferência de conta do "status".
//
// Leads do sistema, reuniões e vendas NÃO passam por aqui: vêm da RPC trafego_funil_meta.
// Este arquivo não importa nada de URL (os testes rodam no vitest); quem liga ao Supabase é o index.
//
// COTA DA META (12/12/2026). Os dois aplicativos do sistema na Meta estão no acesso LIMITADO
// ("development_access"): poucas chamadas por conta de anúncios, e passou disso a Meta recusa tudo
// daquela conta por uns minutos (código 17, "User request limit reached"). Em 12/12/2026 o diretor
// abriu a aba (8 contas lidas, 1.133 anúncios só na CA 01), escolheu a CA 01 no filtro 23 s depois,
// a tela pediu tudo de novo e a conta ficou bloqueada ("toda vez que entro dá erro"). Por isso:
//   - a leitura de cada conta e período fica guardada (trafego_meta_leituras) e é reaproveitada por
//     15 min (60 min se o período já acabou); "Atualizar" lê de novo se a guardada passou de 2 min;
//   - a resposta da Meta diz quanto da cota foi usado e, bloqueada, até quando (cabeçalhos de uso):
//     fica em trafego_meta_cota e, enquanto durar, a Meta não é chamada: a tela recebe os números
//     guardados com a hora deles, ou o aviso de quando a Meta libera;
//   - uma leitura por conta de cada vez (lendo_desde): quem chega junto espera e usa a mesma;
//   - quem veiculou e está pausado vem por consulta FILTRADA por id, 100 por chamada. O pedido em
//     lote contava cada item como uma chamada na cota.

export const API = "https://graph.facebook.com/v26.0";
export const LIMITE_DIAS = 400;

export type Nivel = "campanha" | "conjunto" | "anuncio";

/**
 * Status de toda falha do lado da Meta (erro, demora, limite). NUNCA 502/504: a API fica atrás da
 * Cloudflare, que troca todo 502/504 da origem pela página de erro dela, sem CORS. O navegador recusa
 * a resposta e a aba mostrava só "A Meta demorou demais", sem a mensagem daqui (11/12/2026: CA 01 e
 * BM 02 "não carregou", com a edge respondendo em 0,3 s). O 503 passa, e a tela tenta de novo uma vez.
 */
export const FALHA_DA_META = 503;

export class ErroGerenciador extends Error {
  /**
   * `limite` = a Meta segurou as consultas da conta (código 17 e parentes): repetir só gasta mais cota.
   * `extra` vai junto no corpo da resposta de erro (ex.: `bloqueada_ate`).
   */
  constructor(public status: number, mensagem: string, public limite = false, public extra?: Record<string, unknown>) {
    super(mensagem);
  }
}

export interface Numeros {
  gasto: number;
  impressoes: number;
  /** Só existe para o período inteiro de um objeto (não soma); `null` no período anterior. */
  alcance: number | null;
  frequencia: number | null;
  cliques_link: number;
  /** Visualizações da página de destino (a "abertura de página"). */
  abertura_pagina: number;
  leads_meta: number;
  /** Conversas iniciadas por mensagem (anúncio que leva ao WhatsApp). */
  conversas: number;
  video_3s: number;
  thruplays: number;
}

export interface LinhaMeta {
  conta: string;
  nivel: Nivel;
  id: string;
  nome: string;
  campanha_id: string | null;
  campanha_nome: string | null;
  conjunto_id: string | null;
  conjunto_nome: string | null;
  status: string | null;
  status_efetivo: string | null;
  /**
   * Quando a veiculação acaba (ISO, UTC): o fim da campanha ou do conjunto, o que vier primeiro. Passou =
   * "Concluídos" no Gerenciador. ⚠️ A Meta deixa o `effective_status` em ACTIVE depois do fim (a chave
   * continua ligada): sem esta data a tela dizia "no ar" de anúncio concluído (diretor, 05/12/2026).
   */
  termina_em: string | null;
  /** Em reais (a Meta manda em centavos). */
  orcamento_dia: number | null;
  orcamento_total: number | null;
  objetivo: string | null;
  /** A peça pequena, para a lista (ver `imagensDoCriativo`). */
  miniatura: string | null;
  /** A peça em tamanho real (imagem ou capa do vídeo), para o detalhe. */
  imagem: string | null;
  atual: Numeros;
  anterior: Numeros | null;
}

export interface ContaMeta {
  id: string;
  nome: string | null;
  token: string;
}

export interface ContaNaResposta {
  id: string;
  nome: string | null;
  /** Não deu para ler da Meta agora. Com `lido_em`, os números vieram da leitura guardada. */
  erro?: string;
  /** De quando são os números desta conta (ISO). Sem ele, a conta veio sem números. */
  lido_em?: string;
  /** A Meta parou as consultas desta conta até essa hora (ISO): a tela lê de novo depois. */
  bloqueada_ate?: string;
}

export interface RespostaMetricas {
  inicio: string;
  fim: string;
  anterior: { inicio: string; fim: string };
  /** A leitura mais antiga entre as contas que vieram com números. */
  lido_em: string;
  contas: ContaNaResposta[];
  campanhas: LinhaMeta[];
  conjuntos: LinhaMeta[];
  anuncios: LinhaMeta[];
}

/** O que sai da Meta para uma conta e um período: é o que fica guardado. */
export interface DadosDaConta {
  campanhas: LinhaMeta[];
  conjuntos: LinhaMeta[];
  anuncios: LinhaMeta[];
}

export interface LeituraGuardada {
  conta: string;
  inicio: string;
  fim: string;
  lido_em: string;
  dados: DadosDaConta;
}

export interface CotaGuardada {
  conta: string;
  bloqueada_ate: string | null;
}

/** O que a resposta da Meta diz do uso da cota da conta (cabeçalhos de uso). */
export interface UsoDaMeta {
  /** O maior percentual de uso que a Meta mandou (passa de 100 quando estoura). */
  pct: number | null;
  /** Bloqueada: em quantos segundos a Meta libera (0 = não está bloqueada). */
  esperaSeg: number;
  /** Quanto falta para o uso da conta zerar (segundos), quando a Meta manda. */
  zeraSeg: number;
  /** "development_access" (acesso limitado) ou "standard_access" (completo). */
  nivel: string | null;
}

/** Onde a leitura e a cota ficam guardadas (o index liga ao banco; os testes, à memória). */
export interface Guarda {
  leituras(contas: string[], inicio: string, fim: string): Promise<LeituraGuardada[]>;
  leiturasDaConta(conta: string): Promise<LeituraGuardada[]>;
  guardarLeitura(l: LeituraGuardada): Promise<void>;
  cotas(contas: string[]): Promise<CotaGuardada[]>;
  /** Grava o uso e o bloqueio e solta a vez de ler a conta. */
  guardarCota(conta: string, c: { bloqueada_ate: string | null; uso_pct: number | null; nivel_acesso: string | null }): Promise<void>;
  /** Pega a vez de ler a conta na Meta; `false` = outra leitura dela está em andamento. */
  pegarVez(conta: string, agora: Date): Promise<boolean>;
}

export interface Dependencias {
  fetch: typeof fetch;
  agora?: () => Date;
  /** Hora-limite (ms) da resposta inteira: passou, a leitura para com erro claro (o Safari desiste em 60 s). */
  prazo?: number;
  /** Sem guarda (testes antigos), toda leitura vai à Meta. */
  guarda?: Guarda;
  /** Cada resposta da Meta passa por aqui com o uso da cota que ela informou. */
  aoUso?: (conta: string, uso: UsoDaMeta) => void;
  /** Espera entre uma olhada e outra quando outra leitura da conta está em andamento. */
  dormir?: (ms: number) => Promise<void>;
}

/** Orçamento da resposta inteira, abaixo dos 60 s em que o Safari desiste de esperar. */
export const PRAZO_TOTAL_MS = 50_000;

type Acao = { action_type?: string; value?: string | number };
type LinhaInsight = Record<string, unknown> & { actions?: Acao[]; video_thruplay_watched_actions?: Acao[] };
export interface CriativoMeta {
  id?: string;
  thumbnail_url?: string;
  image_url?: string;
  object_story_spec?: { link_data?: { picture?: string }; video_data?: { image_url?: string } };
  asset_feed_spec?: { images?: { url?: string }[]; videos?: { thumbnail_url?: string }[] };
}
type ObjetoMeta = Record<string, unknown> & { id: string; creative?: CriativoMeta };

// ---------------------------------------------------------------------------------------------
// Regras puras

/**
 * A peça do anúncio. O `thumbnail_url` da Meta é a FOTO DO PERFIL DA PÁGINA em vários anúncios (peça
 * estática e vídeo subidos de certo jeito): conferido em 07/12/2026 no ad00754_SA e no ad09009_QUALI, que
 * apareciam com o logo da PPGVET na aba Campanhas (o diretor: "por que não aparece a prévia do criativo?").
 * A peça de verdade vem em `image_url` (estática), `video_data.image_url` (capa do vídeo) ou no
 * `asset_feed_spec` (criativo dinâmico). Foto de perfil = o tipo `t39.30808-1` no endereço do CDN.
 */
export function ehFotoDoPerfil(url: string | null | undefined): boolean {
  return !!url && url.includes("/t39.30808-1/");
}

export function imagensDoCriativo(c: CriativoMeta | null | undefined): { miniatura: string | null; imagem: string | null } {
  const miniatura = c?.thumbnail_url ?? null;
  const imagem =
    c?.image_url ??
    c?.object_story_spec?.video_data?.image_url ??
    c?.asset_feed_spec?.images?.find((i) => i?.url)?.url ??
    c?.asset_feed_spec?.videos?.find((v) => v?.thumbnail_url)?.thumbnail_url ??
    c?.object_story_spec?.link_data?.picture ??
    (ehFotoDoPerfil(miniatura) ? null : miniatura);
  return { miniatura: miniatura && !ehFotoDoPerfil(miniatura) ? miniatura : imagem, imagem: imagem ?? null };
}
// ---------------------------------------------------------------------------------------------

export const contaSemPrefixo = (c: string) => String(c ?? "").trim().replace(/^act_/i, "");

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const diaUtc = (ymd: string) => new Date(`${ymd}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);

export function validarPeriodo(inicio: unknown, fim: unknown): { inicio: string; fim: string } {
  if (typeof inicio !== "string" || typeof fim !== "string" || !RE_DIA.test(inicio) || !RE_DIA.test(fim)) {
    throw new ErroGerenciador(400, "Período inválido: mande inicio e fim como AAAA-MM-DD.");
  }
  const a = diaUtc(inicio), b = diaUtc(fim);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()) || b < a) {
    throw new ErroGerenciador(400, "Período inválido: o fim vem antes do início.");
  }
  if ((b.getTime() - a.getTime()) / 86_400_000 > LIMITE_DIAS) {
    throw new ErroGerenciador(400, `Período grande demais: escolha até ${LIMITE_DIAS} dias.`);
  }
  return { inicio, fim };
}

/** Hoje em Brasília (AAAA-MM-DD). */
export const hojeEmBrasilia = (agora: Date) => ymd(new Date(agora.getTime() - 3 * 3_600_000));

/**
 * O período vai só até hoje: "Este mês" no dia 4 pede à Meta e compara só 4 dias. Sem isso o
 * "antes" eram 31 dias de novembro contra 4 de dezembro (−87,21% no print do diretor, 05/12/2026).
 */
export function periodoAteHoje(inicio: string, fim: string, hoje: string): { inicio: string; fim: string } {
  const f = fim > hoje ? hoje : fim;
  return { inicio, fim: f < inicio ? inicio : f };
}

/**
 * O período de comparação, a régua da aba Desempenho da Gestão Comercial: começou no dia 1 =
 * os mesmos dias do mês anterior (1 a 4/12 contra 1 a 4/11); o resto = os dias logo antes, do
 * mesmo tamanho (7 dias → os 7 dias anteriores).
 */
export function periodoAnterior(inicio: string, fim: string): { inicio: string; fim: string } {
  const a = diaUtc(inicio), b = diaUtc(fim);
  if (inicio.endsWith("-01") && inicio.slice(0, 7) === fim.slice(0, 7)) {
    const mesAnt = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() - 1, 1));
    const ultimoDoMesAnt = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 0)).getUTCDate();
    const diaFim = Math.min(b.getUTCDate(), ultimoDoMesAnt);
    return { inicio: ymd(mesAnt), fim: ymd(new Date(Date.UTC(mesAnt.getUTCFullYear(), mesAnt.getUTCMonth(), diaFim))) };
  }
  const dias = Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
  const fimAnt = new Date(a.getTime() - 86_400_000);
  const iniAnt = new Date(fimAnt.getTime() - (dias - 1) * 86_400_000);
  return { inicio: ymd(iniAnt), fim: ymd(fimAnt) };
}

const num = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
const numOuNull = (v: unknown): number | null => (v === undefined || v === null || v === "" ? null : num(v));

const valorDaAcao = (acoes: Acao[] | undefined, tipo: string): number | null => {
  const a = acoes?.find((x) => x.action_type === tipo);
  return a ? num(a.value) : null;
};

/**
 * Lead da Meta: `lead` é o total que o Gerenciador mostra em "Leads" (formulário + pixel). Conta
 * antiga sem ele soma os dois tipos à parte. Abertura de página = `landing_page_view`.
 */
export function numerosDaLinha(l: LinhaInsight, comAlcance = true): Numeros {
  const acoes = l.actions;
  const lead = valorDaAcao(acoes, "lead") ??
    num(valorDaAcao(acoes, "onsite_conversion.lead_grouped")) + num(valorDaAcao(acoes, "offsite_conversion.fb_pixel_lead"));
  return {
    gasto: num(l.spend),
    impressoes: num(l.impressions),
    alcance: comAlcance ? numOuNull(l.reach) : null,
    frequencia: comAlcance ? numOuNull(l.frequency) : null,
    cliques_link: num(l.inline_link_clicks ?? valorDaAcao(acoes, "link_click")),
    abertura_pagina: num(valorDaAcao(acoes, "landing_page_view")),
    leads_meta: lead,
    conversas: num(valorDaAcao(acoes, "onsite_conversion.messaging_conversation_started_7d")),
    video_3s: num(valorDaAcao(acoes, "video_view")),
    thruplays: num(valorDaAcao(l.video_thruplay_watched_actions, "video_view")),
  };
}

export const ZERO: Numeros = {
  gasto: 0, impressoes: 0, alcance: 0, frequencia: null, cliques_link: 0, abertura_pagina: 0,
  leads_meta: 0, conversas: 0, video_3s: 0, thruplays: 0,
};

/** Soma o que soma (alcance e frequência ficam `null`: a mesma pessoa vê mais de um anúncio). */
export function somar(a: Numeros, b: Numeros): Numeros {
  return {
    gasto: a.gasto + b.gasto,
    impressoes: a.impressoes + b.impressoes,
    alcance: null,
    frequencia: null,
    cliques_link: a.cliques_link + b.cliques_link,
    abertura_pagina: a.abertura_pagina + b.abertura_pagina,
    leads_meta: a.leads_meta + b.leads_meta,
    conversas: a.conversas + b.conversas,
    video_3s: a.video_3s + b.video_3s,
    thruplays: a.thruplays + b.thruplays,
  };
}

const centavos = (v: unknown): number | null => {
  const x = numOuNull(v);
  return x === null || x <= 0 ? null : Math.round(x) / 100;
};

/**
 * Recusa por limite de chamadas: 4 (aplicativo), 17 (usuário/conta, subcódigo 2446079), 32 (página),
 * 613 (conta de anúncios) e 80000 a 80014 (por caso de uso: anúncios, insights, públicos...).
 */
const CODIGOS_DE_LIMITE = new Set([4, 17, 32, 613]);
export const ehLimiteDaMeta = (erro: { code?: number } | undefined) =>
  erro?.code !== undefined && (CODIGOS_DE_LIMITE.has(erro.code) || (erro.code >= 80000 && erro.code <= 80014));

/**
 * Em quantos minutos a Meta libera a conta de novo, lido do cabeçalho `x-business-use-case-usage`
 * (`estimated_time_to_regain_access`, em minutos; o maior entre os tipos). null = a Meta não disse.
 * 12/12/2026: a CA 01 (1.133 anúncios) esgotava a cota da hora numa carga só, e a tela dizia só
 * "alguns minutos". O app ainda está no nível `development_access` da API de anúncios (cota baixa).
 */
export function minutosParaVoltar(cabecalhos: Headers | undefined): number | null {
  const bruto = cabecalhos?.get("x-business-use-case-usage");
  if (!bruto) return null;
  try {
    const porConta = JSON.parse(bruto) as Record<string, { estimated_time_to_regain_access?: number }[]>;
    let maior: number | null = null;
    for (const tipos of Object.values(porConta)) {
      for (const t of Array.isArray(tipos) ? tipos : []) {
        const m = Number(t?.estimated_time_to_regain_access);
        if (Number.isFinite(m) && m > 0 && (maior === null || m > maior)) maior = m;
      }
    }
    return maior;
  } catch {
    return null;
  }
}

/** O erro da Meta como ErroGerenciador, com os minutos para voltar quando é limite de chamadas. */
export function erroDaMeta(erro: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } | undefined, conta: string, r?: Response): ErroGerenciador {
  const limite = ehLimiteDaMeta(erro);
  return new ErroGerenciador(FALHA_DA_META, mensagemDaMeta(erro, conta, limite ? minutosParaVoltar(r?.headers) : null), limite);
}

/** Mensagem da Meta em português, para quem está na tela. */
export function mensagemDaMeta(erro: { message?: string; code?: number; error_subcode?: number; error_user_msg?: string } | undefined, conta: string, minutos: number | null = null): string {
  const codigo = erro?.code;
  if (codigo === 190) return `O acesso da conta ${conta} à Meta venceu. Gere um token novo na conta de anúncios.`;
  if (codigo === 10 || codigo === 200 || codigo === 294 || (codigo !== undefined && codigo >= 200 && codigo < 300)) {
    const sub = erro?.error_subcode ? `/${erro.error_subcode}` : "";
    return `A conta ${conta} não deu permissão para essa ação na Meta (falta "ads_management" no token). Código da Meta: ${codigo}${sub}.`;
  }
  if (ehLimiteDaMeta(erro)) {
    return minutos
      ? `A Meta pediu uma pausa nas consultas (limite de chamadas). Ela libera de novo em cerca de ${minutos} min: abrir de novo antes disso não carrega.`
      : "A Meta pediu uma pausa nas consultas (limite de chamadas). Tente de novo em alguns minutos.";
  }
  return erro?.error_user_msg || erro?.message || "A Meta não respondeu.";
}

// ---------------------------------------------------------------------------------------------
// Cota da Meta: guardar a leitura, respeitar o bloqueio
// ---------------------------------------------------------------------------------------------

/** Quanto tempo a leitura guardada vale sem ir à Meta: com o dia de hoje no período, e sem ele. */
export const GUARDADA_VALE_MS = 15 * 60_000;
export const GUARDADA_PASSADO_VALE_MS = 60 * 60_000;
/** "Atualizar" só vai à Meta se a leitura guardada tiver mais que isso. */
export const ATUALIZAR_DEPOIS_MS = 2 * 60_000;
/** Bloqueio sem prazo informado: o do acesso limitado da Meta (300 s). */
export const BLOQUEIO_PADRAO_SEG = 300;
const BLOQUEIO_MAXIMO_SEG = 24 * 3600;
/** Uma olhada a cada 1,5 s enquanto outra leitura da mesma conta termina. */
const ESPERA_PASSO_MS = 1_500;
const ESPERA_MAX_VOLTAS = 30;

const comoNumero = (v: unknown): number | null => {
  const x = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(x) ? x : null;
};

function lerJson(texto: string | null): unknown {
  if (!texto) return null;
  try { return JSON.parse(texto); } catch { return null; }
}

/**
 * Os cabeçalhos de uso que a Meta manda em cada resposta (variam com a chamada):
 *   x-business-use-case-usage {"<conta>":[{call_count,total_cputime,total_time,estimated_time_to_regain_access (min),ads_api_access_tier}]}
 *   x-ad-account-usage        {acc_id_util_pct, reset_time_duration (s), ads_api_access_tier}
 *   x-fb-ads-insights-throttle {app_id_util_pct, acc_id_util_pct, ads_api_access_tier}
 *   x-app-usage               {call_count, total_cputime, total_time}
 * Os percentuais vão até 100 (e passam quando estoura). Conferido na BM 03 e na CA 01 em 12/12/2026.
 */
export function lerUsoDaMeta(cabecalhos: Headers, conta: string): UsoDaMeta | null {
  let pct: number | null = null;
  let esperaSeg = 0;
  let zeraSeg = 0;
  let nivel: string | null = null;
  let achou = false;
  const maior = (...v: unknown[]) => {
    for (const x of v) {
      const n = comoNumero(x);
      if (n !== null) { pct = pct === null ? n : Math.max(pct, n); achou = true; }
    }
  };

  const buc = lerJson(cabecalhos.get("x-business-use-case-usage")) as Record<string, unknown> | null;
  if (buc && typeof buc === "object") {
    const daConta = buc[conta];
    const listas = Array.isArray(daConta) ? [daConta] : Object.values(buc).filter(Array.isArray);
    for (const item of listas.flat() as Record<string, unknown>[]) {
      if (!item || typeof item !== "object") continue;
      maior(item.call_count, item.total_cputime, item.total_time);
      const min = comoNumero(item.estimated_time_to_regain_access);
      if (min && min > 0) esperaSeg = Math.max(esperaSeg, min * 60);
      if (typeof item.ads_api_access_tier === "string") nivel = item.ads_api_access_tier;
    }
  }
  const contaUso = lerJson(cabecalhos.get("x-ad-account-usage")) as Record<string, unknown> | null;
  if (contaUso && typeof contaUso === "object") {
    maior(contaUso.acc_id_util_pct);
    const zera = comoNumero(contaUso.reset_time_duration);
    if (zera && zera > 0) {
      zeraSeg = Math.max(zeraSeg, zera);
      // no limite, o "zera em" é o tempo de bloqueio
      if ((comoNumero(contaUso.acc_id_util_pct) ?? 0) >= 100) esperaSeg = Math.max(esperaSeg, zera);
    }
    if (typeof contaUso.ads_api_access_tier === "string") nivel = contaUso.ads_api_access_tier;
  }
  const insights = lerJson(cabecalhos.get("x-fb-ads-insights-throttle")) as Record<string, unknown> | null;
  if (insights && typeof insights === "object") {
    maior(insights.app_id_util_pct, insights.acc_id_util_pct);
    if (typeof insights.ads_api_access_tier === "string") nivel = insights.ads_api_access_tier;
  }
  const app = lerJson(cabecalhos.get("x-app-usage")) as Record<string, unknown> | null;
  if (app && typeof app === "object") maior(app.call_count, app.total_cputime, app.total_time);

  if (!achou && !nivel && !esperaSeg && !zeraSeg) return null;
  return { pct, esperaSeg: Math.min(esperaSeg, BLOQUEIO_MAXIMO_SEG), zeraSeg, nivel };
}

/** O uso de várias respostas da mesma leitura: o maior de cada. */
export function juntarUso(a: UsoDaMeta | undefined, b: UsoDaMeta): UsoDaMeta {
  if (!a) return b;
  return {
    pct: a.pct === null ? b.pct : b.pct === null ? a.pct : Math.max(a.pct, b.pct),
    esperaSeg: Math.max(a.esperaSeg, b.esperaSeg),
    zeraSeg: Math.max(a.zeraSeg, b.zeraSeg),
    nivel: b.nivel ?? a.nivel,
  };
}

/** "09:05" no horário de Brasília (sem horário de verão desde 2019). */
export function horaDeBrasilia(iso: string): string {
  const d = new Date(Date.parse(iso) - 3 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export const mensagemDeBloqueio = (ateIso: string) =>
  `A Meta pausou as consultas desta conta até ${horaDeBrasilia(ateIso)} (limite de chamadas).`;

export type Decisao = "usar" | "ler" | "bloqueada";

/**
 * Ir à Meta ou usar a leitura guardada:
 *   - guardada ainda valendo (15 min; 60 min se o período já acabou) e sem "Atualizar" → usar;
 *   - "Atualizar" com a guardada de menos de 2 min → usar (os números não mudaram);
 *   - conta bloqueada pela Meta → usar a guardada (qualquer idade) ou avisar até quando;
 *   - o resto → ler.
 */
export function decidirLeitura(p: {
  agora: Date;
  guardadaEm: string | null;
  bloqueadaAte: string | null;
  forcar: boolean;
  periodoAcabou: boolean;
}): Decisao {
  const agora = p.agora.getTime();
  const idade = p.guardadaEm ? agora - Date.parse(p.guardadaEm) : Infinity;
  const vale = p.periodoAcabou ? GUARDADA_PASSADO_VALE_MS : GUARDADA_VALE_MS;
  if (p.guardadaEm && !p.forcar && idade < vale) return "usar";
  if (p.guardadaEm && p.forcar && idade < ATUALIZAR_DEPOIS_MS) return "usar";
  const bloqueada = !!p.bloqueadaAte && Date.parse(p.bloqueadaAte) > agora;
  if (bloqueada) return p.guardadaEm ? "usar" : "bloqueada";
  return "ler";
}

// ---------------------------------------------------------------------------------------------
// Chamadas à Meta
// ---------------------------------------------------------------------------------------------

/** "insights ad", "ads", "campaigns": de onde veio o erro, sem a URL (a da 2ª página traz o token). */
export function rotuloDaChamada(url: string): string {
  try {
    const u = new URL(url);
    const ultimo = u.pathname.split("/").filter(Boolean).pop() ?? "?";
    const nivel = u.searchParams.get("level");
    return nivel ? `${ultimo} ${nivel}` : ultimo;
  } catch {
    return "?";
  }
}

/** O erro cru da Meta no log (código, subcódigo, texto, fbtrace), para saber o que a tela resumiu. */
function logarErroDaMeta(conta: string, onde: string, erro: { message?: string; code?: number; error_subcode?: number; type?: string; fbtrace_id?: string } | undefined, http?: number, r?: Response) {
  console.log(`[trafego-gerenciador] conta ${conta} ${onde}: Meta ${JSON.stringify({
    http, code: erro?.code, sub: erro?.error_subcode, type: erro?.type, msg: erro?.message, trace: erro?.fbtrace_id,
    ...(ehLimiteDaMeta(erro) ? { volta_min: minutosParaVoltar(r?.headers) } : {}),
  })}`);
}

/**
 * Tempo máximo de UMA chamada à Meta. O Safari desiste de esperar a resposta da edge em 60 s e o
 * proxy da Cloudflare em 100 s: chamada presa vira erro claro aqui, não "não carregou" genérico lá.
 */
export const LIMITE_CHAMADA_MS = 40_000;
/** Páginas de 500 por lista. Medido em 04/12/2026 na CA 01: cada página leva ~11 s. */
const MAX_PAGINAS = 6;

async function buscar(deps: Dependencias, url: string, init: RequestInit, conta: string): Promise<Response> {
  const controle = new AbortController();
  const relogio = setTimeout(() => controle.abort(), LIMITE_CHAMADA_MS);
  try {
    const r = await deps.fetch(url, { ...init, signal: controle.signal });
    if (deps.aoUso && r.headers) {
      const uso = lerUsoDaMeta(r.headers, conta);
      if (uso) deps.aoUso(conta, uso);
    }
    return r;
  } catch (e) {
    if (controle.signal.aborted) {
      throw new ErroGerenciador(FALHA_DA_META, `A Meta demorou mais de ${LIMITE_CHAMADA_MS / 1000} s para responder na conta ${conta}. Tente um período menor ou uma conta por vez.`);
    }
    throw e;
  } finally {
    clearTimeout(relogio);
  }
}

async function lerPaginas<T>(deps: Dependencias, primeira: string, token: string, conta: string): Promise<T[]> {
  const saida: T[] = [];
  let url: string | null = primeira;
  let voltas = 0;
  let maxVoltas = MAX_PAGINAS;
  while (url && voltas++ < maxVoltas) {
    if (deps.prazo && Date.now() > deps.prazo) {
      throw new ErroGerenciador(FALHA_DA_META, `A Meta está demorando para mandar os números da conta ${conta}. Tente um período menor ou uma conta por vez.`);
    }
    const r = await buscar(deps, url, { headers: { Authorization: `Bearer ${token}` } }, conta);
    const pagina = (await r.json().catch(() => ({}))) as { data?: T[]; paging?: { next?: string }; error?: { message?: string; code?: number; error_subcode?: number } };
    // "Please reduce the amount of data you're asking for" (code 1): a MESMA página pela metade, até
    // 50 por vez, e o teto de páginas dobra junto (o total que cabe não muda). Visto na BM 03 em
    // 09/12/2026, com os campos da peça na lista de 496 anúncios ativos.
    const menor: string | null = pagina.error ? paginaMenor(url, pagina.error) : null;
    if (menor) { url = menor; voltas--; maxVoltas *= 2; continue; }
    if (pagina.error || !r.ok) logarErroDaMeta(conta, rotuloDaChamada(url), pagina.error, r.status, r);
    if (pagina.error && ehLimiteDaMeta(pagina.error)) {
      // A Meta bloqueou a conta: o prazo vem nos cabeçalhos desta mesma resposta (sem ele, os 300 s do
      // acesso limitado) e vai para trafego_meta_cota pelo aoUso; até lá a edge não chama a Meta.
      const uso = r.headers ? lerUsoDaMeta(r.headers, conta) : null;
      const espera = uso?.esperaSeg || uso?.zeraSeg || BLOQUEIO_PADRAO_SEG;
      deps.aoUso?.(conta, { pct: uso?.pct ?? null, esperaSeg: espera, zeraSeg: uso?.zeraSeg ?? 0, nivel: uso?.nivel ?? null });
    }
    if (pagina.error) throw erroDaMeta(pagina.error, conta, r);
    if (!r.ok) throw new ErroGerenciador(FALHA_DA_META, `A Meta respondeu ${r.status}.`);
    if (pagina.data) saida.push(...pagina.data);
    url = pagina.paging?.next ?? null;
  }
  return saida;
}

/** A mesma URL com `limit` pela metade, se a Meta pediu menos dados e ainda dá para diminuir. */
export function paginaMenor(url: string, erro: { message?: string; code?: number }): string | null {
  if (erro.code !== 1 || !/reduce the amount of data/i.test(erro.message ?? "")) return null;
  const m = url.match(/([?&]limit=)(\d+)/);
  const atual = m ? Number(m[2]) : 25; // sem limit na URL, a Meta usa 25
  if (atual <= PAGINA_MINIMA) return null;
  const novo = Math.max(PAGINA_MINIMA, Math.floor(atual / 2));
  return m ? url.replace(/([?&]limit=)\d+/, `$1${novo}`) : `${url}${url.includes("?") ? "&" : "?"}limit=${novo}`;
}
const PAGINA_MINIMA = 50;

const CAMPOS_BASE = "spend,impressions,reach,frequency,inline_link_clicks,actions";
/**
 * Na LISTA, só o leve do criativo. Os campos de onde sai a peça quando a miniatura é a foto do
 * perfil (object_story_spec, asset_feed_spec) pesam demais em 500 anúncios: na BM 03 (09/12/2026,
 * 496 ativos) a Meta recusou a lista inteira ("Please reduce the amount of data") e a conta sumiu da
 * aba Campanhas. Eles vêm depois, só para quem precisa (`completarPecas`: 82 de 496 na BM 03).
 */
const CAMPOS_ANUNCIO = "creative.thumbnail_width(160).thumbnail_height(160){id,thumbnail_url,image_url}";
const CAMPOS_PECA = "object_story_spec{link_data{picture},video_data{image_url}},asset_feed_spec{images{url},videos{thumbnail_url}}";
const CAMPOS_PECA_DO_ANUNCIO = `id,creative{id,${CAMPOS_PECA}}`;
/** Teto de criativos completados por conta e leitura (2 chamadas). */
const MAX_PECAS_COMPLETAR = 100;
/** Ids por chamada na consulta filtrada (a URL fica em ~3 KB). Com a peça, 50 (os campos pesam). */
const IDS_POR_CHAMADA = 100;
const PECAS_POR_CHAMADA = 50;
const CAMPOS_OBJETO: Record<Nivel, string> = {
  campanha: "id,name,status,effective_status,daily_budget,lifetime_budget,objective,stop_time",
  conjunto: "id,name,status,effective_status,daily_budget,lifetime_budget,campaign_id,end_time",
  anuncio: `id,name,status,effective_status,adset_id,campaign_id,${CAMPOS_ANUNCIO}`,
};
const NIVEL_API: Record<Nivel, string> = { campanha: "campaign", conjunto: "adset", anuncio: "ad" };
const EDGE_LISTA: Record<Nivel, string> = { campanha: "campaigns", conjunto: "adsets", anuncio: "ads" };
/**
 * O que aparece mesmo sem veiculação no período: o que está ligado e o anúncio esperando a Meta.
 * ⚠️ Reprovado NÃO entra nesta lista: a Meta guarda todo reprovado da história da conta e, na CA 01
 * (04/12/2026), a lista com eles passava de 500 anúncios por página (~430 KB, ~11 s cada): a resposta
 * passava de 1 min e o Safari desistia ("não carregou"). Reprovado que veiculou no período entra pelos
 * insights; o recém-reprovado sem veiculação aparece na Esteira.
 */
const ATIVOS: Record<Nivel, string[]> = {
  campanha: ["ACTIVE", "IN_PROCESS", "WITH_ISSUES"],
  conjunto: ["ACTIVE", "IN_PROCESS", "WITH_ISSUES"],
  anuncio: ["ACTIVE", "IN_PROCESS", "WITH_ISSUES", "PENDING_REVIEW", "PREAPPROVED"],
};

const urlInsights = (conta: string, nivel: Nivel, inicio: string, fim: string, campos: string) =>
  `${API}/act_${conta}/insights?level=${NIVEL_API[nivel]}&use_unified_attribution_setting=true` +
  `&fields=${campos}&time_range=${encodeURIComponent(JSON.stringify({ since: inicio, until: fim }))}&limit=500`;

const urlLista = (conta: string, nivel: Nivel) =>
  `${API}/act_${conta}/${EDGE_LISTA[nivel]}?fields=${CAMPOS_OBJETO[nivel]}` +
  `&effective_status=${encodeURIComponent(JSON.stringify(ATIVOS[nivel]))}&limit=500`;

/** A lista da conta só com os ids pedidos (sem filtro de status: vem o pausado também). */
export const urlPorIds = (conta: string, nivel: Nivel, ids: string[], campos: string, limite: number) =>
  `${API}/act_${conta}/${EDGE_LISTA[nivel]}?fields=${campos}` +
  `&filtering=${encodeURIComponent(JSON.stringify([{ field: "id", operator: "IN", value: ids }]))}&limit=${limite}`;

/**
 * Quem veiculou e hoje está pausado: a lista da conta FILTRADA pelos ids, 100 por chamada (12/12/2026).
 * Antes ia no pedido em lote da Meta, e cada item do lote conta como uma chamada na cota: a CA 01
 * gastava a cota inteira do acesso limitado numa leitura só. O `?ids=` foi desligado na v26.0
 * (05/12/2026). Conferido na BM 03 em 12/12/2026: o filtro `id IN` devolve só os pedidos, pausados
 * inclusive. Item que a Meta não devolve (apagado, sem acesso) fica de fora: a linha sai com o nome do insight.
 */
async function lerPorIds(
  deps: Dependencias, ids: string[], nivel: Nivel, token: string, conta: string,
  campos = CAMPOS_OBJETO[nivel], porChamada = IDS_POR_CHAMADA,
): Promise<ObjetoMeta[]> {
  const blocos: string[][] = [];
  for (let i = 0; i < ids.length; i += porChamada) blocos.push(ids.slice(i, i + porChamada));
  const partes = await Promise.all(blocos.map((b) => lerPaginas<ObjetoMeta>(deps, urlPorIds(conta, nivel, b, campos, porChamada), token, conta)));
  return partes.flat();
}

/**
 * A peça de quem a lista leve deixou sem `image_url` (foto do perfil no lugar da peça, vídeo cuja capa
 * grande só vem no object_story_spec, criativo dinâmico): os campos pesados do criativo, pela lista de
 * anúncios filtrada pelos ids, 50 por chamada. Na BM 03 (09/12/2026) foram 82 de 496. Falhar aqui não
 * derruba a conta: o anúncio fica sem a peça. Quem veiculou no período vem primeiro (é o que aparece na
 * tabela sem o "mostrar também").
 */
async function completarPecas(deps: Dependencias, anuncios: ObjetoMeta[], veicularam: Set<string>, token: string, conta: string) {
  const precisam = anuncios.filter((o) => {
    const cr = o.creative;
    return !!cr?.id && !cr.image_url;
  });
  precisam.sort((a, b) => Number(veicularam.has(String(b.id))) - Number(veicularam.has(String(a.id))));
  const alvo = precisam.slice(0, MAX_PECAS_COMPLETAR);
  if (!alvo.length) return;
  try {
    const achados = await lerPorIds(deps, [...new Set(alvo.map((o) => String(o.id)))], "anuncio", token, conta, CAMPOS_PECA_DO_ANUNCIO, PECAS_POR_CHAMADA);
    const porAnuncio = new Map(achados.map((a) => [String(a.id), a.creative]));
    for (const o of alvo) {
      const extra = porAnuncio.get(String(o.id));
      if (extra) o.creative = { ...o.creative, ...extra, thumbnail_url: o.creative!.thumbnail_url, image_url: o.creative!.image_url };
    }
  } catch {
    /* sem a peça desses: a tabela mostra o quadro vazio, os números não dependem disso */
  }
}

/** "2026-12-01T23:59:00-0300" (o formato da Meta) em ISO UTC; o Safari não lê o fuso sem os dois-pontos. */
export function dataDaMeta(v: unknown): string | null {
  if (typeof v !== "string" || !v) return null;
  const d = new Date(v.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const primeiraData = (a: string | null, b: string | null) => (!a ? b : !b ? a : a < b ? a : b);

function linhaDoObjeto(conta: string, nivel: Nivel, o: ObjetoMeta | undefined, ins: LinhaInsight | undefined, nomes: Map<string, string>): LinhaMeta {
  const id = String(o?.id ?? ins?.[`${NIVEL_API[nivel]}_id`] ?? "");
  const campanhaId = nivel === "campanha" ? id : String(o?.campaign_id ?? ins?.campaign_id ?? "") || null;
  const conjuntoId = nivel === "anuncio" ? String(o?.adset_id ?? ins?.adset_id ?? "") || null : nivel === "conjunto" ? id : null;
  return {
    conta,
    nivel,
    id,
    nome: String(o?.name ?? ins?.[`${NIVEL_API[nivel]}_name`] ?? id),
    campanha_id: nivel === "campanha" ? null : campanhaId,
    campanha_nome: nivel === "campanha" ? null : (campanhaId ? nomes.get(campanhaId) ?? String(ins?.campaign_name ?? "") : "") || null,
    conjunto_id: nivel === "anuncio" ? conjuntoId : null,
    conjunto_nome: nivel === "anuncio" ? (conjuntoId ? nomes.get(conjuntoId) ?? String(ins?.adset_name ?? "") : "") || null : null,
    status: (o?.status as string) ?? null,
    status_efetivo: (o?.effective_status as string) ?? null,
    termina_em: nivel === "campanha" ? dataDaMeta(o?.stop_time) : nivel === "conjunto" ? dataDaMeta(o?.end_time) : null,
    orcamento_dia: nivel === "anuncio" ? null : centavos(o?.daily_budget),
    orcamento_total: nivel === "anuncio" ? null : centavos(o?.lifetime_budget),
    objetivo: nivel === "campanha" ? ((o?.objective as string) ?? null) : null,
    ...(nivel === "anuncio" ? imagensDoCriativo(o?.creative) : { miniatura: null, imagem: null }),
    atual: ins ? numerosDaLinha(ins) : { ...ZERO },
    anterior: null,
  };
}

async function lerConta(deps: Dependencias, conta: ContaMeta, inicio: string, fim: string, ant: { inicio: string; fim: string }): Promise<DadosDaConta> {
  const c = contaSemPrefixo(conta.id);
  const [insC, insS, insA, insAnt, listaC, listaS, listaA] = await Promise.all([
    lerPaginas<LinhaInsight>(deps, urlInsights(c, "campanha", inicio, fim, `campaign_id,campaign_name,${CAMPOS_BASE}`), conta.token, c),
    lerPaginas<LinhaInsight>(deps, urlInsights(c, "conjunto", inicio, fim, `campaign_id,campaign_name,adset_id,adset_name,${CAMPOS_BASE}`), conta.token, c),
    lerPaginas<LinhaInsight>(deps, urlInsights(c, "anuncio", inicio, fim, `campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,${CAMPOS_BASE},video_thruplay_watched_actions`), conta.token, c),
    lerPaginas<LinhaInsight>(deps, urlInsights(c, "anuncio", ant.inicio, ant.fim, "ad_id,spend,impressions,inline_link_clicks,actions"), conta.token, c),
    lerPaginas<ObjetoMeta>(deps, urlLista(c, "campanha"), conta.token, c),
    lerPaginas<ObjetoMeta>(deps, urlLista(c, "conjunto"), conta.token, c),
    lerPaginas<ObjetoMeta>(deps, urlLista(c, "anuncio"), conta.token, c),
  ]);

  // Quem veiculou no período e hoje está pausado não vem na lista de ativos: busca pelos ids.
  const faltando = (ins: LinhaInsight[], chave: string, lista: ObjetoMeta[]) => {
    const tem = new Set(lista.map((o) => String(o.id)));
    return [...new Set(ins.map((l) => String(l[chave] ?? "")).filter((id) => id && !tem.has(id)))];
  };
  const [extraC, extraS, extraA] = await Promise.all([
    lerPorIds(deps, faltando(insC, "campaign_id", listaC), "campanha", conta.token, c),
    lerPorIds(deps, faltando(insS, "adset_id", listaS), "conjunto", conta.token, c),
    lerPorIds(deps, faltando(insA, "ad_id", listaA), "anuncio", conta.token, c),
  ]);
  const objC = [...listaC, ...extraC], objS = [...listaS, ...extraS];
  // reprovado que não veiculou fica de fora mesmo se a Meta mandar (ver ATIVOS)
  const objA = [...listaA.filter((o) => o.effective_status !== "DISAPPROVED"), ...extraA];
  await completarPecas(deps, objA, new Set(insA.map((l) => String(l.ad_id ?? ""))), conta.token, c);

  const nomes = new Map<string, string>();
  for (const o of [...objC, ...objS]) nomes.set(String(o.id), String(o.name ?? ""));
  for (const l of insS) if (l.campaign_id && !nomes.has(String(l.campaign_id))) nomes.set(String(l.campaign_id), String(l.campaign_name ?? ""));
  for (const l of insA) if (l.adset_id && !nomes.has(String(l.adset_id))) nomes.set(String(l.adset_id), String(l.adset_name ?? ""));

  const montar = (nivel: Nivel, objetos: ObjetoMeta[], ins: LinhaInsight[], chave: string) => {
    const porId = new Map(ins.map((l) => [String(l[chave]), l]));
    const vistos = new Set<string>();
    const linhas: LinhaMeta[] = [];
    for (const o of objetos) {
      const id = String(o.id);
      if (vistos.has(id)) continue;
      vistos.add(id);
      linhas.push(linhaDoObjeto(c, nivel, o, porId.get(id), nomes));
    }
    // Veiculou, mas a Meta não devolveu o objeto (apagado depois): fica com o nome do insight.
    for (const [id, l] of porId) if (!vistos.has(id)) linhas.push(linhaDoObjeto(c, nivel, undefined, l, nomes));
    return linhas;
  };

  const anuncios = montar("anuncio", objA, insA, "ad_id");
  const antPorAnuncio = new Map(insAnt.map((l) => [String(l.ad_id), numerosDaLinha(l, false)]));
  for (const a of anuncios) a.anterior = antPorAnuncio.get(a.id) ?? { ...ZERO, alcance: null };
  const campanhas = montar("campanha", objC, insC, "campaign_id");
  const conjuntos = montar("conjunto", objS, insS, "adset_id");
  // O fim que vale é o que vier primeiro: o da campanha ou o do conjunto. O anúncio herda dos dois.
  const fimCampanha = new Map(campanhas.map((k) => [k.id, k.termina_em]));
  for (const s of conjuntos) s.termina_em = primeiraData(s.termina_em, fimCampanha.get(s.campanha_id ?? "") ?? null);
  const fimConjunto = new Map(conjuntos.map((s) => [s.id, s.termina_em]));
  for (const a of anuncios) {
    a.termina_em = primeiraData(fimConjunto.get(a.conjunto_id ?? "") ?? null, fimCampanha.get(a.campanha_id ?? "") ?? null);
  }
  // O anterior de conjunto e campanha é a soma dos anúncios (só o que soma).
  const somaAnt = (filtro: (a: LinhaMeta) => boolean) =>
    anuncios.filter(filtro).reduce<Numeros>((s, a) => somar(s, a.anterior ?? ZERO), { ...ZERO, alcance: null });
  for (const s of conjuntos) s.anterior = somaAnt((a) => a.conjunto_id === s.id);
  for (const k of campanhas) k.anterior = somaAnt((a) => a.campanha_id === k.id);
  return { campanhas, conjuntos, anuncios };
}

/** O que cada conta trouxe para a resposta. */
interface ParteDaConta {
  conta: ContaMeta;
  dados?: DadosDaConta;
  lido_em?: string;
  erro?: string;
  bloqueada_ate?: string;
  /** O erro é o limite de chamadas da Meta (a tela não repete). */
  limite?: boolean;
}

/** Tempo que uma leitura precisa para caber no prazo (a CA 01 leva ~12 s). */
const LEITURA_MINIMA_MS = 15_000;

function logarFalhaDaGuarda(onde: string, e: unknown) {
  console.log(`[trafego-gerenciador] guarda (${onde}): ${e instanceof Error ? e.message : String(e)}`);
}

/** `forcar` do corpo ("Atualizar"): `true` = todas; lista = só essas contas. */
function contasForcadas(v: unknown): (conta: string) => boolean {
  if (v === true) return () => true;
  if (Array.isArray(v)) {
    const s = new Set(v.filter((c): c is string => typeof c === "string").map(contaSemPrefixo));
    return (c) => s.has(c);
  }
  return () => false;
}

/**
 * Uma leitura por conta de cada vez: quem chega com outra em andamento espera. Se a outra trouxe este
 * mesmo período, usa a dela (nenhuma chamada a mais na Meta); se era outro período, lê depois dela.
 */
async function esperarVez(deps: Dependencias, guarda: Guarda, conta: string, inicio: string, fim: string): Promise<"minha" | "sem tempo" | LeituraGuardada> {
  const agora = () => deps.agora?.() ?? new Date();
  const dormir = deps.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const desde = agora().getTime();
  for (let volta = 0; volta < ESPERA_MAX_VOLTAS; volta++) {
    // sem dar para conferir a vez, lê (melhor que travar a tela)
    const minha = await guarda.pegarVez(conta, agora()).catch((e) => { logarFalhaDaGuarda("pegar a vez", e); return true; });
    if (minha) return "minha";
    if (deps.prazo && Date.now() + ESPERA_PASSO_MS + LEITURA_MINIMA_MS > deps.prazo) return "sem tempo";
    await dormir(ESPERA_PASSO_MS);
    const nova = (await guarda.leituras([conta], inicio, fim).catch(() => [] as LeituraGuardada[]))[0];
    if (nova && Date.parse(nova.lido_em) >= desde) return nova;
  }
  return "sem tempo";
}

async function lerUmaConta(deps: Dependencias, conta: ContaMeta, p: {
  inicio: string;
  fim: string;
  ant: { inicio: string; fim: string };
  forcar: boolean;
  periodoAcabou: boolean;
  guardada?: LeituraGuardada;
  cota?: CotaGuardada;
}): Promise<ParteDaConta> {
  const agora = () => deps.agora?.() ?? new Date();
  const c = contaSemPrefixo(conta.id);
  const guarda = deps.guarda;
  const daGuardada = (g: LeituraGuardada, extra: Partial<ParteDaConta> = {}): ParteDaConta => ({ conta, dados: g.dados, lido_em: g.lido_em, ...extra });
  const bloqueadaAte = p.cota?.bloqueada_ate ?? null;
  const entrada = { agora: agora(), guardadaEm: p.guardada?.lido_em ?? null, bloqueadaAte, forcar: p.forcar, periodoAcabou: p.periodoAcabou };
  const decisao = decidirLeitura(entrada);
  if (decisao === "usar") {
    // só avisa do bloqueio quando foi ele que segurou uma leitura que ia acontecer
    const porCausaDoBloqueio = decidirLeitura({ ...entrada, bloqueadaAte: null }) === "ler";
    return daGuardada(p.guardada!, porCausaDoBloqueio ? { erro: mensagemDeBloqueio(bloqueadaAte!), bloqueada_ate: bloqueadaAte! } : {});
  }
  if (decisao === "bloqueada") {
    console.log(`[trafego-gerenciador] conta ${c} ${p.inicio}..${p.fim}: bloqueada pela Meta até ${bloqueadaAte}, sem leitura guardada`);
    return { conta, erro: mensagemDeBloqueio(bloqueadaAte!), bloqueada_ate: bloqueadaAte!, limite: true };
  }

  if (guarda) {
    const vez = await esperarVez(deps, guarda, c, p.inicio, p.fim);
    if (vez === "sem tempo") {
      const msg = "Outra leitura desta conta na Meta ainda não terminou. Tente de novo em alguns segundos.";
      return p.guardada ? daGuardada(p.guardada, { erro: msg }) : { conta, erro: msg };
    }
    if (vez !== "minha") return daGuardada(vez);
  }

  let uso: UsoDaMeta | undefined;
  const depsDaConta: Dependencias = {
    ...deps,
    aoUso: (cc, u) => {
      if (cc === c) uso = juntarUso(uso, u);
      deps.aoUso?.(cc, u);
    },
  };
  const t0 = Date.now();
  let parte: ParteDaConta;
  try {
    const dados = await lerConta(depsDaConta, conta, p.inicio, p.fim, p.ant);
    const lido_em = agora().toISOString();
    console.log(`[trafego-gerenciador] conta ${c} ${p.inicio}..${p.fim}: ${Date.now() - t0} ms, ${dados.anuncios.length} anúncios, uso da cota ${uso?.pct ?? "?"}% (${uso?.nivel ?? "?"})`);
    if (guarda) await guarda.guardarLeitura({ conta: c, inicio: p.inicio, fim: p.fim, lido_em, dados }).catch((e) => logarFalhaDaGuarda("guardar leitura", e));
    parte = { conta, dados, lido_em };
  } catch (e) {
    const erro = e instanceof Error ? e.message : String(e);
    console.log(`[trafego-gerenciador] conta ${c} ${p.inicio}..${p.fim}: erro em ${Date.now() - t0} ms: ${erro}`);
    const limite = e instanceof ErroGerenciador && e.limite;
    parte = p.guardada ? daGuardada(p.guardada, { erro, limite }) : { conta, erro, limite };
  }
  // A Meta disse que bloqueou (recusa por limite, ou o prazo nos cabeçalhos): até lá ninguém chama.
  const bloqueio = uso?.esperaSeg ? new Date(agora().getTime() + uso.esperaSeg * 1000).toISOString() : null;
  if (bloqueio && parte.erro) {
    parte = { ...parte, erro: mensagemDeBloqueio(bloqueio), bloqueada_ate: bloqueio, limite: true };
  }
  if (guarda) {
    await guarda.guardarCota(c, { bloqueada_ate: bloqueio, uso_pct: uso?.pct ?? null, nivel_acesso: uso?.nivel ?? null })
      .catch((e) => logarFalhaDaGuarda("guardar cota", e));
  }
  return parte;
}

export async function lerMetricas(
  deps: Dependencias,
  contas: ContaMeta[],
  corpo: { inicio?: unknown; fim?: unknown; contas?: unknown; forcar?: unknown },
): Promise<RespostaMetricas> {
  const agora = () => deps.agora?.() ?? new Date();
  const pedido = validarPeriodo(corpo.inicio, corpo.fim);
  const hoje = hojeEmBrasilia(agora());
  const { inicio, fim } = periodoAteHoje(pedido.inicio, pedido.fim, hoje);
  const filtro = Array.isArray(corpo.contas)
    ? new Set(corpo.contas.filter((c): c is string => typeof c === "string").map(contaSemPrefixo))
    : null;
  const escolhidas = contas.filter((c) => !filtro || filtro.has(contaSemPrefixo(c.id)));
  const forcada = contasForcadas(corpo.forcar);
  const ant = periodoAnterior(inicio, fim);
  deps = { ...deps, prazo: deps.prazo ?? Date.now() + PRAZO_TOTAL_MS };

  const guarda = deps.guarda;
  const ids = escolhidas.map((c) => contaSemPrefixo(c.id));
  const [guardadas, cotas] = guarda && ids.length
    ? await Promise.all([
      guarda.leituras(ids, inicio, fim).catch((e) => { logarFalhaDaGuarda("ler leituras", e); return [] as LeituraGuardada[]; }),
      guarda.cotas(ids).catch((e) => { logarFalhaDaGuarda("ler cotas", e); return [] as CotaGuardada[]; }),
    ])
    : [[] as LeituraGuardada[], [] as CotaGuardada[]];
  const guardadaDe = new Map(guardadas.map((g) => [contaSemPrefixo(g.conta), g]));
  const cotaDe = new Map(cotas.map((q) => [contaSemPrefixo(q.conta), q]));

  const partes = await Promise.all(escolhidas.map((conta) => {
    const c = contaSemPrefixo(conta.id);
    return lerUmaConta(deps, conta, {
      inicio, fim, ant, forcar: forcada(c), periodoAcabou: fim < hoje, guardada: guardadaDe.get(c), cota: cotaDe.get(c),
    });
  }));

  const saida: RespostaMetricas = {
    inicio, fim, anterior: ant, lido_em: agora().toISOString(),
    contas: [], campanhas: [], conjuntos: [], anuncios: [],
  };
  let maisAntiga: string | null = null;
  for (const p of partes) {
    saida.contas.push({
      id: contaSemPrefixo(p.conta.id),
      nome: p.conta.nome,
      ...(p.erro ? { erro: p.erro } : {}),
      ...(p.lido_em ? { lido_em: p.lido_em } : {}),
      ...(p.bloqueada_ate ? { bloqueada_ate: p.bloqueada_ate } : {}),
    });
    if (p.dados) {
      saida.campanhas.push(...p.dados.campanhas);
      saida.conjuntos.push(...p.dados.conjuntos);
      saida.anuncios.push(...p.dados.anuncios);
    }
    if (p.lido_em && (!maisAntiga || Date.parse(p.lido_em) < Date.parse(maisAntiga))) maisAntiga = p.lido_em;
  }
  if (maisAntiga) saida.lido_em = maisAntiga;
  if (escolhidas.length && partes.every((p) => !p.dados)) {
    const bloqueio = partes.map((p) => p.bloqueada_ate).filter((b): b is string => !!b).sort()[0];
    throw new ErroGerenciador(
      FALHA_DA_META, partes[0].erro ?? "A Meta não respondeu.", partes.every((p) => p.limite),
      bloqueio ? { bloqueada_ate: bloqueio } : undefined,
    );
  }
  return saida;
}

/**
 * Pausou ou ativou pelo sistema: a mesma troca da tela (useMudarStatusNaMeta) vale para a leitura
 * guardada, senão a próxima abertura traria o status de antes por até 15 min.
 */
export function aplicarStatus(
  dados: DadosDaConta,
  pedido: Pick<PedidoStatus, "nivel" | "id" | "ativo">,
  r: { status: string | null; status_efetivo: string | null },
): DadosDaConta {
  const chavePai = pedido.nivel === "campanha" ? "campanha_id" : pedido.nivel === "conjunto" ? "conjunto_id" : null;
  const herdado = pedido.nivel === "campanha" ? "CAMPAIGN_PAUSED" : "ADSET_PAUSED";
  const trocar = (l: LinhaMeta): LinhaMeta => {
    if (l.id === pedido.id) return { ...l, status: r.status, status_efetivo: r.status_efetivo };
    if (!chavePai || l[chavePai] !== pedido.id || l.status !== "ACTIVE") return l;
    if (!pedido.ativo && l.status_efetivo === "ACTIVE") return { ...l, status_efetivo: herdado };
    if (pedido.ativo && l.status_efetivo === herdado) return { ...l, status_efetivo: "ACTIVE" };
    return l;
  };
  return { campanhas: dados.campanhas.map(trocar), conjuntos: dados.conjuntos.map(trocar), anuncios: dados.anuncios.map(trocar) };
}

/** Aplica a pausa ou a ativação em toda leitura guardada da conta que tem o item. Devolve quantas mudaram. */
export async function atualizarLeiturasGuardadas(
  guarda: Guarda,
  pedido: PedidoStatus,
  r: { status: string | null; status_efetivo: string | null },
): Promise<number> {
  let mudaram = 0;
  for (const l of await guarda.leiturasDaConta(pedido.conta)) {
    const tem = [l.dados.campanhas, l.dados.conjuntos, l.dados.anuncios].some((lista) => lista.some((x) => x.id === pedido.id));
    if (!tem) continue;
    await guarda.guardarLeitura({ ...l, dados: aplicarStatus(l.dados, pedido, r) });
    mudaram++;
  }
  return mudaram;
}

// ---------------------------------------------------------------------------------------------
// Pausar e ativar
// ---------------------------------------------------------------------------------------------

export interface PedidoStatus {
  conta: string;
  nivel: Nivel;
  id: string;
  ativo: boolean;
}

export function validarPedidoStatus(corpo: Record<string, unknown>): PedidoStatus {
  const nivel = corpo.nivel;
  if (nivel !== "campanha" && nivel !== "conjunto" && nivel !== "anuncio") throw new ErroGerenciador(400, "Nível inválido.");
  const id = String(corpo.id ?? "");
  if (!/^\d{5,25}$/.test(id)) throw new ErroGerenciador(400, "Id inválido.");
  const conta = contaSemPrefixo(String(corpo.conta ?? ""));
  if (!/^\d{5,25}$/.test(conta)) throw new ErroGerenciador(400, "Conta inválida.");
  if (typeof corpo.ativo !== "boolean") throw new ErroGerenciador(400, "Diga se é para ativar ou pausar.");
  return { conta, nivel, id, ativo: corpo.ativo };
}

export async function mudarStatus(
  deps: Dependencias,
  conta: ContaMeta | undefined,
  pedido: PedidoStatus,
): Promise<{ nome: string; status: string | null; status_efetivo: string | null }> {
  if (!conta) throw new ErroGerenciador(404, "Essa conta de anúncios não está cadastrada no sistema.");
  const auth = { Authorization: `Bearer ${conta.token}` };
  const r1 = await buscar(deps, `${API}/${pedido.id}?fields=account_id,name,status,effective_status`, { headers: auth }, pedido.conta);
  const obj = (await r1.json().catch(() => ({}))) as { account_id?: string; name?: string; error?: { message?: string; code?: number } };
  if (obj.error) throw obj.error.code === 100 ? new ErroGerenciador(404, "A Meta não achou esse item nessa conta.") : erroDaMeta(obj.error, pedido.conta, r1);
  if (contaSemPrefixo(String(obj.account_id ?? "")) !== pedido.conta) {
    throw new ErroGerenciador(403, "Esse item não é da conta informada.");
  }
  const r2 = await buscar(deps, `${API}/${pedido.id}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ status: pedido.ativo ? "ACTIVE" : "PAUSED" }).toString(),
  }, pedido.conta);
  const res = (await r2.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number; error_user_msg?: string } };
  if (res.error || res.success === false) throw erroDaMeta(res.error, pedido.conta, r2);
  const r3 = await buscar(deps, `${API}/${pedido.id}?fields=status,effective_status`, { headers: auth }, pedido.conta);
  const depois = (await r3.json().catch(() => ({}))) as { status?: string; effective_status?: string };
  return { nome: String(obj.name ?? pedido.id), status: depois.status ?? null, status_efetivo: depois.effective_status ?? null };
}

// ---------------------------------------------------------------------------------------------
// Orçamento (29/12/2026, diretor: "deixe pra nós poder editar o orçamento aqui por dentro")
// ---------------------------------------------------------------------------------------------

/**
 * Teto de digitação por item, em reais: um zero a mais viraria R$ 50.000,00 por dia na Meta. Quem precisar de mais
 * muda no Gerenciador.
 */
export const ORCAMENTO_MAX = 50_000;

export type TipoOrcamento = "dia" | "total";

export interface PedidoOrcamento {
  conta: string;
  /** Anúncio não tem orçamento: usa o do conjunto ou o da campanha. */
  nivel: "campanha" | "conjunto";
  id: string;
  tipo: TipoOrcamento;
  /** Em reais, já cortado no centavo. */
  valor: number;
}

export function validarPedidoOrcamento(corpo: Record<string, unknown>): PedidoOrcamento {
  const nivel = corpo.nivel;
  if (nivel === "anuncio") throw new ErroGerenciador(400, "Anúncio não tem orçamento: ele usa o do conjunto ou o da campanha.");
  if (nivel !== "campanha" && nivel !== "conjunto") throw new ErroGerenciador(400, "Nível inválido.");
  const id = String(corpo.id ?? "");
  if (!/^\d{5,25}$/.test(id)) throw new ErroGerenciador(400, "Id inválido.");
  const conta = contaSemPrefixo(String(corpo.conta ?? ""));
  if (!/^\d{5,25}$/.test(conta)) throw new ErroGerenciador(400, "Conta inválida.");
  const tipo = corpo.tipo;
  if (tipo !== "dia" && tipo !== "total") throw new ErroGerenciador(400, "Diga se o orçamento é diário ou total.");
  const bruto = typeof corpo.valor === "number" ? corpo.valor : Number.NaN;
  const valor = Math.round(bruto * 100) / 100;
  if (!Number.isFinite(valor) || valor <= 0) throw new ErroGerenciador(400, "Informe um valor maior que zero.");
  if (valor > ORCAMENTO_MAX) throw new ErroGerenciador(400, "O valor passa de R$ 50.000,00. Confira se não sobrou um zero.");
  return { conta, nivel, id, tipo, valor };
}

/** Por que o item não tem o orçamento pedido: ele está no outro nível, ou é do outro tipo. */
export function textoSemOrcamento(p: Pick<PedidoOrcamento, "nivel" | "tipo">, dia: number | null, total: number | null): string {
  if (p.tipo === "dia" && total !== null) return "Este item tem orçamento total na Meta, não diário. Clique em Atualizar e tente de novo.";
  if (p.tipo === "total" && dia !== null) return "Este item tem orçamento diário na Meta, não total. Clique em Atualizar e tente de novo.";
  return p.nivel === "campanha"
    ? "Esta campanha não tem orçamento próprio: ele fica nos conjuntos. Mude em cada conjunto."
    : "Este conjunto usa o orçamento da campanha. Mude na campanha.";
}

export interface OrcamentoFeito {
  nome: string;
  /** O que a Meta tinha antes da troca, em reais. */
  antes: number | null;
  orcamento_dia: number | null;
  orcamento_total: number | null;
}

/**
 * Troca o orçamento diário ou total de uma campanha ou conjunto. Como no pausar: confere NA META que o item é da conta
 * informada, troca só o orçamento do tipo que o item já tem (a Meta não deixa ter os dois, e trocar de diário para
 * total muda a entrega: isso fica no Gerenciador) e relê o valor que ficou.
 */
export async function mudarOrcamento(
  deps: Dependencias,
  conta: ContaMeta | undefined,
  pedido: PedidoOrcamento,
): Promise<OrcamentoFeito> {
  if (!conta) throw new ErroGerenciador(404, "Essa conta de anúncios não está cadastrada no sistema.");
  const auth = { Authorization: `Bearer ${conta.token}` };
  const r1 = await buscar(deps, `${API}/${pedido.id}?fields=account_id,name,daily_budget,lifetime_budget`, { headers: auth }, pedido.conta);
  const obj = (await r1.json().catch(() => ({}))) as {
    account_id?: string; name?: string; daily_budget?: string; lifetime_budget?: string; error?: { message?: string; code?: number };
  };
  if (obj.error) throw obj.error.code === 100 ? new ErroGerenciador(404, "A Meta não achou esse item nessa conta.") : erroDaMeta(obj.error, pedido.conta, r1);
  if (contaSemPrefixo(String(obj.account_id ?? "")) !== pedido.conta) {
    throw new ErroGerenciador(403, "Esse item não é da conta informada.");
  }
  const dia = centavos(obj.daily_budget);
  const total = centavos(obj.lifetime_budget);
  const antes = pedido.tipo === "dia" ? dia : total;
  if (antes === null) throw new ErroGerenciador(409, textoSemOrcamento(pedido, dia, total));
  const campo = pedido.tipo === "dia" ? "daily_budget" : "lifetime_budget";
  const r2 = await buscar(deps, `${API}/${pedido.id}`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ [campo]: String(Math.round(pedido.valor * 100)) }).toString(),
  }, pedido.conta);
  const res = (await r2.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string; code?: number; error_user_msg?: string } };
  if (res.error || res.success === false) throw erroDaMeta(res.error, pedido.conta, r2);
  const r3 = await buscar(deps, `${API}/${pedido.id}?fields=daily_budget,lifetime_budget`, { headers: auth }, pedido.conta);
  const depois = (await r3.json().catch(() => ({}))) as { daily_budget?: string; lifetime_budget?: string };
  // a releitura não trouxe orçamento nenhum: fica o valor pedido, que a Meta já aceitou
  const releu = depois.daily_budget !== undefined || depois.lifetime_budget !== undefined;
  return {
    nome: String(obj.name ?? pedido.id),
    antes,
    orcamento_dia: releu ? centavos(depois.daily_budget) : pedido.tipo === "dia" ? pedido.valor : null,
    orcamento_total: releu ? centavos(depois.lifetime_budget) : pedido.tipo === "total" ? pedido.valor : null,
  };
}

/** O orçamento novo na leitura guardada, como a pausa: quem abrir a aba nos próximos 15 min já vê o valor novo. */
export function aplicarOrcamento(
  dados: DadosDaConta,
  id: string,
  r: Pick<OrcamentoFeito, "orcamento_dia" | "orcamento_total">,
): DadosDaConta {
  const trocar = (l: LinhaMeta): LinhaMeta => (l.id === id ? { ...l, orcamento_dia: r.orcamento_dia, orcamento_total: r.orcamento_total } : l);
  return { campanhas: dados.campanhas.map(trocar), conjuntos: dados.conjuntos.map(trocar), anuncios: dados.anuncios };
}

/** Aplica o orçamento novo em toda leitura guardada da conta que tem o item. Devolve quantas mudaram. */
export async function atualizarOrcamentoGuardado(
  guarda: Guarda,
  pedido: Pick<PedidoOrcamento, "conta" | "id">,
  r: Pick<OrcamentoFeito, "orcamento_dia" | "orcamento_total">,
): Promise<number> {
  let mudaram = 0;
  for (const l of await guarda.leiturasDaConta(pedido.conta)) {
    if (![l.dados.campanhas, l.dados.conjuntos].some((lista) => lista.some((x) => x.id === pedido.id))) continue;
    await guarda.guardarLeitura({ ...l, dados: aplicarOrcamento(l.dados, pedido.id, r) });
    mudaram++;
  }
  return mudaram;
}
