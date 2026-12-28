import { describe, expect, it } from "vitest";
import {
  MAX_LOTES,
  aprovadasNaCega,
  aprovadasNoJuiz,
  normalizarDescritivas,
  proximoTipo,
  escolherPrograma,
  estadoDepoisDoLote,
  fichaSemVisual,
  motivoParaPular,
  normalizarQuestoes,
  tamanhoDoLote,
  SLUGS_COM_FICHA_NO_CODIGO,
  entraSemFicha,
  textoDaApresentacao,
  textoDoPerfil,
  type Candidato,
  type ConfigQuiz,
} from "./comercialQuizGeracao.ts";
import { SISTEMA_TO_WELLINTON } from "../../../src/lib/comercialSlugMap.ts";

const agora = new Date("2026-11-10T12:00:00Z");
const minAtras = (m: number) => new Date(agora.getTime() - m * 60_000).toISOString();

function cfg(p: Partial<ConfigQuiz>): ConfigQuiz {
  return {
    origem: "automatico",
    ativo: false,
    geracao_status: "parcial",
    geracao_tentada_em: minAtras(30),
    geracao_lotes: 1,
    ativado_auto_em: null,
    ...p,
  };
}
function cand(programId: string, config: ConfigQuiz | null, fichaAtualizadaEm: string | null = minAtras(60 * 24 * 30)): Candidato {
  return { programId, slug: programId, nome: programId, fichaAtualizadaEm, config };
}

describe("motivoParaPular", () => {
  it("pós sem config entra na fila", () => {
    expect(motivoParaPular(cand("x", null), agora)).toBeNull();
  });
  it("quiz feito à mão também entra (a edge só acrescenta até 150 + 20)", () => {
    expect(motivoParaPular(cand("x", cfg({ origem: "manual", geracao_status: null })), agora)).toBeNull();
  });
  it("rodada em curso trava; morta há mais de 15 min é retomada", () => {
    expect(motivoParaPular(cand("x", cfg({ geracao_status: "gerando", geracao_tentada_em: minAtras(5) })), agora)).not.toBeNull();
    expect(motivoParaPular(cand("x", cfg({ geracao_status: "gerando", geracao_tentada_em: minAtras(20) })), agora)).toBeNull();
  });
  it("sem_conteudo espera a ficha mudar (ou 1 dia)", () => {
    const c = cfg({ geracao_status: "sem_conteudo", geracao_tentada_em: minAtras(60) });
    expect(motivoParaPular(cand("x", c, minAtras(120)), agora)).not.toBeNull();
    expect(motivoParaPular(cand("x", c, minAtras(10)), agora)).toBeNull();
    expect(motivoParaPular(cand("x", cfg({ geracao_status: "sem_conteudo", geracao_tentada_em: minAtras(60 * 25) }), minAtras(60 * 48)), agora)).toBeNull();
  });
  it("erro tenta de novo depois de 1 h; esgotou lotes só com ficha nova", () => {
    expect(motivoParaPular(cand("x", cfg({ geracao_status: "erro", geracao_tentada_em: minAtras(30) })), agora)).not.toBeNull();
    expect(motivoParaPular(cand("x", cfg({ geracao_status: "erro", geracao_tentada_em: minAtras(61) })), agora)).toBeNull();
    const esgotou = cfg({ geracao_status: "erro", geracao_tentada_em: minAtras(600), geracao_lotes: MAX_LOTES });
    expect(motivoParaPular(cand("x", esgotou, minAtras(700)), agora)).not.toBeNull();
    expect(motivoParaPular(cand("x", esgotou, minAtras(5)), agora)).toBeNull();
  });
  it("pronto sai da fila", () => {
    expect(motivoParaPular(cand("x", cfg({ geracao_status: "pronto" })), agora)).not.toBeNull();
  });
});

describe("escolherPrograma", () => {
  it("nova primeiro, depois a tentada há mais tempo; pronta fica de fora", () => {
    const lista = [
      cand("pronta", cfg({ geracao_status: "pronto" })),
      cand("velha", cfg({ geracao_tentada_em: minAtras(90) })),
      cand("recente", cfg({ geracao_tentada_em: minAtras(20) })),
      cand("nova", null),
    ];
    expect(escolherPrograma(lista, agora)?.programId).toBe("nova");
    expect(escolherPrograma(lista.slice(0, 3), agora)?.programId).toBe("velha");
    expect(escolherPrograma(lista.slice(0, 1), agora)).toBeNull();
  });
});

