import { describe, expect, it, vi } from "vitest";
import {
  corpoDaFichaPeloCheckout, normalizarSigla, paginaDoCheckout, prepararPosDoCheckout, siglaDoCheckout,
} from "./posDoCheckout";

const CHECKOUT = "https://academy.ppgvet.com.br/checkout/matricula-pos-graduacao-ppgvet";

describe("siglaDoCheckout — de qual pós a pessoa veio", () => {
  it("o pos_interesse que o site manda vence tudo (corpo ou URL do checkout)", () => {
    expect(siglaDoCheckout({ pos_interesse: "MIFV", utm_content: "ad12045_PC_v01_c01_e06_ATMP" }))
      .toEqual({ sigla: "mifv", fonte: "pagina" });
    expect(siglaDoCheckout({ url: `${CHECKOUT}?pos_interesse=pos-ngb&pagina=%2Fpos-ngb%2F` }))
      .toEqual({ sigla: "ngb", fonte: "pagina" });
  });

  it("contrato de 14/12/2026: a sigla que a academy manda (pos_de_origem) ou o ?pos= da URL do checkout", () => {
    // O que a academy manda hoje (docs/checkout.md, seção 39 de lá): o corpo com a sigla pronta
    // e o endereço com que o checkout foi aberto. O `pos` do corpo é a etiqueta do roteador, não a pós.
    expect(siglaDoCheckout({
      pos: "matricula-pos-graduacao-ppgvet", pos_de_origem: "pc", pos_titulo: "Pós-Graduação em Postura Comercial",
      curso_interesse: "MBA | POSTURA COMERCIAL", url: `${CHECKOUT}?pos=pc&titulo=P%C3%B3s-Gradua%C3%A7%C3%A3o%20em%20Postura%20Comercial`,
      utm_content: "ad60013_MI_v01_c01_e04_ATMP",
    })).toEqual({ sigla: "pc", fonte: "pagina" });
    expect(siglaDoCheckout({ url: `${CHECKOUT}?pos=sa&titulo=Sanidade&_gl=1*abc` })).toEqual({ sigla: "sa", fonte: "pagina" });
    // Versão B da página é a mesma pós.
    expect(siglaDoCheckout({ pos_de_origem: "ps-b" })).toEqual({ sigla: "ps", fonte: "pagina" });
    expect(siglaDoCheckout({ url: `${CHECKOUT}?pos=gcc-b` })).toEqual({ sigla: "gcc", fonte: "pagina" });
    // Só o título, sem sigla: não serve de sigla (o banco tenta pelo card).
    expect(siglaDoCheckout({ pos_titulo: "Postura Comercial", url: `${CHECKOUT}?titulo=Postura` })).toBeNull();
    expect(siglaDoCheckout({ pos_de_origem: "pc/../x" })).toBeNull();
  });

  it("utm_content pos-<sigla> (link do site) e nome do anúncio (padrão do Tráfego Pago)", () => {
    expect(siglaDoCheckout({ utm_content: "pos-mifv" })).toEqual({ sigla: "mifv", fonte: "utm" });
    // As siglas de anúncio que chegaram de verdade no checkout em 09–10/12/2026:
    expect(siglaDoCheckout({ utm_content: "ad12045_PC_v01_c01_e06_ATMP" })).toEqual({ sigla: "pc", fonte: "anuncio" });
    expect(siglaDoCheckout({ utm_content: "ad09006_QUALI_v01_c01_e05_ATMP" })).toEqual({ sigla: "qsaoa", fonte: "anuncio" });
    expect(siglaDoCheckout({ utm_content: "ad60013_MI_v01_c01_e04_ATMP" })).toEqual({ sigla: "mifv", fonte: "anuncio" });
    expect(siglaDoCheckout({ utm_content: "ad18145_SPS_AV_v02_c01_e01_ATMP" })).toEqual({ sigla: "ps", fonte: "anuncio" });
  });

  it("sem pista (ou lixo) = null; o banco tenta pelo card do contato", () => {
    expect(siglaDoCheckout({})).toBeNull();
    expect(siglaDoCheckout({ url: `${CHECKOUT}?_gl=1*abc`, utm_content: "carrossel-novembro" })).toBeNull();
    expect(siglaDoCheckout({ pos_interesse: "<script>", url: "não é url" })).toBeNull();
  });

  it("normalizarSigla aceita os jeitos que a sigla aparece no site", () => {
    expect(normalizarSigla("/pos-rngb/")).toBe("rngb");
    expect(normalizarSigla(" QSAOA ")).toBe("qsaoa");
    expect(normalizarSigla("a")).toBe("");
    expect(normalizarSigla(42)).toBe("");
    expect(normalizarSigla("pos-ps-b")).toBe("ps");
    expect(normalizarSigla("pc-b-c")).toBe("");
  });
});

