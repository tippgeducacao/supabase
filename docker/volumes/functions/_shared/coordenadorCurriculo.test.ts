import { describe, expect, it } from "vitest";
import {
  MAX_TOPICOS,
  SCHEMA_CURRICULO,
  cadastroSuficiente,
  normalizarCurriculo,
  pedidoDoCurriculo,
  textoDoProfessor,
} from "./coordenadorCurriculo";
import { bioDoCoordenadorNaPos } from "./materialDaPos";

const BIO = "Médica Veterinária e Doutora em Clínica de Felinos pela USP, com 15 anos de atendimento a gatos.";

describe("textoDoProfessor", () => {
  it("leva bio, tópicos e histórico, e pula a recusa da IA", () => {
    const t = textoDoProfessor({
      nome: "Ana",
      titulacao: "Doutora",
      descricao_ia: "Não consigo gerar a mini-biografia sem dados suficientes para isso, desculpe.",
      bio_curta: BIO,
      curriculo_topicos: [{ titulo: "Titulação", texto: "Doutora em Felinos" }, { titulo: "", texto: "x" }],
      historico_profissional: { experiencias: [{ cargo: "Professora", instituicao: "USP" }], atuacoes: [{ tipo: "Clínica", descricao: "felinos" }] },
    });
    expect(t).toContain(BIO);
    expect(t).not.toMatch(/Não consigo/);
    expect(t).toContain("- Titulação: Doutora em Felinos");
    expect(t).not.toContain("- : x");
    expect(t).toContain("Professora — USP");
    expect(t).toContain("Clínica felinos");
  });
  it("cadastro vazio não basta para gerar", () => {
    expect(cadastroSuficiente({ nome: "Ana" })).toBe(false);
    expect(cadastroSuficiente({ nome: "Ana", bio_curta: BIO, titulacao: "Doutora em Clínica de Felinos" })).toBe(true);
  });
});

describe("pedidoDoCurriculo", () => {
  it("inclui a orientação só quando há", () => {
    expect(pedidoDoCurriculo("M", "P", "Medicina Felina", "")).not.toContain("Pedido do Pedagógico");
    expect(pedidoDoCurriculo("M", "P", "Medicina Felina", "destaque a clínica")).toContain("destaque a clínica");
  });
});

describe("normalizarCurriculo", () => {
  it("limpa, corta e aceita só tópicos completos", () => {
    const r = normalizarCurriculo({
      mini_bio: `  ${BIO}\n  Segunda frase.  `,
      topicos: [...Array.from({ length: 8 }, (_, i) => ({ titulo: `T${i}`, texto: `x${i}` })), { titulo: "", texto: "y" }],
      lacunas: ["falta o Lattes", ""],
    });
    expect(r.mini_bio).toBe(`${BIO} Segunda frase.`);
    expect(r.topicos).toHaveLength(MAX_TOPICOS);
    expect(r.lacunas).toEqual(["falta o Lattes"]);
  });
  it("recusa vira erro em vez de texto", () => {
    expect(() => normalizarCurriculo({ mini_bio: "Infelizmente não foi possível gerar.", topicos: [] })).toThrow();
    expect(normalizarCurriculo({ mini_bio: "Não consigo.", topicos: [{ titulo: "A", texto: "b" }] }).mini_bio).toBe("");
  });
  it("schema exige os três campos", () => {
    expect(SCHEMA_CURRICULO.required).toEqual(["mini_bio", "topicos", "lacunas"]);
  });
});

describe("bioDoCoordenadorNaPos (mesma regra do SQL)", () => {
  const cur = { professor_id: "p1", mini_bio: " Bio do curso ", topicos: [] };
  it("vale só para o coordenador atual e dono da versão", () => {
    expect(bioDoCoordenadorNaPos(cur, "p1", "p1")).toBe("Bio do curso");
    expect(bioDoCoordenadorNaPos(cur, "p2", "p2")).toBeNull();
    expect(bioDoCoordenadorNaPos(cur, "p1", "p2")).toBeNull();
    expect(bioDoCoordenadorNaPos(null, "p1", "p1")).toBeNull();
  });
  it("só tópicos: vira texto corrido; nada: null", () => {
    expect(bioDoCoordenadorNaPos({ professor_id: "p1", topicos: [{ titulo: "A", texto: "b" }, { titulo: "C", texto: "d" }] }, "p1", "p1")).toBe("A: b; C: d");
    expect(bioDoCoordenadorNaPos({ professor_id: "p1", mini_bio: "", topicos: [] }, "p1", "p1")).toBeNull();
  });
});
