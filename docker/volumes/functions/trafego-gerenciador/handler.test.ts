import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  dataDaMeta, ehFotoDoPerfil, ErroGerenciador, minutosParaVoltar, rotuloDaChamada, hojeEmBrasilia, imagensDoCriativo, LIMITE_CHAMADA_MS, lerMetricas, mensagemDaMeta, mudarStatus, numerosDaLinha, paginaMenor, periodoAnterior, periodoAteHoje,
  validarPedidoStatus, validarPeriodo,
  type ContaMeta,
} from "./handler";

const resp = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });

/** fetch falso: cada rota responde pelo pedaço da URL; guarda o que foi chamado. */
function falsoFetch(rotas: [RegExp, (url: string, init?: RequestInit) => unknown][]) {
  const chamadas: { url: string; init?: RequestInit }[] = [];
  const f = (async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = String(entrada);
    chamadas.push({ url, init });
    for (const [re, responder] of rotas) if (re.test(decodeURIComponent(url))) return resp(responder(url, init));
    return resp({ error: { message: `rota não simulada: ${url}` } }, 400);
  }) as typeof fetch;
  return { f, chamadas };
}

const CONTA: ContaMeta = { id: "act_111", nome: "CA 01 I VETERINARIOS", token: "tk" };

describe("período", () => {
  it("aceita AAAA-MM-DD e recusa o resto", () => {
    expect(validarPeriodo("2026-11-27", "2026-12-03")).toEqual({ inicio: "2026-11-27", fim: "2026-12-03" });
    expect(() => validarPeriodo("27/11/2026", "2026-12-03")).toThrow(ErroGerenciador);
    expect(() => validarPeriodo("2026-12-03", "2026-11-27")).toThrow(/fim vem antes/);
    expect(() => validarPeriodo("2025-01-01", "2026-12-03")).toThrow(/até 400 dias/);
  });

  it("o anterior: mesmo tamanho logo antes; começou no dia 1, os mesmos dias do mês anterior", () => {
    expect(periodoAnterior("2026-11-27", "2026-12-03")).toEqual({ inicio: "2026-11-20", fim: "2026-11-26" });
    expect(periodoAnterior("2026-12-04", "2026-12-04")).toEqual({ inicio: "2026-12-03", fim: "2026-12-03" });
    // "Este mês" no dia 4 contra o começo do mês passado (era 31 dias de novembro: −87,21% no print)
    expect(periodoAnterior("2026-12-01", "2026-12-04")).toEqual({ inicio: "2026-11-01", fim: "2026-11-04" });
    expect(periodoAnterior("2026-11-01", "2026-11-30")).toEqual({ inicio: "2026-10-01", fim: "2026-10-30" });
    expect(periodoAnterior("2026-03-01", "2026-03-31")).toEqual({ inicio: "2026-02-01", fim: "2026-02-28" });
    // vários meses: volta para os dias logo antes
    expect(periodoAnterior("2026-11-01", "2026-12-15")).toEqual({ inicio: "2026-09-17", fim: "2026-10-31" });
  });

  it("o período vai só até hoje", () => {
    expect(periodoAteHoje("2026-12-01", "2026-12-31", "2026-12-05")).toEqual({ inicio: "2026-12-01", fim: "2026-12-05" });
    expect(periodoAteHoje("2026-11-01", "2026-11-30", "2026-12-05")).toEqual({ inicio: "2026-11-01", fim: "2026-11-30" });
    expect(periodoAteHoje("2027-01-01", "2027-01-31", "2026-12-05")).toEqual({ inicio: "2027-01-01", fim: "2027-01-01" });
    expect(hojeEmBrasilia(new Date("2026-12-05T02:30:00Z"))).toBe("2026-12-04");
  });
});

describe("data da Meta", () => {
  it("lê o fuso sem dois-pontos e devolve UTC", () => {
    expect(dataDaMeta("2026-12-01T23:59:00-0300")).toBe("2026-12-02T02:59:00.000Z");
    expect(dataDaMeta("2026-12-01T10:00:00+0000")).toBe("2026-12-01T10:00:00.000Z");
    expect(dataDaMeta(undefined)).toBeNull();
    expect(dataDaMeta("lixo")).toBeNull();
  });
});

