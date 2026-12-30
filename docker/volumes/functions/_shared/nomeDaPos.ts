/**
 * Nome da pós como o PROFESSOR lê nas mensagens da gravação (o convite da Fila e a régua).
 *
 * Tira do começo "MBA em" (a casa não usa mais "MBA" desde 16/06/2026) e "Pós-graduação em" (os
 * modelos já dizem "Pós-graduação em …" ou "curso …"), e tira do fim o código da edição
 * ("… 2026.03", "… 2027", "… — 2026.03"; só ano 20xx, para "ISO 9001" ficar). Sobrando nada, fica o
 * nome original.
 *
 * É a mesma regra da função SQL `public.ped_pos_nome_para_professor`, que a régua usa
 * (`ped_gravacao_ctx`). Mudou uma, mude a outra: o teste ao lado traz os nomes reais e os de borda.
 * A Fila e a planilha continuam com o nome completo, porque a equipe precisa da edição.
 */
export function nomeDaPosParaProfessor(nome: string | null | undefined): string {
  const cru = String(nome ?? "").trim();
  const limpo = cru
    .replace(/^\s*(mba|p[óo]s[- ]?gradua[çc][ãa]o)\s+(em|de|na|no)\s+/iu, "")
    .replace(/\s*[-–—]?\s+20\d{2}(\.\d{1,2})?\s*$/u, "")
    .trim();
  return limpo || cru;
}
