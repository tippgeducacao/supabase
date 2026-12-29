import { describe, expect, it } from "vitest";
import { conviteUsaModeloSemPos, instituicaoDoConvite, itemDaListaDeAulas } from "./conviteSemPos";

describe("convite de aula sem pós", () => {
  it("só a 1ª mensagem de aula sem pós troca de modelo", () => {
    expect(conviteUsaModeloSemPos(0, null)).toBe(true);
    expect(conviteUsaModeloSemPos(null, undefined)).toBe(true);
    expect(conviteUsaModeloSemPos(1, null)).toBe(false);
    expect(conviteUsaModeloSemPos(0, "pos-1")).toBe(false);
  });
  it("instituição nunca sai vazia", () => {
    expect(instituicaoDoConvite(null)).toBe("PPGVET Educação");
    expect(instituicaoDoConvite("  ")).toBe("PPGVET Educação");
    expect(instituicaoDoConvite("Faculdade A+ Educação")).toBe("Faculdade A+ Educação");
  });
  it("item da lista: com e sem horário, e sem título", () => {
    expect(itemDaListaDeAulas("Aula X ", "13/01/2027", "19:00 - 22:00")).toBe("Aula X — 13/01/2027, 19:00 - 22:00");
    expect(itemDaListaDeAulas("Aula X", "13/01/2027")).toBe("Aula X — 13/01/2027");
    expect(itemDaListaDeAulas(null, "13/01/2027", "")).toBe("aula — 13/01/2027");
  });
});