describe("números de uma linha da Meta", () => {
  it("lead, abertura de página, conversa, vídeo e alcance", () => {
    const n = numerosDaLinha({
      spend: "152.37", impressions: "10000", reach: "6000", frequency: "1.6667", inline_link_clicks: "210",
      actions: [
        { action_type: "lead", value: "12" },
        { action_type: "offsite_conversion.fb_pixel_lead", value: "5" },
        { action_type: "landing_page_view", value: "140" },
        { action_type: "onsite_conversion.messaging_conversation_started_7d", value: "3" },
        { action_type: "video_view", value: "900" },
      ],
      video_thruplay_watched_actions: [{ action_type: "video_view", value: "120" }],
    });
    expect(n).toEqual({
      gasto: 152.37, impressoes: 10000, alcance: 6000, frequencia: 1.6667, cliques_link: 210, abertura_pagina: 140,
      leads_meta: 12, conversas: 3, video_3s: 900, thruplays: 120,
    });
  });

  it("sem a ação 'lead', soma formulário e pixel; sem alcance no período anterior", () => {
    const n = numerosDaLinha({
      spend: "10", impressions: "100", reach: "90",
      actions: [{ action_type: "onsite_conversion.lead_grouped", value: "2" }, { action_type: "offsite_conversion.fb_pixel_lead", value: "1" }],
    }, false);
    expect(n.leads_meta).toBe(3);
    expect(n.alcance).toBeNull();
    expect(n.frequencia).toBeNull();
  });
});

