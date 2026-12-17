import { describe, expect, it } from "vitest";
import {
  agendaDoConjunto, ajustesCitados, ajustesDoCriativo, conjuntoDeLead, cumprirAgenda, temEscolhaDoAdvantage, escolherReferencia, meiaNoiteEmBrasilia,
  montarCriativo, otimizacaoDoConjunto, problemasDoAnuncio, rodar, semUtm, UTM_PADRAO, verbaEmCentavos,
  type AcaoDaAgenda, type AnuncioDaMeta, type Dependencias, type PecaNaFila, type PedidoDaPeca, type RegistroDeAcao, type VerbaDevida,
} from "./handler";

const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

type Chamada = { metodo: string; caminho: string; corpo: Record<string, string>; url: URL };
type Rota = [string, RegExp, (url: URL, corpo: Record<string, string>, chamadas: Chamada[]) => unknown | [unknown, number]];

/** Meta falsa: cada rota responde por método + caminho; guarda o que foi pedido (corpo já lido). */
function metaFalsa(rotas: Rota[]) {
  const chamadas: Chamada[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(entrada));
    const metodo = init?.method ?? "GET";
    const corpo: Record<string, string> = {};
    if (init?.body instanceof URLSearchParams) init.body.forEach((v, k) => { corpo[k] = v; });
    if (init?.body instanceof FormData) init.body.forEach((v, k) => { corpo[k] = typeof v === "string" ? v : `arquivo:${(v as File).name}`; });
    const caminho = url.pathname.replace(/^\/v\d+\.\d+\//, "");
    chamadas.push({ metodo, caminho, corpo, url });
    for (const [m, re, responder] of rotas) {
      if (m === metodo && re.test(caminho)) {
        const r = responder(url, corpo, chamadas);
        return Array.isArray(r) ? resp(r[0], r[1] as number) : resp(r);
      }
    }
    return resp({ error: { message: `rota não simulada: ${metodo} ${caminho}`, code: 100 } }, 400);
  }) as typeof fetch;
  return { f, chamadas };
}

const DOF = { creative_features_spec: { advantage_plus_creative: { enroll_status: "OPT_OUT" }, biz_ai: { enroll_status: "OPT_OUT" } } };
const DESLIGADO = { enroll_status: "OPT_OUT" };
/** O DOF como sai no criativo novo: o da referência + os quatro que o MD manda deixar desligados. */
const DOF_ENVIADO = {
  creative_features_spec: { ...DOF.creative_features_spec, audio: DESLIGADO, enhance_cta: DESLIGADO, show_destination_blurbs: DESLIGADO, image_touchups: DESLIGADO },
};

const REF_IMAGEM: AnuncioDaMeta = {
  id: "ad-ref",
  name: "ad05049_NGB_v01_c01_e03_ATMP",
  effective_status: "ACTIVE",
  creative: {
    id: "cr-ref",
    object_story_spec: {
      page_id: "pg1",
      instagram_user_id: "ig1",
      link_data: {
        link: "https://site.ppgvet.com.br/pos-ngb",
        message: "Texto da referência",
        image_hash: "hash-velho",
        call_to_action: { type: "SEE_DETAILS", value: { link: "https://site.ppgvet.com.br/pos-ngb" } },
      },
    },
    url_tags: "utm_source=meta&utm_content={{ad.name}}",
    degrees_of_freedom_spec: DOF,
  },
};

function pedido(extra: Partial<PedidoDaPeca> = {}): PedidoDaPeca {
  return {
    ad_account_id: "1187337038878748",
    campanha_modo: "existente",
    conjunto_modo: "existente",
    meta_campaign_id: "camp1",
    meta_adset_id: "adset1",
    meta_adset_modelo_id: null,
    meta_adset_criado_id: null,
    conjunto_nome: null,
    orcamento_diario: null,
    data_inicio: "2026-12-23",
    data_parada: "2027-01-12",
    destino: "pagina",
    texto_principal: null,
    titulo: null,
    descricao: null,
    chamada: null,
    link_destino: "https://aulas.ppgvet.com.br/12-01-27",
    subida_pedida_por: "jean",
    ...extra,
  };
}

function peca(extra: Partial<PecaNaFila> = {}, ped: Partial<PedidoDaPeca> = {}): PecaNaFila {
  return {
    criativo_id: "c1",
    pedido_id: "p1",
    task_id: "t1",
    tipo: "imagem",
    origem: "drive",
    url: "https://drive.google.com/file/d/abcdefghijkl/view",
    storage_path: null,
    nome_original: "peca.png",
    nome_final: "ad05090_NGB_AV_v01_c01_e03_12-01-27",
    so_ultimo_dia: false,
    subida_status: "na_fila",
    tentativas: 0,
    meta_image_hash: null,
    meta_video_id: null,
    meta_creative_id: null,
    meta_ad_id: null,
    pedido: pedido(ped),
    ...extra,
  };
}

/** Banco falso: a fila entrega as peças uma vez; grava o que a edge mandou gravar. */
function bancoFalso(f: typeof fetch, fila: PecaNaFila[], extra: Partial<Dependencias> = {}) {
  const gravadas: Record<string, Record<string, unknown>[]> = {};
  const pedidos: Record<string, Record<string, unknown>[]> = {};
  const acoes: RegistroDeAcao[] = [];
  const eventos: { tipo: string; detalhe: Record<string, unknown> }[] = [];
  let restante = [...fila];
  let conjuntoPego = false;
  const deps: Dependencias = {
    fetch: f,
    agora: () => Date.UTC(2026, 11, 10, 15, 0, 0),
    tokenDaConta: async () => "tk",
    pegarFila: async (_p, limite) => {
      const lote = restante.slice(0, limite);
      restante = restante.slice(limite);
      return lote;
    },
    pegarConjunto: async () => {
      if (conjuntoPego) return false;
      conjuntoPego = true;
      return true;
    },
    gravarPeca: async (id, campos) => { (gravadas[id] ??= []).push(campos); },
    gravarPedido: async (id, campos) => { (pedidos[id] ??= []).push(campos); },
    statusInicial: async () => "PAUSED",
    agendaDevida: async () => [],
    verbaDevida: async () => [],
    registrarAcao: async (a) => { acoes.push(a); },
    registrarEvento: async (_p, _t, tipo, detalhe) => { eventos.push({ tipo, detalhe }); },
    midiaDaPeca: async (p) => ({ bytes: new Uint8Array([1, 2, 3]), nome: `${p.nome_final}.png`, mime: "image/png" }),
    urlDoVideo: async () => "https://api.ppgeducacao.site/storage/v1/object/sign/trafego-criativos/v.mp4?token=x",
    ...extra,
  };
  const ultima = (id: string) => Object.assign({}, ...(gravadas[id] ?? []));
  return { deps, gravadas, pedidos, acoes, eventos, ultima };
}

/** A Meta devolve o anúncio como foi criado: nome do último POST de anúncio, criativo do último POST de criativo. */
const ecoDoAnuncio = (_u: URL, _c: Record<string, string>, ch: Chamada[]) => {
  const ultimo = (f: (c: Chamada) => boolean) => [...ch].reverse().find(f);
  const ad = ultimo((c) => c.metodo === "POST" && /^act_\d+\/ads$/.test(c.caminho));
  const cr = ultimo((c) => c.metodo === "POST" && c.caminho.endsWith("/adcreatives"));
  const ligou = ultimo((c) => c.metodo === "POST" && /^ad-/.test(c.caminho));
  return {
    id: "ad-novo",
    name: ad?.corpo.name,
    status: ligou?.corpo.status ?? ad?.corpo.status,
    creative: cr ? { object_story_spec: JSON.parse(cr.corpo.object_story_spec), url_tags: cr.corpo.url_tags } : undefined,
  };
};

/** Lista de anúncios do conjunto: a busca pelo nome, a contagem (teto de 50) e a lista de referência. */
const anunciosDoConjunto = (lista: AnuncioDaMeta[], ocupados = 3) => (u: URL) =>
  u.searchParams.get("filtering") ? { data: [] } : u.searchParams.get("summary") ? { data: [], summary: { total_count: ocupados } } : { data: lista };

const ROTAS_BASE: Rota[] = [
  ["GET", /^adset1\/ads$/, anunciosDoConjunto([REF_IMAGEM])],
  ["POST", /^act_1187337038878748\/adimages$/, (_u, c) => ({ images: { [String(c.filename).replace("arquivo:", "")]: { hash: "hash-novo" } } })],
  ["POST", /^act_1187337038878748\/adcreatives$/, () => ({ id: "cr-novo" })],
  ["POST", /^act_1187337038878748\/ads$/, () => ({ id: "ad-novo" })],
  ["GET", /^ad-novo$/, ecoDoAnuncio],
  ["POST", /^ad-novo$/, () => ({ success: true })],
];

