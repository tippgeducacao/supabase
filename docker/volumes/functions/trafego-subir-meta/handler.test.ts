import { describe, expect, it } from "vitest";
import {
  agendaDoConjunto, ajustesCitados, cumprirAgenda, escolherReferencia, meiaNoiteEmBrasilia, montarCriativo, rodar,
  type AcaoDaAgenda, type AnuncioDaMeta, type Dependencias, type PecaNaFila, type PedidoDaPeca, type RegistroDeAcao,
} from "./handler";

const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

type Rota = [string, RegExp, (url: URL, corpo: Record<string, string>) => unknown | [unknown, number]];

/** Meta falsa: cada rota responde por método + caminho; guarda o que foi pedido (corpo já lido). */
function metaFalsa(rotas: Rota[]) {
  const chamadas: { metodo: string; caminho: string; corpo: Record<string, string>; url: URL }[] = [];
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
        const r = responder(url, corpo);
        return Array.isArray(r) ? resp(r[0], r[1] as number) : resp(r);
      }
    }
    return resp({ error: { message: `rota não simulada: ${metodo} ${caminho}`, code: 100 } }, 400);
  }) as typeof fetch;
  return { f, chamadas };
}

const DOF = { creative_features_spec: { advantage_plus_creative: { enroll_status: "OPT_OUT" }, biz_ai: { enroll_status: "OPT_OUT" } } };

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
    link_destino: "https://aula.ppgvet.com.br/12-01-27",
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
    registrarAcao: async (a) => { acoes.push(a); },
    registrarEvento: async (_p, _t, tipo, detalhe) => { eventos.push({ tipo, detalhe }); },
    midiaDaPeca: async (p) => ({ bytes: new Uint8Array([1, 2, 3]), nome: `${p.nome_final}.png`, mime: "image/png" }),
    urlDoVideo: async () => "https://api.ppgeducacao.site/storage/v1/object/sign/trafego-criativos/v.mp4?token=x",
    ...extra,
  };
  const ultima = (id: string) => Object.assign({}, ...(gravadas[id] ?? []));
  return { deps, gravadas, pedidos, acoes, eventos, ultima };
}

const ROTAS_BASE: Rota[] = [
  ["GET", /^adset1\/ads$/, (u) => (u.searchParams.get("filtering") ? { data: [] } : { data: [REF_IMAGEM] })],
  ["POST", /^act_1187337038878748\/adimages$/, (_u, c) => ({ images: { [String(c.filename).replace("arquivo:", "")]: { hash: "hash-novo" } } })],
  ["POST", /^act_1187337038878748\/adcreatives$/, () => ({ id: "cr-novo" })],
  ["POST", /^act_1187337038878748\/ads$/, () => ({ id: "ad-novo" })],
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
          link: "https://aula.ppgvet.com.br/12-01-27",
          image_hash: "hash-novo",
          call_to_action: { type: "SEE_DETAILS", value: { link: "https://aula.ppgvet.com.br/12-01-27" } },
        },
      },
      url_tags: "utm_source=meta&utm_content={{ad.name}}",
      degrees_of_freedom_spec: DOF,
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
      title: "T",
      call_to_action: { type: "SEE_DETAILS", value: { link: "https://aula.ppgvet.com.br/12-01-27" } },
    });
  });

  it("escolhe ligado antes de pausado e o mesmo tipo da peça; carrossel e post pronto não servem", () => {
    const video: AnuncioDaMeta = {
      id: "ad-video", effective_status: "PAUSED",
      creative: { object_story_spec: { page_id: "pg1", video_data: { video_id: "x" } } },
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

  it("acha no erro da Meta o ajuste de Advantage+ que ela recusou", () => {
    const c = { degrees_of_freedom_spec: DOF };
    expect(ajustesCitados({ message: "Invalid parameter", error_user_msg: "The feature biz_ai is not supported." }, c)).toEqual(["biz_ai"]);
    expect(ajustesCitados({ message: "Invalid parameter" }, c)).toEqual([]);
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

  it("já começou: nasce LIGADO e a agenda já conta como ligada", async () => {
    const { f } = metaFalsa(ROTAS_BASE);
    const b = bancoFalso(f, [peca()], { statusInicial: async () => "ACTIVE" });
    await rodar(b.deps);
    expect(b.ultima("c1")).toMatchObject({ subida_status: "criado" });
    expect(b.ultima("c1").agenda_ligado_em).toBeTruthy();
  });

  it("anúncio com o mesmo nome já no conjunto (tentativa anterior caiu): adota, não cria outro", async () => {
    const { f, chamadas } = metaFalsa([
      ["GET", /^adset1\/ads$/, (u) => (u.searchParams.get("filtering") ? { data: [{ id: "ad-ja", name: "ad05090_NGB_AV_v01_c01_e03_12-01-27" }] } : { data: [REF_IMAGEM] })],
      ...ROTAS_BASE.slice(1),
    ]);
    const b = bancoFalso(f, [peca({ meta_image_hash: "h", meta_creative_id: "cr-ja" })]);
    await rodar(b.deps);
    expect(chamadas.some((c) => c.metodo === "POST")).toBe(false);
    expect(b.ultima("c1")).toMatchObject({ meta_ad_id: "ad-ja", subida_status: "criado" });
    expect(b.acoes).toEqual([]);
  });

  it("conjunto novo: copia o modelo UMA vez, com o nome e a verba do pedido em centavos; as duas peças entram nele", async () => {
    const { f, chamadas } = metaFalsa([
      ["GET", /^modelo1$/, () => ({ id: "modelo1", campaign_id: "camp1", daily_budget: "5000" })],
      ["GET", /^camp1\/adsets$/, () => ({ data: [] })],
      ["POST", /^modelo1\/copies$/, () => ({ copied_adset_id: "adset-novo" })],
      ["POST", /^adset-novo$/, () => ({ success: true })],
      ["GET", /^modelo1\/ads$/, () => ({ data: [REF_IMAGEM] })],
      ["GET", /^adset-novo\/ads$/, () => ({ data: [] })],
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
      ["GET", /^adset-novo\/ads$/, () => ({ data: [] })],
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
    expect(enviados).toEqual([["advantage_plus_creative", "biz_ai"], ["advantage_plus_creative"]]);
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
    const resumo = { agenda: { ligados: 0, pausados: 0, erros: 0 }, pecas: { criados: 0, processando: 0, esperando: 0, tentar_de_novo: 0, erros: 0 }, erros: [], parouPorLimite: false };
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
