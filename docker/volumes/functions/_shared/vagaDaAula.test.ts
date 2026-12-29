import { describe, expect, it } from "vitest";
import { cifrarVaga, DESTINO_POS, linkComVaga, semCodigoDaVaga, temLinkDePos } from "./vagaDaAula.ts";

const DADOS = { evento: "13-01-27", nome: "Ana Souza", email: "ana@teste.ppgvet.com.br", whatsapp: "5546999990000", profissao: "Zootecnista" };

describe("vagaDaAula", () => {
  // O mesmo código está em `convite.server.test.ts` do site da aula: mudou o formato aqui, muda lá.
  it("cifra no formato que o site abre", async () => {
    expect(await cifrarVaga(DADOS, "segredo-de-teste", new Uint8Array(12))).toBe("AAAAAAAAAAAAAAAAzPXI_1FfTafHh0FP_u89IbrnboPoQfnwyTXjrENr6HnqwtXoGWkCh8CBtiiGDtB0RMdV9xuFtEBm-3W7zDAIuoMgURK9mqz388r6Fto6b4V_l24PFoqBtikrNEunS6Yy");
  });
  it("campanha de pós: o mesmo código do `convite.test.tsx` dos sites da PPGVET e da PPG", async () => {
    expect(await cifrarVaga({ ...DADOS, evento: DESTINO_POS, validade: 4102444800 }, "segredo-de-teste", new Uint8Array(12))).toBe("AAAAAAAAAAAAAAAAzPWJow9NUKi03gJDj8EmOvuWLdTzTrqcnzH-uWYx_Xr50Z7sR20bj5rNp2XHAoczUt1O-xeIu0lv8nyg0CJi5c54Fiu8nKvm8Ya_UZ9rf-ya8PVslFVdYw1g8l4y92PdZohRxEyi");
    expect(linkComVaga("https://site.ppgvet.com.br/pos-sa?a=1", DESTINO_POS, "abc")).toBe("https://site.ppgvet.com.br/pos-sa?a=1#v=abc");
    expect(linkComVaga("https://site.ppgeducacao.com.br/pos-gcc", DESTINO_POS, "abc")).toBe("https://site.ppgeducacao.com.br/pos-gcc#v=abc");
    expect(linkComVaga("https://site.ppgvet.com.br/politica-de-privacidade", DESTINO_POS, "abc")).toBe("https://site.ppgvet.com.br/politica-de-privacidade");
    expect(temLinkDePos('<a href="https://site.ppgvet.com.br/politica-de-privacidade">')).toBe(false);
  });
  it("o iv muda a cada envio", async () => {
    expect(await cifrarVaga(DADOS, "x")).not.toBe(await cifrarVaga(DADOS, "x"));
  });
  it("só o link da página da aula ganha o código", () => {
    expect(linkComVaga("https://aulas.ppgvet.com.br/13-01-27?utm_source=email", "13-01-27", "abc"))
      .toBe("https://aulas.ppgvet.com.br/13-01-27?utm_source=email#v=abc");
    for (const outro of ["https://aulas.ppgvet.com.br/14-01-27", "https://site.ppgvet.com.br/13-01-27", "https://aulas.ppgvet.com.br/13-01-27/ao-vivo", "mailto:a@b.co"])
      expect(linkComVaga(outro, "13-01-27", "abc")).toBe(outro);
  });
  it("o relatório de cliques não guarda o código", () => {
    expect(semCodigoDaVaga("https://aulas.ppgvet.com.br/13-01-27?a=1#v=aB_-9")).toBe("https://aulas.ppgvet.com.br/13-01-27?a=1");
    expect(semCodigoDaVaga("https://site.ppgvet.com.br/#form")).toBe("https://site.ppgvet.com.br/#form");
  });
});
