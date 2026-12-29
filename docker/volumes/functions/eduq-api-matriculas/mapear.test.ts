import { describe, expect, it } from "vitest";
import { dataIso, paraItem } from "./mapear";

describe("consulta 6 da EDUQ (status dos alunos)", () => {
  it("lê a linha como a EDUQ manda", () => {
    expect(paraItem({
      id_aluno: "2736", nome_aluno: "X", cpf: "000.000.000-00", curso: "Produção de Suínos",
      turma_periodo_atual: "Produção de Suínos | Turma 01/26 #02", status_matricula: "40",
      data_matricula: "2026-03-26T00:00:00", data_status: "2026-04-23T00:00:00",
      motivo_cancelamento_trancamento: "Atestado Medico",
    })).toEqual({
      id_aluno: 2736, nome: "X", turma: "Produção de Suínos | Turma 01/26 #02", status_codigo: 40,
      curso: "Produção de Suínos", cpf: "000.000.000-00", data_matricula: "2026-03-26",
      data_status: "2026-04-23", motivo: "Atestado Medico",
    });
  });

  it("descarta linha sem aluno ou sem turma", () => {
    expect(paraItem({ id_aluno: "", turma_periodo_atual: "T" })).toBeNull();
    expect(paraItem({ id_aluno: "abc", turma_periodo_atual: "T" })).toBeNull();
    expect(paraItem({ id_aluno: 10, turma_periodo_atual: "  " })).toBeNull();
  });

  it("código que não é número vira nulo, motivo vazio vira nulo", () => {
    const i = paraItem({ id_aluno: 1, turma_periodo_atual: "T", status_matricula: "?", motivo_cancelamento_trancamento: "" });
    expect(i?.status_codigo).toBeNull();
    expect(i?.motivo).toBeNull();
  });

  it("datas ISO e pt-BR", () => {
    expect(dataIso("2025-10-14T00:00:00")).toBe("2025-10-14");
    expect(dataIso("14/10/2025")).toBe("2025-10-14");
    expect(dataIso("")).toBeNull();
    expect(dataIso("ontem")).toBeNull();
  });
});