describe("normalizarQuestoes", () => {
  const semMistura = <T,>(xs: T[]) => [...xs].reverse();
  const boa = { pergunta: "Qual é o público da pós em X?", opcoes: ["A1", "B1", "C1", "D1"], correta: 0, explicacao: "Porque sim.", categoria: "Produto" };
  it("embaralha e acompanha o gabarito", () => {
    const [q] = normalizarQuestoes([boa], [], semMistura);
    expect(q.options.map((o) => o.id)).toEqual(["a", "b", "c", "d"]);
    expect(q.options.find((o) => o.id === q.correct_option_id)?.text).toBe("A1");
    expect(q.correct_option_id).toBe("d");
  });
  it("descarta forma ruim, repetida e já existente; categoria estranha vira Produto", () => {
    const r = normalizarQuestoes(
      [
        { ...boa, opcoes: ["a", "b", "c"] },
        { ...boa, opcoes: ["a", "a", "c", "d"] },
        { ...boa, correta: 4 },
        { ...boa, pergunta: "curta" },
        { ...boa, pergunta: "Já existe esta pergunta, né?" },
        { ...boa, categoria: "Outra" },
        { ...boa },
      ],
      ["JÁ existe esta pergunta né"],
      semMistura,
    );
    expect(r).toHaveLength(1);
    expect(r[0].category).toBe("Produto");
  });
  it("descarta quando a certa é bem mais longa que todas as erradas (chute pela maior)", () => {
    const longa = { ...boa, opcoes: ["Uma resposta bem mais comprida e detalhada", "Curta um", "Curta dois", "Curta três"] };
    expect(normalizarQuestoes([longa], [], semMistura)).toHaveLength(0);
    const parelha = { ...boa, opcoes: ["Resposta de tamanho igual A", "Resposta de tamanho igual B", "Resposta de tamanho igual C", "Resposta de tamanho igual D"] };
    expect(normalizarQuestoes([parelha], [], semMistura)).toHaveLength(1);
  });
});

describe("aprovadasNaCega", () => {
  it("fica só a que a resposta cega acertou", () => {
    const q = (id: string) => ({ question: "pergunta " + id, category: "Produto" as const, options: [], correct_option_id: id, explanation: "" });
    const { aprovadas, reprovadas } = aprovadasNaCega([q("a"), q("b"), q("c")], [
      { n: 1, alternativa: "a" },
      { n: 2, alternativa: "nenhuma" },
      { n: 3, alternativa: "d" },
    ]);
    expect(aprovadas.map((x) => x.correct_option_id)).toEqual(["a"]);
    expect(reprovadas).toBe(2);
  });
});

describe("estadoDepoisDoLote", () => {
  it("liga a aba com 35 objetivas + 5 descritivas, uma vez só; pronto com 150 + 20", () => {
    expect(estadoDepoisDoLote(40, 4, 2, null)).toMatchObject({ status: "parcial", ligar: false });
    expect(estadoDepoisDoLote(34, 5, 2, null)).toMatchObject({ status: "parcial", ligar: false });
    expect(estadoDepoisDoLote(35, 5, 3, null)).toMatchObject({ status: "parcial", ligar: true });
    expect(estadoDepoisDoLote(60, 20, 4, "2026-11-10T00:00:00Z")).toMatchObject({ ligar: false });
    expect(estadoDepoisDoLote(150, 19, 6, "x")).toMatchObject({ status: "parcial" });
    expect(estadoDepoisDoLote(150, 20, 6, "x")).toMatchObject({ status: "pronto" });
  });
  it("teto de lotes: pronto se já dá prova, erro se não", () => {
    expect(estadoDepoisDoLote(70, 8, MAX_LOTES, "x").status).toBe("pronto");
    expect(estadoDepoisDoLote(70, 2, MAX_LOTES, null)).toMatchObject({ status: "erro", ligar: false });
  });
});

describe("proximoTipo", () => {
  it("mínimo de objetivas, depois descritivas, depois completa as objetivas", () => {
    expect(proximoTipo(0, 0)).toBe("multiple-choice");
    expect(proximoTipo(35, 0)).toBe("descriptive");
    expect(proximoTipo(100, 11)).toBe("descriptive");
    expect(proximoTipo(100, 20)).toBe("multiple-choice");
    expect(proximoTipo(150, 20)).toBeNull();
  });
});

describe("descritivas", () => {
  const boa = {
    pergunta: "O lead diz que não tem tempo para estudar. Descreva como você responderia.",
    resposta_esperada: "O vendedor deve citar as aulas gravadas em até 48 h, a trilha inicial e perguntar qual é a rotina do lead antes de argumentar.",
    categoria: "Fechamento",
  };
  it("valida corpo, repetida e categoria", () => {
    const r = normalizarDescritivas(
      [boa, { ...boa }, { ...boa, pergunta: "Curta demais?" }, { ...boa, pergunta: boa.pergunta + " Outra.", resposta_esperada: "curta" },
        { ...boa, pergunta: "Explique a lógica do combinado na DI, com suas palavras.", categoria: "Outra" }],
      [],
    );
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({ category: "Fechamento", guideline: boa.resposta_esperada });
    expect(r[1].category).toBe("Script");
    expect(normalizarDescritivas([boa], [boa.pergunta.toUpperCase()])).toHaveLength(0);
  });
  it("juiz: fica só a aprovada", () => {
    const { aprovadas, reprovadas } = aprovadasNoJuiz(["x", "y", "z"], [{ n: 1, aprovada: true }, { n: 2, aprovada: false }]);
    expect(aprovadas).toEqual(["x"]);
    expect(reprovadas).toBe(2);
  });
});

