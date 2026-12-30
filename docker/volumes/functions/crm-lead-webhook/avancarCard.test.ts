import { describe, expect, it } from "vitest";
import { decidirAvanco, decidirPelaLista, etapasDeOrigem } from "./avancarCard.ts";

const PRE = "828ab123-35fc-4bd6-accb-2d39455d0744";
const EDITAL = "0f8044a0-5d1e-497d-b9cf-4515b6b93b5b";

describe("etapasDeOrigem", () => {
  it("sem a opção (todas as webhooks antigas) = desligada", () => {
    expect(etapasDeOrigem({})).toEqual([]);
    expect(etapasDeOrigem(undefined)).toEqual([]);
    expect(etapasDeOrigem({ avancarDe: "não-é-lista" })).toEqual([]);
  });
  it("guarda só uuid, sem repetir", () => {
    expect(etapasDeOrigem({ avancarDe: [PRE, PRE, "x", 3, null, EDITAL] })).toEqual([PRE, EDITAL]);
  });
});

describe("decidirAvanco — só anda para a frente", () => {
  it("pré-inscrição (0) → inscrição do edital (1) move", () => {
    expect(decidirAvanco(0, 1)).toBe("mover");
  });
  it("já na etapa da ação: recadastro, sem mover", () => {
    expect(decidirAvanco(1, 1)).toBe("recadastro");
  });
  it("card mais à frente nunca volta (pré-inscrição repetida depois do edital)", () => {
    expect(decidirAvanco(5, 0)).toBe("recadastro");
  });
  it("ordem desconhecida não move", () => {
    expect(decidirAvanco(null, 1)).toBe("recadastro");
    expect(decidirAvanco(0, undefined)).toBe("recadastro");
  });
});

describe("decidirPelaLista — checkout do 1.0 com as etapas do fim", () => {
  const etapas = [
    { id: "novo", ordem: 1 }, { id: "cadastrou", ordem: 2 }, { id: "gerou", ordem: 3 }, { id: "dia3", ordem: 7 },
    { id: "reuniao", ordem: 35 }, { id: "comprou", ordem: 37 },
    { id: "respondeu", ordem: 900, papel: "respondeu" }, { id: "arquivados", ordem: 902, papel: "arquivados" },
  ];
  it("de Respondeu ou Arquivados, só a compra puxa o card", () => {
    expect(decidirPelaLista("respondeu", "comprou", etapas)).toBe("mover");
    expect(decidirPelaLista("arquivados", "comprou", etapas)).toBe("mover");
    expect(decidirPelaLista("respondeu", "cadastrou", etapas)).toBe("recadastro");
    expect(decidirPelaLista("respondeu", "gerou", etapas)).toBe("recadastro");
  });
  it("etapa comum segue a ordem do funil, como antes", () => {
    expect(decidirPelaLista("novo", "cadastrou", etapas)).toBe("mover");
    expect(decidirPelaLista("dia3", "cadastrou", etapas)).toBe("recadastro");
    expect(decidirPelaLista("dia3", "comprou", etapas)).toBe("mover");
  });
  it("etapa apagada ou destino desconhecido não move", () => {
    expect(decidirPelaLista("sumiu", "comprou", etapas)).toBe("recadastro");
    expect(decidirPelaLista("respondeu", "sumiu", etapas)).toBe("recadastro");
  });
});