describe("paginaDoCheckout — a página de origem", () => {
  it("caminho do site ganha o domínio; endereço completo da PPGVET passa", () => {
    expect(paginaDoCheckout({ url: `${CHECKOUT}?pagina=%2Fpos-mifv%2Finvestimento` }))
      .toBe("https://site.ppgvet.com.br/pos-mifv/investimento");
    expect(paginaDoCheckout({ pagina_origem: "https://site.ppgvet.com.br/pos-sa/" })).toBe("https://site.ppgvet.com.br/pos-sa/");
  });

  it("sem a página explícita, a página da sigla que o site mandou (com a versão)", () => {
    expect(paginaDoCheckout({ pos_de_origem: "ps-b" })).toBe("https://site.ppgvet.com.br/pos-ps-b");
    expect(paginaDoCheckout({ url: `${CHECKOUT}?pos=pc&titulo=x` })).toBe("https://site.ppgvet.com.br/pos-pc");
    expect(paginaDoCheckout({ url: `${CHECKOUT}?pos=pc&pagina=%2Fpos-pc-b` })).toBe("https://site.ppgvet.com.br/pos-pc-b");
    expect(paginaDoCheckout({ pos_de_origem: "pc" }, false)).toBeNull();
  });

  it("a página da PPG (cooperativismo, mesmo checkout) vale quando vem inteira", () => {
    const daPpg = encodeURIComponent("https://site.ppgeducacao.com.br/pos-gcc");
    expect(paginaDoCheckout({ url: `${CHECKOUT}?pos=gcc&pagina=${daPpg}` })).toBe("https://site.ppgeducacao.com.br/pos-gcc");
    expect(paginaDoCheckout({ pagina_origem: "https://ppgeducacao.com.br.golpe.io/pos-gcc" })).toBeNull();
  });

  it("endereço de fora da PPGVET ou protocolo estranho fica de fora", () => {
    expect(paginaDoCheckout({ pagina_origem: "https://ppgvet.com.br.golpe.io/pos-sa" })).toBeNull();
    expect(paginaDoCheckout({ pagina_origem: "javascript:alert(1)" })).toBeNull();
    expect(paginaDoCheckout({ url: CHECKOUT })).toBeNull();
  });
});

describe("corpoDaFichaPeloCheckout", () => {
  it("cadastra na ficha como se viesse do site, sem os campos do pagamento e com id próprio", () => {
    const corpo = corpoDaFichaPeloCheckout(
      { nome: "Pessoa Sintética", email: "sintetica@example.invalid", whatsapp: "5511900000000", evento: "cadastrou",
        valor: "492.50", itens: "Matrícula", checkout: "matricula", ambiente: "producao", id_envio: "env-1",
        dados_completos: { id: "env-1" }, utm_content: "pos-mifv", url: CHECKOUT },
      "mifv", "Medicina Integrativa", "https://site.ppgvet.com.br/pos-mifv/", "form-pos-mifv",
    );
    expect(corpo).toMatchObject({
      site: "ppgvet", formulario: "pos", pos: "mifv", curso: "Medicina Integrativa",
      Nome: "Pessoa Sintética", Seu_WhatsApp: "+5511900000000", URL: "https://site.ppgvet.com.br/pos-mifv/",
      UTM_Content: "pos-mifv", dados_completos: { id: "checkout-env-1" }, Id_do_formulario: "form-pos-mifv",
    });
    for (const k of ["evento", "valor", "itens", "checkout", "ambiente"]) expect(corpo).not.toHaveProperty(k);
  });
});

