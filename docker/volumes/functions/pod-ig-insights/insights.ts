// Regras puras da edge pod-ig-insights (Instagram dos podcasts). Sem Deno.*: roda no vitest.
// Doc: developers.facebook.com/docs/instagram-platform/api-reference/instagram-user/insights
// - métricas de conta com metric_type=total_value, period=day; consulta em pedaços de até 30 dias
//   (o limite que a ig-period-metrics já usa) e a Meta só guarda 90 dias de métrica de conta;
// - follows_and_unfollows: total_value com breakdown follow_type (FOLLOWER/NON_FOLLOWER/UNKNOWN), soma entre
//   pedaços; não vem para conta com menos de 100 seguidores;
// - follower_demographics: period=lifetime, timeframe obrigatório, breakdown age|gender|city|country,
//   não vem para conta com menos de 100 seguidores.

/** Somam entre pedaços do período. */
export const METRICAS_SOMAVEIS = [
  "views", "likes", "comments", "shares", "saves", "replies", "reposts", "total_interactions", "profile_links_taps",
  // Visitas ao perfil. Nunca somar o `profile_views` do ig_profile_metrics_daily: cada linha lá já é o total de 30 dias (30/12/2026).
  "profile_views",
] as const;
/** Contam pessoa única: só valem com o período inteiro numa consulta (até 30 dias). */
export const METRICAS_UNICAS = ["reach", "accounts_engaged"] as const;

export interface Pedaco { since: number; until: number }

const MS_DIA = 86_400_000;
const inicioDoDia = (ymd: string) => Date.parse(`${ymd}T00:00:00-03:00`);

/** Divide [de, ate] (dias de São Paulo, inclusive) em pedaços de até `max` dias, em segundos unix. */
export function pedacosDoPeriodo(de: string, ate: string, max = 30): Pedaco[] {
  const pedacos: Pedaco[] = [];
  const fim = inicioDoDia(ate) + MS_DIA;
  for (let ini = inicioDoDia(de); ini < fim; ini += max * MS_DIA) {
    pedacos.push({ since: Math.floor(ini / 1000), until: Math.floor(Math.min(ini + max * MS_DIA, fim) / 1000) - 1 });
  }
  return pedacos;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- resposta livre da Graph API
type Json = any;

/** Valor de uma métrica com total_value (ou a soma da série, nas que vêm por dia). */
export function valorTotal(m: Json): number {
  if (m?.total_value?.value !== undefined) return Number(m.total_value.value) || 0;
  if (Array.isArray(m?.values)) return m.values.reduce((s: number, v: Json) => s + (Number(v?.value) || 0), 0);
  return 0;
}

/** { metrica: valor } de uma resposta de insights. */
export function lerMetricas(resposta: Json): Record<string, number> {
  const saida: Record<string, number> = {};
  for (const m of resposta?.data ?? []) saida[m.name] = valorTotal(m);
  return saida;
}

/** [{ chave, valor }] de uma métrica com breakdown, do maior para o menor. */
export function lerQuebra(resposta: Json): { chave: string; valor: number }[] {
  const resultados = resposta?.data?.[0]?.total_value?.breakdowns?.[0]?.results ?? [];
  return resultados
    .map((r: Json) => ({ chave: String(r?.dimension_values?.[0] ?? ""), valor: Number(r?.value) || 0 }))
    .sort((a: { valor: number }, b: { valor: number }) => b.valor - a.valor);
}

/** Soma quebras de vários pedaços por chave (follows_and_unfollows: FOLLOWER = seguiu, NON_FOLLOWER = deixou). */
export function somarQuebras(listas: { chave: string; valor: number }[][]): Record<string, number> {
  const saida: Record<string, number> = {};
  for (const l of listas) for (const { chave, valor } of l) saida[chave] = (saida[chave] ?? 0) + valor;
  return saida;
}

export function somar(alvo: Record<string, number>, mais: Record<string, number>) {
  for (const [k, v] of Object.entries(mais)) alvo[k] = (alvo[k] ?? 0) + v;
  return alvo;
}

/**
 * Soma os pedaços do período. Métrica que faltou em algum pedaço (a Meta recusou ou falhou) sai do total: a tela mostra "—" em vez
 * de um número menor que o real sem aviso.
 */
export function somarPedacos(parciais: Record<string, number>[]): Record<string, number> {
  const total = parciais.reduce<Record<string, number>>((t, p) => somar(t, p), {});
  for (const k of Object.keys(total)) if (parciais.some((p) => !(k in p))) delete total[k];
  return total;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Valida o pedido da tela. Devolve a mensagem de erro, ou null. */
export function erroDoPedido(de: unknown, ate: unknown, contas: unknown): string | null {
  if (typeof de !== "string" || typeof ate !== "string" || !YMD.test(de) || !YMD.test(ate)) return "Período inválido.";
  if (de > ate) return "O início do período é depois do fim.";
  if ((inicioDoDia(ate) - inicioDoDia(de)) / MS_DIA > 400) return "Período maior que 400 dias.";
  if (!Array.isArray(contas) || !contas.length || contas.length > 10 || contas.some((c) => typeof c !== "string")) return "Contas inválidas.";
  return null;
}