describe("datas em Brasília", () => {
  it("meia-noite de Brasília é 03:00 UTC, e o fim da parada é a meia-noite do dia seguinte", () => {
    expect(new Date(meiaNoiteEmBrasilia("2026-12-23")!).toISOString()).toBe("2026-12-23T03:00:00.000Z");
    expect(new Date(meiaNoiteEmBrasilia("2026-12-31", 1)!).toISOString()).toBe("2027-01-01T03:00:00.000Z");
    expect(meiaNoiteEmBrasilia("23/12/2026")).toBeNull();
  });

  it("conjunto novo: começa no início do pedido (ou já, se passou) e termina no fim do dia da parada", () => {
    const agora = Date.UTC(2026, 11, 10, 15, 0, 0);
    const a = agendaDoConjunto(pedido(), agora);
    expect(new Date(a.start_time * 1000).toISOString()).toBe("2026-12-23T03:00:00.000Z");
    expect(new Date(a.end_time! * 1000).toISOString()).toBe("2027-01-13T03:00:00.000Z");
    const jaComecou = agendaDoConjunto(pedido({ data_inicio: "2026-12-01", data_parada: null }), agora);
    expect(jaComecou.start_time).toBe(Math.floor((agora + 60_000) / 1000));
    expect(jaComecou.end_time).toBeUndefined();
  });
});

describe("o criativo novo a partir do anúncio de referência", () => {
  const ref = escolherReferencia([REF_IMAGEM], "imagem")!;

  it("página: troca a peça e o link (no anúncio e no botão), mantém página, Instagram, botão, UTMs e Advantage+", () => {
    const c = montarCriativo(ref, peca(), { image_hash: "hash-novo" });
    expect(c).toEqual({
      name: "ad05090_NGB_AV_v01_c01_e03_12-01-27",
      object_story_spec: {
        page_id: "pg1",
        instagram_user_id: "ig1",
        link_data: {
          link: "https://aulas.ppgvet.com.br/12-01-27",
          message: "Texto da referência",
          image_hash: "hash-novo",
          call_to_action: { type: "SEE_DETAILS", value: { link: "https://aulas.ppgvet.com.br/12-01-27" } },
        },
      },
      url_tags: "utm_source=meta&utm_content={{ad.name}}",
      degrees_of_freedom_spec: DOF_ENVIADO,
    });
  });

  it("o que o pedido preencheu ganha; formulário da Meta e WhatsApp ficam com o link da referência", () => {
    const c = montarCriativo(
      ref,
      peca({}, { destino: "formulario", texto_principal: " Inscreva-se ", titulo: "Aula ao vivo", chamada: "SIGN_UP" }),
      { image_hash: "h" },
    );
    const ld = (c.object_story_spec as { link_data: Record<string, unknown> }).link_data;
    expect(ld.link).toBe("https://site.ppgvet.com.br/pos-ngb");
    expect(ld.message).toBe("Inscreva-se");
    expect(ld.name).toBe("Aula ao vivo");
    expect(ld.call_to_action).toEqual({ type: "SIGN_UP", value: { link: "https://site.ppgvet.com.br/pos-ngb" } });
  });

  it("vídeo a partir de referência de imagem: o título e o link vão para o formato de vídeo", () => {
    const c = montarCriativo(ref, peca({ tipo: "video" }, { titulo: "T" }), { video_id: "v1", miniatura: "https://thumb" });
    expect((c.object_story_spec as Record<string, unknown>).video_data).toEqual({
      video_id: "v1",
      image_url: "https://thumb",
      message: "Texto da referência",
      title: "T",
      call_to_action: { type: "SEE_DETAILS", value: { link: "https://aulas.ppgvet.com.br/12-01-27" } },
    });
  });

  it("escolhe ligado antes de pausado e o mesmo tipo da peça; carrossel e post pronto não servem", () => {
    const video: AnuncioDaMeta = {
      id: "ad-video", effective_status: "PAUSED",
      creative: { object_story_spec: { page_id: "pg1", video_data: { video_id: "x", message: "Texto do vídeo" } } },
    };
    const carrossel: AnuncioDaMeta = {
      id: "ad-carrossel", effective_status: "ACTIVE",
      creative: { object_story_spec: { page_id: "pg1", link_data: { link: "x", child_attachments: [{}, {}] } } },
    };
    const postPronto: AnuncioDaMeta = { id: "ad-post", effective_status: "ACTIVE", creative: {} };
    expect(escolherReferencia([video, REF_IMAGEM], "video")!.anuncio_id).toBe("ad-ref");
    expect(escolherReferencia([{ ...REF_IMAGEM, effective_status: "PAUSED" }, video], "video")!.anuncio_id).toBe("ad-video");
    expect(escolherReferencia([carrossel, postPronto], "imagem")).toBeNull();
  });

  it("com texto antes de sem texto: o anúncio ligado sem texto perde para o pausado com texto (inclusive o texto do asset_feed_spec)", () => {
    const semTexto: AnuncioDaMeta = {
      ...REF_IMAGEM, id: "ad-sem-texto",
      creative: { ...REF_IMAGEM.creative, object_story_spec: { page_id: "pg1", link_data: { link: "https://site.ppgvet.com.br/pos-ngb" } } },
    };
    const comFeed: AnuncioDaMeta = {
      ...semTexto, id: "ad-feed", effective_status: "PAUSED",
      creative: { ...semTexto.creative, asset_feed_spec: { bodies: [{ text: "Texto do feed" }], titles: [{ text: "Título do feed" }] } },
    };
    const r = escolherReferencia([semTexto, comFeed], "imagem")!;
    expect(r.anuncio_id).toBe("ad-feed");
    expect(r.textos).toEqual({ texto: "Texto do feed", titulo: "Título do feed", descricao: null });
    const c = montarCriativo(r, peca(), { image_hash: "h" });
    expect((c.object_story_spec as { link_data: Record<string, unknown> }).link_data).toMatchObject({ message: "Texto do feed", name: "Título do feed" });
  });

  it("sem texto no pedido e em nenhum anúncio do conjunto: não monta (o anúncio sairia sem texto, como em 10/12)", () => {
    const semTexto: AnuncioDaMeta = {
      ...REF_IMAGEM, creative: { ...REF_IMAGEM.creative, object_story_spec: { page_id: "pg1", link_data: { link: "https://x.com" } } },
    };
    const r = escolherReferencia([semTexto], "imagem")!;
    expect(() => montarCriativo(r, peca(), { image_hash: "h" })).toThrow(/Sem texto principal/);
    expect(montarCriativo(r, peca({}, { texto_principal: "Do pedido" }), { image_hash: "h" })).toBeTruthy();
  });

  it("Advantage+: tira os dois que a Meta recusa e deixa os quatro do MD desligados, mesmo sem ajuste na referência", () => {
    const vindo = { creative_features_spec: { standard_enhancements: { enroll_status: "OPT_IN" }, standard_enhancements_catalog: DESLIGADO, audio: { enroll_status: "OPT_IN" }, cv_transformation: { enroll_status: "OPT_IN" } } };
    expect(ajustesDoCriativo(vindo)).toEqual({ creative_features_spec: { audio: DESLIGADO, cv_transformation: { enroll_status: "OPT_IN" }, enhance_cta: DESLIGADO, show_destination_blurbs: DESLIGADO, image_touchups: DESLIGADO } });
    expect(ajustesDoCriativo(null)).toEqual({ creative_features_spec: { audio: DESLIGADO, enhance_cta: DESLIGADO, show_destination_blurbs: DESLIGADO, image_touchups: DESLIGADO } });
    // não mexe no objeto da referência (é reaproveitado pela rodada)
    expect(vindo.creative_features_spec.standard_enhancements).toBeTruthy();
  });

  it("UTM só no url_tags: sai do link do pedido; sem UTM na referência, entra o padrão da casa", () => {
    expect(semUtm("https://site.ppgvet.com.br/pos-ngb?utm_source=x&utm_campaign=y&ref=1")).toBe("https://site.ppgvet.com.br/pos-ngb?ref=1");
    expect(semUtm("http://fb.me/")).toBe("http://fb.me/");
    const ref = escolherReferencia([{ ...REF_IMAGEM, creative: { ...REF_IMAGEM.creative, url_tags: undefined } }], "imagem")!;
    const c = montarCriativo(ref, peca({}, { link_destino: "https://aulas.ppgvet.com.br/12-01-27?utm_source=ig" }), { image_hash: "h" });
    expect(c.url_tags).toBe(UTM_PADRAO);
    expect((c.object_story_spec as { link_data: { link: string } }).link_data.link).toBe("https://aulas.ppgvet.com.br/12-01-27");
  });

  it("conferência: nome, imagem, texto vazio, botão e UTMs que não batem", () => {
    const enviado = montarCriativo(escolherReferencia([REF_IMAGEM], "imagem")!, peca(), { image_hash: "hash-novo" });
    const lido = { name: "ad05090_NGB_AV_v01_c01_e03_12-01-27", creative: { object_story_spec: enviado.object_story_spec as never, url_tags: enviado.url_tags as string } };
    expect(problemasDoAnuncio(lido, "ad05090_NGB_AV_v01_c01_e03_12-01-27", enviado)).toEqual([]);
    const ruim = { name: "outro", creative: { object_story_spec: { page_id: "pg1", link_data: { link: "https://aulas.ppgvet.com.br/12-01-27", image_hash: "x", call_to_action: { type: "LEARN_MORE" } } }, url_tags: "" } };
    expect(problemasDoAnuncio(ruim, "ad05090_NGB_AV_v01_c01_e03_12-01-27", enviado)).toEqual([
      "o nome (outro)", "a imagem", "o texto principal (veio vazio)", "o botão", "os UTMs",
    ]);
  });

  it("acha no erro da Meta o ajuste de Advantage+ que ela recusou", () => {
    const c = { degrees_of_freedom_spec: DOF };
    expect(ajustesCitados({ message: "Invalid parameter", error_user_msg: "The feature biz_ai is not supported." }, c)).toEqual(["biz_ai"]);
    expect(ajustesCitados({ message: "Invalid parameter" }, c)).toEqual([]);
  });
});

