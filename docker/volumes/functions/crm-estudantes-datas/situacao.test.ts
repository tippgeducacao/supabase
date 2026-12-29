import { describe, expect, it } from "vitest";
import { limiteFormatura } from "../crm-agente-sdr/elegibilidadeFormatura.ts";
import { calcular, chamarAPartirDe, limiteDeHoje, type Pendente } from "./situacao.ts";

const dez = new Date("2026-12-29T15:00:00Z");
const jan = new Date("2027-01-04T15:00:00Z");
const p = (x: Partial<Pendente>): Pendente => ({
  canon: "4699999999", concluida: "cursando", tempo: null, ficha_em: "2026-12-01T12:00:00Z", campo_data: null, campo_em: null,
  retorno_motivo: null, retorno_em: null, formatura: null, origem: null, ficha_tempo: null, ficha_concluida: null,
  ficha_lida_em: null, ...x,
});

describe("quando chamar", () => {
  it.each([
    ["2027-04-30", "2027-01-01"], ["2027-06-30", "2027-03-01"], ["2027-07-31", "2027-04-01"], ["2027-11-30", "2027-08-01"],
    ["2027-12-31", "2027-08-01"], ["2028-01-31", "2027-08-01"], ["2028-02-29", "2027-11-01"],
  ])("forma em %s, chama a partir de %s", (formatura, chamar) => expect(chamarAPartirDe(formatura)).toBe(chamar));

  it("é sempre o primeiro dia em que a régua da IA aceita a pessoa", () => {
    for (let m = 0; m < 24; m++) {
      const formatura = new Date(Date.UTC(2027, m + 4, 0));
      const dia = new Date(`${chamarAPartirDe(formatura.toISOString().slice(0, 10))}T15:00:00Z`);
      expect(limiteFormatura(dia) >= formatura).toBe(true);
      expect(limiteFormatura(new Date(dia.getTime() - 86_400_000)) >= formatura).toBe(false);
    }
  });
});

describe("situação do estudante", () => {
  it("usa o prazo de matrícula da IA, que não abre o ano inteiro em janeiro", () => {
    expect([limiteDeHoje(dez), limiteDeHoje(jan)]).toEqual(["2027-03-31", "2027-04-30"]);
    expect(calcular(p({ tempo: "12/2027" }), dez)).toMatchObject({ situacao: "espera", formatura: "2027-12-31", chamar_a_partir: "2027-08-01" });
    expect(calcular(p({ tempo: "12/2027" }), jan)).toMatchObject({ situacao: "espera", chamar_a_partir: "2027-08-01" });
    expect(calcular(p({ tempo: "12/2027" }), new Date("2027-08-02T15:00:00Z"))).toMatchObject({ situacao: "cabe" });
  });

  it("'em 2 anos' conta de quando a pessoa disse, mesmo com a ficha regravada depois", () => {
    const lida = { ficha_tempo: "em 2 anos", ficha_concluida: "cursando", ficha_lida_em: "2026-12-01T12:00:00Z", formatura: "2028-12-31", origem: "ficha" as const };
    expect(calcular(p({ tempo: "em 2 anos", ficha_em: "2027-06-01T12:00:00Z", ...lida }), new Date("2027-06-02T12:00:00Z")))
      .toMatchObject({ formatura: "2028-12-31", ficha_em: "2026-12-01T12:00:00Z" });
  });

  it("a correção à mão vale sobre a conversa antiga, e a conversa nova vale sobre a correção", () => {
    const campo = { campo_data: "2029-06-30", campo_em: "2026-12-20T12:00:00Z" };
    expect(calcular(p({ tempo: "12/2027", ...campo }), dez)).toMatchObject({ formatura: "2029-06-30", origem: "campo" });
    expect(calcular(p({ tempo: "12/2027", ficha_em: "2026-12-28T12:00:00Z", ...campo }), dez)).toMatchObject({ formatura: "2027-12-31", origem: "ficha" });
    // A ficha foi regravada depois, mas dizendo o mesmo: a correção continua valendo.
    expect(calcular(p({
      tempo: "12/2027", ficha_em: "2026-12-28T12:00:00Z", ficha_tempo: "12/2027", ficha_concluida: "cursando",
      ficha_lida_em: "2026-12-01T12:00:00Z", ...campo,
    }), dez)).toMatchObject({ formatura: "2029-06-30", origem: "campo" });
  });

  it("sem data: espera um dia antes de concluir, e não apaga a data conhecida", () => {
    expect(calcular(p({ ficha_em: "2026-12-29T14:00:00Z" }), dez)).toBeNull();
    expect(calcular(p({}), dez)).toMatchObject({ situacao: "sem_data", chamar_a_partir: null });
    expect(calcular(p({ tempo: "5º período" }), dez)).toMatchObject({ situacao: "sem_data" });
    expect(calcular(p({ formatura: "2028-06-30", origem: "ficha" }), dez)).toMatchObject({ situacao: "espera", formatura: "2028-06-30" });
  });

  it("limpar o campo à mão tira a data", () => {
    expect(calcular(p({ formatura: "2028-06-30", origem: "campo" }), dez)).toMatchObject({ situacao: "sem_data", formatura: null });
  });

  it("terminou, não estuda, ou nunca disse que estuda", () => {
    expect(calcular(p({ concluida: "sim", tempo: "12/2025" }), dez)).toMatchObject({ situacao: "formado" });
    expect(calcular(p({ concluida: "nao" }), dez)).toMatchObject({ situacao: "nao_estudante" });
    expect(calcular(p({ concluida: null }), dez)).toMatchObject({ situacao: "nao_estudante" });
    expect(calcular(p({ concluida: null, tempo: "2019" }), dez)).toMatchObject({ situacao: "nao_estudante" });
  });

  it("quem só tem o retorno agendado: a data sai do motivo", () => {
    expect(calcular(p({ concluida: null, ficha_em: null, retorno_motivo: "forma em 06/2028 [formatura]", retorno_em: "2026-10-01T12:00:00Z" }), dez))
      .toMatchObject({ formatura: "2028-06-30", origem: "retorno", situacao: "espera" });
    expect(calcular(p({ concluida: null, ficha_em: null, retorno_motivo: "ainda cursando [formatura]" }), dez)).toMatchObject({ situacao: "sem_data" });
  });

  it("formatura que passou enquanto esperava: ainda é chamada, quem confirma é a pessoa", () => {
    expect(calcular(p({ tempo: "11/2026", ficha_em: "2026-08-01T12:00:00Z" }), dez))
      .toMatchObject({ situacao: "cabe", formatura: "2026-11-30", chamar_a_partir: "2026-08-01" });
  });
});
