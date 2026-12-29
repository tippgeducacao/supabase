import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  aplicarStatus, atualizarLeiturasGuardadas, dataDaMeta, decidirLeitura, ehFotoDoPerfil, ehLimiteDaMeta, ErroGerenciador, rotuloDaChamada, hojeEmBrasilia, horaDeBrasilia,
  imagensDoCriativo, LIMITE_CHAMADA_MS, lerMetricas, lerUsoDaMeta, mensagemDaMeta, minutosParaVoltar, mudarStatus, numerosDaLinha, paginaMenor, periodoAnterior, periodoAteHoje,
  urlPorIds, validarPedidoStatus, validarPeriodo,
  aplicarOrcamento, atualizarOrcamentoGuardado, mudarOrcamento, textoSemOrcamento, validarPedidoOrcamento,
  type ContaMeta, type CotaGuardada, type DadosDaConta, type Guarda, type LeituraGuardada, type LinhaMeta,
} from "./handler";

const resp = (corpo: unknown, status = 200, cabecalhos: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json", ...cabecalhos } });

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
    // quem veiculou e não está na lista de ativos: a lista FILTRADA pelos ids (c2 existe pausada; a9 foi apagado)
    [/act_111\/campaigns\?.*filtering=.*"c2"/, () => ({ data: [{ id: "c2", name: "LP_POS-QUALI antiga", status: "PAUSED", effective_status: "PAUSED", lifetime_budget: "100000" }] })],
    [/act_111\/(ads|adsets)\?.*filtering=/, () => ({ data: [] })],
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
  ];

  it("junta ativos e quem veiculou, com status, orçamento, miniatura e o período anterior", async () => {
    const { f, chamadas } = falsoFetch(rotas());
    const r = await lerMetricas({ fetch: f, agora: () => new Date("2026-12-04T12:00:00Z") }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" });

    expect(r.anterior).toEqual({ inicio: "2026-11-20", fim: "2026-11-26" });
    expect(r.contas).toEqual([{ id: "111", nome: "CA 01 I VETERINARIOS", lido_em: "2026-12-04T12:00:00.000Z" }]);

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

    // ninguém usa o ?ids= (desligado na v26.0) nem o pedido em lote (cada item contava como uma chamada na cota)
    expect(chamadas.some((c) => c.url.includes("?ids="))).toBe(false)
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
    const filtradas = chamadas.filter((c) => c.url.includes("filtering=")).map((c) => decodeURIComponent(c.url));
    expect(filtradas.find((u) => u.includes("/campaigns?"))).toContain('{"field":"id","operator":"IN","value":["c2"]}');
    expect(filtradas.find((u) => u.includes("/ads?"))).toContain('"value":["a9"]');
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

    // A conta sozinha travada: 503 com o aviso de limite (a tela não repete) e a hora em que a Meta libera
    // (os 7 min do cabeçalho), que também vai em `bloqueada_ate` para a tela reler sozinha nessa hora.
    const travada = (async () => new Response(
      JSON.stringify({ error: { code: 17, error_subcode: 2446079, message: "User request limit reached" } }),
      { status: 400, headers: { "Content-Type": "application/json", "x-business-use-case-usage": buc } },
    )) as typeof fetch;
    const agora = new Date("2026-12-12T11:50:00Z");
    await expect(lerMetricas({ fetch: travada, agora: () => agora }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" }))
      .rejects.toMatchObject({
        status: 503, limite: true, message: "A Meta pausou as consultas desta conta até 08:57 (limite de chamadas).",
        extra: { bloqueada_ate: "2026-12-12T11:57:00.000Z" },
      });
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
    const pedidosDePeca: string[][] = [];
    const { f, chamadas } = falsoFetch([
      [/act_111\/ads\?.*filtering=/, (url) => {
        const filtro = JSON.parse(new URL(url).searchParams.get("filtering") ?? "[]") as { value: string[] }[];
        pedidosDePeca.push(filtro[0].value);
        return { data: filtro[0].value.includes("a5") ? [{ id: "a5", creative: { id: "cr5", asset_feed_spec: { images: [{ url: "https://cdn/peca5.jpg" }] } } }] : [] };
      }],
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
    ]);
    const r = await lerMetricas({ fetch: f, agora: () => new Date("2026-12-04T12:00:00Z") }, [CONTA], { inicio: "2026-11-27", fim: "2026-12-03" });
    expect(r.contas[0].erro).toBeUndefined();
    // a lista não pede mais os campos pesados do criativo
    const listas = chamadas.filter((c) => c.url.includes("/ads?") && !c.url.includes("filtering=")).map((c) => decodeURIComponent(c.url));
    expect(listas.every((u) => !u.includes("asset_feed_spec") && !u.includes("object_story_spec"))).toBe(true);
    expect(listas.some((u) => u.includes("limit=250"))).toBe(true);
    // só o anúncio sem image_url foi completado, numa chamada filtrada com os campos da peça
    expect(pedidosDePeca).toEqual([["a5"]]);
    const peca = decodeURIComponent(chamadas.find((c) => c.url.includes("filtering="))!.url);
    expect(peca).toContain("asset_feed_spec");
    expect(peca).toContain("limit=50");
    expect(r.anuncios.find((a) => a.id === "a5")).toMatchObject({ miniatura: "https://cdn/peca5.jpg", imagem: "https://cdn/peca5.jpg" });
    expect(r.anuncios.find((a) => a.id === "a6")).toMatchObject({ miniatura: "https://cdn/peca6.png", imagem: "https://cdn/peca6.png" });
  });
});

// ---------------------------------------------------------------------------------------------
// Cota da Meta (12/12/2026: "toda vez que entro dá erro" na CA 01, código 17 depois de trocar de conta)
// ---------------------------------------------------------------------------------------------

function guardaNaMemoria(inicial: { leituras?: LeituraGuardada[]; cotas?: CotaGuardada[] } = {}) {
  const chave = (c: string, i: string, f: string) => `${c}|${i}|${f}`;
  const leituras = new Map<string, LeituraGuardada>();
  for (const l of inicial.leituras ?? []) leituras.set(chave(l.conta, l.inicio, l.fim), l);
  const cotas = new Map<string, CotaGuardada & { uso_pct?: number | null; nivel_acesso?: string | null }>();
  for (const q of inicial.cotas ?? []) cotas.set(q.conta, q);
  const lendo = new Set<string>();
  const guarda: Guarda = {
    leituras: async (contas, i, f) => contas.map((c) => leituras.get(chave(c, i, f))).filter((l): l is LeituraGuardada => !!l),
    leiturasDaConta: async (conta) => [...leituras.values()].filter((l) => l.conta === conta),
    guardarLeitura: async (l) => { leituras.set(chave(l.conta, l.inicio, l.fim), l); },
    cotas: async (contas) => contas.map((c) => cotas.get(c)).filter((q): q is CotaGuardada => !!q),
    guardarCota: async (conta, q) => { cotas.set(conta, { conta, ...q }); lendo.delete(conta); },
    pegarVez: async (conta) => {
      if (lendo.has(conta)) return false;
      lendo.add(conta);
      return true;
    },
  };
  return { guarda, leituras, cotas, lendo };
}

const linha = (id: string, extra: Partial<LinhaMeta> = {}): LinhaMeta => ({
  conta: "111", nivel: "anuncio", id, nome: id, campanha_id: "c1", campanha_nome: "C1", conjunto_id: "s1", conjunto_nome: "S1",
  status: "ACTIVE", status_efetivo: "ACTIVE", termina_em: null, orcamento_dia: null, orcamento_total: null, objetivo: null,
  miniatura: null, imagem: null,
  atual: { gasto: 10, impressoes: 100, alcance: 90, frequencia: 1.1, cliques_link: 1, abertura_pagina: 0, leads_meta: 1, conversas: 0, video_3s: 0, thruplays: 0 },
  anterior: null, ...extra,
});
const DADOS: DadosDaConta = {
  campanhas: [linha("c1", { nivel: "campanha", campanha_id: null, campanha_nome: null, conjunto_id: null, conjunto_nome: null })],
  conjuntos: [linha("s1", { nivel: "conjunto", conjunto_id: null, conjunto_nome: null })],
  anuncios: [linha("a1"), linha("a2", { status_efetivo: "PAUSED", status: "PAUSED" })],
};
const AGORA = new Date("2026-12-12T11:55:00Z"); // 08:55 em Brasília
const PERIODO = { inicio: "2026-12-05", fim: "2026-12-11" }; // "Últimos 7 dias": já acabou
const guardadaHa = (min: number, conta = "111"): LeituraGuardada =>
  ({ conta, ...PERIODO, lido_em: new Date(AGORA.getTime() - min * 60_000).toISOString(), dados: DADOS });
/** fetch que conta as chamadas e responde lista vazia a tudo. */
function metaVazia() {
  const chamadas: string[] = [];
  const f = (async (u: RequestInfo | URL) => { chamadas.push(String(u)); return resp({ data: [] }); }) as typeof fetch;
  return { f, chamadas };
}

describe("cota da Meta: cabeçalhos de uso", () => {
  it("lê os três cabeçalhos; o maior percentual vale; bloqueio em segundos", () => {
    const h = new Headers({
      "x-business-use-case-usage": JSON.stringify({ "111": [{ type: "ads_management", call_count: 3, total_cputime: 26, total_time: 27, estimated_time_to_regain_access: 0, ads_api_access_tier: "development_access" }] }),
      "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 9.5, reset_time_duration: 40, ads_api_access_tier: "development_access" }),
      "x-app-usage": JSON.stringify({ call_count: 1, total_cputime: 0, total_time: 0 }),
    });
    expect(lerUsoDaMeta(h, "111")).toEqual({ pct: 27, esperaSeg: 0, zeraSeg: 40, nivel: "development_access" });
    // bloqueada: o prazo da Meta vem em minutos
    const b = new Headers({ "x-business-use-case-usage": JSON.stringify({ "111": [{ call_count: 100, estimated_time_to_regain_access: 7 }] }) });
    expect(lerUsoDaMeta(b, "111")?.esperaSeg).toBe(420);
    // na conta de anúncios a 100%, o "zera em" é o bloqueio
    const c = new Headers({ "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 100, reset_time_duration: 300 }) });
    expect(lerUsoDaMeta(c, "111")).toMatchObject({ pct: 100, esperaSeg: 300 });
    expect(lerUsoDaMeta(new Headers({ "x-ad-account-usage": "lixo" }), "111")).toBeNull();
    expect(lerUsoDaMeta(new Headers(), "111")).toBeNull();
  });

  it("os códigos de limite; a hora do aviso em Brasília", () => {
    for (const c of [4, 17, 32, 613, 80000, 80004, 80014]) expect(ehLimiteDaMeta({ code: c })).toBe(true);
    for (const c of [1, 10, 100, 190, 200, 80015, undefined]) expect(ehLimiteDaMeta({ code: c })).toBe(false);
    expect(ehLimiteDaMeta(undefined)).toBe(false);
    expect(horaDeBrasilia("2026-12-12T12:05:00.000Z")).toBe("09:05");
    expect(horaDeBrasilia("2026-12-12T02:30:00.000Z")).toBe("23:30");
  });
});

describe("cota da Meta: ir à Meta ou usar a leitura guardada", () => {
  const base = { agora: AGORA, bloqueadaAte: null, forcar: false, periodoAcabou: false };
  const ha = (min: number) => new Date(AGORA.getTime() - min * 60_000).toISOString();
  it("guardada valendo é usada; vencida é lida de novo", () => {
    expect(decidirLeitura({ ...base, guardadaEm: ha(10) })).toBe("usar");
    expect(decidirLeitura({ ...base, guardadaEm: ha(16) })).toBe("ler");
    // período que já acabou vale 1 h
    expect(decidirLeitura({ ...base, periodoAcabou: true, guardadaEm: ha(50) })).toBe("usar");
    expect(decidirLeitura({ ...base, periodoAcabou: true, guardadaEm: ha(61) })).toBe("ler");
    expect(decidirLeitura({ ...base, guardadaEm: null })).toBe("ler");
  });
  it("Atualizar lê de novo, menos se a guardada tem menos de 2 min", () => {
    expect(decidirLeitura({ ...base, forcar: true, guardadaEm: ha(1) })).toBe("usar");
    expect(decidirLeitura({ ...base, forcar: true, guardadaEm: ha(3) })).toBe("ler");
  });
  it("bloqueada: usa a guardada de qualquer idade; sem guardada, avisa; o bloqueio que passou não conta", () => {
    const ate = new Date(AGORA.getTime() + 5 * 60_000).toISOString();
    expect(decidirLeitura({ ...base, bloqueadaAte: ate, guardadaEm: ha(300) })).toBe("usar");
    expect(decidirLeitura({ ...base, bloqueadaAte: ate, forcar: true, guardadaEm: ha(30) })).toBe("usar");
    expect(decidirLeitura({ ...base, bloqueadaAte: ate, guardadaEm: null })).toBe("bloqueada");
    expect(decidirLeitura({ ...base, bloqueadaAte: ha(1), guardadaEm: null })).toBe("ler");
  });
});

describe("cota da Meta: a leitura com a guarda", () => {
  const corpo = { ...PERIODO };

  it("abrir de novo (ou trocar de conta) dentro do prazo não chama a Meta", async () => {
    const { guarda } = guardaNaMemoria({ leituras: [guardadaHa(10)] });
    const { f, chamadas } = metaVazia();
    const r = await lerMetricas({ fetch: f, agora: () => AGORA, guarda }, [CONTA], corpo);
    expect(chamadas).toEqual([]);
    expect(r.anuncios.map((a) => a.id)).toEqual(["a1", "a2"]);
    expect(r.contas).toEqual([{ id: "111", nome: "CA 01 I VETERINARIOS", lido_em: guardadaHa(10).lido_em }]);
    expect(r.lido_em).toBe(guardadaHa(10).lido_em);
  });

  it("Atualizar só lê a conta pedida, e só se a guardada passou de 2 min; a nova fica guardada", async () => {
    const outra: ContaMeta = { id: "222", nome: "BM 02", token: "tk2" };
    const { guarda, leituras, cotas } = guardaNaMemoria({ leituras: [guardadaHa(5), guardadaHa(5, "222")] });
    const { f, chamadas } = metaVazia();
    const r = await lerMetricas({ fetch: f, agora: () => AGORA, guarda }, [CONTA, outra], { ...corpo, forcar: ["111"] });
    expect(chamadas.length).toBeGreaterThan(0);
    expect(chamadas.every((u) => u.includes("act_111/"))).toBe(true);
    expect(r.contas.find((c) => c.id === "111")?.lido_em).toBe(AGORA.toISOString());
    expect(r.contas.find((c) => c.id === "222")?.lido_em).toBe(guardadaHa(5).lido_em);
    expect(leituras.get(`111|${PERIODO.inicio}|${PERIODO.fim}`)?.lido_em).toBe(AGORA.toISOString());
    // a vez de ler foi solta e o bloqueio limpo
    expect(cotas.get("111")).toMatchObject({ bloqueada_ate: null });

    const recente = guardaNaMemoria({ leituras: [guardadaHa(1)] });
    const m2 = metaVazia();
    await lerMetricas({ fetch: m2.f, agora: () => AGORA, guarda: recente.guarda }, [CONTA], { ...corpo, forcar: true });
    expect(m2.chamadas).toEqual([]);
  });

  it("bloqueada pela Meta: não chama; devolve a guardada com a hora da liberação", async () => {
    const ate = "2026-12-12T12:05:00.000Z";
    const { guarda } = guardaNaMemoria({ leituras: [guardadaHa(90)], cotas: [{ conta: "111", bloqueada_ate: ate }] });
    const { f, chamadas } = metaVazia();
    const r = await lerMetricas({ fetch: f, agora: () => AGORA, guarda }, [CONTA], corpo);
    expect(chamadas).toEqual([]);
    expect(r.anuncios).toHaveLength(2);
    expect(r.contas[0]).toMatchObject({ lido_em: guardadaHa(90).lido_em, bloqueada_ate: ate, erro: expect.stringMatching(/até 09:05/) });

    // guardada ainda valendo: o bloqueio não atrapalhou nada, então não há aviso
    const fresca = guardaNaMemoria({ leituras: [guardadaHa(5)], cotas: [{ conta: "111", bloqueada_ate: ate }] });
    const r2 = await lerMetricas({ fetch: f, agora: () => AGORA, guarda: fresca.guarda }, [CONTA], corpo);
    expect(r2.contas[0].erro).toBeUndefined();
  });

  it("bloqueada e sem leitura guardada: 503 com bloqueada_ate, sem chamar a Meta", async () => {
    const ate = "2026-12-12T12:05:00.000Z";
    const { guarda } = guardaNaMemoria({ cotas: [{ conta: "111", bloqueada_ate: ate }] });
    const { f, chamadas } = metaVazia();
    await expect(lerMetricas({ fetch: f, agora: () => AGORA, guarda }, [CONTA], corpo))
      .rejects.toMatchObject({ status: 503, extra: { bloqueada_ate: ate }, message: expect.stringMatching(/até 09:05/) });
    expect(chamadas).toEqual([]);
  });

  it("a Meta recusa por limite (código 17): grava o bloqueio pelo prazo dos cabeçalhos e devolve a guardada", async () => {
    const { guarda, cotas } = guardaNaMemoria({ leituras: [guardadaHa(70)] });
    const f = (async (u: RequestInfo | URL) => {
      if (String(u).includes("/adsets?")) {
        return resp({ error: { message: "User request limit reached", code: 17, error_subcode: 2446079 } }, 400, {
          "x-business-use-case-usage": JSON.stringify({ "111": [{ type: "ads_management", call_count: 100, estimated_time_to_regain_access: 7, ads_api_access_tier: "development_access" }] }),
        });
      }
      return resp({ data: [] });
    }) as typeof fetch;
    const r = await lerMetricas({ fetch: f, agora: () => AGORA, guarda }, [CONTA], corpo);
    const ate = new Date(AGORA.getTime() + 7 * 60_000).toISOString();
    expect(cotas.get("111")).toMatchObject({ bloqueada_ate: ate, uso_pct: 100, nivel_acesso: "development_access" });
    expect(r.contas[0]).toMatchObject({ bloqueada_ate: ate, lido_em: guardadaHa(70).lido_em, erro: "A Meta pausou as consultas desta conta até 09:02 (limite de chamadas)." });
    expect(r.anuncios).toHaveLength(2);
  });

  it("sem prazo nos cabeçalhos, o bloqueio é de 5 min (o do acesso limitado)", async () => {
    const { guarda, cotas } = guardaNaMemoria();
    const f = (async () => resp({ error: { message: "User request limit reached", code: 17 } }, 400)) as typeof fetch;
    await expect(lerMetricas({ fetch: f, agora: () => AGORA, guarda }, [CONTA], corpo)).rejects.toMatchObject({ status: 503 });
    expect(cotas.get("111")?.bloqueada_ate).toBe(new Date(AGORA.getTime() + 300_000).toISOString());
  });

  it("outra leitura da mesma conta em andamento: espera e usa a dela, sem chamar a Meta", async () => {
    const { guarda, leituras, lendo } = guardaNaMemoria({ leituras: [guardadaHa(70)] });
    lendo.add("111"); // a aba de outra pessoa está lendo a CA 01 agora
    const { f, chamadas } = metaVazia();
    let voltas = 0;
    const dormir = async () => {
      if (++voltas === 2) leituras.set(`111|${PERIODO.inicio}|${PERIODO.fim}`, { ...guardadaHa(0), lido_em: AGORA.toISOString() });
    };
    const r = await lerMetricas({ fetch: f, agora: () => AGORA, guarda, dormir }, [CONTA], corpo);
    expect(chamadas).toEqual([]);
    expect(r.contas[0].lido_em).toBe(AGORA.toISOString());
  });

  it("quem veiculou e está pausado vem em consultas de 100 ids (o lote contava cada item na cota)", async () => {
    const ids = Array.from({ length: 150 }, (_, i) => `9${String(i).padStart(4, "0")}`);
    const chamadas: string[] = [];
    const f = (async (u: RequestInfo | URL) => {
      const url = decodeURIComponent(String(u));
      chamadas.push(url);
      if (url.includes("insights?level=ad&") && url.includes(PERIODO.inicio)) return resp({ data: ids.map((id) => ({ ad_id: id, campaign_id: "c1", adset_id: "s1", spend: "1", impressions: "10" })) });
      return resp({ data: [] });
    }) as typeof fetch;
    await lerMetricas({ fetch: f, agora: () => AGORA }, [CONTA], corpo);
    const porId = chamadas.filter((u) => u.includes("/ads?") && u.includes("filtering="));
    expect(porId).toHaveLength(2);
    expect(porId[0]).toContain("limit=100");
    expect(decodeURIComponent(urlPorIds("111", "anuncio", ["1", "2"], "id", 100))).toContain('filtering=[{"field":"id","operator":"IN","value":["1","2"]}]');
  });
});

describe("cota da Meta: pausar pelo sistema muda a leitura guardada", () => {
  it("o item e os filhos ligados; o resto fica igual", () => {
    const d = aplicarStatus(DADOS, { nivel: "conjunto", id: "s1", ativo: false }, { status: "PAUSED", status_efetivo: "PAUSED" });
    expect(d.conjuntos[0]).toMatchObject({ status: "PAUSED", status_efetivo: "PAUSED" });
    expect(d.anuncios.find((a) => a.id === "a1")?.status_efetivo).toBe("ADSET_PAUSED");
    expect(d.anuncios.find((a) => a.id === "a2")?.status_efetivo).toBe("PAUSED");
    expect(d.campanhas[0].status_efetivo).toBe("ACTIVE");
    const volta = aplicarStatus(d, { nivel: "conjunto", id: "s1", ativo: true }, { status: "ACTIVE", status_efetivo: "ACTIVE" });
    expect(volta.anuncios.find((a) => a.id === "a1")?.status_efetivo).toBe("ACTIVE");
  });

  it("muda toda leitura da conta que tem o item, mantendo a hora da leitura", async () => {
    const outroPeriodo: LeituraGuardada = { ...guardadaHa(3), inicio: "2026-12-01", fim: "2026-12-12" };
    const semOItem: LeituraGuardada = { ...guardadaHa(3), inicio: "2026-11-01", fim: "2026-11-30", dados: { campanhas: [], conjuntos: [], anuncios: [] } };
    const { guarda, leituras } = guardaNaMemoria({ leituras: [guardadaHa(3), outroPeriodo, semOItem] });
    const n = await atualizarLeiturasGuardadas(guarda, { conta: "111", nivel: "anuncio", id: "a1", ativo: false }, { status: "PAUSED", status_efetivo: "PAUSED" });
    expect(n).toBe(2);
    for (const l of leituras.values()) {
      const a1 = l.dados.anuncios.find((a) => a.id === "a1");
      if (a1) expect(a1.status_efetivo).toBe("PAUSED");
      expect(l.lido_em).toBe(guardadaHa(3).lido_em);
    }
  });
});

describe("orçamento pela aba (29/12/2026, diretor: editar o orçamento aqui por dentro)", () => {
  const CA = { id: "111222", nome: "CA", token: "tk" };
  const pedido = { conta: "111222", nivel: "campanha" as const, id: "120211", tipo: "dia" as const, valor: 30 };

  it("valida o pedido: nível, tipo, valor e o teto de digitação", () => {
    expect(validarPedidoOrcamento({ conta: "act_111222", nivel: "conjunto", id: "120211", tipo: "total", valor: 1500.555 }))
      .toEqual({ conta: "111222", nivel: "conjunto", id: "120211", tipo: "total", valor: 1500.56 });
    expect(() => validarPedidoOrcamento({ ...pedido, nivel: "anuncio" })).toThrow(/Anúncio não tem orçamento/);
    expect(() => validarPedidoOrcamento({ ...pedido, tipo: "semana" })).toThrow(/diário ou total/);
    expect(() => validarPedidoOrcamento({ ...pedido, valor: 0 })).toThrow(/maior que zero/);
    expect(() => validarPedidoOrcamento({ ...pedido, valor: "30" })).toThrow(/maior que zero/);
    expect(() => validarPedidoOrcamento({ ...pedido, valor: 50000.01 })).toThrow(/sobrou um zero/);
    expect(() => validarPedidoOrcamento({ ...pedido, id: "1/../x" })).toThrow(/Id/);
  });

  it("troca o diário em centavos e devolve o que a Meta confirmou", async () => {
    const { f, chamadas } = falsoFetch([
      [/120211\?fields=account_id/, () => ({ account_id: "111222", name: "LP_LEAD_CURSO", daily_budget: "2500" })],
      [/120211\?fields=daily_budget,lifetime_budget/, () => ({ daily_budget: "3000" })],
      [/120211$/, () => ({ success: true })],
    ]);
    const r = await mudarOrcamento({ fetch: f }, CA, pedido);
    expect(r).toEqual({ nome: "LP_LEAD_CURSO", antes: 25, orcamento_dia: 30, orcamento_total: null });
    const post = chamadas.find((c) => c.init?.method === "POST")!;
    expect(String(post.init?.body)).toBe("daily_budget=3000");
  });

  it("confere a conta do item antes de mexer", async () => {
    const { f, chamadas } = falsoFetch([[/120211\?fields=account_id/, () => ({ account_id: "999999", daily_budget: "2500" })]]);
    await expect(mudarOrcamento({ fetch: f }, CA, pedido)).rejects.toMatchObject({ status: 403 });
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
  });

  it("item sem o orçamento pedido não muda nada e diz onde está o orçamento", async () => {
    const { f, chamadas } = falsoFetch([[/120211\?fields=account_id/, () => ({ account_id: "111222", name: "x" })]]);
    await expect(mudarOrcamento({ fetch: f }, CA, pedido)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/fica nos conjuntos/) });
    expect(chamadas.some((c) => c.init?.method === "POST")).toBe(false);
    expect(textoSemOrcamento({ nivel: "conjunto", tipo: "dia" }, null, null)).toMatch(/orçamento da campanha/);
    expect(textoSemOrcamento({ nivel: "campanha", tipo: "dia" }, null, 900)).toMatch(/total na Meta, não diário/);
    expect(textoSemOrcamento({ nivel: "campanha", tipo: "total" }, 50, null)).toMatch(/diário na Meta, não total/);
  });

  it("recusa da Meta (valor abaixo do mínimo) chega com a mensagem dela", async () => {
    const { f } = falsoFetch([
      [/120211\?fields=account_id/, () => ({ account_id: "111222", name: "x", daily_budget: "2500" })],
      [/120211$/, () => ({ error: { code: 100, error_subcode: 1885272, message: "Invalid parameter", error_user_msg: "O orçamento precisa ser de pelo menos R$ 5,61." } })],
    ]);
    await expect(mudarOrcamento({ fetch: f }, CA, { ...pedido, valor: 1 })).rejects.toThrow(/pelo menos R\$ 5,61/);
  });

  it("a leitura guardada ganha o valor novo, só no item", async () => {
    const d = aplicarOrcamento(DADOS, "c1", { orcamento_dia: 80, orcamento_total: null });
    expect(d.campanhas[0]).toMatchObject({ orcamento_dia: 80, orcamento_total: null });
    expect(d.conjuntos).toEqual(DADOS.conjuntos);
    const { guarda, leituras } = guardaNaMemoria({ leituras: [guardadaHa(3)] });
    expect(await atualizarOrcamentoGuardado(guarda, { conta: "111", id: "c1" }, { orcamento_dia: 80, orcamento_total: null })).toBe(1);
    expect([...leituras.values()][0].dados.campanhas[0].orcamento_dia).toBe(80);
    expect(await atualizarOrcamentoGuardado(guarda, { conta: "111", id: "nao-existe" }, { orcamento_dia: 1, orcamento_total: null })).toBe(0);
  });
});