/** Os quatro jeitos das infinitas na Meta (lidos em 11/12/2026). */
const SITE_QUALIFICADO = {
  optimization_goal: "OFFSITE_CONVERSIONS", destination_type: "WEBSITE", billing_event: "IMPRESSIONS",
  promoted_object: {
    pixel_id: "328582603655865", custom_event_type: "LEAD", lead_ads_form_event_source_type: "offsite_web", lead_ads_custom_event_type: "OTHER",
    lead_ads_custom_event_str: "crm_reuniao_agendada", lead_ads_offsite_conversion_type: "clo", multi_event_product: 2, smart_pse_enabled: false,
  },
  targeting: { publisher_platforms: ["instagram"], instagram_positions: ["stream", "story", "reels"], custom_audiences: [{ id: "ca1", name: "Quente" }], geo_locations: { countries: ["BR"] } },
};
const FORM_QUALIFICADO = {
  optimization_goal: "QUALITY_LEAD", destination_type: "ON_AD",
  promoted_object: { pixel_id: "328582603655865", custom_event_type: "OTHER", page_id: "100404668906323", custom_event_str: "crm_reuniao_agendada", ads_signal_source_type: "capi_crm" },
  targeting: { publisher_platforms: ["instagram"] },
};

describe("a otimização do conjunto novo", () => {
  it("lê o que o conjunto procura: reunião (site e formulário) ou lead", () => {
    expect(otimizacaoDoConjunto(SITE_QUALIFICADO)).toBe("reuniao");
    expect(otimizacaoDoConjunto(FORM_QUALIFICADO)).toBe("reuniao");
    expect(otimizacaoDoConjunto({ optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { pixel_id: "1", custom_event_type: "LEAD" } })).toBe("lead");
    expect(otimizacaoDoConjunto({ optimization_goal: "LEAD_GENERATION", promoted_object: { page_id: "1" } })).toBe("lead");
    expect(otimizacaoDoConjunto({ optimization_goal: "LINK_CLICKS" })).toBeNull();
  });

  it("lead no site: Lead do pixel, sem as chaves de lead qualificado; público e posicionamentos do modelo, sem expansão", () => {
    const agenda = { start_time: 100 };
    const c = conjuntoDeLead({ id: "m", ...SITE_QUALIFICADO }, "00_QUENTE GERAL", "camp-nova", agenda, null);
    expect(c).toEqual({
      name: "00_QUENTE GERAL", campaign_id: "camp-nova", status: "ACTIVE", billing_event: "IMPRESSIONS",
      optimization_goal: "OFFSITE_CONVERSIONS", destination_type: "WEBSITE",
      promoted_object: { pixel_id: "328582603655865", custom_event_type: "LEAD" },
      targeting: {
        ...SITE_QUALIFICADO.targeting,
        targeting_relaxation_types: { lookalike: 0, custom_audience: 0 },
        targeting_automation: { advantage_audience: 0 },
      },
      start_time: 100,
    });
    // não mexe no público do modelo
    expect((SITE_QUALIFICADO.targeting as Record<string, unknown>).targeting_automation).toBeUndefined();
  });

  it("sabe se o conjunto já diz a escolha do público Advantage (conjunto antigo não diz)", () => {
    expect(temEscolhaDoAdvantage({ targeting: { targeting_automation: { advantage_audience: 0 } } })).toBe(true);
    expect(temEscolhaDoAdvantage({ targeting: { targeting_automation: { advantage_audience: 1 } } })).toBe(true);
    expect(temEscolhaDoAdvantage({ targeting: { targeting_automation: {} } })).toBe(false);
    expect(temEscolhaDoAdvantage({ targeting: { geo_locations: { countries: ["BR"] } } })).toBe(false);
    expect(temEscolhaDoAdvantage({})).toBe(false);
  });

  it("tira o Explorar do Instagram, que a Meta recusa em conjunto novo (2490589), e mantém o resto", () => {
    const modelo = { id: "m", ...SITE_QUALIFICADO, targeting: { ...SITE_QUALIFICADO.targeting, instagram_positions: ["stream", "explore", "explore_home", "reels"] } };
    const c = conjuntoDeLead(modelo, "00_X", "c", { start_time: 1 }, null);
    expect((c.targeting as Record<string, unknown>).instagram_positions).toEqual(["stream", "explore_home", "reels"]);
    expect(modelo.targeting.instagram_positions).toContain("explore");
  });

  it("lead no formulário: LEAD_GENERATION com a página; verba no conjunto leva o lance mais barato", () => {
    const c = conjuntoDeLead({ id: "m", ...FORM_QUALIFICADO }, "01_X", "c", { start_time: 1, end_time: 2 }, 5000);
    expect(c).toMatchObject({
      optimization_goal: "LEAD_GENERATION", destination_type: "ON_AD", promoted_object: { page_id: "100404668906323" },
      daily_budget: 5000, bid_strategy: "LOWEST_COST_WITHOUT_CAP", end_time: 2,
    });
    expect(() => conjuntoDeLead({ id: "m", optimization_goal: "QUALITY_LEAD", destination_type: "ON_AD", promoted_object: {} }, "x", "c", { start_time: 1 }, null))
      .toThrow(/de qual página/);
  });
});

