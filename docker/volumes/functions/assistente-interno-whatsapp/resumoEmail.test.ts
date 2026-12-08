import { describe, expect, it } from "vitest";
import {
  entradaIa, horaCurta, lerCaixasResumo, lerResumoIa, limparTrecho, textoResumo, textoSemIa,
  type ConversaEmail,
} from "./resumoEmail.ts";
import { limparSaidaIA } from "../_shared/limparSaidaIA.ts";

const HOJE = "2026-12-08";
const CAIXAS = [
  { email: "programappgvet@gmail.com", rotulo: "Programa" },
  { email: "rafaeldacostacenio@gmail.com", rotulo: "Pessoal" },
];

function conversa(id: number, extra: Partial<ConversaEmail> = {}): ConversaEmail {
  return {
    id,
    caixa: "Pessoal",
    de_nome: "Fulano",
    de_email: "fulano@exemplo.com",
    assunto: `Assunto ${id}`,
    trecho: `Trecho ${id}`,
    quando: "2026-12-08T13:26:00Z", // 10h26 em Brasília
    nao_lida: true,
    respondida: false,
    ...extra,
  };
}

describe("lerCaixasResumo", () => {
  it("aceita só entrada com e-mail e põe o e-mail em minúsculas", () => {
    expect(lerCaixasResumo([
      { email: " Programappgvet@Gmail.com ", rotulo: "Programa" },
      { email: "sem-arroba", rotulo: "X" },
      { rotulo: "sem e-mail" },
      { email: "rafael@x.com" },
    ])).toEqual([
      { email: "programappgvet@gmail.com", rotulo: "Programa" },
      { email: "rafael@x.com", rotulo: "rafael@x.com" },
    ]);
    expect(lerCaixasResumo(null)).toEqual([]);
    expect(lerCaixasResumo({ email: "a@b.c" })).toEqual([]);
  });
});

describe("limparTrecho", () => {
  it("desfaz entidade HTML e tira o caractere invisível de newsletter", () => {
    expect(limparTrecho("It&#39;s Stephen &amp; co ͏ ‌ ͏ ‌ fim")).toBe("It's Stephen & co fim");
  });
  it("corta no teto com reticências", () => {
    expect(limparTrecho("a".repeat(50), 10)).toBe(`${"a".repeat(9)}…`);
  });
});

describe("horaCurta", () => {
  it("hoje só a hora; ontem com a palavra; antes com a data", () => {
    expect(horaCurta("2026-12-08T13:26:00Z", HOJE)).toBe("10h26");
    expect(horaCurta("2026-12-08T13:00:00Z", HOJE)).toBe("10h");
    expect(horaCurta("2026-12-08T00:31:00Z", HOJE)).toBe("ontem 21h31");
    expect(horaCurta("2026-12-06T15:00:00Z", HOJE)).toBe("06/12 12h");
  });
});

describe("entradaIa", () => {
  it("leva o dia da semana e a hora já em Brasília", () => {
    const e = entradaIa([conversa(1)], HOJE);
    expect(e.hoje).toBe("terça-feira, 08/12/2026");
    expect(e.conversas[0]).toMatchObject({ id: 1, caixa: "Pessoal", de: "Fulano <fulano@exemplo.com>", quando: "10h26" });
  });
});

