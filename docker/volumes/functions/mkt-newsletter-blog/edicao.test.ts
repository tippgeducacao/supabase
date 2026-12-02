import { describe, expect, it } from "vitest";
import { assuntoDaEdicao, htmlDaEdicao, nomeDaEdicao, postsDoBlog, textoDaEdicao } from "./edicao";
import { utmNomeDoEnvio } from "../_shared/emailBuilder/links";

const blog = {
  posts: [
    { titulo: "Post <A>", resumo: "Resumo", url: "https://blog.ppgvet.com.br/posts/a", capa: "https://blog.ppgvet.com.br/capa/x.webp?w=600&q=70",
      categoria: "Avicultura", pos: [{ nome: "Sanidade Avícola", url: "https://site.ppgvet.com.br/pos-sa" }, { nome: "Postura Comercial", url: "https://site.ppgvet.com.br/pos-pc" }] },
    { titulo: "Sem link", url: "javascript:alert(1)" },
    { titulo: "", url: "https://blog.ppgvet.com.br/posts/b" },
    { titulo: "Post C", url: "https://blog.ppgvet.com.br/posts/c", capa: "http://inseguro/x.jpg", pos: [{ nome: "X", url: "javascript:x" }] },
  ],
};

describe("newsletter do blog", () => {
  it("só entra post com título e link https", () => {
    expect(postsDoBlog(blog).map((p) => p.titulo)).toEqual(["Post <A>", "Post C"]);
    expect(postsDoBlog({})).toEqual([]);
    expect(postsDoBlog(null)).toEqual([]);
  });

  it("HTML escapa texto, leva a pós e descarta link inseguro", () => {
    const html = htmlDaEdicao(postsDoBlog(blog));
    expect(html).toContain("Post &lt;A&gt;");
    expect(html).toContain('href="https://site.ppgvet.com.br/pos-sa"');
    expect(html).toContain("Pós-Graduação em Sanidade Avícola");
    expect(html).not.toContain("javascript:");
    expect(html).not.toContain("http://inseguro");
    expect(textoDaEdicao(postsDoBlog(blog))).toContain("https://blog.ppgvet.com.br/posts/a");
    // Uma pós por post (menos links), prévia escondida e logo no topo.
    expect(html).not.toContain("Postura Comercial");
    expect(html).toContain("2 artigos do Blog PPGVET");
    expect(html).toContain("logo-ppgvet-branco.png");
    expect(html).toContain("É só responder este e-mail");
  });

  it("nome da edição vira a campanha do padrão de UTM, na data de São Paulo", () => {
    // Segunda 07/12/2026 às 8h em SP = 11h UTC; domingo 23h30 em SP ainda é dia 06.
    expect(nomeDaEdicao(new Date("2026-12-07T11:00:00Z"))).toBe("Newsletter Blog PPGVET semana 07/12 dez-2026");
    expect(nomeDaEdicao(new Date("2026-12-07T02:30:00Z"))).toContain("06/12");
    expect(utmNomeDoEnvio(nomeDaEdicao(new Date("2026-12-07T11:00:00Z")))).toBe("newsletter-blog-ppgvet-semana-dez-2026");
  });

  it("assunto leva o 1º post e cabe no limite", () => {
    expect(assuntoDaEdicao(postsDoBlog(blog))).toBe("Os mais lidos da semana no Blog PPGVET: Post <A>");
    expect(assuntoDaEdicao([]).length).toBeGreaterThan(10);
  });
});
