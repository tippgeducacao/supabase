import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ambiente = vi.hoisted(() => ({ criarCliente: vi.fn() }));
vi.mock("https://esm.sh/@supabase/supabase-js@2.45.0", () => ({ createClient: ambiente.criarCliente }));

let atender: (req: Request) => Promise<Response>;
let env: Record<string, string>;
let log: Record<string, unknown>;
let existente: Record<string, unknown> | null;
let suprimido: Record<string, unknown> | null;
let provider: string;
let usoModelo: string;
let avisoLiberado: boolean;
let corpoModelo: string;
let deRemetente: string;
let mxNoCache: { tem_mx: boolean } | null;
let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;
let tabelas: string[];
let insercoes: number;
let usuarioAtivo: boolean;
let usuarioValido: boolean;
let cargoUsuario: string;
// Reserva da conta Resend (14/10/2026): resposta de `email_resend_cota_liberar` e chamadas feitas.
let cota: { data: unknown; error: { message: string } | null };
let rpcs: Array<[string, unknown]>;
let trava: { data: string | null; error: { message: string } | null };
// Página de preferências (28/12/2026): resposta de `email_preferencia_do_envio`.
let preferencia: { data: unknown; error: { message: string } | null };
// Aquecimento (24/12/2026): resposta de `email_rota_aquecimento`; null = devolve o remetente pedido.
let rota: { data: unknown; error: { message: string } | null } | null;
// Reserva do modelo no dia (24/12/2026): resposta de `email_reservar_modelo_dia`.
let reservaDia: { data: unknown; error: { message: string } | null };
// MX (24/12/2026): upserts feitos (cache e supressão).
let upserts: Array<[string, Record<string, unknown>]>;
const REM_ANTIGO = "11111111-1111-4111-8111-111111111111";
const REM_NOVO = "22222222-2222-4222-8222-222222222222";

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: (k: string) => env?.[k] }, serve: (handler: typeof atender) => { atender = handler; } });
  await import("./index.ts");
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  env = { SUPABASE_URL: "http://kong:8000", SUPABASE_PUBLIC_URL: "https://api.exemplo.com",
    SUPABASE_SERVICE_ROLE_KEY: "service-teste", RESEND_API_KEY: "resend-teste", RESEND_WEBHOOK_SECRET: "whsec_teste" };
  log = {}; existente = null; suprimido = null; provider = "resend"; usoModelo = "marketing"; avisoLiberado = false; corpoModelo = "<html><body>Olá</body></html>"; deRemetente = "cursos@mail.exemplo.com"; mxNoCache = { tem_mx: true }; tabelas = []; insercoes = 0;
  usuarioAtivo = true; usuarioValido = true; cargoUsuario = "admin";
  cota = { data: { liberado: true, uso: 64634, teto: 195000, limite_plano: 200000, reserva_externa: 5000 }, error: null };
  rpcs = [];
  trava = { data: null, error: null };
  preferencia = { data: { ativo: false }, error: null };
  rota = null;
  reservaDia = { data: true, error: null };
  upserts = [];
  fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ id: "resend-1" })));
  vi.stubGlobal("fetch", fetcher);
  ambiente.criarCliente.mockReturnValue({
    auth: { getUser: async () => ({ data: { user: usuarioValido ? { id: "usuario-1" } : null } }) },
    // `email_marketing_pode_gerir` (banco) = perfil ativo E admin/diretor/liberado nominalmente.
    rpc: async (nome: string, args: { role_name?: string; p_usuario?: string; p_uso?: number } = {}) => {
      rpcs.push([nome, args]);
      if (nome === "email_resend_cota_liberar") return cota;
      if (nome === "email_resend_cota_registrar") return { data: null, error: null };
      if (nome === "crm_nutricao_trava") return trava;
      if (nome === "email_preferencia_do_envio") return preferencia;
      if (nome === "email_reservar_modelo_dia") return reservaDia;
      if (nome === "email_rota_aquecimento") return rota ?? { data: (args as { p_remetente_id?: string }).p_remetente_id, error: null };
      return nome === "email_marketing_pode_gerir"
        ? { data: usuarioAtivo && args.p_usuario === "usuario-1" && ["admin", "diretor"].includes(cargoUsuario), error: null }
        : { data: args.role_name === cargoUsuario, error: null };
    },
    from: (tabela: string) => {
      tabelas.push(tabela);
      let acao = "select";
      let valores: Record<string, unknown> = {};
      const filtros: Record<string, unknown> = {};
      const resolver = () => {
        if (tabela === "profiles") return { data: { ativo: usuarioAtivo }, error: null };
        if (tabela === "email_campanhas") return { data: { id: "campanha-1", template_id: "tpl-1", remetente_id: "rem-1", status: "enviando" }, error: null };
        if (tabela === "email_campanhas_envios") return { data: { campanha_id: "campanha-1", contato_email: "aluno@exemplo.com", template_id: "tpl-1", status: "pendente" }, error: null };
        if (tabela === "email_templates") return { data: { id: "tpl-1", uso: usoModelo, aviso_liberado: avisoLiberado, ativo: true, assunto: "Curso", corpo_html: corpoModelo, corpo_texto: "Olá", remetente_id: "rem-1" }, error: null };
        if (tabela === "email_remetentes" && filtros.id === REM_NOVO) return { data: { id: REM_NOVO, provider: "resend", ativo: false,
          dominio_verificado: true, nome_remetente: "Mais Rúmen | PPGVET", email_completo: "maisrumen@news.exemplo.com", reply_to_email: "contato@exemplo.com" } };
        if (tabela === "email_remetentes" && filtros.email_completo) return { data: { id: "rem-no-lugar", provider: "resend", ativo: false,
          dominio_verificado: true, nome_remetente: "PPGVET", email_completo: filtros.email_completo, reply_to_email: "contato@exemplo.com" } };
        if (tabela === "email_remetentes") return { data: { id: filtros.id, provider, ativo: true, dominio_verificado: true,
          nome_remetente: "PPG", email_completo: deRemetente, reply_to_email: "secretaria@exemplo.com" } };
        if (tabela === "email_supressoes") return { data: suprimido };
        if (tabela === "email_dominios_mx") return { data: mxNoCache };
        if (tabela === "calendar_integrations") return { data: null };
        if (tabela === "emails_enviados" && acao === "insert") {
          insercoes++;
          log = { ...valores, id: "log-1" };
          return { data: { id: "log-1" }, error: null };
        }
        if (tabela === "emails_enviados" && acao === "update") {
          if (Object.entries(filtros).every(([k, v]) => log[k] === v)) Object.assign(log, valores);
          return { data: null, error: null };
        }
        return { data: existente, error: null };
      };
      const query = {
        select: () => query, order: () => query, limit: () => query, not: () => query,
        eq: (k: string, v: unknown) => { filtros[k] = v; return query; },
        gte: () => query,
        insert: (v: Record<string, unknown>) => { acao = "insert"; valores = v; return query; },
        upsert: (v: Record<string, unknown>) => { acao = "upsert"; valores = v; upserts.push([tabela, v]); return query; },
        update: (v: Record<string, unknown>) => { acao = "update"; valores = v; return query; },
        single: async () => resolver(), maybeSingle: async () => resolver(),
        then: (resolve: (v: ReturnType<typeof resolver>) => unknown) => Promise.resolve(resolver()).then(resolve),
      };
      return query;
    },
  });
});

