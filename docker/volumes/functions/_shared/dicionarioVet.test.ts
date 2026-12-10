import { describe, expect, it } from "vitest";
import { corrigir, DICIONARIO, glossario } from "./dicionarioVet";

describe("dicionário vet", () => {
  it("corrige e mantém a caixa", () => {
    expect(corrigir("O rumen e o RUMEN. Abomazo, zoonoze....")).toBe("O rúmen e o RÚMEN. Abomaso, zoonose...");
    expect(corrigir("medico veterinario da PPGVet")).toBe("médico-veterinário da PPGVET");
    expect(corrigir("biosegurança")).toBe("biossegurança");
  });
  it("não mexe no CTA, em hashtag, em @ nem em link", () => {
    const t = 'Comente "RUMEN" ou comente RUMEN. #rumen @maisrumen.pc https://x.com/rumen';
    expect(corrigir(t)).toBe(t);
  });
  it("não mexe no que está certo", () => {
    const t = "É fácil para mim fazer. ruminante, semente, PPGVET, Newcastle, médico-veterinário";
    expect(corrigir(t)).toBe(t);
  });
  it("toda correção chega a um texto que ela mesma não muda", () => {
    for (const [, , , trocas] of DICIONARIO) for (const [de, para] of Object.entries(trocas ?? {})) {
      expect(corrigir(`x ${de} y`)).not.toBe(`x ${de} y`);
      expect(corrigir(`x ${para} y`)).toBe(`x ${para} y`);
    }
    expect(glossario()).toContain("CPP — contagem padrão em placas");
  });
});
