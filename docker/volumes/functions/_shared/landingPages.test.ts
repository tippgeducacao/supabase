import { describe, expect, it } from "vitest";
import { bioSiteValida, bioUtil, intercalarAoRedor, LIMITE_BIO_SITE, primeiraFrase } from "./landingPages";

describe("landingPages", () => {
  it("1ª frase sem cortar no Dr. do meio", () => {
    const bio = "Médico Veterinário e Doutor em Ciências pela USP, com Mestrado pela UFPR. Professor do IFC há 11 anos.";
    expect(primeiraFrase(bio)).toBe("Médico Veterinário e Doutor em Ciências pela USP, com Mestrado pela UFPR.");
    expect(primeiraFrase("Atua com o Dr. Fulano em aves e suínos há muitos anos no Brasil. Outra frase.")).toBe(
      "Atua com o Dr. Fulano em aves e suínos há muitos anos no Brasil.",
    );
  });

  it("frase longa corta na palavra e fica no limite", () => {
    const longa = `${"palavra ".repeat(60)}fim.`;
    const r = primeiraFrase(longa)!;
    expect(r.length).toBeLessThanOrEqual(LIMITE_BIO_SITE);
    expect(r.endsWith("…")).toBe(true);
    expect(primeiraFrase("  ")).toBeNull();
  });

  it("resumo do modelo: tamanho, ponto final e sem travessão", () => {
    expect(bioSiteValida("Médica Veterinária, Mestre pelo IFC, com 16 anos na BRF em sanidade de matrizes.")).toBeTruthy();
    expect(bioSiteValida("Curto.")).toBeNull();
    expect(bioSiteValida("Médica Veterinária — Mestre pelo IFC, com 16 anos na BRF em sanidade.")).toBeNull();
    expect(bioSiteValida(`${"a".repeat(300)}.`)).toBeNull();
  });
});

describe("intercalarAoRedor", () => {
  it("1º no centro, os seguintes alternando direita e esquerda", () => {
    // a no centro; à direita b, d; à esquerda (fim da lista, de trás para frente) c, e
    expect(intercalarAoRedor(["a", "b", "c", "d", "e"])).toEqual(["a", "b", "d", "e", "c"]);
    expect(intercalarAoRedor(["a", "b"])).toEqual(["a", "b"]);
    expect(intercalarAoRedor([])).toEqual([]);
  });
});

describe("bioUtil", () => {
  it("recusa da IA do Pedagógico não conta como bio", () => {
    expect(bioUtil("Não há dados suficientes no cadastro para gerar uma mini-biografia.")).toBe(false);
    expect(bioUtil("Infelizmente, o cadastro não apresenta informações suficientes para gerar uma bio.")).toBe(false);
    expect(bioUtil("Médica veterinária, mestre em Sanidade e Produção Animal pelo IFC, com 16 anos na BRF.")).toBe(true);
    expect(bioUtil("Não tenho dados suficientes nos campos do cadastro para gerar uma bio conforme as regras.")).toBe(false);
    expect(bioUtil(null)).toBe(false);
  });
});