describe("lerMetricas", () => {
  const rotas = (): [RegExp, (url: string) => unknown][] => [
    [/act_111\/insights\?level=campaign.*"since":"2026-11-27"/, () => ({
      data: [
        { campaign_id: "c1", campaign_name: "✅ FORM_LEAD_POS-SA", spend: "300", impressions: "20000", reach: "9000", frequency: "2.2222", inline_link_clicks: "150", actions: [{ action_type: "lead", value: "20" }] },
        { campaign_id: "c2", campaign_name: "LP_POS-QUALI antiga", spend: "50", impressions: "3000", reach: "2500", frequency: "1.2", inline_link_clicks: "30", actions: [{ action_type: "landing_page_view", value: "25" }] },
      ],
    })],
    [/act_111\/insights\?level=adset.*"since":"2026-11-27"/, () => ({
      data: [{ campaign_id: "c1", campaign_name: "✅ FORM_LEAD_POS-SA", adset_id: "s1", adset_name: "AVES", spend: "300", impressions: "20000", reach: "9000", frequency: "2.2222", inline_link_clicks: "150", actions: [{ action_type: "lead", value: "20" }] }],
    })],
    [/act_111\/insights\?level=ad.*"since":"2026-11-27"/, () => ({
      data: [
        { campaign_id: "c1", adset_id: "s1", ad_id: "a1", ad_name: "ad00757_SA", spend: "200", impressions: "12000", reach: "7000", frequency: "1.7", inline_link_clicks: "100", actions: [{ action_type: "lead", value: "15" }] },
        { campaign_id: "c1", adset_id: "s1", ad_id: "a9", ad_name: "ad00701_SA apagado", adset_name: "AVES", campaign_name: "✅ FORM_LEAD_POS-SA", spend: "100", impressions: "8000", reach: "5000", frequency: "1.6", inline_link_clicks: "50", actions: [{ action_type: "lead", value: "5" }] },
      ],
      paging: { next: "https://graph.facebook.com/v26.0/act_111/insights?level=ad&page=2&time_range=" + encodeURIComponent('{"since":"2026-11-27"}') },
    })],
    [/act_111\/insights\?level=ad&page=2/, () => ({ data: [] })],
    [/act_111\/insights\?level=ad.*"since":"2026-11-20"/, () => ({
      data: [{ ad_id: "a1", spend: "100", impressions: "10000", inline_link_clicks: "200", actions: [{ action_type: "lead", value: "10" }] }],
    })],
    [/act_111\/campaigns\?/, () => ({ data: [{ id: "c1", name: "✅ FORM_LEAD_POS-SA", status: "ACTIVE", effective_status: "ACTIVE", daily_budget: "5000", objective: "OUTCOME_LEADS", stop_time: "2026-12-31T23:59:00-0300" }] })],
    [/act_111\/adsets\?/, () => ({ data: [
      { id: "s1", name: "AVES", status: "ACTIVE", effective_status: "ACTIVE", campaign_id: "c1", daily_budget: "5000", end_time: "2026-12-01T23:59:00-0300" },
      { id: "s2", name: "SEM ENTREGA", status: "ACTIVE", effective_status: "ACTIVE", campaign_id: "c1" },
    ] })],
    [/act_111\/ads\?/, () => ({ data: [
      { id: "a1", name: "ad00757_SA", status: "ACTIVE", effective_status: "ACTIVE", adset_id: "s1", campaign_id: "c1", creative: { thumbnail_url: "https://x/a1.jpg" } },
      { id: "a2", name: "ad00758_SA", status: "ACTIVE", effective_status: "DISAPPROVED", adset_id: "s1", campaign_id: "c1" },
      { id: "a3", name: "ad00100_SA velho", status: "ACTIVE", effective_status: "DISAPPROVED", adset_id: "s-velho", campaign_id: "c-velha" },
    ] })],
    // pedido em lote (o ?ids= foi desligado na v26.0): c2 existe pausada; a9 foi apagado
    [/v26\.0\/$/, (_url, init) => {
      const pedidos = JSON.parse(new URLSearchParams(String(init?.body)).get("batch") ?? "[]") as { relative_url: string }[];
      return pedidos.map((p) => p.relative_url.startsWith("c2?")
        ? { code: 200, body: JSON.stringify({ id: "c2", name: "LP_POS-QUALI antiga", status: "PAUSED", effective_status: "PAUSED", lifetime_budget: "100000" }) }
        : { code: 400, body: JSON.stringify({ error: { message: "Unsupported get request" } }) });
    }],
  ];

  it("junta ativos e quem veiculou, com status, orçamento, miniatura e o período anterior", async () => {
    const { f, chamadas } = falsoFetch(rotas());
    const r = await lerMetricas({ fetch: f, agora: () => new Date("2026-12-04T12:00:00Z") }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" });

    expect(r.anterior).toEqual({ inicio: "2026-11-20", fim: "2026-11-26" });
    expect(r.contas).toEqual([{ id: "111", nome: "CA 01 I VETERINARIOS" }]);

    const c1 = r.campanhas.find((c) => c.id === "c1")!;
    expect(c1).toMatchObject({ conta: "111", status_efetivo: "ACTIVE", orcamento_dia: 50, objetivo: "OUTCOME_LEADS" });
    expect(c1.atual).toMatchObject({ gasto: 300, alcance: 9000, leads_meta: 20 });
    expect(c1.anterior).toMatchObject({ gasto: 100, leads_meta: 10, alcance: null });
    const c2 = r.campanhas.find((c) => c.id === "c2")!;
    expect(c2).toMatchObject({ status_efetivo: "PAUSED", orcamento_total: 1000 });
    expect(c2.atual.abertura_pagina).toBe(25);

    // conjunto ativo sem entrega aparece zerado
    expect(r.conjuntos.find((s) => s.id === "s2")?.atual.impressoes).toBe(0);

    const ids = r.anuncios.map((a) => a.id).sort();
    // reprovado que não veiculou fica de fora (a2, a3); a9 veiculou e foi apagado: vem do insight.
    expect(ids).toEqual(["a1", "a9"]);
    // a lista de anúncios não pede os reprovados à Meta (com eles, a CA 01 passava de 1 min)
    const lista = chamadas.find((c) => c.url.includes("/ads?"))!;
    expect(decodeURIComponent(lista.url)).not.toContain("DISAPPROVED");
    const a1 = r.anuncios.find((a) => a.id === "a1")!;
    expect(a1).toMatchObject({ miniatura: "https://x/a1.jpg", imagem: "https://x/a1.jpg", conjunto_nome: "AVES", campanha_nome: "✅ FORM_LEAD_POS-SA" });
    // o fim que vale é o primeiro: o conjunto acabou em 01/12 (23:59 de Brasília), antes da campanha
    expect(a1.termina_em).toBe("2026-12-02T02:59:00.000Z");
    expect(r.campanhas.find((c) => c.id === "c1")?.termina_em).toBe("2027-01-01T02:59:00.000Z");
    expect(r.conjuntos.find((s) => s.id === "s2")?.termina_em).toBe("2027-01-01T02:59:00.000Z");
    expect(a1.anterior).toMatchObject({ gasto: 100, cliques_link: 200 });
    const a9 = r.anuncios.find((a) => a.id === "a9")!;
    expect(a9).toMatchObject({ nome: "ad00701_SA apagado", status_efetivo: null, conjunto_id: "s1" });

    // ninguém usa o ?ids= (desligado na v26.0)
    expect(chamadas.some((c) => c.url.includes("?ids="))).toBe(false)
    // o token vai no cabeçalho, nunca na URL
    expect(chamadas.every((c) => !c.url.includes("tk"))).toBe(true);
    expect(chamadas.every((c) => (c.init?.headers as Record<string, string>)?.Authorization === "Bearer tk")).toBe(true);
    // a 2ª página dos insights foi lida
    expect(chamadas.some((c) => c.url.includes("page=2"))).toBe(true);
  });

  it("uma conta com erro não derruba as outras; todas com erro é 503 (nunca 502: a Cloudflare engole)", async () => {
    const outra: ContaMeta = { id: "222", nome: "BM 02", token: "tk2" };
    const { f } = falsoFetch([
      [/act_222\//, () => ({ error: { message: "Invalid OAuth access token", code: 190 } })],
      ...rotas(),
    ]);
    const r = await lerMetricas({ fetch: f }, [CONTA, outra], { inicio: "2026-11-27", fim: "2026-12-03" });
    expect(r.contas.find((c) => c.id === "222")?.erro).toMatch(/venceu/);
    expect(r.campanhas.length).toBeGreaterThan(0);

    await expect(lerMetricas({ fetch: f }, [outra], { inicio: "2026-11-27", fim: "2026-12-03" })).rejects.toMatchObject({ status: 503 });
  });

  it("chamada presa vira erro claro em vez de deixar o navegador desistir", async () => {
    vi.useFakeTimers();
    try {
      const presa = (async (_u: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_, rejeitar) => {
        init?.signal?.addEventListener("abort", () => rejeitar(new DOMException("aborted", "AbortError")));
      })) as typeof fetch;
      const p = lerMetricas({ fetch: presa }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" });
      const verificado = expect(p).rejects.toThrow(/demorou mais de 40 s/);
      await vi.advanceTimersByTimeAsync(LIMITE_CHAMADA_MS + 10);
      await verificado;
    } finally {
      vi.useRealTimers();
    }
  });

  it("filtra as contas pedidas (com ou sem act_)", async () => {
    const { f, chamadas } = falsoFetch(rotas());
    const r = await lerMetricas({ fetch: f }, [CONTA, { id: "333", nome: "outra", token: "x" }], { inicio: "2026-11-27", fim: "2026-12-03", contas: ["act_111"] });
    expect(r.contas.map((c) => c.id)).toEqual(["111"]);
    expect(chamadas.some((c) => c.url.includes("act_333"))).toBe(false);
  });
});

describe("pausar e ativar", () => {
  it("valida o pedido", () => {
    expect(validarPedidoStatus({ conta: "act_111222", nivel: "anuncio", id: "120211", ativo: false }))
      .toEqual({ conta: "111222", nivel: "anuncio", id: "120211", ativo: false });
    expect(() => validarPedidoStatus({ conta: "111222", nivel: "conta", id: "120211", ativo: false })).toThrow(/Nível/);
    expect(() => validarPedidoStatus({ conta: "111222", nivel: "anuncio", id: "1/../x", ativo: false })).toThrow(/Id/);
    expect(() => validarPedidoStatus({ conta: "111222", nivel: "anuncio", id: "120211" })).toThrow(/ativar ou pausar/);
  });

  it("confere a conta do objeto antes de mexer", async () => {
    const { f, chamadas } = falsoFetch([[/120211\?fields=account_id/, () => ({ account_id: "999999", name: "x" })]]);
    await expect(mudarStatus({ fetch: f }, { id: "111222", nome: "CA", token: "tk" }, { conta: "111222", nivel: "anuncio", id: "120211", ativo: false }))
      .rejects.toMatchObject({ status: 403 });
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
  });

  it("pausa e devolve o status que a Meta confirmou", async () => {
    const { f, chamadas } = falsoFetch([
      [/120211\?fields=account_id/, () => ({ account_id: "111222", name: "ad00758_SA", status: "ACTIVE", effective_status: "ACTIVE" })],
      [/120211\?fields=status,effective_status/, () => ({ status: "PAUSED", effective_status: "PAUSED" })],
      [/120211$/, () => ({ success: true })],
    ]);
    const r = await mudarStatus({ fetch: f }, { id: "111222", nome: "CA", token: "tk" }, { conta: "111222", nivel: "anuncio", id: "120211", ativo: false });
    expect(r).toEqual({ nome: "ad00758_SA", status: "PAUSED", status_efetivo: "PAUSED" });
    const post = chamadas.find((c) => c.init?.method === "POST")!;
    expect(String(post.init?.body)).toBe("status=PAUSED");
  });

  it("sem permissão de anúncio no token, diz o que falta", async () => {
    const { f } = falsoFetch([
      [/120211\?fields=account_id/, () => ({ account_id: "111222", name: "x" })],
      [/120211$/, () => ({ error: { message: "(#200) Requires ads_management permission", code: 200 } })],
    ]);
    await expect(mudarStatus({ fetch: f }, { id: "111222", nome: "CA", token: "tk" }, { conta: "111222", nivel: "campanha", id: "120211", ativo: true }))
      .rejects.toThrow(/ads_management/);
  });

  it("conta fora do cadastro é 404", async () => {
    const { f } = falsoFetch([]);
    await expect(mudarStatus({ fetch: f }, undefined, { conta: "111222", nivel: "anuncio", id: "120211", ativo: true })).rejects.toMatchObject({ status: 404 });
  });

  it("limite de chamadas vira pedido de pausa", () => {
    expect(mensagemDaMeta({ code: 17, message: "User request limit reached" }, "1")).toMatch(/limite de chamadas/);
  });

  it("limite de chamadas diz em quantos minutos a Meta libera (12/12/2026, CA 01 travada depois de uma carga)", async () => {
    const buc = JSON.stringify({ "111": [
      { type: "ads_management", call_count: 40, total_time: 100, estimated_time_to_regain_access: 7 },
      { type: "ads_insights", call_count: 10, total_time: 20, estimated_time_to_regain_access: 0 },
    ] });
    expect(minutosParaVoltar(new Headers({ "x-business-use-case-usage": buc }))).toBe(7);
    expect(minutosParaVoltar(new Headers({ "x-business-use-case-usage": "{\"111\":[{\"estimated_time_to_regain_access\":0}]}" }))).toBeNull();
    expect(minutosParaVoltar(new Headers({ "x-business-use-case-usage": "quebrado" }))).toBeNull();
    expect(minutosParaVoltar(new Headers())).toBeNull();
    expect(mensagemDaMeta({ code: 17 }, "1", 7)).toMatch(/libera de novo em cerca de 7 min/);

    // A conta sozinha travada: 503 com o aviso de limite (a tela não repete) e os minutos na mensagem.
    const travada = (async () => new Response(
      JSON.stringify({ error: { code: 17, error_subcode: 2446079, message: "User request limit reached" } }),
      { status: 400, headers: { "Content-Type": "application/json", "x-business-use-case-usage": buc } },
    )) as typeof fetch;
    await expect(lerMetricas({ fetch: travada }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" }))
      .rejects.toMatchObject({ status: 503, limite: true, message: expect.stringMatching(/cerca de 7 min/) });
  });

  it("recusa por permissão diz o código da Meta (11/12/2026: veio sem e não deu para saber qual era)", () => {
    expect(mensagemDaMeta({ code: 10, message: "x" }, "1")).toMatch(/Código da Meta: 10\.$/);
    expect(mensagemDaMeta({ code: 200, error_subcode: 1815694, message: "x" }, "1")).toMatch(/Código da Meta: 200\/1815694\.$/);
  });

  it("o log diz de qual chamada veio o erro, sem a URL (a da 2ª página traz o token)", () => {
    expect(rotuloDaChamada("https://graph.facebook.com/v26.0/act_1/insights?level=ad&access_token=SEGREDO")).toBe("insights ad");
    expect(rotuloDaChamada("https://graph.facebook.com/v26.0/act_1/ads?fields=id&access_token=SEGREDO")).toBe("ads");
  });

  it("a edge nunca responde 502 nem 504: a Cloudflare troca pela página dela, sem CORS", () => {
    for (const arq of ["handler.ts", "index.ts"]) {
      const fonte = readFileSync(new URL(`./${arq}`, import.meta.url), "utf-8");
      expect(fonte).not.toMatch(/ErroGerenciador\(\s*50[24]|,\s*50[24]\s*\)/);
    }
  });
});

describe("a peça do anúncio (07/12/2026: o thumbnail era a foto do perfil da página)", () => {
  const PERFIL = "https://scontent-fra3-1.xx.fbcdn.net/v/t39.30808-1/625583060_n.jpg?x=1";
  it("peça estática: a miniatura de perfil dá lugar ao image_url, que também é a imagem grande", () => {
    expect(ehFotoDoPerfil(PERFIL)).toBe(true);
    expect(imagensDoCriativo({ thumbnail_url: PERFIL, image_url: "https://cdn/t45.1600-4/peca.png" }))
      .toEqual({ miniatura: "https://cdn/t45.1600-4/peca.png", imagem: "https://cdn/t45.1600-4/peca.png" });
  });
  it("vídeo: a capa do vídeo; com miniatura boa (quadro do vídeo), ela fica na lista e a capa no detalhe", () => {
    expect(imagensDoCriativo({ thumbnail_url: PERFIL, object_story_spec: { video_data: { image_url: "https://www.facebook.com/ads/image/?d=capa" } } }))
      .toEqual({ miniatura: "https://www.facebook.com/ads/image/?d=capa", imagem: "https://www.facebook.com/ads/image/?d=capa" });
    expect(imagensDoCriativo({ thumbnail_url: "https://cdn/t15.5256-10/quadro.avif", object_story_spec: { video_data: { image_url: "https://www.facebook.com/ads/image/?d=capa" } } }))
      .toEqual({ miniatura: "https://cdn/t15.5256-10/quadro.avif", imagem: "https://www.facebook.com/ads/image/?d=capa" });
  });
  it("criativo dinâmico pelo asset_feed_spec; sem nada além da foto de perfil, sem imagem nenhuma", () => {
    expect(imagensDoCriativo({ thumbnail_url: PERFIL, asset_feed_spec: { images: [{}, { url: "https://cdn/i2.jpg" }] } }).imagem).toBe("https://cdn/i2.jpg");
    expect(imagensDoCriativo({ thumbnail_url: PERFIL })).toEqual({ miniatura: null, imagem: null });
    expect(imagensDoCriativo(undefined)).toEqual({ miniatura: null, imagem: null });
  });
});

describe("a BM 03 recusou a lista (09/12/2026: \"Please reduce the amount of data\")", () => {
  const PERFIL = "https://scontent-fra3-1.xx.fbcdn.net/v/t39.30808-1/625583060_n.jpg?x=1";
  const MENOS = { code: 1, message: "Please reduce the amount of data you're asking for, then retry your request" };

  it("paginaMenor: só para esse erro, pela metade, até 50", () => {
    expect(paginaMenor("https://g/act_1/ads?fields=x&limit=500&after=abc", MENOS)).toBe("https://g/act_1/ads?fields=x&limit=250&after=abc");
    expect(paginaMenor("https://g/act_1/ads?limit=80", MENOS)).toBe("https://g/act_1/ads?limit=50");
    expect(paginaMenor("https://g/act_1/ads?limit=50", MENOS)).toBeNull();
    expect(paginaMenor("https://g/act_1/ads?limit=500", { code: 17, message: "User request limit reached" })).toBeNull();
  });

  it("lista leve; a peça vem depois só para quem ficou sem image_url; a página que a Meta recusa é lida pela metade", async () => {
    const lotes: string[][] = [];
    const { f, chamadas } = falsoFetch([
      [/act_111\/insights\?level=campaign/, () => ({ data: [] })],
      [/act_111\/insights\?level=adset/, () => ({ data: [] })],
      [/act_111\/insights\?level=ad.*"since":"2026-11-27"/, () => ({ data: [{ campaign_id: "c1", adset_id: "s1", ad_id: "a5", ad_name: "ad05090_NGB", spend: "10", impressions: "100", inline_link_clicks: "5", actions: [] }] })],
      [/act_111\/insights\?level=ad/, () => ({ data: [] })],
      [/act_111\/campaigns\?/, () => ({ data: [] })],
      [/act_111\/adsets\?/, () => ({ data: [] })],
      [/act_111\/ads\?.*limit=500/, () => ({ error: MENOS })],
      [/act_111\/ads\?.*limit=250/, () => ({ data: [
        { id: "a5", name: "ad05090_NGB", status: "ACTIVE", effective_status: "ACTIVE", adset_id: "s1", campaign_id: "c1", creative: { id: "cr5", thumbnail_url: PERFIL } },
        { id: "a6", name: "ad05091_NGB", status: "ACTIVE", effective_status: "ACTIVE", adset_id: "s1", campaign_id: "c1", creative: { id: "cr6", thumbnail_url: PERFIL, image_url: "https://cdn/peca6.png" } },
      ] })],
      [/v26\.0\/$/, (_url, init) => {
        const pedidos = JSON.parse(new URLSearchParams(String(init?.body)).get("batch") ?? "[]") as { relative_url: string }[];
        lotes.push(pedidos.map((p) => p.relative_url.split("?")[0]));
        return pedidos.map((p) => p.relative_url.startsWith("cr5?")
          ? { code: 200, body: JSON.stringify({ id: "cr5", asset_feed_spec: { images: [{ url: "https://cdn/peca5.jpg" }] } }) }
          : { code: 404, body: "{}" });
      }],
    ]);
    const r = await lerMetricas({ fetch: f, agora: () => new Date("2026-12-04T12:00:00Z") }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" });
    expect(r.contas[0].erro).toBeUndefined();
    // a lista não pede mais os campos pesados do criativo
    const listas = chamadas.filter((c) => c.url.includes("/ads?")).map((c) => decodeURIComponent(c.url));
    expect(listas.every((u) => !u.includes("asset_feed_spec") && !u.includes("object_story_spec"))).toBe(true);
    expect(listas.some((u) => u.includes("limit=250"))).toBe(true);
    // só o criativo sem image_url foi completado
    expect(lotes.flat()).toEqual(["cr5"]);
    expect(r.anuncios.find((a) => a.id === "a5")).toMatchObject({ miniatura: "https://cdn/peca5.jpg", imagem: "https://cdn/peca5.jpg" });
    expect(r.anuncios.find((a) => a.id === "a6")).toMatchObject({ miniatura: "https://cdn/peca6.png", imagem: "https://cdn/peca6.png" });
  });
});