describe("prepararPosDoCheckout", () => {
  const SEG = "11111111-1111-4111-8111-111111111111";
  const base = { sigla: "mifv", curso: "Medicina Integrativa", ficha_id: "ficha-1", ficha_slug: "form-pos-mifv", segmento_ids: [SEG] };

  function banco(respostas: unknown[]) {
    const rpc = vi.fn(async () => ({ data: respostas.shift() ?? null, error: null }));
    const consulta: Record<string, unknown> = {};
    for (const m of ["select", "eq"]) consulta[m] = () => consulta;
    consulta.maybeSingle = async () => ({ data: { secret: "segredo-sintetico" }, error: null });
    return { rpc, from: vi.fn(() => consulta) };
  }

  it("pós da página sem card dela: chama a ficha (T1 + card) e devolve o card criado", async () => {
    const admin = banco([{ ...base, fonte: "sigla", card_da_pos: null }, { ...base, fonte: "sigla", card_da_pos: "card-novo" }]);
    const receber = vi.fn(async (_r: Request) => new Response("{}", { status: 200 }));
    const dados: Record<string, unknown> = { pos_interesse: "mifv", nome: "X" };
    const r = await prepararPosDoCheckout({
      admin, dados, payload: { nome: "X", email: "x@example.invalid", whatsapp: "5511900000000", id_envio: "e1" },
      leadId: "lead-1", funilId: "funil-1", criarCard: true, reqUrl: "https://edge.invalid/crm-lead-webhook?int=checkout",
      ipOrigem: null, receber,
    });
    expect(receber).toHaveBeenCalledTimes(1);
    const req = receber.mock.calls[0][0] as Request;
    expect(new URL(req.url).searchParams.get("int")).toBe("form-pos-mifv");
    expect(req.headers.get("x-webhook-secret")).toBe("segredo-sintetico");
    expect(r).toMatchObject({ curso: "Medicina Integrativa", segmentoIds: [SEG], cardDaPos: "card-novo", fonte: "pagina", fichaChamada: true });
    expect(dados).toMatchObject({ pos_sigla: "mifv", pos_curso: "Medicina Integrativa" });
  });

  it("o que a academy manda hoje (pos_de_origem): ficha chamada com a página da sigla", async () => {
    const admin = banco([{ ...base, fonte: "sigla", card_da_pos: null }, { ...base, fonte: "sigla", card_da_pos: "card-novo" }]);
    const receber = vi.fn(async (_r: Request) => new Response("{}", { status: 200 }));
    const dados: Record<string, unknown> = { pos_de_origem: "mifv", url: `${CHECKOUT}?pos=mifv&titulo=Medicina%20Integrativa` };
    const r = await prepararPosDoCheckout({
      admin, dados, payload: { nome: "X", email: "x@example.invalid", whatsapp: "5511900000000", id_envio: "e2" },
      leadId: "lead-1", funilId: "funil-1", criarCard: true, reqUrl: "https://edge.invalid/crm-lead-webhook?int=checkout",
      ipOrigem: null, receber,
    });
    expect(admin.rpc).toHaveBeenCalledWith("crm_checkout_pos", { p_sigla: "mifv", p_lead: "lead-1", p_funil: "funil-1" });
    const corpo = JSON.parse(await (receber.mock.calls[0][0] as Request).text());
    expect(corpo.URL).toBe("https://site.ppgvet.com.br/pos-mifv");
    expect(r).toMatchObject({ fonte: "pagina", paginaUrl: "https://site.ppgvet.com.br/pos-mifv", cardDaPos: "card-novo" });
    expect(dados).toMatchObject({ pos_sigla: "mifv", pagina_url: "https://site.ppgvet.com.br/pos-mifv" });
  });

  it("sigla da página que o banco não conhece: sem pós e sem link inventado", async () => {
    const admin = banco([{ sigla: null, curso: null, ficha_id: null, ficha_slug: null, segmento_ids: null, fonte: null, card_da_pos: null }]);
    const receber = vi.fn();
    const r = await prepararPosDoCheckout({
      admin, dados: { pos_de_origem: "xyz" }, payload: {}, leadId: "l", funilId: "f", criarCard: true,
      reqUrl: "https://edge.invalid/x", ipOrigem: null, receber,
    });
    expect(receber).not.toHaveBeenCalled();
    expect(r).toMatchObject({ curso: null, paginaUrl: null, fonte: null });
  });

  it("já tem card da pós: não chama a ficha (nada de T1 repetido)", async () => {
    const admin = banco([{ ...base, fonte: "sigla", card_da_pos: "card-antigo" }]);
    const receber = vi.fn();
    const r = await prepararPosDoCheckout({
      admin, dados: { utm_content: "ad60013_MI_v01" }, payload: {}, leadId: "lead-1", funilId: "funil-1", criarCard: true,
      reqUrl: "https://edge.invalid/x", ipOrigem: null, receber,
    });
    expect(receber).not.toHaveBeenCalled();
    expect(r).toMatchObject({ cardDaPos: "card-antigo", fonte: "anuncio", fichaChamada: false });
  });

  it("sem criarCardDaPos (gerou o pagamento / comprou) nunca chama a ficha", async () => {
    const admin = banco([{ ...base, fonte: "sigla", card_da_pos: null }]);
    const receber = vi.fn();
    await prepararPosDoCheckout({
      admin, dados: { pos_interesse: "mifv" }, payload: {}, leadId: "l", funilId: "f", criarCard: false,
      reqUrl: "https://edge.invalid/x", ipOrigem: null, receber,
    });
    expect(receber).not.toHaveBeenCalled();
  });

  it("pós só pelo card do contato (sem pista): usa a pós, mas não chama ficha", async () => {
    const admin = banco([{ ...base, fonte: "card", card_da_pos: "card-x" }]);
    const receber = vi.fn();
    const r = await prepararPosDoCheckout({
      admin, dados: {}, payload: {}, leadId: "l", funilId: "f", criarCard: true,
      reqUrl: "https://edge.invalid/x", ipOrigem: null, receber,
    });
    expect(receber).not.toHaveBeenCalled();
    expect(r).toMatchObject({ fonte: "card", curso: "Medicina Integrativa", cardDaPos: "card-x" });
  });

  it("banco fora do ar: card genérico, checkout não se perde", async () => {
    const admin = { rpc: vi.fn(async () => { throw new Error("rede"); }), from: vi.fn() };
    const r = await prepararPosDoCheckout({
      admin, dados: { pos_interesse: "mifv" }, payload: {}, leadId: "l", funilId: "f", criarCard: true,
      reqUrl: "https://edge.invalid/x", ipOrigem: null, receber: vi.fn(),
    });
    expect(r).toMatchObject({ curso: null, segmentoIds: [], cardDaPos: null, fonte: null });
  });
});
