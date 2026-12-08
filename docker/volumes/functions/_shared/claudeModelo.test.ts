import { describe, expect, it } from "vitest";
import { cabecalhosDoModelo, camposDoModelo, ehGeracao5, modeloVigente, textoDaResposta } from "./claudeModelo.ts";

describe("modeloVigente", () => {
  it("troca o aposentado pelo substituto da mesma linha", () => {
    expect(modeloVigente("claude-sonnet-4-5-20250929")).toBe("claude-sonnet-5-5");
    expect(modeloVigente("claude-sonnet-4-20250514")).toBe("claude-sonnet-5-5");
    expect(modeloVigente("claude-opus-4-1-20250805")).toBe("claude-opus-5-5");
  });
  it("vazio vira o padrão; vigente passa igual", () => {
    expect(modeloVigente(undefined)).toBe("claude-sonnet-5-5");
    expect(modeloVigente("  ", "claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(modeloVigente("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5-20251001");
    expect(modeloVigente("claude-sonnet-4-6")).toBe("claude-sonnet-4-6");
  });
});

describe("camposDoModelo", () => {
  it("geração 5: effort explícito, sem temperature, com fallback onde existe", () => {
    expect(ehGeracao5("claude-sonnet-5-5")).toBe(true);
    expect(camposDoModelo("claude-sonnet-5-5", { esforco: "low", temperatura: 0.7 }))
      .toEqual({ output_config: { effort: "low" }, fallbacks: "default" });
    expect(cabecalhosDoModelo("claude-sonnet-5-5")).toEqual({ "anthropic-beta": "server-side-fallback-2026-07-01" });
    // Haiku 5.5 não tem fallback do servidor.
    expect(camposDoModelo("claude-haiku-5-5")).toEqual({ output_config: { effort: "low" } });
    expect(cabecalhosDoModelo("claude-haiku-5-5")).toEqual({});
  });
  it("laço com ferramentas desliga o fallback", () => {
    expect(camposDoModelo("claude-sonnet-5-5", { esforco: "medium", fallback: false })).toEqual({ output_config: { effort: "medium" } });
    expect(cabecalhosDoModelo("claude-sonnet-5-5", { fallback: false })).toEqual({});
  });
  it("modelo anterior: só a temperature de antes", () => {
    expect(ehGeracao5("claude-sonnet-4-6")).toBe(false);
    expect(ehGeracao5("claude-haiku-4-5-20251001")).toBe(false);
    expect(camposDoModelo("claude-haiku-4-5-20251001", { temperatura: 0.7 })).toEqual({ temperature: 0.7 });
    expect(camposDoModelo("claude-sonnet-4-6")).toEqual({});
  });
});

describe("textoDaResposta", () => {
  it("pula o bloco de raciocínio do começo e junta os textos", () => {
    expect(textoDaResposta({
      content: [
        { type: "thinking", thinking: "", signature: "x" },
        { type: "text", text: "Primeira parte." },
        { type: "text", text: "Segunda parte." },
      ],
    })).toBe("Primeira parte.\nSegunda parte.");
  });
  it("sem texto (recusa, resposta torta) devolve vazio", () => {
    expect(textoDaResposta({ stop_reason: "refusal", content: [] })).toBe("");
    expect(textoDaResposta(null)).toBe("");
  });
});