const requisicao = (extra = {}, authorization: string | null = "Bearer service-teste") => new Request("https://api.exemplo.com/functions/v1/email-send", {
  method: "POST", headers: { "Content-Type": "application/json", ...(authorization ? { Authorization: authorization } : {}) },
  body: JSON.stringify({ remetente_id: "rem-1", destinatario_email: "aluno@exemplo.com", contexto_tipo: "campanha",
    contexto_id: "campanha-1", template_id: "tpl-1", idempotencia_key: "campanha:11111111-1111-4111-8111-111111111111",
    assunto: "Curso", corpo_html: "<html><body>Olá</body></html>", corpo_texto: "Olá", ...extra }),
});

describe("email-send integrado ao Resend", () => {
  it("recusa chamada anônima antes de ler modelos, criar log ou enviar ao provedor", async () => {
    expect((await atender(requisicao({}, null))).status).toBe(401);
    expect(tabelas).toEqual([]); expect(insercoes).toBe(0); expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["invalido", "inativo", "vendedor"])("recusa acesso direto %s sem emitir mensagem", async tipo => {
    if (tipo === "invalido") usuarioValido = false;
    if (tipo === "inativo") usuarioAtivo = false;
    if (tipo === "vendedor") cargoUsuario = "vendedor";
    const resposta = await atender(requisicao({}, "Bearer sessao-usuario"));
    expect(resposta.status).toBe(tipo === "invalido" ? 401 : 403);
    expect(tabelas).not.toContain("email_remetentes"); expect(insercoes).toBe(0); expect(fetcher).not.toHaveBeenCalled();
  });
  it("permite teste da sessão administrativa ativa e conserva autoria", async () => {
    const resposta = await atender(requisicao({ contexto_tipo: "teste", idempotencia_key: undefined, usuario_esperado: "usuario-1" }, "Bearer sessao-usuario"));
    expect(resposta.status).toBe(200); expect(fetcher).toHaveBeenCalledTimes(1);
    expect(log.enviado_por).toBe("usuario-1");
  });
  it("usa Resend, grava ID comum e inclui descadastro público no HTML, texto e headers", async () => {
    const resposta = await atender(requisicao({ anexos: [{ filename: "curso.pdf", content_base64: "JVBERi0=" }] }));
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toMatchObject({ ok: true, provider: "resend", provider_message_id: "resend-1" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    const enviado = JSON.parse(init!.body as string);
    expect(enviado.reply_to).toBe("secretaria@exemplo.com");
    expect(enviado.html).toContain("https://api.exemplo.com/functions/v1/email-descadastro");
    expect(enviado.text).toContain("Descadastrar: https://api.exemplo.com/");
    expect(enviado.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(enviado.tags).toContainEqual({ name: "log_id", value: "log-1" });
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe("email-send/log-1");
    expect(log).toMatchObject({ provider: "resend", provider_message_id: "resend-1", status: "enviado" });
    expect(tabelas).not.toContain("calendar_integrations");
  });

  // Desde 17/09 o aluno recebia "<ul><li>Termo…" como texto (print de 24/09).
  const pedidoTcc = (extra = {}) => requisicao({ contexto_tipo: "gt_task", contexto_id: "task-1", template_id: undefined,
    idempotencia_key: undefined, corpo_texto: undefined, corpo_html: "<p>Olá, {{nome_aluno}}.</p><p> {{docs_faltantes}}</p>",
    variaveis: { nome_aluno: "<b>Ana</b>", docs_faltantes: "<ul><li>Termo de Aceite</li></ul>" }, ...extra });
  it("lista de documentos do TCC sai como lista; o resto das variáveis segue escapado", async () => {
    expect((await atender(pedidoTcc({ variaveis_html: ["docs_faltantes"] }))).status).toBe(200);
    const html = JSON.parse(fetcher.mock.calls[0][1]!.body as string).html as string;
    expect(html).toContain("<p> <ul><li>Termo de Aceite</li></ul></p>");
    expect(html).toContain("Olá, &lt;b&gt;Ana&lt;/b&gt;.");
  });
  it("transacional sai sem List-Unsubscribe (one-click só em marketing, 24/12/2026)", async () => {
    expect((await atender(pedidoTcc())).status).toBe(200);
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string).headers).toBeUndefined();
  });
  it("fluxo de marketing leva List-Unsubscribe e o one-click", async () => {
    const fluxo = "33333333-3333-4333-8333-333333333333";
    expect((await atender(requisicao({ contexto_tipo: "fluxo", contexto_id: fluxo,
      idempotencia_key: `crm-fluxo-email/v1:${fluxo}:exec-1:1` }))).status).toBe(200);
    const enviado = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(enviado.headers["List-Unsubscribe"]).toMatch(/email-descadastro/);
    expect(enviado.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
  it("sem a marca variaveis_html a variável continua escapada — o padrão não mudou", async () => {
    expect((await atender(pedidoTcc())).status).toBe(200);
    expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string).html).toContain("&lt;ul&gt;&lt;li&gt;Termo");
  });

  it("trava da nutrição ligada impede o envio de campanha (17/12/2026)", async () => {
    trava = { data: "parado", error: null };
    expect(await (await atender(requisicao())).json()).toMatchObject({ ok: true, suprimido: true, motivo: "nutricao_parado" });
    // O modelo vai junto: o lembrete de pagamento da matrícula fica fora do teto (28/12/2026).
    expect(rpcs).toContainEqual(["crm_nutricao_trava", expect.objectContaining({ p_canal: "email", p_email: "aluno@exemplo.com", p_template_id: "tpl-1" })]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(insercoes).toBe(0);
  });

  describe("caixa cheia (28/12/2026)", () => {
    const FLUXO = "33333333-3333-4333-8333-333333333333";
    const automatico = (contexto_tipo: string) => requisicao({ contexto_tipo, contexto_id: FLUXO, idempotencia_key: `${contexto_tipo}:1` });

    it.each(["campanha", "fluxo", "automacao_crm", "webhook", "automacao_sac"])("barra marketing de %s com motivo próprio", async (contexto) => {
      trava = { data: "caixa_cheia", error: null };
      const pedido = contexto === "campanha" ? requisicao() : automatico(contexto);
      expect(await (await atender(pedido)).json()).toMatchObject({ ok: true, suprimido: true, motivo: "caixa_cheia" });
      expect(rpcs).toContainEqual(["crm_nutricao_trava", expect.objectContaining({ p_contexto: contexto })]);
      expect(fetcher).not.toHaveBeenCalled(); expect(insercoes).toBe(0);
    });

    it("aviso liberado (inscrição, pagamento) nem consulta a trava e sai", async () => {
      trava = { data: "caixa_cheia", error: null }; usoModelo = "transacional"; avisoLiberado = true;
      expect((await atender(automatico("webhook"))).status).toBe(200);
      expect(rpcs.map(([nome]) => nome)).not.toContain("crm_nutricao_trava");
      expect(fetcher).toHaveBeenCalledTimes(1);
    });

    // 29/12/2026: marcar o modelo como transacional furava descadastro, preferência, limite e trava de uma vez.
    it.each([["webhook", false], ["automacao_crm", false], ["fluxo", false], ["fluxo", true]])("modelo transacional não escapa das regras: %s, liberado=%s", async (contexto, liberado) => {
      usoModelo = "transacional"; avisoLiberado = liberado as boolean; suprimido = { email: "aluno@exemplo.com", motivo: "descadastro" };
      expect(await (await atender(automatico(contexto as string))).json()).toMatchObject({ ok: true, suprimido: true, motivo: "descadastro" });
      suprimido = null; trava = { data: "teto", error: null };
      expect(await (await atender(automatico(contexto as string))).json()).toMatchObject({ suprimido: true, motivo: "nutricao_teto" });
      expect(fetcher).not.toHaveBeenCalled(); expect(insercoes).toBe(0);
    });
  });

  describe("página de preferências (28/12/2026)", () => {
    const FLUXO = "33333333-3333-4333-8333-333333333333";
    const doFluxo = () => requisicao({ contexto_tipo: "fluxo", contexto_id: FLUXO, idempotencia_key: "fluxo:pref" });
    const htmlEnviado = () => JSON.parse(fetcher.mock.calls[0][1]!.body as string).html as string;

    it("quem desligou o tipo não recebe, e a trava nem é consultada", async () => {
      preferencia = { data: { ativo: true, tipo: "suinocast", recebe: false }, error: null };
      expect(await (await atender(doFluxo())).json()).toMatchObject({ ok: true, suprimido: true, motivo: "preferencia" });
      expect(rpcs).toContainEqual(["email_preferencia_do_envio", { p_email: "aluno@exemplo.com", p_contexto: "fluxo", p_template_id: "tpl-1", p_fluxo_id: FLUXO }]);
      expect(rpcs.map(([nome]) => nome)).not.toContain("crm_nutricao_trava");
      expect(fetcher).not.toHaveBeenCalled(); expect(insercoes).toBe(0);
    });

    it("o Cancelar inscrição do Gmail leva o tipo; o link do rodapé não", async () => {
      preferencia = { data: { ativo: true, tipo: "suinocast", recebe: null }, error: null };
      corpoModelo = '<html><body><a href="{{descadastro_url}}">Não quero mais receber</a></body></html>';
      await atender(doFluxo());
      expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string).headers["List-Unsubscribe"]).toMatch(/&tipo=suinocast>$/);
      expect(htmlEnviado()).not.toContain("tipo=suinocast");
    });

    it("quem ligou o tipo avisa a trava, e o rodapé diz o que o link faz", async () => {
      preferencia = { data: { ativo: true, tipo: "suinocast", recebe: true }, error: null };
      corpoModelo = '<html><body>Olá <a href="{{descadastro_url}}" target="_blank" style="color:#fff">Não quero mais receber</a></body></html>';
      expect((await atender(doFluxo())).status).toBe(200);
      expect(rpcs).toContainEqual(["crm_nutricao_trava", expect.objectContaining({ p_escolheu: true })]);
      expect(htmlEnviado()).toMatch(/email-descadastro\?e=[^"]+"[^>]*>Preferências de e-mail ou descadastro<\/a>/);
    });

    it("página desligada: rodapé e trava como antes", async () => {
      corpoModelo = '<html><body>Olá <a href="{{descadastro_url}}">Não quero mais receber</a></body></html>';
      expect((await atender(doFluxo())).status).toBe(200);
      expect(rpcs).toContainEqual(["crm_nutricao_trava", expect.objectContaining({ p_escolheu: false })]);
      expect(htmlEnviado()).toContain(">Não quero mais receber</a>");
    });

    it("consulta com erro segura o envio (é consentimento); transacional nem consulta", async () => {
      preferencia = { data: null, error: { message: "fora" } };
      expect((await atender(doFluxo())).status).toBeGreaterThanOrEqual(500);
      expect(fetcher).not.toHaveBeenCalled();
      usoModelo = "transacional"; avisoLiberado = true; rpcs = [];
      expect((await atender(requisicao({ contexto_tipo: "webhook", contexto_id: FLUXO, idempotencia_key: "webhook:pref" }))).status).toBe(200);
      expect(rpcs.map(([nome]) => nome)).not.toContain("email_preferencia_do_envio");
    });
  });

  it.each([["erro na chamada", { data: null, error: { message: "fora do ar" } }], ["erro dentro dela", { data: "indisponivel", error: null }]])(
    "trava sem resposta (%s): tenta de novo e, se continuar, não envia (29/12/2026)", async (_, resposta) => {
      trava = resposta;
      expect(await (await atender(requisicao())).json()).toMatchObject({ ok: true, suprimido: true, motivo: "nutricao_indisponivel" });
      expect(rpcs.filter(([nome]) => nome === "crm_nutricao_trava")).toHaveLength(2);
      expect(fetcher).not.toHaveBeenCalled(); expect(insercoes).toBe(0);
    });

  it("supressão impede envio e criação de log", async () => {
    suprimido = { email: "aluno@exemplo.com", motivo: "bounce" };
    expect(await (await atender(requisicao())).json()).toMatchObject({ ok: true, suprimido: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(insercoes).toBe(0);
  });

  it("usa o domínio de e-mail no pixel e descadastro da campanha sem trocar o cliente Supabase", async () => {
    env.EMAIL_PUBLIC_URL = "https://email.exemplo.com/";
    expect((await atender(requisicao())).status).toBe(200);
    const enviado = JSON.parse(fetcher.mock.calls[0][1]!.body as string);
    expect(enviado.html).toContain('src="https://email.exemplo.com/functions/v1/email-track-open?id=log-1"');
    expect(enviado.html).toContain('href="https://email.exemplo.com/functions/v1/email-descadastro?');
    expect(enviado.text).toContain("Descadastrar: https://email.exemplo.com/functions/v1/email-descadastro?");
    expect(enviado.headers["List-Unsubscribe"]).toMatch(/^<https:\/\/email\.exemplo\.com\/functions\/v1\/email-descadastro\?/);
    expect(enviado.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
    expect(enviado.html).not.toContain("https://api.exemplo.com/");
    expect(ambiente.criarCliente).toHaveBeenLastCalledWith("http://kong:8000", "service-teste");
  });

  it("preserva entrega confirmada pelo webhook que chega antes da resposta do POST", async () => {
    fetcher.mockImplementation(async () => {
      log.status = "entregue";
      return new Response(JSON.stringify({ id: "resend-1" }));
    });
    await atender(requisicao());
    expect(log).toMatchObject({ status: "entregue", provider_message_id: "resend-1" });
  });

  it("requisição repetida após falha fica sem confirmação e não faz novo envio", async () => {
    existente = { id: "log-anterior", provider: "resend", status: "falhou", provider_message_id: null,
      contexto_tipo: "campanha", contexto_id: "campanha-1", template_id: "tpl-1", destinatario_email: "aluno@exemplo.com" };
    const resposta = await atender(requisicao());
    expect(resposta.status).toBe(409);
    expect(await resposta.json()).toMatchObject({ ok: false, duplicado: true, id: "log-anterior" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(insercoes).toBe(0);
  });

  it("não tenta Resend para remetente Gmail sem caixa conectada", async () => {
    provider = "gmail";
    expect((await atender(requisicao())).status).toBe(412);
    expect(tabelas).toContain("calendar_integrations");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sem assinatura de eventos o envio aguarda a configuração", async () => {
    delete env.RESEND_WEBHOOK_SECRET;
    expect((await atender(requisicao())).status).toBe(412);
    expect(fetcher).not.toHaveBeenCalled();
    expect(insercoes).toBe(0);
  });

  it("limite por segundo persistente: repete 4× (06/11/2026) e só então propaga 429 para pausar a campanha", async () => {
    env.RESEND_RATE_LIMIT_ESPERA_MS = "0";
    fetcher.mockImplementation(async () => new Response(JSON.stringify({ name: "rate_limit_exceeded" }), { status: 429 }));
    const resposta = await atender(requisicao());
    expect(resposta.status).toBe(429);
    expect(await resposta.json()).toMatchObject({ rate_limited: true, codigo: "rate_limit_exceeded" });
    expect(log.status).toBe("falhou");
    expect(fetcher).toHaveBeenCalledTimes(5);
    // mesma chave nas 5 tentativas: o Resend reconhece a requisição, nunca duplica
    expect(new Set(fetcher.mock.calls.map(([, init]) => new Headers(init?.headers).get("Idempotency-Key")))).toEqual(new Set(["email-send/log-1"]));
  });

  it("limite por segundo passageiro: a repetição entrega e o log fica `enviado`, sem falha", async () => {
    env.RESEND_RATE_LIMIT_ESPERA_MS = "0";
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ name: "rate_limit_exceeded" }), { status: 429 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: "resend-2" })));
    const resposta = await atender(requisicao());
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toMatchObject({ ok: true, provider_message_id: "resend-2" });
    expect(log).toMatchObject({ status: "enviado", provider_message_id: "resend-2" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("aquecimento dos domínios novos (24/12/2026)", () => {
  const FLUXO = "33333333-3333-4333-8333-333333333333";
  const pedidoFluxo = () => requisicao({ contexto_tipo: "fluxo", contexto_id: FLUXO, remetente_id: REM_ANTIGO,
    idempotencia_key: `crm-fluxo-email/v1:${FLUXO}:exec-1:1` });
  const enviado = () => JSON.parse(fetcher.mock.calls[0][1]!.body as string);

  it("rota devolve o remetente novo: sai por ele (mesmo inativo no rodízio) e o log grava o novo", async () => {
    rota = { data: REM_NOVO, error: null };
    expect((await atender(pedidoFluxo())).status).toBe(200);
    expect(rpcs).toContainEqual(["email_rota_aquecimento", { p_email: "aluno@exemplo.com", p_remetente_id: REM_ANTIGO, p_fluxo_id: FLUXO, p_template_id: "tpl-1" }]);
    expect(enviado().from).toContain("maisrumen@news.exemplo.com");
    expect(enviado().reply_to).toBe("contato@exemplo.com");
    expect(log.remetente_id).toBe(REM_NOVO);
  });

  it("rota devolve o antigo: segue o remetente do pedido", async () => {
    expect((await atender(pedidoFluxo())).status).toBe(200);
    expect(enviado().from).toContain("cursos@mail.exemplo.com");
    expect(log.remetente_id).toBe(REM_ANTIGO);
  });

  it("erro na RPC da rota: segue o remetente do pedido", async () => {
    rota = { data: null, error: { message: "fora do ar" } };
    expect((await atender(pedidoFluxo())).status).toBe(200);
    expect(enviado().from).toContain("cursos@mail.exemplo.com");
    expect(log.remetente_id).toBe(REM_ANTIGO);
  });

  it("e-mail que não é marketing nem consulta a rota", async () => {
    rota = { data: REM_NOVO, error: null };
    expect((await atender(requisicao({ contexto_tipo: "gt_task", contexto_id: "task-1", template_id: undefined,
      idempotencia_key: undefined, remetente_id: REM_ANTIGO }))).status).toBe(200);
    expect(rpcs.map(([nome]) => nome)).not.toContain("email_rota_aquecimento");
    expect(log.remetente_id).toBe(REM_ANTIGO);
  });
});

describe("um modelo por endereço por dia nos envios automáticos (24/12/2026)", () => {
  const FLUXO = "33333333-3333-4333-8333-333333333333";
  const pedido = (extra = {}) => requisicao({ contexto_tipo: "automacao_crm", contexto_id: FLUXO,
    idempotencia_key: "crm-v2-email/v1/abc", ...extra });

  it("reserva com e-mail, modelo e chave antes de enviar", async () => {
    expect((await atender(pedido())).status).toBe(200);
    expect(rpcs).toContainEqual(["email_reservar_modelo_dia", { p_email: "aluno@exemplo.com", p_template_id: "tpl-1", p_chave: "crm-v2-email/v1/abc" }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("reserva já tomada por outra chave: não envia nem cria log", async () => {
    reservaDia = { data: false, error: null };
    expect(await (await atender(pedido())).json()).toMatchObject({ ok: true, duplicado: true, motivo: "mesmo_modelo_dia" });
    expect(insercoes).toBe(0); expect(fetcher).not.toHaveBeenCalled();
  });

  it("erro na reserva deixa seguir", async () => {
    reservaDia = { data: null, error: { message: "fora do ar" } };
    expect((await atender(pedido())).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("campanha não passa pela reserva (tem fila própria por contato)", async () => {
    await atender(requisicao());
    expect(rpcs.map(([nome]) => nome)).not.toContain("email_reservar_modelo_dia");
  });
});

describe("domínio antigo parado (29/12/2026)", () => {
  const FLUXO = "33333333-3333-4333-8333-333333333333";
  const pedido = (extra = {}) => requisicao({ contexto_tipo: "fluxo", contexto_id: FLUXO, remetente_id: REM_ANTIGO,
    idempotencia_key: `crm-fluxo-email/v1:${FLUXO}:exec-1:1`, ...extra });
  const de = () => JSON.parse(fetcher.mock.calls[0][1]!.body as string).from;

  it("disparo que não coube no endereço novo: não sai, com motivo próprio e sem suprimir a pessoa", async () => {
    deRemetente = "contato@email.ppgeducacao.com";
    expect(await (await atender(pedido())).json()).toMatchObject({ ok: true, suprimido: true, motivo: "dominio_antigo_parado" });
    expect(fetcher).not.toHaveBeenCalled(); expect(insercoes).toBe(0); expect(upserts).toEqual([]);
  });

  it("coube no novo: sai normal", async () => {
    deRemetente = "contato@email.ppgeducacao.com";
    rota = { data: REM_NOVO, error: null };
    expect((await atender(pedido())).status).toBe(200);
    expect(de()).toContain("maisrumen@news.exemplo.com");
  });

  it("consultor: com a rota fora do ar, sai pelo mesmo nome no .com.br", async () => {
    deRemetente = "joaopedro@comercial.ppgeducacao.com";
    rota = { data: null, error: { message: "fora do ar" } };
    expect((await atender(pedido({ contexto_tipo: "automacao_crm", contexto_id: "auto-1", idempotencia_key: "crm-v2-email/v1/abc" }))).status).toBe(200);
    expect(de()).toContain("joaopedro@comercial.ppgeducacao.com.br");
  });

  it("teste de modelo sai por um endereço novo", async () => {
    deRemetente = "contato@email.ppgeducacao.com";
    expect((await atender(pedido({ contexto_tipo: "teste", contexto_id: undefined, idempotencia_key: undefined }))).status).toBe(200);
    expect(de()).toContain("novidades@news.ppgvet.com.br");
  });
});

describe("domínio que não recebe e-mail (24/12/2026; NXDOMAIN ou MX nulo desde 28/12/2026)", () => {
  // O DNS vai por HTTPS (dns.google) pelo mesmo `fetch` do Resend.
  const dns = (respostas: Record<string, unknown>) => {
    mxNoCache = null;
    fetcher.mockImplementation(async (url) => {
      const u = new URL(String(url));
      if (u.host !== "dns.google") return new Response(JSON.stringify({ id: "resend-1" }));
      const r = respostas[u.searchParams.get("type")!];
      if (r instanceof Error) throw r;
      return new Response(JSON.stringify(r ?? { Status: 0 }));
    });
  };
  const idasAoResend = () => fetcher.mock.calls.filter(([url]) => String(url).startsWith("https://api.resend.com")).length;

  it("domínio que não existe: não envia, suprime como bounce e guarda no cache", async () => {
    dns({ MX: { Status: 3 } });
    expect(await (await atender(requisicao())).json()).toMatchObject({ ok: true, suprimido: true, motivo: "dominio_sem_mx" });
    expect(idasAoResend()).toBe(0); expect(insercoes).toBe(0);
    expect(upserts).toContainEqual(["email_dominios_mx", expect.objectContaining({ dominio: "exemplo.com", tem_mx: false })]);
    expect(upserts).toContainEqual(["email_supressoes", expect.objectContaining({ email: "aluno@exemplo.com", motivo: "bounce", detalhe: "dominio_sem_mx" })]);
  });

  it.each([
    ["com MX", { MX: { Status: 0, Answer: [{ type: 15, data: "10 mx.exemplo.com." }] } }],
    ["sem MX mas com A (metachem.com.br)", { A: { Status: 0, Answer: [{ type: 1, data: "104.21.14.235" }] } }],
  ])("%s: envia normal", async (_caso, respostas) => {
    dns(respostas);
    expect((await atender(requisicao())).status).toBe(200);
    expect(idasAoResend()).toBe(1);
  });

  it.each([["falhou (SERVFAIL)", { Status: 2 }], ["não respondeu", new Error("timeout")]])("DNS %s: envia, sem cache e sem supressão", async (_caso, MX) => {
    dns({ MX });
    expect((await atender(requisicao())).status).toBe(200);
    expect(idasAoResend()).toBe(1);
    expect(upserts).toEqual([]);
  });
});

describe("domínio digitado errado que é de um estranho (28/12/2026)", () => {
  const para = (extra = {}) => requisicao({ destinatario_email: "ana@gnail.com", ...extra });

  it("marketing e transacional: nada sai, com motivo próprio e sem supressão", async () => {
    const transacional = { contexto_tipo: "emb_reuniao", contexto_id: undefined, template_id: undefined, idempotencia_key: undefined };
    for (const pedido of [para({ contexto_tipo: "automacao_crm", contexto_id: "auto-1", idempotencia_key: "crm-v2-email/v1/abc" }), para(transacional)]) {
      expect(await (await atender(pedido)).json()).toMatchObject({ ok: true, suprimido: true, motivo: "dominio_digitado_errado" });
    }
    expect(fetcher).not.toHaveBeenCalled(); expect(insercoes).toBe(0); expect(upserts).toEqual([]);
  });

  it("1:1 do Gmail: volta erro com o endereço provável, para quem mandou saber que não foi", async () => {
    provider = "gmail";
    const r = await atender(para({ contexto_tipo: "gt_task", contexto_id: "task-1", template_id: undefined, idempotencia_key: undefined }));
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ codigo: "dominio_digitado_errado", error: expect.stringContaining("ana@gmail.com") });
    expect(insercoes).toBe(0);
  });
});

describe("rastreio só em marketing (28/12/2026)", () => {
  const LINK = '<html><body><a href="https://outro.exemplo.com/aula">Aula</a></body></html>';
  const html = async (extra: Record<string, unknown>) => {
    corpoModelo = LINK;
    expect((await atender(requisicao({ corpo_html: LINK, ...extra }))).status).toBe(200);
    return JSON.parse(fetcher.mock.calls[0][1]!.body as string).html as string;
  };
  const webhook = { contexto_tipo: "webhook", contexto_id: "int-1", idempotencia_key: "crm-webhook-email/v1/abc" };

  it("marketing leva o pixel e o link rastreado", async () => {
    const h = await html(webhook);
    expect(h).toContain("/functions/v1/email-track-open?id=log-1");
    expect(h).toContain("/functions/v1/email-track-click?");
  });

  it.each([
    ["automático com modelo transacional", webhook],
    ["aviso avulso", { contexto_tipo: "emb_reuniao", contexto_id: undefined, template_id: undefined, idempotencia_key: undefined }],
  ])("%s sai sem pixel e com o link cru", async (_caso, extra) => {
    usoModelo = "transacional"; avisoLiberado = true;
    const h = await html(extra);
    expect(h).not.toContain("email-track-");
    expect(h).toContain('href="https://outro.exemplo.com/aula"');
  });
});

describe("reserva da conta Resend para outros sistemas (14/10/2026)", () => {
  it("trava fechada: não chama o Resend, grava o motivo e devolve 429 para pausar a campanha", async () => {
    cota = { data: { liberado: false, uso: 195020, teto: 195000, limite_plano: 200000, reserva_externa: 5000 }, error: null };
    const resposta = await atender(requisicao());
    expect(resposta.status).toBe(429);
    expect(await resposta.json()).toMatchObject({ codigo: "ppgvet_reserva_resend", rate_limited: true, log_id: "log-1" });
    expect(fetcher).not.toHaveBeenCalled();
    expect(log.status).toBe("falhou");
    expect(String(log.erro_msg)).toMatch(/^ppgvet_reserva_resend: O PPGVET parou de enviar pelo Resend/);
    expect(String(log.erro_msg)).toContain("195.020 de 200.000");
    expect(String(log.erro_msg)).toContain("5.000 ficam reservados");
    // não pode cair no aviso de cota do próprio Resend, que procura "quota"
    expect(String(log.erro_msg)).not.toMatch(/quota/i);
  });

  it("envio aceito registra o uso do ciclo lido no cabeçalho do Resend", async () => {
    fetcher.mockResolvedValue(new Response(JSON.stringify({ id: "resend-1" }), { headers: { "x-resend-monthly-quota": "64635" } }));
    expect((await atender(requisicao())).status).toBe(200);
    expect(rpcs).toContainEqual(["email_resend_cota_registrar", { p_uso: 64635 }]);
  });

  it("sem o cabeçalho, envia e não inventa uso", async () => {
    expect((await atender(requisicao())).status).toBe(200);
    expect(rpcs.map(([nome]) => nome)).toContain("email_resend_cota_liberar");
    expect(rpcs.map(([nome]) => nome)).not.toContain("email_resend_cota_registrar");
  });

  it("consulta da trava falhou: envia mesmo assim (não derruba todo e-mail do sistema)", async () => {
    cota = { data: null, error: { message: "timeout" } };
    expect((await atender(requisicao())).status).toBe(200);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("recusa de cota mensal do próprio Resend fecha a trava com o limite do plano", async () => {
    fetcher.mockResolvedValue(new Response(JSON.stringify({ name: "monthly_quota_exceeded" }), { status: 429 }));
    expect((await atender(requisicao())).status).toBe(429);
    expect(rpcs).toContainEqual(["email_resend_cota_registrar", { p_uso: 200000 }]);
  });
});