describe("auxiliares", () => {
  it("ficha sem campos visuais nem vazios", () => {
    expect(fichaSemVisual({ id: "x", accentBg: "#fff", areaIcon: "🐄", pains: [], title: "T", tagline: "" })).toEqual({ title: "T" });
  });
  it("lote de objetivas entre 5 e 20; de descritivas entre 3 e 12", () => {
    expect(tamanhoDoLote("multiple-choice", 0)).toBe(20);
    expect(tamanhoDoLote("multiple-choice", 140)).toBe(15);
    expect(tamanhoDoLote("multiple-choice", 149)).toBe(6);
    expect(tamanhoDoLote("multiple-choice", 150)).toBe(5);
    expect(tamanhoDoLote("descriptive", 0)).toBe(12);
    expect(tamanhoDoLote("descriptive", 11)).toBe(12);
    expect(tamanhoDoLote("descriptive", 19)).toBe(4);
  });

  it("lote anterior cortado (max_tokens) ⇒ metade, com piso de 3", () => {
    expect(tamanhoDoLote("multiple-choice", 135, true)).toBe(10);
    expect(tamanhoDoLote("multiple-choice", 150, true)).toBe(3);
    expect(tamanhoDoLote("descriptive", 0, true)).toBe(6);
    expect(tamanhoDoLote("descriptive", 19, true)).toBe(3);
  });
});

describe("pós sem ficha entra pela apresentação aprovada (28/12/2026)", () => {
  const felina = { slug: "medicina-felina", tipo_produto: "pos_graduacao", pos_graduacao_id: "p1" };

  it("pós ativa, ligada ao Pedagógico e com apresentação aprovada entra", () => {
    expect(entraSemFicha(felina, true)).toBe(true);
    // Card antigo sem `tipo_produto` é pós (mesmo padrão da tela).
    expect(entraSemFicha({ slug: "medicina-felina", pos_graduacao_id: "p1" }, true)).toBe(true);
  });

  it("sem apresentação aprovada, sem pós ligada ou curso livre: fica de fora", () => {
    expect(entraSemFicha(felina, false)).toBe(false);
    expect(entraSemFicha({ ...felina, pos_graduacao_id: null }, true)).toBe(false);
    expect(entraSemFicha({ ...felina, tipo_produto: "curso_livre" }, true)).toBe(false);
  });

  it("card cuja tela usa a ficha do código não ganha um segundo quiz pelo slug", () => {
    // Sem linha no banco, a tela de Comportamento (Companhia) abre a ficha "bea" do código, que já tem quiz.
    expect(entraSemFicha({ slug: "comportamento-bea-animal", tipo_produto: "pos_graduacao", pos_graduacao_id: "p2" }, true)).toBe(false);
  });

  it("a lista de slugs com ficha no código é espelho do mapa do front", () => {
    expect([...SLUGS_COM_FICHA_NO_CODIGO].sort()).toEqual(Object.keys(SISTEMA_TO_WELLINTON).sort());
  });

  it("apresentação: só os dados de cada bloco viram material", () => {
    const txt = textoDaApresentacao({
      habilidades: { dados: { itens: ["Conduzir emergências felinas"] }, lacunas: ["falta a carga horária"], origem: "ia", em: "2026-12-23" },
      frases: { dados: {}, lacunas: [], origem: "ia", em: "2026-12-23" },
      bloco_desconhecido: { dados: { x: 1 } },
    });
    expect(txt).toContain("As 5 principais habilidades");
    expect(txt).toContain("Conduzir emergências felinas");
    expect(txt).not.toContain("falta a carga horária");
    expect(txt).not.toContain("Frases essenciais");
    expect(txt).not.toContain("bloco_desconhecido");
    expect(textoDaApresentacao(null)).toBe("");
    expect(textoDaApresentacao({})).toBe("");
  });

  it("perfil do Marketing: tira a pendência entre colchetes e o campo vazio", () => {
    const txt = textoDoPerfil({
      publico_alvo: "Clínicos de pequenos animais [validar com a base] que atendem gatos.",
      persona_dores: "",
      persona_objecoes: "Quanto custa? [Definir com o comercial: âncora de preço e condição de parcela]",
    });
    expect(txt).toContain("### Público-alvo\nClínicos de pequenos animais que atendem gatos.");
    expect(txt).toContain("### Objeções\nQuanto custa?");
    expect(txt).not.toContain("[");
    expect(txt).not.toContain("Dores");
    expect(textoDoPerfil(null)).toBe("");
  });
});
