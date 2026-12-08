/**
 * "A palavra final é do Pedagógico" (03/12/2026): o que o robô de professores pode mandar
 * sozinho e o que espera o clique de alguém. Módulo PURO, coberto por vitest.
 *
 *   Sai sozinho  → o convite que o Pedagógico já aprovou (1ª mensagem), a 1ª mensagem ao
 *                  reserva que ele acionou, os lembretes da aula confirmada e o link da sala.
 *   Espera clique → a cobrança de quem não respondeu (2ª mensagem em diante) e o pós-aula.
 *
 * Nada aqui envia. A confirmação chega pela RPC `ped_v2_convites_enviar_confirmados`.
 */

export const STATUS_COBRANCA = ["fase1_titular_aguardando", "fase1b_reserva_aguardando"] as const;

/** Lembretes e link: a aula já foi confirmada, saem no automático. */
export const STATUS_AUTOMATICOS = [
  "fase2_reconfirmacao_30d",
  "fase2_reconfirmacao_14d",
  "fase2_reconfirmacao_7d",
  "fase2_lembrete_1d",
  "dia_aula_manha_enviado",
  "dia_aula_link_enviado",
] as const;

export function precisaConfirmacao(status: string, followupCount: number | null | undefined): boolean {
  if (status === "pos_aula_realizada") return true;
  if ((STATUS_COBRANCA as readonly string[]).includes(status)) return (followupCount ?? 0) > 0;
  return false;
}

/**
 * Filtro do cron, aplicado no BANCO (não depois de ler). O lote é de 50, do mais antigo para
 * o mais novo: se o que espera confirmação entrasse na leitura, uma fila parada ocuparia as
 * 50 vagas e o link da sala de hoje deixaria de sair.
 */
export function filtroAutomaticoPostgrest(): string {
  return `status.in.(${STATUS_AUTOMATICOS.join(",")}),` +
    `and(status.in.(${STATUS_COBRANCA.join(",")}),followup_count.eq.0)`;
}

/** Cadências presas à DATA da aula: se a aula mudou de dia, a mensagem é outra e pode sair. */
const CADENCIAS_POR_DATA = new Set([
  "lembrete_30d", "lembrete_7d", "lembrete_1d", "dia_aula_manha", "dia_aula_link", "pos_aula_status",
]);

/**
 * Guard anti-repetição: devolve o envio que bloqueia, ou null.
 * Envio antigo sem a data gravada continua bloqueando (na dúvida, não repete).
 */
export function envioQueBloqueia(
  enviados: Array<{ created_at: string; payload?: any }>,
  cadencia: string,
  aulaData: string | null | undefined,
): { created_at: string } | null {
  for (const e of enviados) {
    const dataDoEnvio = e.payload?.aula_data;
    const outraData = CADENCIAS_POR_DATA.has(cadencia) && !!dataDoEnvio && !!aulaData && dataDoEnvio !== aulaData;
    if (!outraData) return e;
  }
  return null;
}

/** Última mensagem enviada e sem resposta: PARA. Quem aciona o reserva é o Pedagógico, na tela. */
export function aposUltimaCobranca(status: string): {
  status: "esgotado_sem_titular" | "esgotado_sem_titular_nem_reserva";
  campoDecisao: "decisao_fase1_em" | "decisao_fase1b_em";
} {
  return status === "fase1b_reserva_aguardando"
    ? { status: "esgotado_sem_titular_nem_reserva", campoDecisao: "decisao_fase1b_em" }
    : { status: "esgotado_sem_titular", campoDecisao: "decisao_fase1_em" };
}

/** Ids confirmados que vieram no corpo da chamada (só uuid, sem repetir, no máximo `max`). */
export function idsConfirmados(bruto: unknown, max = 50): string[] {
  if (!Array.isArray(bruto)) return [];
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return [...new Set(bruto.filter((x): x is string => typeof x === "string" && uuid.test(x)))].slice(0, max);
}
