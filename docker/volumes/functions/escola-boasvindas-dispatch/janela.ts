/** Lead mais velho que isso não recebe: a aula dele já passou. */
export const JANELA_DIAS = 3;
/** Teto do reenvio manual (`?desde=`): nunca mais que isto para trás. */
export const DESDE_MAXIMO_DIAS = 60;

/**
 * Desde quando procurar inscritos. Padrão: os últimos JANELA_DIAS (o cron). `?desde=AAAA-MM-DD`
 * (24/12/2026) reabre a janela para o reenvio de quem ficou sem o e-mail quando as páginas novas
 * de aula.ppgvet.com.br/aulas.ppgvet.com.br ficaram fora da régua (01/12 a 24/12/2026). O
 * livro-razão continua impedindo repetição; a data é limitada a DESDE_MAXIMO_DIAS.
 */
export function desdeDoPedido(param: string | null, agora: Date = new Date()): string {
  const padrao = new Date(agora.getTime() - JANELA_DIAS * 86_400_000);
  if (!param || !/^\d{4}-\d{2}-\d{2}$/.test(param)) return padrao.toISOString();
  const pedido = new Date(`${param}T00:00:00-03:00`);
  if (Number.isNaN(pedido.getTime()) || pedido > agora) return padrao.toISOString();
  const minimo = new Date(agora.getTime() - DESDE_MAXIMO_DIAS * 86_400_000);
  return (pedido < minimo ? minimo : pedido).toISOString();
}
