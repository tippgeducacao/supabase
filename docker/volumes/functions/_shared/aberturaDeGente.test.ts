import { describe, expect, it } from "vitest";
import { aberturaDeGente } from "./aberturaDeGente";

const ENTREGA = "2026-12-29T12:00:00Z";
const depois = (s: number) => Date.parse(ENTREGA) + s * 1000;
const GMAIL = "Mozilla/5.0 (Windows NT 5.1; rv:11.0) Gecko Firefox/11.0 (via ggpht.com GoogleImageProxy)";

describe("abertura de gente", () => {
  it("Gmail e navegador, mais de 1 minuto depois: gente", () => {
    expect(aberturaDeGente(GMAIL, ENTREGA, depois(61))).toBe(true);
    expect(aberturaDeGente("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X)", ENTREGA, depois(3600))).toBe(true);
  });
  it("Apple (Mozilla/5.0 puro) e sem aparelho: máquina, a qualquer hora", () => {
    expect(aberturaDeGente("Mozilla/5.0", ENTREGA, depois(86_400))).toBe(false);
    expect(aberturaDeGente(" Mozilla/5.0 ", ENTREGA, depois(86_400))).toBe(false);
    expect(aberturaDeGente(null, ENTREGA, depois(86_400))).toBe(false);
  });
  it("até 1 minuto da entrega, ou sem data de entrega: máquina", () => {
    expect(aberturaDeGente(GMAIL, ENTREGA, depois(60))).toBe(false);
    expect(aberturaDeGente(GMAIL, null, depois(3600))).toBe(false);
  });
});
