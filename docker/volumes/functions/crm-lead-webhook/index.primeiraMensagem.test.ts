import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Cadastro feito de noite (pedido do Gustavo, 23/12/2026): a primeira mensagem espera o fim do silêncio, na fila que
// já envia as mensagens agendadas. Entrypoint REAL da edge com banco falso.
const cliente = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("https://esm.sh/@supabase/supabase-js@2.49.4", () => ({ createClient: () => cliente }));
let atender: (req: Request) => Promise<Response>;
let gravacoes: Record<string, Array<Record<string, any>>>;
let silencio: string | null;
let filaFalha: boolean;
let jaGuardada: boolean;
let acao: Record<string, unknown>;
const enviar = vi.fn();
const ATE = "2026-12-24T09:30:00+00:00";

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => "valor-sintetico" }, serve: (h: typeof atender) => { atender = h; } });
  await import("./index.ts");
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  gravacoes = {};
  silencio = ATE;
  filaFalha = false;
  jaGuardada = false;
  acao = { template_id: "avi_t01_vend_txt_v1", wa_account_id: "conta-1", variaveis: ["{webhook=nome}"] };
  enviar.mockResolvedValue(new Response(JSON.stringify({ success: true })));
  vi.stubGlobal("fetch", enviar);
  cliente.rpc.mockImplementation(async (nome: string) => ({ data: nome === "crm_sdr_silencio_ate" ? silencio : null, error: null }));
  cliente.from.mockImplementation((tabela: string) => {
    let operacao = "select";
    const resultado = (unico = false) => {
      if (tabela === "crm_webhook_integrations") return { data: {
        id: "int-1", slug: "teste", nome: "Pós sintética", secret: "segredo-sintetico", ativa: true,
        field_mapping: { nome: "lead.nome", telefone: "lead.whatsapp" },
        config: { acoes: { itens: [{ id: "a1", tipo: "enviar_mensagem_whatsapp", params: acao }] } },
      }, error: null };
      if (tabela === "crm_mensagens_agendadas") {
        if (operacao === "insert") return { data: null, error: filaFalha ? { message: "fila fora" } : null };
        return { data: jaGuardada ? [{ id: "m1" }] : [], error: null };
      }
      if (tabela === "crm_saudacao_guard") return { data: [{ id: "g1" }], error: null };
      if (operacao === "insert") return { data: unico ? { id: `${tabela}-novo` } : [{ id: `${tabela}-novo` }], error: null };
      return { data: unico ? null : [], error: null };
    };
    const consulta: Record<string, any> = {};
    for (const m of ["select", "eq", "in", "gt", "lt", "gte", "lte", "order", "limit", "match", "or", "neq", "is", "ilike", "like", "not", "contains", "filter", "range"]) consulta[m] = () => consulta;
    const grava = (chave: string, op: string) => (valor: Record<string, any>) => { operacao = op; (gravacoes[chave] ??= []).push(valor); return consulta; };
    consulta.insert = grava(tabela, "insert");
    consulta.upsert = grava(`${tabela}:upsert`, "insert");
    consulta.update = grava(`${tabela}:update`, "update");
    consulta.single = async () => resultado(true);
    consulta.maybeSingle = async () => resultado(true);
    consulta.then = (r: (v: unknown) => unknown) => Promise.resolve(resultado()).then(r);
    return consulta;
  });
});

async function cadastrar() {
  const resposta = await atender(new Request("https://edge.invalid/crm-lead-webhook?int=teste", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Webhook-Secret": "segredo-sintetico" },
    body: JSON.stringify({ nome: "Pessoa Sintética", telefone: "46999990001" }),
  }));
  expect(resposta.status).toBe(200);
}
const enviosDeTemplate = () => enviar.mock.calls.filter(([url]) => String(url).includes("/crm-whatsapp-send"));

describe("primeira mensagem do cadastro feito de noite", () => {
  it("em silêncio: guarda para o fim dele, com o mesmo modelo, número e textos, e não envia agora", async () => {
    await cadastrar();
    expect(enviosDeTemplate()).toHaveLength(0);
    expect(gravacoes.crm_mensagens_agendadas).toEqual([expect.objectContaining({
      enviar_em: "2026-12-24T09:30:00.000Z", status: "agendado", tipo_mensagem: "template", template_name: "avi_t01_vend_txt_v1",
      wa_account_id: "conta-1", contexto_campanha: { origem: "cadastro" },
      template_components: [{ type: "body", parameters: [{ type: "text", text: expect.stringContaining("Pessoa") }] }],
    })]);
    expect(gravacoes.crm_lead_atividades.some((a) => a.titulo === "Primeira mensagem agendada para as 06:30: o cadastro foi feito de noite")).toBe(true);
  });
  it("a IA já fica ligada para o lead, e a hora da primeira mensagem é a do envio de verdade", async () => {
    await cadastrar();
    expect(gravacoes.cliente_ppg_leads_sdr[0]).toMatchObject({ iniciar_atendimento: true });
    expect(gravacoes["cliente_ppg_leads_sdr:update"]).toContainEqual({ template_inicial_em: "2026-12-24T09:30:00.000Z" });
  });
  it("leva a mídia do cabeçalho escolhida na ação", async () => {
    acao = { ...acao, header_media_url: "https://imagem.invalid/capa.jpg", header_media_format: "IMAGE" };
    await cadastrar();
    expect(gravacoes.crm_mensagens_agendadas[0].contexto_campanha).toEqual({
      origem: "cadastro", header_media_url: "https://imagem.invalid/capa.jpg", header_media_format: "IMAGE" });
  });
  it("de dia sai na hora, como sempre", async () => {
    silencio = null;
    await cadastrar();
    expect(enviosDeTemplate()).toHaveLength(1);
    expect(gravacoes.crm_mensagens_agendadas).toBeUndefined();
  });
  it("cadastro que não entrega o lead à IA (RH, evento) não espera", async () => {
    acao = { ...acao, ativar_ia: false };
    await cadastrar();
    expect(enviosDeTemplate()).toHaveLength(1);
  });
  it("a mesma mensagem já guardada para a pessoa não entra duas vezes", async () => {
    jaGuardada = true;
    await cadastrar();
    expect(gravacoes.crm_mensagens_agendadas).toBeUndefined();
    expect(enviosDeTemplate()).toHaveLength(0);
  });
  it("a fila recusou: envia na hora, para o cadastro não ficar sem mensagem", async () => {
    filaFalha = true;
    await cadastrar();
    expect(enviosDeTemplate()).toHaveLength(1);
  });
});
