/**
 * E-mail curto na moldura A (24/12/2026, `naMoldura.ts`): avisos montados em código
 * (Embaixadores, Portal da IES) passam pelo mesmo compilador do construtor.
 */
import { describe, expect, it } from "vitest";
import { emailCurtoNaMoldura } from "./naMoldura.ts";
import { BASE_IMAGENS_MOLDURA } from "./moldura.ts";

const base = {
  nome: "Seu acesso ao portal", motivo: "Você recebeu porque a PPGVET liberou o seu acesso.",
  rotulo: "Portal", titulo: "Seu acesso", paragrafos: ["Olá, Maria &amp; Cia."],
  botao: { texto: "Criar minha senha", href: "https://sistemappgvet.ppgeducacao.site/ies/criar-senha?c=a&b=1" },
  nota: "O link vale por 7 dias.",
};

describe("emailCurtoNaMoldura", () => {
  const { html, texto } = emailCurtoNaMoldura(base);

  it("sai com o topo e o rodapé da moldura, o motivo e sem descadastro (transacional)", () => {
    expect(html).toContain(`${BASE_IMAGENS_MOLDURA}/ppgvet-cor.png`);
    expect(html).toContain("Você recebeu porque a PPGVET liberou o seu acesso.");
    expect(html).not.toContain("Preferências de e-mail ou descadastro");
    expect(html).not.toContain("{{descadastro_url}}");
  });

  it("botão teal, canto 12px, e o endereço por extenso em texto (sem <a> com a URL crua)", () => {
    expect(html).toMatch(/background-color:#00857c/i);
    expect(html).toContain("border-radius:12px");
    expect(html).toContain("ies/criar-senha?c=a&amp;b=1</span>");
    expect(html.match(/<a [^>]*href="https:\/\/sistemappgvet[^"]*"/g)).toHaveLength(1);
  });

  it("rótulo em caixa alta e a parte em texto puro com o link e o motivo", () => {
    expect(html).toContain(">PORTAL<");
    expect(texto).toContain("https://sistemappgvet.ppgeducacao.site/ies/criar-senha?c=a&b=1");
    expect(texto).toContain("Você recebeu porque a PPGVET liberou o seu acesso.");
  });
});