describe("subir uma peça", () => {
  it("imagem do NGB: envia a imagem, cria o criativo e o anúncio PAUSADO (o pedido começa em 23/12) e grava tudo", async () => {
    const { f, chamadas } = metaFalsa(ROTAS_BASE);
    const b = bancoFalso(f, [peca()]);
    const r = await rodar(b.deps, { prazoMs: 45_000 });
    expect(r.pecas).toEqual({ criados: 1, processando: 0, esperando: 0, tentar_de_novo: 0, erros: 0 });
    const anuncio = chamadas.find((c) => c.metodo === "POST" && c.caminho.endsWith("/ads"))!;
    expect(anuncio.corpo).toEqual({
      name: "ad05090_NGB_AV_v01_c01_e03_12-01-27",
      adset_id: "adset1",
      creative: JSON.stringify({ creative_id: "cr-novo" }),
      status: "PAUSED",
    });
    expect(b.ultima("c1")).toMatchObject({
      meta_image_hash: "hash-novo", meta_creative_id: "cr-novo", meta_ad_id: "ad-novo", meta_adset_id: "adset1",
      subida_status: "criado", subida_lock_em: null, subida_erro: null,
    });
    expect(b.ultima("c1").agenda_ligado_em).toBeUndefined();
    expect(b.acoes).toEqual([expect.objectContaining({ acao: "criar", nivel: "anuncio", objeto_id: "ad-novo", status_depois: "PAUSED", feito_por: "jean" })]);
    // o token vai no cabeçalho, nunca na URL
    expect(chamadas.every((c) => !c.url.searchParams.has("access_token"))).toBe(true);
  });

  it("já começou: nasce PAUSADO, é conferido e só então é ligado; a agenda já conta como ligada", async () => {
    const { f, chamadas } = metaFalsa(ROTAS_BASE);
    const b = bancoFalso(f, [peca()], { statusInicial: async () => "ACTIVE" });
    await rodar(b.deps);
    expect(chamadas.find((c) => c.metodo === "POST" && c.caminho.endsWith("/ads"))!.corpo.status).toBe("PAUSED");
    const ordem = chamadas.filter((c) => /^ad-novo$/.test(c.caminho)).map((c) => `${c.metodo}:${c.corpo.status ?? c.url.searchParams.get("fields")}`);
    expect(ordem).toEqual(["GET:id,name,status,creative{object_story_spec,url_tags}", "POST:ACTIVE", "GET:status"]);
    expect(b.ultima("c1")).toMatchObject({ subida_status: "criado", subida_erro: null });
    expect(b.ultima("c1").agenda_ligado_em).toBeTruthy();
    expect(b.acoes.map((a) => `${a.acao}:${a.status_depois}`)).toEqual(["criar:PAUSED", "ativar:ACTIVE"]);
  });

  it("anúncio com o mesmo nome já no conjunto (tentativa anterior caiu): adota, não cria outro", async () => {
    const ja = peca({ meta_image_hash: "h", meta_creative_id: "cr-ja" });
    const comoFoiCriado = montarCriativo(escolherReferencia([REF_IMAGEM], "imagem")!, ja, { image_hash: "h" });
    const { f, chamadas } = metaFalsa([
      ["GET", /^adset1\/ads$/, (u) => (u.searchParams.get("filtering") ? { data: [{ id: "ad-ja", name: "ad05090_NGB_AV_v01_c01_e03_12-01-27" }] } : { data: [REF_IMAGEM] })],
      ["GET", /^ad-ja$/, () => ({ id: "ad-ja", name: ja.nome_final, status: "PAUSED", creative: { object_story_spec: comoFoiCriado.object_story_spec, url_tags: comoFoiCriado.url_tags } })],
      ...ROTAS_BASE.slice(1),
    ]);
    const b = bancoFalso(f, [ja]);
    await rodar(b.deps);
    expect(chamadas.some((c) => c.metodo === "POST")).toBe(false);
    expect(b.ultima("c1")).toMatchObject({ meta_ad_id: "ad-ja", subida_status: "criado" });
    expect(b.acoes).toEqual([]);
  });

  it("refazer a subida (12/12/2026): o anúncio descartado com o mesmo nome no conjunto não é adotado; cria outro", async () => {
    const nova = peca({}, { meta_descartados: ["ad-errado"] });
    const { f, chamadas } = metaFalsa([
      ["GET", /^adset1\/ads$/, (u) => (u.searchParams.get("filtering") ? { data: [{ id: "ad-errado", name: nova.nome_final }] } : { data: [REF_IMAGEM] })],
      ...ROTAS_BASE.slice(1),
    ]);
    const b = bancoFalso(f, [nova]);
    await rodar(b.deps);
    expect(chamadas.some((c) => c.metodo === "POST" && c.caminho === "act_1187337038878748/ads")).toBe(true);
    expect(b.ultima("c1")).toMatchObject({ meta_ad_id: "ad-novo", subida_status: "criado" });
  });

  it("conjunto novo: copia o modelo UMA vez, com o nome e a verba do pedido em centavos; as duas peças entram nele", async () => {
    const { f, chamadas } = metaFalsa([
      ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "camp1", daily_budget: "5000" })],
      ["GET", /^camp1\/adsets$/, () => ({ data: [] })],
      ["POST", /^modelo1\/copies$/, () => ({ copied_adset_id: "adset-novo" })],
      ["POST", /^adset-novo$/, () => ({ success: true })],
      ["GET", /^modelo1\/ads$/, () => ({ data: [REF_IMAGEM] })],
      ["GET", /^adset-novo\/ads$/, () => ({ data: [], summary: { total_count: 0 } })],
      ...ROTAS_BASE.slice(1),
    ]);
    const ped = { conjunto_modo: "novo", meta_adset_id: null, meta_adset_modelo_id: "modelo1", conjunto_nome: "12.26_AULA_NGB", orcamento_diario: "15.00" };
    const b = bancoFalso(f, [peca({}, ped), peca({ criativo_id: "c2", nome_final: "ad05091_NGB_AV_v01_c01_e03_12-01-27" }, ped)]);
    const r = await rodar(b.deps);
    expect(r.pecas.criados).toBe(2);
    const copias = chamadas.filter((c) => c.caminho === "modelo1/copies");
    expect(copias).toHaveLength(1);
    expect(copias[0].corpo).toMatchObject({ deep_copy: "false", status_option: "ACTIVE", start_time: String(Date.UTC(2026, 11, 23, 3) / 1000), end_time: String(Date.UTC(2027, 0, 13, 3) / 1000) });
    expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "adset-novo")!.corpo).toEqual({ name: "12.26_AULA_NGB", daily_budget: "1500" });
    expect(b.pedidos.p1).toEqual([{ meta_adset_criado_id: "adset-novo", conjunto_criando_em: null }]);
    expect(chamadas.filter((c) => c.metodo === "POST" && c.caminho.endsWith("/ads")).map((c) => c.corpo.adset_id)).toEqual(["adset-novo", "adset-novo"]);
    expect(b.acoes.map((a) => `${a.nivel}:${a.acao}`)).toEqual(["conjunto:criar", "anuncio:criar", "anuncio:criar"]);
  });

  it("pedido dividido (12/12/2026): a peça com conjunto próprio entra nele e copia de um anúncio dele; as outras no conjunto novo; o teto conta por conjunto", async () => {
    const REF_OUTRO: AnuncioDaMeta = {
      ...REF_IMAGEM, id: "ad-ref-2",
      creative: { ...REF_IMAGEM.creative!, id: "cr-ref-2", object_story_spec: { ...REF_IMAGEM.creative!.object_story_spec!, link_data: { ...REF_IMAGEM.creative!.object_story_spec!.link_data!, link: "https://site.ppgvet.com.br/do-outro" } } },
    };
    const { f, chamadas } = metaFalsa([
      ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "camp1", daily_budget: "5000" })],
      ["GET", /^camp1\/adsets$/, () => ({ data: [] })],
      ["POST", /^modelo1\/copies$/, () => ({ copied_adset_id: "adset-novo" })],
      ["POST", /^adset-novo$/, () => ({ success: true })],
      ["GET", /^modelo1\/ads$/, () => ({ data: [REF_IMAGEM] })],
      ["GET", /^adset-novo\/ads$/, () => ({ data: [], summary: { total_count: 0 } })],
      ["GET", /^adset2\/ads$/, anunciosDoConjunto([REF_OUTRO], 49)],
      ...ROTAS_BASE.slice(1),
    ]);
    const ped = { conjunto_modo: "novo", meta_adset_id: null, meta_adset_modelo_id: "modelo1", conjunto_nome: "01_QUENTE GERAL", link_destino: null };
    const b = bancoFalso(f, [
      peca({ conjunto_destino_id: "adset2" }, ped),
      peca({ criativo_id: "c2", nome_final: "ad05091_NGB_v01_c01_e03_ATMP" }, ped),
      peca({ criativo_id: "c3", nome_final: "ad05092_NGB_v01_c01_e03_ATMP", conjunto_destino_id: "adset2" }, ped),
    ]);
    const r = await rodar(b.deps);
    expect(r.pecas.criados).toBe(2);
    const anuncios = chamadas.filter((c) => c.metodo === "POST" && /^act_\d+\/ads$/.test(c.caminho)).map((c) => `${c.corpo.name}>${c.corpo.adset_id}`);
    expect(anuncios).toEqual(["ad05090_NGB_AV_v01_c01_e03_12-01-27>adset2", "ad05091_NGB_v01_c01_e03_ATMP>adset-novo"]);
    // o conjunto novo nasce uma vez, para a peça que ficou com o pedido
    expect(chamadas.filter((c) => c.caminho === "modelo1/copies")).toHaveLength(1);
    // a peça do outro conjunto copiou a página e o link de um anúncio DELE
    const criativos = chamadas.filter((c) => c.metodo === "POST" && c.caminho.endsWith("/adcreatives")).map((c) => JSON.parse(c.corpo.object_story_spec).link_data.link);
    expect(criativos[0]).toBe("https://site.ppgvet.com.br/do-outro");
    expect(b.ultima("c1")).toMatchObject({ meta_adset_id: "adset2", subida_status: "criado" });
    // 49 + 1 = 50: a terceira, mandada para o mesmo conjunto, para com o caminho
    expect(b.ultima("c3")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("Peças por conjunto") });
  });

  describe("campanha nova", () => {
    const PED_NOVA: Partial<PedidoDaPeca> = {
      campanha_modo: "nova", meta_campaign_id: null, campanha_nome: "LP_LEAD_POS-NUTRICAO-EBOOK",
      meta_campanha_modelo_id: "campmodelo", conjunto_modo: "novo", meta_adset_id: null,
      meta_adset_modelo_id: "modelo1", conjunto_nome: "12.26_PUBLICO-AMPLO", orcamento_diario: "15.00",
    };
    const rotasDaNova = (campanha: Record<string, unknown>, conjunto: Record<string, unknown>): Rota[] => [
      ["GET", /^campmodelo$/, () => ({ id: "campmodelo", ...campanha })],
      ["GET", /^act_1187337038878748\/campaigns$/, () => ({ data: [] })],
      ["POST", /^campmodelo\/copies$/, () => ({ copied_campaign_id: "camp-nova" })],
      ["POST", /^camp-nova$/, () => ({ success: true })],
      ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "campmodelo", ...conjunto })],
      ["GET", /^camp-nova\/adsets$/, () => ({ data: [] })],
      ["POST", /^modelo1\/copies$/, () => ({ copied_adset_id: "adset-novo" })],
      ["POST", /^adset-novo$/, () => ({ success: true })],
      ["GET", /^modelo1\/ads$/, () => ({ data: [REF_IMAGEM] })],
      ["GET", /^adset-novo\/ads$/, () => ({ data: [], summary: { total_count: 0 } })],
      ...ROTAS_BASE.slice(1),
    ];

    it("verba na campanha: copia a campanha modelo UMA vez sem os conjuntos, com o nome e a verba; o conjunto novo nasce dentro dela", async () => {
      const { f, chamadas } = metaFalsa(rotasDaNova({ daily_budget: "8000" }, {}));
      const b = bancoFalso(f, [peca({}, PED_NOVA), peca({ criativo_id: "c2", nome_final: "ad05091_NGB_v01_c01_e03_ATMP" }, PED_NOVA)]);
      const r = await rodar(b.deps);
      expect(r.pecas.criados).toBe(2);
      const copiasCampanha = chamadas.filter((c) => c.caminho === "campmodelo/copies");
      expect(copiasCampanha).toHaveLength(1);
      expect(copiasCampanha[0].corpo).toEqual({ deep_copy: "false", status_option: "ACTIVE" });
      expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "camp-nova")!.corpo).toEqual({ name: "LP_LEAD_POS-NUTRICAO-EBOOK", daily_budget: "1500" });
      // procurou pelo nome na conta antes de copiar (tentativa anterior que caiu antes de gravar)
      expect(JSON.parse(chamadas.find((c) => c.caminho === "act_1187337038878748/campaigns")!.url.searchParams.get("filtering")!))
        .toEqual([{ field: "name", operator: "EQUAL", value: "LP_LEAD_POS-NUTRICAO-EBOOK" }]);
      expect(chamadas.find((c) => c.caminho === "modelo1/copies")!.corpo).toMatchObject({ deep_copy: "false", campaign_id: "camp-nova" });
      // com a verba na campanha, o conjunto só ganha o nome
      expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "adset-novo")!.corpo).toEqual({ name: "12.26_PUBLICO-AMPLO" });
      expect(b.pedidos.p1).toEqual([{ meta_campanha_criada_id: "camp-nova" }, { meta_adset_criado_id: "adset-novo", conjunto_criando_em: null }]);
      expect(b.acoes.map((a) => `${a.nivel}:${a.acao}:${a.objeto_id}`)).toEqual([
        "campanha:criar:camp-nova", "conjunto:criar:adset-novo", "anuncio:criar:ad-novo", "anuncio:criar:ad-novo",
      ]);
      expect(b.eventos.map((e) => e.tipo)).toEqual(["campanha_criada", "conjunto_criado"]);
    });

    it("refazer a subida na mesma conta: a campanha descartada com o mesmo nome não é reaproveitada; copia de novo", async () => {
      const rotas = rotasDaNova({ daily_budget: "8000" }, {});
      rotas[1] = ["GET", /^act_1187337038878748\/campaigns$/, () => ({ data: [{ id: "camp-errada", name: "LP_LEAD_POS-NUTRICAO-EBOOK" }] })];
      const { f, chamadas } = metaFalsa(rotas);
      const b = bancoFalso(f, [peca({}, { ...PED_NOVA, meta_descartados: ["camp-errada", "adset-errado", "ad-errado"] })]);
      const r = await rodar(b.deps);
      expect(r.pecas.criados).toBe(1);
      expect(chamadas.filter((c) => c.caminho === "campmodelo/copies")).toHaveLength(1);
      expect(b.pedidos.p1[0]).toEqual({ meta_campanha_criada_id: "camp-nova" });
    });

    it("campanha já criada numa rodada anterior (o conjunto falhou depois): usa a gravada e a verba vai no conjunto", async () => {
      const { f, chamadas } = metaFalsa(rotasDaNova({}, { daily_budget: "5000" }));
      const b = bancoFalso(f, [peca({}, { ...PED_NOVA, meta_campanha_criada_id: "camp-nova" })]);
      const r = await rodar(b.deps);
      expect(r.pecas.criados).toBe(1);
      expect(chamadas.some((c) => c.caminho.startsWith("campmodelo") || c.caminho === "camp-nova")).toBe(false);
      expect(chamadas.find((c) => c.caminho === "modelo1/copies")!.corpo).toMatchObject({ campaign_id: "camp-nova" });
      expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "adset-novo")!.corpo).toEqual({ name: "12.26_PUBLICO-AMPLO", daily_budget: "1500" });
      expect(b.acoes.map((a) => a.nivel)).toEqual(["conjunto", "anuncio"]);
    });

    it("sem anúncio no conjunto modelo: a referência vem da campanha modelo", async () => {
      const { f } = metaFalsa([
        ["GET", /^modelo1\/ads$/, () => ({ data: [] })],
        ["GET", /^campmodelo\/ads$/, () => ({ data: [REF_IMAGEM] })],
        ...rotasDaNova({ daily_budget: "8000" }, {}),
      ]);
      const b = bancoFalso(f, [peca({}, PED_NOVA)]);
      const r = await rodar(b.deps);
      expect(r.pecas.criados).toBe(1);
    });

    it("campanha modelo com verba total: para com a explicação, sem copiar nada", async () => {
      const { f, chamadas } = metaFalsa(rotasDaNova({ lifetime_budget: "300000" }, {}));
      const b = bancoFalso(f, [peca({}, PED_NOVA)]);
      await rodar(b.deps);
      expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("verba total") });
      expect(chamadas.some((c) => c.caminho.endsWith("/copies"))).toBe(false);
      expect(b.pedidos.p1).toEqual([{ conjunto_criando_em: null }]);
    });

    it("conjunto modelo de outra campanha: não copia o conjunto e pede a troca no pedido", async () => {
      const { f, chamadas } = metaFalsa([
        ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "outra" })],
        ...rotasDaNova({ daily_budget: "8000" }, {}),
      ]);
      const b = bancoFalso(f, [peca({}, PED_NOVA)]);
      await rodar(b.deps);
      expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("precisa ser da campanha modelo") });
      expect(chamadas.some((c) => c.caminho === "modelo1/copies")).toBe(false);
      // a campanha já nasceu e ficou gravada: a próxima tentativa não copia de novo
      expect(b.pedidos.p1[0]).toEqual({ meta_campanha_criada_id: "camp-nova" });
    });
  });

  describe("otimização e campanha infinita", () => {
    const PED: Partial<PedidoDaPeca> = { conjunto_modo: "novo", meta_adset_id: null, meta_adset_modelo_id: "modelo1", conjunto_nome: "01_QUENTE GERAL" };
    const rotas = (modelo: Record<string, unknown>): Rota[] => [
      ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "camp1", campaign: { name: "LP_LEAD_POS-NUTRICAO-COMERCIAL_infinita" }, ...modelo })],
      ["GET", /^camp1\/adsets$/, () => ({ data: [] })],
      ["POST", /^act_1187337038878748\/adsets$/, () => ({ id: "adset-novo" })],
      ["POST", /^modelo1\/copies$/, () => ({ copied_adset_id: "adset-novo" })],
      ["POST", /^adset-novo$/, () => ({ success: true })],
      ["GET", /^modelo1\/ads$/, () => ({ data: [REF_IMAGEM] })],
      ["GET", /^adset-novo\/ads$/, () => ({ data: [], summary: { total_count: 0 } })],
      ...ROTAS_BASE.slice(1),
    ];

    it("pedido de LEAD com modelo de lead qualificado: cria o conjunto do zero com o Lead do pixel, sem fim (campanha infinita)", async () => {
      const { f, chamadas } = metaFalsa(rotas(SITE_QUALIFICADO));
      const b = bancoFalso(f, [peca({}, { ...PED, otimizacao: "lead" })]);
      const r = await rodar(b.deps);
      expect(r.pecas.criados).toBe(1);
      expect(chamadas.some((c) => c.caminho === "modelo1/copies")).toBe(false);
      const criado = chamadas.find((c) => c.caminho === "act_1187337038878748/adsets")!.corpo;
      expect(criado).toMatchObject({ name: "01_QUENTE GERAL", campaign_id: "camp1", optimization_goal: "OFFSITE_CONVERSIONS", destination_type: "WEBSITE" });
      expect(JSON.parse(criado.promoted_object)).toEqual({ pixel_id: "328582603655865", custom_event_type: "LEAD" });
      expect(criado.end_time).toBeUndefined();
      expect(criado.daily_budget).toBeUndefined();
      expect(b.eventos.find((e) => e.tipo === "conjunto_criado")!.detalhe).toMatchObject({ otimizacao: "lead", jeito: "do_zero" });
    });

    it("formulário: a Meta recusa lead ao lado de lead qualificado na mesma campanha (1885760) e a peça diz o caminho", async () => {
      const r = rotas(FORM_QUALIFICADO).map((x): Rota => x[1].source === "^act_1187337038878748\\/adsets$"
        ? ["POST", x[1], () => [{ error: { message: "Invalid parameter", code: 100, error_subcode: 1885760, error_user_title: "A otimização para seleções de veiculação de anúncios deve ser igual" } }, 400]]
        : x);
      const { f, chamadas } = metaFalsa(r);
      const b = bancoFalso(f, [peca({}, { ...PED, otimizacao: "lead" })]);
      await rodar(b.deps);
      expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("troque a campanha para Nova") });
      expect(chamadas.some((c) => c.caminho === "modelo1/copies")).toBe(false);
    });

    it("pedido de lead qualificado com modelo de lead qualificado: copia, e na infinita sem data de fim", async () => {
      const { f, chamadas } = metaFalsa(rotas(SITE_QUALIFICADO));
      const b = bancoFalso(f, [peca({}, { ...PED, otimizacao: "reuniao" })]);
      expect((await rodar(b.deps)).pecas.criados).toBe(1);
      const copia = chamadas.find((c) => c.caminho === "modelo1/copies")!.corpo;
      expect(copia.start_time).toBe(String(Date.UTC(2026, 11, 23, 3) / 1000));
      expect(copia.end_time).toBeUndefined();
      expect(chamadas.some((c) => c.caminho === "act_1187337038878748/adsets")).toBe(false);
    });

    // Pasta Genéricos da Escola (12/12/2026): o modelo era um conjunto de lead antigo, sem a escolha do público
    // Advantage, e a Meta recusou a cópia nas 14 peças ("A sinalização de público Advantage é obrigatória").
    const LEAD_ANTIGO = {
      optimization_goal: "OFFSITE_CONVERSIONS", destination_type: "UNDEFINED",
      promoted_object: { pixel_id: "328582603655865", custom_event_type: "LEAD", smart_pse_enabled: false },
      targeting: { publisher_platforms: ["instagram"], instagram_positions: ["stream", "reels"], geo_locations: { countries: ["BR"] } },
    };

    it("modelo de lead antigo, sem a escolha do público Advantage: cria do zero com ela desligada, sem tentar a cópia", async () => {
      const { f, chamadas } = metaFalsa(rotas(LEAD_ANTIGO));
      const b = bancoFalso(f, [peca({}, { ...PED, otimizacao: "lead" })]);
      expect((await rodar(b.deps)).pecas.criados).toBe(1);
      expect(chamadas.some((c) => c.caminho === "modelo1/copies")).toBe(false);
      const criado = chamadas.find((c) => c.caminho === "act_1187337038878748/adsets")!.corpo;
      expect(criado).toMatchObject({ name: "01_QUENTE GERAL", campaign_id: "camp1", optimization_goal: "OFFSITE_CONVERSIONS", destination_type: "WEBSITE" });
      expect(JSON.parse(criado.targeting)).toMatchObject({ ...LEAD_ANTIGO.targeting, targeting_automation: { advantage_audience: 0 } });
      expect(b.eventos.find((e) => e.tipo === "conjunto_criado")!.detalhe).toMatchObject({ jeito: "do_zero" });
    });

    it("modelo de lead que já diz a escolha do público Advantage: copia, como antes", async () => {
      const comEscolha = { ...LEAD_ANTIGO, targeting: { ...LEAD_ANTIGO.targeting, targeting_automation: { advantage_audience: 1 } } };
      const { f, chamadas } = metaFalsa(rotas(comEscolha));
      const b = bancoFalso(f, [peca({}, { ...PED, otimizacao: "lead" })]);
      expect((await rodar(b.deps)).pecas.criados).toBe(1);
      expect(chamadas.some((c) => c.caminho === "modelo1/copies")).toBe(true);
      expect(chamadas.some((c) => c.caminho === "act_1187337038878748/adsets")).toBe(false);
    });

    it("pedido de lead qualificado com modelo de lead: para com a explicação, sem criar nada", async () => {
      const { f, chamadas } = metaFalsa(rotas({ optimization_goal: "OFFSITE_CONVERSIONS", promoted_object: { pixel_id: "1", custom_event_type: "LEAD" } }));
      const b = bancoFalso(f, [peca({}, { ...PED, otimizacao: "reuniao" })]);
      await rodar(b.deps);
      expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("já otimiza por reunião agendada") });
      expect(chamadas.some((c) => c.metodo === "POST")).toBe(false);
    });
  });

  it("conjunto com 50 anúncios: para antes de criar, com o caminho (abrir o próximo conjunto)", async () => {
    const { f, chamadas } = metaFalsa([["GET", /^adset1\/ads$/, anunciosDoConjunto([REF_IMAGEM], 50)], ...ROTAS_BASE.slice(1)]);
    const b = bancoFalso(f, [peca()]);
    await rodar(b.deps);
    expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("o máximo da Meta é 50") });
    expect(chamadas.some((c) => c.metodo === "POST" && c.caminho.endsWith("/ads"))).toBe(false);
    const contagem = chamadas.find((c) => c.url.searchParams.get("summary"))!;
    expect(JSON.parse(contagem.url.searchParams.get("effective_status")!)).toContain("PAUSED");
  });

  it("conferência que não bate (a Meta devolveu sem texto): fica PAUSADO, não liga, e a agenda também não liga", async () => {
    const { f, chamadas } = metaFalsa([
      ["GET", /^ad-novo$/, (u, c, ch) => {
        const eco = ecoDoAnuncio(u, c, ch) as { creative: { object_story_spec: { link_data: Record<string, unknown> } } };
        delete eco.creative.object_story_spec.link_data.message;
        return eco;
      }],
      ...ROTAS_BASE,
    ]);
    const b = bancoFalso(f, [peca()], { statusInicial: async () => "ACTIVE" });
    const r = await rodar(b.deps);
    expect(r.pecas.erros).toBe(1);
    expect(chamadas.some((c) => c.metodo === "POST" && c.caminho === "ad-novo")).toBe(false);
    expect(b.ultima("c1")).toMatchObject({
      subida_status: "criado", meta_ad_id: "ad-novo", subida_erro: expect.stringContaining("o texto principal (veio vazio)"),
      agenda_ligado_em: expect.any(String),
    });
  });

  it("conjunto novo sendo criado por outra rodada: a peça espera (segue travada), sem gastar tentativa", async () => {
    const { f, chamadas } = metaFalsa(ROTAS_BASE);
    const b = bancoFalso(f, [peca({}, { conjunto_modo: "novo", meta_adset_modelo_id: "modelo1", conjunto_nome: "X" })], { pegarConjunto: async () => false });
    const r = await rodar(b.deps);
    expect(r.pecas.esperando).toBe(1);
    expect(chamadas).toHaveLength(0);
    expect(b.gravadas.c1).toBeUndefined();
  });

  it("vídeo: manda o link, e enquanto a Meta processa a peça fica em 'vídeo processando'", async () => {
    const { f, chamadas } = metaFalsa([
      ["POST", /^act_1187337038878748\/advideos$/, () => ({ id: "vid1" })],
      ["GET", /^vid1$/, () => ({ status: { video_status: "processing" } })],
    ]);
    const b = bancoFalso(f, [peca({ tipo: "video" })]);
    const r = await rodar(b.deps);
    expect(r.pecas.processando).toBe(1);
    expect(chamadas[0].corpo).toMatchObject({ file_url: expect.stringContaining("api.ppgeducacao.site") });
    expect(b.ultima("c1")).toMatchObject({ meta_video_id: "vid1", subida_status: "video_processando", subida_tentativas: 1 });
    expect(b.ultima("c1").subida_lock_em).toBeUndefined();
  });

  it("vídeo pronto: usa a miniatura preferida da Meta no criativo", async () => {
    const { f, chamadas } = metaFalsa([
      ["GET", /^vid1$/, () => ({ status: { video_status: "ready" } })],
      ["GET", /^vid1\/thumbnails$/, () => ({ data: [{ uri: "https://t1", is_preferred: false }, { uri: "https://t2", is_preferred: true }] })],
      ...ROTAS_BASE,
    ]);
    const b = bancoFalso(f, [peca({ tipo: "video", meta_video_id: "vid1", subida_status: "video_processando", tentativas: 3 })]);
    const r = await rodar(b.deps);
    expect(r.pecas.criados).toBe(1);
    const criativo = JSON.parse(chamadas.find((c) => c.caminho.endsWith("/adcreatives"))!.corpo.object_story_spec);
    expect(criativo.video_data).toMatchObject({ video_id: "vid1", image_url: "https://t2" });
  });

  it("limite de chamadas da Meta: a peça tenta de novo depois e a rodada devolve a próxima à fila na hora", async () => {
    const { f } = metaFalsa([
      ["POST", /^act_1187337038878748\/adimages$/, () => [{ error: { message: "User request limit reached", code: 17 } }, 400]],
      ...ROTAS_BASE,
    ]);
    const b = bancoFalso(f, [peca(), peca({ criativo_id: "c2" })]);
    const r = await rodar(b.deps);
    expect(r.parouPorLimite).toBe(true);
    expect(r.pecas.tentar_de_novo).toBe(1);
    expect(b.ultima("c1")).toMatchObject({ subida_tentativas: 1 });
    expect(b.ultima("c1").subida_status).toBeUndefined();
    expect(b.gravadas.c2).toEqual([{ subida_lock_em: null }]);
  });

  it("erro de verdade da Meta: a peça para com a mensagem que a Meta mandou", async () => {
    const { f } = metaFalsa([
      ["POST", /^act_1187337038878748\/adcreatives$/, () => [{ error: { message: "Invalid parameter", code: 100, error_user_title: "Link inválido", error_user_msg: "O link do site não abre." } }, 400]],
      ...ROTAS_BASE,
    ]);
    const b = bancoFalso(f, [peca()]);
    const r = await rodar(b.deps);
    expect(r.pecas.erros).toBe(1);
    expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: "Link inválido: O link do site não abre.", subida_lock_em: null });
    expect(b.eventos).toEqual([expect.objectContaining({ tipo: "subida_erro" })]);
  });

  it("ajuste de Advantage+ recusado: tira só ele e cria", async () => {
    let tentativa = 0;
    const { f, chamadas } = metaFalsa([
      ["POST", /^act_1187337038878748\/adcreatives$/, () => (++tentativa === 1
        ? [{ error: { message: "Invalid parameter", code: 100, error_user_msg: "biz_ai não pode ser usado aqui" } }, 400]
        : { id: "cr-novo" })],
      ...ROTAS_BASE,
    ]);
    const b = bancoFalso(f, [peca()]);
    const r = await rodar(b.deps);
    expect(r.pecas.criados).toBe(1);
    const enviados = chamadas.filter((c) => c.caminho.endsWith("/adcreatives")).map((c) => Object.keys(JSON.parse(c.corpo.degrees_of_freedom_spec).creative_features_spec));
    const quatro = ["audio", "enhance_cta", "show_destination_blurbs", "image_touchups"];
    expect(enviados).toEqual([["advantage_plus_creative", "biz_ai", ...quatro], ["advantage_plus_creative", ...quatro]]);
  });

  it("conjunto sem anúncio que sirva de modelo: para com a explicação", async () => {
    const { f } = metaFalsa([
      ["GET", /^(adset1|camp1)\/ads$/, () => ({ data: [] })],
      ...ROTAS_BASE.slice(1),
    ]);
    const b = bancoFalso(f, [peca()]);
    await rodar(b.deps);
    expect(b.ultima("c1")).toMatchObject({ subida_status: "erro", subida_erro: expect.stringContaining("Suba um anúncio à mão") });
  });
});

