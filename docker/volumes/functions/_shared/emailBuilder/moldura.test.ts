/**
 * Moldura variante A (24/12/2026, `moldura.ts`): topo e rodapé em volta dos blocos.
 * Regras em `conhecimento/email.md` do pacote sites ("Moldura visual").
 */
import { describe, expect, it } from "vitest";
import { compilarDocumento } from "./compile.ts";
import { BASE_IMAGENS_MOLDURA, EMPRESA, POLITICA_DE_PRIVACIDADE } from "./moldura.ts";
import { docVazio, type DocumentoEmail, type GlobaisDoc } from "./types.ts";

function doc(globais: Partial<GlobaisDoc> = {}, extra: Partial<DocumentoEmail> = {}): DocumentoEmail {
  const d = docVazio("Teste");
  return {
    ...d,
    globais: { ...d.globais, ...globais },
    linhas: [{ id: "l1", colunas: [{ id: "c1", larguraPct: 100, blocos: [{ id: "b1", tipo: "botao", props: { texto: "Ver", href: "https://ppgvet.com.br/" } }] }] }],
    ...extra,
  };
}
const rodape = (html: string) => html.slice(html.lastIndexOf('class="mold-dentro"'));

describe("moldura A: PPGVET (padrão)", () => {
  const { html, texto } = compilarDocumento(doc());

  it("abre com a faixa magenta de 5px e a logo colorida da PPGVET a 34px", () => {
    expect(html).toMatch(/<td height="5" bgcolor="#d24ba8" style="height:5px;background-color:#d24ba8;/);
    expect(html).toContain(`src="${BASE_IMAGENS_MOLDURA}/ppgvet-cor.png" width="172" height="34"`);
    // Topo vem antes do conteúdo; rodapé depois.
    expect(html.indexOf("ppgvet-cor.png")).toBeLessThan(html.indexOf(">Ver</a>"));
    expect(html.indexOf("ppgvet-branco.png")).toBeGreaterThan(html.indexOf(">Ver</a>"));
  });

  it("rodapé #c2459b com logo branca, slogan, motivo, empresa e Política de Privacidade", () => {
    const r = rodape(html);
    expect(r).toContain('bgcolor="#c2459b"');
    expect(r).toContain(`${BASE_IMAGENS_MOLDURA}/ppgvet-branco.png`);
    expect(r).toContain("Nossa bandeira é a prática");
    expect(r).toContain("Você recebeu porque se cadastrou na PPGVET.");
    expect(r).toContain(EMPRESA);
    expect(r).toContain(`href="${POLITICA_DE_PRIVACIDADE}"`);
    expect(r).not.toContain("é da PPGVET.");
  });

  it("botão sem cor escolhida sai teal #00857c com canto de 12px", () => {
    expect(html).toContain("background-color:#00857c;border-radius:12px");
  });

  it("transacional (sem uso marketing) vai SEM descadastro", () => {
    expect(html).not.toContain("Preferências de e-mail ou descadastro");
    expect(html).not.toContain("descadastro_url");
  });

  it("o texto simples leva motivo, empresa e política", () => {
    expect(texto).toContain("Você recebeu porque se cadastrou na PPGVET.");
    expect(texto).toContain(EMPRESA);
    expect(texto).toContain(POLITICA_DE_PRIVACIDADE);
  });
});

describe("moldura A: descadastro só em marketing", () => {
  it("marketing põe {{descadastro_url}} no rodapé, para o email-send trocar", () => {
    const { html, texto } = compilarDocumento(doc(), { uso: "marketing" });
    expect(rodape(html)).toContain('href="{{descadastro_url}}"');
    expect(rodape(html)).toContain("Preferências de e-mail ou descadastro");
    expect(texto).toContain("Preferências de e-mail ou descadastro: {{descadastro_url}}");
  });

  it("URL pronta (prévia) ganha da variável", () => {
    const { html } = compilarDocumento(doc(), { uso: "marketing", descadastroUrl: "https://x.test/sair" });
    expect(rodape(html)).toContain('href="https://x.test/sair"');
    expect(html).not.toContain("{{descadastro_url}}");
  });

  it("modelo antigo que já tem o link num bloco não ganha um segundo", () => {
    const d = doc();
    d.linhas[0].colunas[0].blocos.push({ id: "b2", tipo: "link", props: { texto: "Sair", href: "{{descadastro_url}}" } });
    const { html } = compilarDocumento(d, { uso: "marketing" });
    expect(html.match(/\{\{descadastro_url\}\}/g)).toHaveLength(1);
    expect(html).not.toContain("Preferências de e-mail ou descadastro");
  });
});

describe("moldura A: produto e marca PPG", () => {
  it("podcast: logo do produto à direita (até 48px), motivo dele e 'é da PPGVET.'", () => {
    const { html } = compilarDocumento(doc({ produto: "maisrumen" }));
    expect(html).toContain(`src="${BASE_IMAGENS_MOLDURA}/maisrumen.png" width="84" height="48"`);
    expect(rodape(html)).toContain("episódios do podcast Mais Rúmen.");
    expect(rodape(html)).toContain("Mais Rúmen é da PPGVET.");
  });

  it("motivo escrito no modelo ganha do padrão", () => {
    const { html } = compilarDocumento(doc({ produto: "escola", motivo: "Você pediu o acesso à Escola." }));
    expect(html).toContain("escola-de-especializacao.png");
    expect(rodape(html)).toContain("Você pediu o acesso à Escola.");
    expect(rodape(html)).toContain("Escola de Especialização é da PPGVET.");
  });

  it("PPG: faixa #1670c2, rodapé #093877, logo da PPG e sem slogan", () => {
    const { html } = compilarDocumento(doc({ marca: "ppg" }));
    expect(html).toContain('bgcolor="#1670c2"');
    expect(html).toContain(`${BASE_IMAGENS_MOLDURA}/ppg-cor.png`);
    expect(rodape(html)).toContain('bgcolor="#093877"');
    expect(rodape(html)).toContain(`${BASE_IMAGENS_MOLDURA}/ppg-branco.png`);
    expect(html).not.toContain("Nossa bandeira é a prática");
    expect(rodape(html)).toContain("se cadastrou na PPG Educação.");
  });
});

describe("moldura A: modelos existentes", () => {
  it("globais salvos (cores antigas) continuam valendo nos blocos", () => {
    const d = doc({ corTexto: "#18181b", corFundoPagina: "#f4f4f5" });
    d.linhas[0].colunas[0].blocos = [{ id: "b1", tipo: "texto", props: { texto: "Oi" } }];
    const { html } = compilarDocumento(d);
    expect(html).toContain("color:#18181b");
    expect(html).toContain("background-color:#f4f4f5");
  });
});

describe("canto redondo no Gmail (28/12/2026)", () => {
  it("tabela separada na moldura; podcast fica como estava", () => {
    expect(compilarDocumento(doc()).html).toContain("table{border-collapse:separate!important;border-spacing:0;");
    const podcast = compilarDocumento(doc(), { pasta: "Podcast" }).html;
    expect(podcast).toContain("table{border-collapse:collapse!important;");
  });
});