describe("lerResumoIa", () => {
  const conversas = [conversa(1), conversa(2), conversa(3)];

  it("descarta id inventado, não repete conversa entre listas e limpa o texto", () => {
    const r = lerResumoIa({
      precisa_de_voce: [
        { id: 1, texto: "Caso da aluna — a Marisa mandou o dossiê." },
        { id: 99, texto: "não existe" },
        { id: 2, texto: "   " },
      ],
      agenda: [{ id: 1, texto: "repetido" }, { id: 2, texto: "Hoje às *15h*: reunião." }],
      confira: [],
      resolvido: [{ id: 3.5, texto: "id quebrado" }],
    }, conversas, limparSaidaIA);
    expect(r.precisa_de_voce).toEqual([{ id: 1, texto: "Caso da aluna, a Marisa mandou o dossiê." }]);
    expect(r.agenda).toEqual([{ id: 2, texto: "Hoje às 15h: reunião." }]);
    expect(r.resolvido).toEqual([]);
  });

  it("resposta torta da IA vira listas vazias, não exceção", () => {
    expect(lerResumoIa("lixo", conversas, limparSaidaIA)).toEqual({ precisa_de_voce: [], agenda: [], confira: [], resolvido: [] });
  });

  it("respeita o teto de cada lista", () => {
    const muitas = Array.from({ length: 20 }, (_, i) => conversa(i + 1));
    const r = lerResumoIa({
      precisa_de_voce: muitas.map((c) => ({ id: c.id, texto: `item ${c.id}` })),
      agenda: [], confira: [], resolvido: [],
    }, muitas, limparSaidaIA);
    expect(r.precisa_de_voce).toHaveLength(10);
  });
});

describe("textoResumo", () => {
  it("conta por caixa, numera o que precisa dele e diz quantas ficaram de fora", () => {
    const conversas = [
      conversa(1),
      conversa(2, { caixa: "Programa", quando: "2026-12-08T00:31:00Z" }),
      conversa(3, { caixa: "Programa" }),
      conversa(4),
    ];
    const t = textoResumo("Rafa", HOJE, CAIXAS, conversas, {
      precisa_de_voce: [{ id: 1, texto: "Caso da aluna Dinamara: a Marisa mandou o dossiê." }],
      agenda: [{ id: 3, texto: "Hoje às 15h: Renegociação com Maria." }],
      confira: [{ id: 2, texto: "Novo acesso ao PDPJ." }],
      resolvido: [],
    });
    expect(t).toBe([
      "☀️ Bom dia, Rafa! Seus e-mails das últimas 24 horas: 4 conversas (2 no Programa, 2 no Pessoal). 1 é promoção, newsletter ou aviso automático, e ficaram de fora.",
      "*Precisa de você*\n1. Caso da aluna Dinamara: a Marisa mandou o dossiê. (Pessoal, 10h26)",
      "*Agenda*\n• Hoje às 15h: Renegociação com Maria. (Programa)",
      "*Confira se foi você*\n• Novo acesso ao PDPJ. (Programa, ontem 21h31)",
    ].join("\n\n"));
  });

  it("sem nada para ele, diz isso em vez de sumir com a seção", () => {
    const t = textoResumo("Rafa", HOJE, CAIXAS, [conversa(1)], { precisa_de_voce: [], agenda: [], confira: [], resolvido: [] });
    expect(t).toContain("*Precisa de você*\nNada esperando resposta sua.");
    expect(t).not.toContain("*Agenda*");
  });

  it("sem e-mail nenhum, uma linha", () => {
    expect(textoResumo("Rafa", HOJE, CAIXAS, [], { precisa_de_voce: [], agenda: [], confira: [], resolvido: [] }))
      .toBe("☀️ Bom dia, Rafa! Nenhum e-mail novo nas últimas 24 horas.");
  });
});

describe("textoSemIa", () => {
  it("lista quem não é remetente automático nem conversa já respondida", () => {
    const t = textoSemIa("Rafa", HOJE, CAIXAS, [
      conversa(1, { de_nome: "Marisa", de_email: "cancelamento@ppgeducacao.com", assunto: "Dossiê" }),
      conversa(2, { de_nome: "LATAM", de_email: "latam@mails.latam.com" }),
      conversa(3, { de_nome: "Google", de_email: "no-reply@accounts.google.com" }),
      conversa(4, { de_nome: "Bruno", de_email: "bruno@x.com", respondida: true }),
    ], "anthropic 400: credit balance too low");
    expect(t).toContain("• Marisa: Dossiê (Pessoal, 10h26)");
    expect(t).not.toContain("LATAM");
    expect(t).not.toContain("Google");
    expect(t).not.toContain("Bruno");
    expect(t).toContain("(anthropic 400: credit balance too low)");
  });
});
