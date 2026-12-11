import { describe, expect, it } from "vitest";
import {
  alvosDoModeloValidos, alvosValidos, custoUsd, historicoLimpo, ordenar, pedidoDeBriefing, pedidoDeReescrita,
  pedidoDeRoteamento, rotuloDaMensagem, rotuloDoModelo, SCHEMA_ROTEAMENTO, type MensagemDoDisparo,
} from "./regras";

const msg = (p: Partial<MensagemDoDisparo>): MensagemDoDisparo => ({
  id: "x", canal: "whatsapp_grupo", texto: "Oi", ordem: 1, momento: "1 dia antes",
  deslocamento: "-1d", intencao: null, status: "rascunho", ...p,
});

describe("alvosValidos", () => {
  it("descarta número fora da lista, repetido ou sem instrução", () => {
    const r = alvosValidos([
      { numero: 1, o_que_mudar: "trocar 19h por 20h" },
      { numero: 1, o_que_mudar: "de novo" },
      { numero: 0, o_que_mudar: "zero" },
      { numero: 4, o_que_mudar: "não existe" },
      { numero: 2, o_que_mudar: "  " },
      { numero: 3, o_que_mudar: "encurtar o assunto" },
      { numero: "2", o_que_mudar: "string vira número" },
    ], 3);
    expect(r).toEqual([
      { numero: 1, o_que_mudar: "trocar 19h por 20h" },
      { numero: 3, o_que_mudar: "encurtar o assunto" },
      { numero: 2, o_que_mudar: "string vira número" },
    ]);
  });

  it("lista vazia ou lixo = nenhuma mudança (pergunta sem pedido)", () => {
    expect(alvosValidos([], 5)).toEqual([]);
    expect(alvosValidos(null, 5)).toEqual([]);
    expect(alvosValidos("1,2", 5)).toEqual([]);
  });
});

describe("historicoLimpo", () => {
  it("fica só com os últimos turnos válidos", () => {
    const bruto = [
      ...Array.from({ length: 10 }, (_, i) => ({ papel: i % 2 ? "ia" : "usuario", texto: `t${i}` })),
      { papel: "sistema", texto: "ignore" },
      { papel: "usuario", texto: 42 },
    ];
    const h = historicoLimpo(bruto);
    expect(h).toHaveLength(8);
    expect(h[0].texto).toBe("t2");
    expect(h.every((t) => t.papel === "usuario" || t.papel === "ia")).toBe(true);
  });
  it("não-array vira vazio", () => {
    expect(historicoLimpo(undefined)).toEqual([]);
  });
});

describe("pedidos", () => {
  it("roteamento numera na ordem da tela e marca a aprovada", () => {
    const msgs = ordenar([
      msg({ id: "b", ordem: 2, canal: "email", texto: "ASSUNTO: A", status: "aprovado", momento: "No dia", deslocamento: "0" }),
      msg({ id: "a", ordem: 1, texto: "Aula às 19h" }),
    ]);
    const p = pedidoDeRoteamento(msgs, "troque para 20h", [{ papel: "usuario", texto: "oi" }]);
    expect(p.indexOf("MENSAGEM 1 · 1 dia antes (-1d) · WhatsApp Grupo")).toBeLessThan(p.indexOf("MENSAGEM 2 · No dia (0) · E-mail"));
    expect(p).toContain("· já aprovada");
    expect(p).toContain("Pessoa: oi");
    expect(p.trim().endsWith("troque para 20h")).toBe(true);
  });

  it("reescrita leva o texto atual, o ajuste e o formato do canal", () => {
    const m = msg({ canal: "email", texto: "ASSUNTO: Aula\nCORPO:\n<p>19h</p>" });
    const p = pedidoDeReescrita(m, { numero: 3, o_que_mudar: "19h → 20h" }, "troque o horário");
    expect(p).toContain("<p>19h</p>");
    expect(p).toContain("19h → 20h");
    expect(p).toContain("ASSUNTO: <assunto>");
    expect(rotuloDaMensagem(m, 3)).toBe("3 · 1 dia antes (-1d) · E-mail");
  });
});

