/**
 * Convite de aula SEM PÓS vinculada (aula gratuita, palestra) — 28/12/2026. Módulo PURO, coberto
 * por vitest.
 *
 * A carta-convite individual diz "da pós em {{3}}". Sem pós, o parâmetro saía vazio, a Meta
 * recusaria o envio e, na 3ª tentativa, o convite caía no Crítico. Nesses casos a 1ª mensagem usa
 * o modelo do convite em lote, que só cita as aulas e não fala de pós.
 */

/** Pós sem o campo `instituicao` preenchido: o nome que o professor já conhece. */
export const INSTITUICAO_PADRAO = "PPGVET Educação";

export function instituicaoDoConvite(instituicao: string | null | undefined): string {
  return String(instituicao ?? "").trim() || INSTITUICAO_PADRAO;
}

/** 1ª mensagem (não cobrança) de uma aula sem pós. */
export function conviteUsaModeloSemPos(
  followupCount: number | null | undefined,
  posGraduacaoId: string | null | undefined,
): boolean {
  return (followupCount ?? 0) === 0 && !posGraduacaoId;
}

/** Item da lista de aulas. O horário só entra quando a mensagem é de uma aula só. */
export function itemDaListaDeAulas(
  titulo: string | null | undefined,
  dataCurta: string,
  horario?: string | null,
): string {
  const h = String(horario ?? "").trim();
  return `${String(titulo ?? "").trim() || "aula"} — ${dataCurta}${h ? `, ${h}` : ""}`;
}
