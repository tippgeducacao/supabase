import { describe, expect, it } from "vitest";
import { CHANCE_MAXIMA, MOLDES, chanceFinal, ordenarVariacoes, tetoDaChance } from "./chanceUtilidade";

// Textos reais aprovados como UTILIDADE na cadência por pós (nov/2026).
const T1_APROVADO = "Oii {{1}}, tudo bem?\n\nJá estou com seu cadastro na nossa Pós-graduação em Postura Comercial, sou o monitor responsável pelo seu atendimento!\n\nMe fala, hoje você já trabalha com postura comercial?\n\nConsegue me retornar?";
const T7_APROVADO = "Oi, {{1}}! Sobre a Pós em Postura Comercial, em que você se cadastrou: o professor Guilherme Freitas, zootecnista e auditor de bem-estar animal em granjas de postura, dá aulas no curso.\n\nNa sua empresa, já se fala em cage-free?";

describe("tetoDaChance", () => {
  it("texto no molde aprovado não tem teto", () => {
    expect(tetoDaChance(T1_APROVADO).teto).toBe(CHANCE_MAXIMA);
    expect(tetoDaChance(T7_APROVADO).teto).toBe(CHANCE_MAXIMA);
  });

  it("palavra de venda derruba, inclusive com acento no começo da palavra", () => {
    expect(tetoDaChance("Oi, {{1}}! Sobre o seu cadastro: são as últimas vagas. Quer?").teto).toBe(20);
    expect(tetoDaChance("Oi, {{1}}! Sobre o seu cadastro: são os últimos dias. Quer?").motivo).toMatch(/últimas/);
    expect(tetoDaChance("Sobre o seu cadastro, {{1}}: os valores reajustam em janeiro. Posso te mandar?").motivo).toMatch(/valor|reajuste/);
    expect(tetoDaChance("Sobre o seu cadastro, {{1}}: a turma começa em 01/03. Quer seguir?").motivo).toMatch(/data da turma/);
    expect(tetoDaChance("Sobre o seu cadastro, {{1}}: tem bolsa vinculada. Quer saber?").teto).toBe(20);
  });

  it("não confunde pedaço de palavra com palavra de venda", () => {
    // "vagaroso" não é "vaga"; "valorizar" não é "valor".
    expect(tetoDaChance("Sobre o seu cadastro, {{1}}: o campo valoriza quem anda vagaroso e mede tudo. Faz sentido?").teto).toBe(CHANCE_MAXIMA);
  });

  it("sem dizer o que a pessoa começou logo no início, teto 40", () => {
    expect(tetoDaChance("Oi, {{1}}! O Brasil produziu 62 bilhões de ovos em 2025. Você acompanha esse número?").teto).toBe(40);
  });

  it("sem pergunta no fim, teto 60", () => {
    expect(tetoDaChance("Oi, {{1}}! Recebi o seu cadastro na Pós em Bovinos. Fico no aguardo.").teto).toBe(60);
    // Com botões, "me diz no botão abaixo:" também pede resposta (molde do 5º toque).
    expect(tetoDaChance("Oi, {{1}}! Estou acompanhando o seu cadastro na Pós em Bovinos. Me diz no botão:", { temBotoes: true }).teto).toBe(CHANCE_MAXIMA);
  });
});

describe("chanceFinal", () => {
  it("respeita a régua do molde mais a folga", () => {
    expect(chanceFinal(80, "conteudo_pergunta", T7_APROVADO, "x").chance).toBe(MOLDES.conteudo_pergunta.base + 20);
    expect(chanceFinal(90, "cadastro_pergunta", T1_APROVADO, "x").chance).toBe(90);
    expect(chanceFinal(100, "encerramento", T1_APROVADO, "x").chance).toBe(CHANCE_MAXIMA);
  });

  it("sem número da IA vale a base; molde desconhecido vira conteúdo", () => {
    expect(chanceFinal("abc", "cadastro_pergunta", T1_APROVADO, "").chance).toBe(MOLDES.cadastro_pergunta.base);
    expect(chanceFinal(90, "inventado", T1_APROVADO, "").chance).toBe(MOLDES.conteudo_pergunta.base + 20);
  });

  it("o teto das regras vence a IA e explica o porquê", () => {
    const r = chanceFinal(88, "cadastro_pergunta", "Oi, {{1}}! Sobre o seu cadastro: são os últimos dias. Quer?", "A IA achou ótimo.");
    expect(r.chance).toBe(20);
    expect(r.motivo).toMatch(/últimas/);
  });

  it("nunca dá zero", () => {
    expect(chanceFinal(0, "cena", T1_APROVADO, "").chance).toBe(1);
  });
});

describe("ordenarVariacoes", () => {
  const v = (corpo: string, chance: number) => ({ angulo: "a", corpo, exemplos: [], chance, motivo: "" });
  it("tira repetida e vazia, ordena da maior chance e fica com 3", () => {
    const r = ordenarVariacoes([v("A", 40), v("B", 90), v(" b ", 70), v("", 99), v("C", 60), v("D", 80)]);
    expect(r.map((x) => x.corpo)).toEqual(["B", "D", "C"]);
  });
});
