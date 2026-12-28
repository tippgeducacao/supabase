/**
 * A abertura foi de gente? (29/12/2026)
 *
 * Duas máquinas abrem e-mail sozinhas:
 *  - a Proteção de Privacidade do Mail da Apple, que baixa a imagem a qualquer hora e se apresenta só como "Mozilla/5.0"
 *    (https://www.mailgun.com/blog/product/bot-detection/);
 *  - o antivírus e o pré-carregamento, logo depois da entrega (medido em 28/12: até 60 s não prevê clique nenhum).
 * O Gmail abre por um servidor do Google ("GoogleImageProxy"), mas só quando a pessoa abre: conta.
 */
export function aberturaDeGente(userAgent: string | null, entregueEm: string | null, agora: number = Date.now()): boolean {
  const ua = (userAgent ?? "").trim();
  if (!ua || ua === "Mozilla/5.0") return false;
  const entrega = entregueEm ? Date.parse(entregueEm) : NaN;
  return Number.isFinite(entrega) && agora - entrega > 60_000;
}
