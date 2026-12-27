import { describe, expect, it } from "vitest";
import { juntarDestinatarios } from "./relatorioTimeDestinatarios.ts";

const dono = { canon: "4699990001", nome: "Dono", profile_id: "a" };
const gestor = { canon: "4699990002", nome: "Gestor", profile_id: "b" };

describe("quem recebe o Relatório do time", () => {
  it("junta os donos com quem só recebe, dono primeiro", () => {
    expect(juntarDestinatarios([dono], [gestor]).map((d) => d.nome)).toEqual(["Dono", "Gestor"]);
  });
  it("o mesmo telefone nas duas listas recebe uma vez só, como dono", () => {
    const r = juntarDestinatarios([dono], [{ ...dono, nome: "Repetido" }, gestor]);
    expect(r).toHaveLength(2);
    expect(r[0].nome).toBe("Dono");
  });
  it("sem dono marcado, quem só recebe ainda recebe", () => {
    expect(juntarDestinatarios([], [gestor])).toEqual([gestor]);
  });
  it("ninguém nas duas listas = envio desligado", () => {
    expect(juntarDestinatarios([], [])).toEqual([]);
  });
});