describe("a agenda", () => {
  const devida = (acao: "ligar" | "pausar", id = "c1"): AcaoDaAgenda => ({
    criativo_id: id, pedido_id: "p1", task_id: "t1", meta_ad_id: `ad-${id}`, ad_account_id: "1187337038878748", nome: `nome-${id}`, acao,
  });

  it("liga e pausa na Meta, grava o passo e registra no histórico como sistema", async () => {
    const { f, chamadas } = metaFalsa([["POST", /^ad-c\d$/, () => ({ success: true })]]);
    const b = bancoFalso(f, []);
    const resumo = { agenda: { ligados: 0, pausados: 0, erros: 0 }, verba: { trocadas: 0, erros: 0 }, pecas: { criados: 0, processando: 0, esperando: 0, tentar_de_novo: 0, erros: 0 }, erros: [], parouPorLimite: false };
    b.deps.agendaDevida = async () => [devida("ligar", "c1"), devida("pausar", "c2")];
    await cumprirAgenda(b.deps, { tokens: new Map(), conjuntos: new Map(), anunciosDoConjunto: new Map() } as never, resumo);
    expect(chamadas.map((c) => `${c.caminho}=${c.corpo.status}`)).toEqual(["ad-c1=ACTIVE", "ad-c2=PAUSED"]);
    expect(resumo.agenda).toEqual({ ligados: 1, pausados: 1, erros: 0 });
    expect(b.ultima("c1").agenda_ligado_em).toBeTruthy();
    expect(b.ultima("c2").agenda_pausado_em).toBeTruthy();
    expect(b.acoes.map((a) => [a.acao, a.status_depois, a.feito_por])).toEqual([["ativar", "ACTIVE", undefined], ["pausar", "PAUSED", undefined]]);
  });

  it("anúncio apagado na Meta: o passo é encerrado com o motivo (sem tentar a cada 2 min para sempre)", async () => {
    const { f } = metaFalsa([["POST", /^ad-c1$/, () => [{ error: { message: "Object does not exist", code: 100, error_subcode: 33 } }, 400]]]);
    const b = bancoFalso(f, []);
    b.deps.agendaDevida = async () => [devida("ligar")];
    await rodar(b.deps);
    expect(b.ultima("c1")).toMatchObject({ agenda_ligado_em: expect.any(String), subida_erro: expect.stringContaining("A agenda não conseguiu ligar") });
    expect(b.acoes[0]).toMatchObject({ acao: "ativar", erro: "Object does not exist" });
  });

  it("Meta fora do ar na hora de ligar: não marca nada, a próxima rodada tenta de novo", async () => {
    const { f } = metaFalsa([["POST", /^ad-c1$/, () => [{ error: { message: "Service unavailable", code: 2 } }, 500]]]);
    const b = bancoFalso(f, []);
    b.deps.agendaDevida = async () => [devida("ligar")];
    await rodar(b.deps);
    expect(b.gravadas.c1).toBeUndefined();
  });
});