describe("próximos disparos (modelo)", () => {
  // A mesma mensagem do modelo vira uma por canal no disparo (aqui a 2 e a 3 vêm do "m-d1").
  const msgs = [
    msg({ id: "a", ordem: 0, momento: "D-1", deslocamento: "-1d", modeloId: "m-dmenos1", intencao: "briefing D-1" }),
    msg({ id: "b", ordem: 1, canal: "email", momento: "D+1 • Replay", deslocamento: "+1d 10h", modeloId: "m-d1", intencao: "replay até [dia]" }),
    msg({ id: "c", ordem: 1, momento: "D+1 • Replay", deslocamento: "+1d 10h", modeloId: "m-d1", intencao: "replay até [dia]" }),
    msg({ id: "d", ordem: 2, momento: "D+2", deslocamento: "+2d", modeloId: null }),
  ];

  it("número vira a mensagem do modelo; dois canais da mesma juntam numa só", () => {
    const r = alvosDoModeloValidos([
      { numero: 2, o_que_mudar: "Replay disponível por 48 horas." },
      { numero: 3, o_que_mudar: "Replay disponível por 48 horas." },
      { numero: 1, o_que_mudar: "Sem emoji." },
    ], msgs);
    expect(r.alvos).toEqual([
      { modeloId: "m-d1", rotulo: "D+1 • Replay (+1d 10h)", antes: "replay até [dia]", o_que_mudar: "Replay disponível por 48 horas." },
      { modeloId: "m-dmenos1", rotulo: "D-1 (-1d)", antes: "briefing D-1", o_que_mudar: "Sem emoji." },
    ]);
    expect(r.sem_modelo).toEqual([]);
  });

  it("instruções diferentes para a mesma mensagem do modelo somam", () => {
    const r = alvosDoModeloValidos([
      { numero: 2, o_que_mudar: "Assunto curto." },
      { numero: 3, o_que_mudar: "Replay por 48 horas." },
    ], msgs);
    expect(r.alvos).toHaveLength(1);
    expect(r.alvos[0].o_que_mudar).toBe("Assunto curto.\nReplay por 48 horas.");
  });

  it("mensagem desligada do modelo não vira proposta e é avisada", () => {
    const r = alvosDoModeloValidos([{ numero: 4, o_que_mudar: "x" }, { numero: 9, o_que_mudar: "não existe" }], msgs);
    expect(r.alvos).toEqual([]);
    expect(r.sem_modelo).toEqual(["4 · D+2 (+2d) · WhatsApp Grupo"]);
  });

  it("nada pedido para o modelo = nada proposto", () => {
    expect(alvosDoModeloValidos([], msgs)).toEqual({ alvos: [], sem_modelo: [] });
    expect(alvosDoModeloValidos(undefined, msgs)).toEqual({ alvos: [], sem_modelo: [] });
  });

  it("roteamento avisa a IA da mensagem desligada; o schema exige alvos_modelo", () => {
    const p = pedidoDeRoteamento(msgs, "nos próximos também", []);
    expect(p).toContain("MENSAGEM 4 · D+2 (+2d) · WhatsApp Grupo · desligada do modelo");
    expect(p).not.toContain("MENSAGEM 1 · D-1 (-1d) · WhatsApp Grupo · desligada");
    expect(SCHEMA_ROTEAMENTO.required).toContain("alvos_modelo");
  });

  it("pedido do briefing leva o briefing atual, a regra e o pedido", () => {
    const p = pedidoDeBriefing(
      { modeloId: "m-d1", rotulo: rotuloDoModelo(msgs[1]), antes: "replay até [dia], [hora]", o_que_mudar: "Replay por 48 horas." },
      "use isso nos próximos",
    );
    expect(p).toContain('"D+1 • Replay (+1d 10h)"');
    expect(p).toContain("replay até [dia], [hora]");
    expect(p).toContain("Replay por 48 horas.");
    expect(p).toContain("use isso nos próximos");
  });
});

describe("custoUsd", () => {
  it("Opus 5.5 = $4 entrada / $20 saída por milhão", () => {
    expect(custoUsd(1_000_000, 0)).toBe(4);
    expect(custoUsd(0, 1_000_000)).toBe(20);
  });
});
