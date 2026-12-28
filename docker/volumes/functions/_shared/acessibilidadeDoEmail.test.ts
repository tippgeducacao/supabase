import { describe, expect, it } from "vitest";
import { acessibilidadeDoEmail } from "./acessibilidadeDoEmail";

const alts = (h: string) => [...h.matchAll(/<img\b[^>]*?\salt="([^"]*)"/g)].map((m) => m[1]);
const ASSUNTO = 'O suíno "visto de fora" - Me. Rodrigo';

describe("acessibilidade do e-mail", () => {
  it("imagem com link e sem descrição diz para onde leva", () => {
    const h = `<a href="https://youtu.be/x"><img src="a" alt="" width="110" /></a>`
      + `<a href="https://open.spotify.com/episode/1?si=2"><img src="b" width="97"></a>`
      + `<a href="https://www.instagram.com/risantroncos"><img src="c" alt=""></a>`
      + `<a href="https://www.elanco.com/br"><img class="d" src="d" alt=""><img class="m" src="d" alt=""></a>`;
    expect(alts(acessibilidadeDoEmail(h, ASSUNTO))).toEqual([
      "Assistir no YouTube", "Ouvir no Spotify", "Instagram de risantroncos", "Abrir o site elanco.com", "Abrir o site elanco.com",
    ]);
  });

  it("a arte principal leva o assunto; as outras seguem decorativas", () => {
    const h = `<img src="logo" alt="" width="60"><img src="a" alt="" width="552"><img src="b" alt="" width="552">`;
    expect(alts(acessibilidadeDoEmail(h, ASSUNTO))).toEqual(["", "O suíno &quot;visto de fora&quot; - Me. Rodrigo", ""]);
  });

  it("não troca o que alguém escreveu, nem link que já tem texto", () => {
    const h = `<a href="https://ppgvet.com.br"><img src="a" alt="PPGVET" width="600"></a><a href="https://x.com"><img src="i" alt="" width="20"> Ver aula</a>`;
    expect(acessibilidadeDoEmail(h, ASSUNTO)).toBe(h);
  });

  it("variável no link e assunto vazio não quebram", () => {
    const h = `<a href="{{link_cronograma}}"><img src="a" alt="" width="90"></a><img src="b" alt="" width="600">`;
    expect(acessibilidadeDoEmail(h, " ")).toBe(h);
  });

  it("idioma e direção no html e no filho do body, uma vez só", () => {
    const h = `<html xmlns="x" lang="pt-BR"><head></head><body style="margin:0"><table></table></body></html>`;
    const uma = acessibilidadeDoEmail(h, ASSUNTO);
    expect(uma).toBe(`<html xmlns="x" lang="pt-BR" dir="ltr"><head></head><body style="margin:0"><div lang="pt-BR" dir="ltr"><table></table></div></body></html>`);
    expect(acessibilidadeDoEmail(uma, ASSUNTO)).toBe(uma);
  });
});