describe("verba da aula (17/12/2026)", () => {
  // agora do banco falso: 10/12/2026 12h em Brasília
  const AULA: Partial<PedidoDaPeca> = { orcamento_diario: "66.67", verba_ultima_semana_dia: "285.71", data_inicio: "2026-12-23", data_parada: "2027-01-13" };

  it("a verba com que nasce: a da 1ª parte até a véspera; a da última semana a partir da 0h do 1º dos 7 dias", () => {
    const p = pedido(AULA);
    // a virada da aula de 13/01 é 07/01 à 0h de Brasília (03h UTC)
    expect(verbaEmCentavos(p, Date.UTC(2027, 0, 7, 2, 59, 59))).toBe(6667);
    expect(verbaEmCentavos(p, Date.UTC(2027, 0, 7, 3, 0, 0))).toBe(28571);
    expect(verbaEmCentavos(p, Date.UTC(2027, 0, 13, 20, 0, 0))).toBe(28571);
    // sem a programação, a verba por dia de sempre
    expect(verbaEmCentavos(pedido({ orcamento_diario: "50.00", data_parada: "2027-01-13" }), Date.UTC(2027, 0, 10))).toBe(5000);
    expect(verbaEmCentavos(pedido({ orcamento_diario: null }), Date.UTC(2027, 0, 10))).toBeNull();
  });

  describe("subindo a campanha nova", () => {
    const PED: Partial<PedidoDaPeca> = {
      ...AULA,
      campanha_modo: "nova", meta_campaign_id: null, campanha_nome: "LP_LEAD_POS-BOVINOS31-AULA-13JANEIRO",
      meta_campanha_modelo_id: "campmodelo", conjunto_modo: "novo", meta_adset_id: null,
      meta_adset_modelo_id: "modelo1", conjunto_nome: "12.26_QUENTE GERAL",
    };
    const rotas: Rota[] = [
      ["GET", /^campmodelo$/, () => ({ id: "campmodelo", daily_budget: "8000" })],
      ["GET", /^act_1187337038878748\/campaigns$/, () => ({ data: [] })],
      ["POST", /^campmodelo\/copies$/, () => ({ copied_campaign_id: "camp-nova" })],
      ["POST", /^camp-nova$/, () => ({ success: true })],
      ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "campmodelo" })],
      ["GET", /^camp-nova\/adsets$/, () => ({ data: [] })],
      ["POST", /^modelo1\/copies$/, () => ({ copied_adset_id: "adset-novo" })],
      ["POST", /^adset-novo$/, () => ({ success: true })],
      ["GET", /^modelo1\/ads$/, () => ({ data: [REF_IMAGEM] })],
      ["GET", /^adset-novo\/ads$/, () => ({ data: [], summary: { total_count: 0 } })],
      ...ROTAS_BASE.slice(1),
    ];

    it("antes da última semana: a campanha nasce com a verba por dia da 1ª parte", async () => {
      const { f, chamadas } = metaFalsa(rotas);
      const b = bancoFalso(f, [peca({}, PED)]);
      expect((await rodar(b.deps)).pecas.criados).toBe(1);
      expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "camp-nova")!.corpo)
        .toEqual({ name: "LP_LEAD_POS-BOVINOS31-AULA-13JANEIRO", daily_budget: "6667" });
    });

    it("subindo já na última semana: nasce com a verba dela", async () => {
      const { f, chamadas } = metaFalsa(rotas);
      const b = bancoFalso(f, [peca({}, PED)], { agora: () => Date.UTC(2027, 0, 9, 15, 0, 0) });
      expect((await rodar(b.deps)).pecas.criados).toBe(1);
      expect(chamadas.find((c) => c.metodo === "POST" && c.caminho === "camp-nova")!.corpo)
        .toEqual({ name: "LP_LEAD_POS-BOVINOS31-AULA-13JANEIRO", daily_budget: "28571" });
    });
  });

  describe("a troca na última semana (cumprida na rodada)", () => {
    const devida = (extra: Partial<VerbaDevida> = {}): VerbaDevida => ({
      pedido_id: "p1", task_id: "t1", ad_account_id: "1187337038878748", campanha_id: "camp-nova", conjunto_id: "adset-novo",
      verba: 285.71, virada: "2027-01-07", ...extra,
    });

    it("verba na campanha: troca a verba por dia da campanha, grava e registra no pedido", async () => {
      const { f, chamadas } = metaFalsa([
        ["GET", /^camp-nova$/, () => ({ id: "camp-nova", daily_budget: "6667" })],
        ["POST", /^camp-nova$/, () => ({ success: true })],
      ]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida()] });
      const r = await rodar(b.deps);
      expect(r.verba).toEqual({ trocadas: 1, erros: 0 });
      expect(chamadas.filter((c) => c.metodo === "POST").map((c) => [c.caminho, c.corpo])).toEqual([["camp-nova", { daily_budget: "28571" }]]);
      expect(b.pedidos.p1).toEqual([{ verba_final_em: expect.any(String), verba_final_objeto: "camp-nova", verba_final_erro: null }]);
      expect(b.eventos).toEqual([{ tipo: "verba_ultima_semana", detalhe: { nivel: "campanha", objeto_id: "camp-nova", antes: 66.67, depois: 285.71, virada: "2027-01-07" } }]);
    });

    it("verba no conjunto: a campanha sem verba fica como está e o conjunto troca", async () => {
      const { f, chamadas } = metaFalsa([
        ["GET", /^camp-nova$/, () => ({ id: "camp-nova" })],
        ["GET", /^adset-novo$/, () => ({ id: "adset-novo", daily_budget: "6667" })],
        ["POST", /^adset-novo$/, () => ({ success: true })],
      ]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida()] });
      await rodar(b.deps);
      expect(chamadas.filter((c) => c.metodo === "POST").map((c) => c.caminho)).toEqual(["adset-novo"]);
      expect(b.pedidos.p1[0]).toMatchObject({ verba_final_objeto: "adset-novo", verba_final_erro: null });
    });

    it("conjunto novo em campanha que já existia, com a verba no conjunto: troca o conjunto", async () => {
      const { f, chamadas } = metaFalsa([
        ["GET", /^adset-novo$/, () => ({ id: "adset-novo", daily_budget: "6667" })],
        ["POST", /^adset-novo$/, () => ({ success: true })],
      ]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida({ campanha_id: null })] });
      await rodar(b.deps);
      expect(chamadas.map((c) => `${c.metodo} ${c.caminho}`)).toEqual(["GET adset-novo", "POST adset-novo"]);
    });

    it("já está com a verba da última semana: só marca, sem mexer na Meta", async () => {
      const { f, chamadas } = metaFalsa([["GET", /^camp-nova$/, () => ({ id: "camp-nova", daily_budget: "28571" })]]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida()] });
      const r = await rodar(b.deps);
      expect(r.verba.trocadas).toBe(1);
      expect(chamadas.some((c) => c.metodo === "POST")).toBe(false);
      expect(b.pedidos.p1[0]).toMatchObject({ verba_final_objeto: "camp-nova" });
    });

    it("a verba é da campanha que já existia: não mexe, encerra com o motivo", async () => {
      const { f, chamadas } = metaFalsa([["GET", /^adset-novo$/, () => ({ id: "adset-novo" })]]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida({ campanha_id: null })] });
      const r = await rodar(b.deps);
      expect(r.verba).toEqual({ trocadas: 0, erros: 1 });
      expect(chamadas.some((c) => c.metodo === "POST")).toBe(false);
      expect(b.pedidos.p1[0]).toMatchObject({ verba_final_objeto: "adset-novo", verba_final_erro: expect.stringContaining("campanha que já existia") });
    });

    it("Meta fora do ar: não marca nada, a próxima rodada tenta de novo", async () => {
      const { f } = metaFalsa([["GET", /^camp-nova$/, () => [{ error: { message: "Service unavailable", code: 2 } }, 500]]]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida()] });
      const r = await rodar(b.deps);
      expect(r.verba.erros).toBe(1);
      expect(b.pedidos.p1).toBeUndefined();
    });

    it("campanha apagada na Meta: encerra com o motivo da Meta (sem tentar a cada 2 min para sempre)", async () => {
      const { f } = metaFalsa([["GET", /^camp-nova$/, () => [{ error: { message: "Object does not exist", code: 100, error_subcode: 33 } }, 400]]]);
      const b = bancoFalso(f, [], { verbaDevida: async () => [devida()] });
      await rodar(b.deps);
      expect(b.pedidos.p1[0]).toMatchObject({ verba_final_objeto: "camp-nova", verba_final_erro: expect.any(String) });
      expect(b.eventos[0]).toMatchObject({ tipo: "verba_ultima_semana", detalhe: { erro: expect.any(String) } });
    });
  });
});
