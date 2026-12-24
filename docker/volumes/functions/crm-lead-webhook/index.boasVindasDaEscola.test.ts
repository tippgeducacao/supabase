import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Cadastro repetido na Escola com a conversa aberta (24/12/2026, caso 0346): a boas-vindas não sai de novo, e o resto do
// cadastro acontece igual. Entrypoint REAL da edge com banco falso.
const cliente = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("https://esm.sh/@supabase/supabase-js@2.49.4", () => ({ createClient: () => cliente }));
let atender: (req: Request) => Promise<Response>;
let gravacoes: Record<string, Array<Record<string, any>>>;
let chave: boolean;
let boasVindasHa: number | null; // horas
let escreveuHa: number | null;
let leituraFalha: boolean;
let silencio: string | null;
let modelo: string;
const enviar = vi.fn();
const horasAtras = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => "valor-sintetico" }, serve: (h: typeof atender) => { atender = h; } });
  await import("./index.ts");
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  gravacoes = {};
  chave = true;
  boasVindasHa = 0.02;
  escreveuHa = null;
  leituraFalha = false;
  silencio = null;
  modelo = "escola_link_de_acesso_utility_v1";
  vi.spyOn(console, "error").mockImplementation(() => {});
  enviar.mockResolvedValue(new Response(JSON.stringify({ success: true })));
  vi.stubGlobal("fetch", enviar);
  cliente.rpc.mockImplementation(async (nome: string) => ({ data: nome === "crm_sdr_silencio_ate" ? silencio : null, error: null }));
  cliente.from.mockImplementation((tabela: string) => {
    let operacao = "select";
    let direcao: unknown;
    let desde = 0;
    const resultado = (unico = false) => {
      if (tabela === "crm_webhook_integrations") return { data: {
        id: "int-1", slug: "teste", nome: "Escola sintética", secret: "segredo-sintetico", ativa: true,
        field_mapping: { nome: "lead.nome", telefone: "lead.whatsapp" },
        config: { acoes: { itens: [{ id: "a1", tipo: "enviar_mensagem_whatsapp", params: { template_id: modelo, wa_account_id: "conta-1", variaveis: ["{webhook=nome}"] } }] } },
      }, error: null };
      if (tabela === "crm_agente_sdr_config") return { data: { escola_fluxo_continuo: chave, escola_fluxo_continuo_telefones: [] }, error: null };
      if (tabela === "crm_whatsapp_messages" && direcao) {
        if (leituraFalha) return { data: null, error: { message: "leitura fora" } };
        if (direcao === "outbound") return { data: boasVindasHa === null ? [] : [{ wa_message_id: "m1", template_name: modelo, created_at: horasAtras(boasVindasHa), wa_account_id: "conta-1" }], error: null };
        return { data: escreveuHa !== null && Date.parse(horasAtras(escreveuHa)) >= desde ? [{ id: "in1" }] : [], error: null };
      }
      if (tabela === "crm_saudacao_guard") return { data: [{ id: "g1" }], error: null };
      if (operacao === "insert") return { data: unico ? { id: `${tabela}-novo` } : [{ id: `${tabela}-novo` }], error: null };
      return { data: unico ? null : [], error: null };
    };
    const consulta: Record<string, any> = {};
    for (const m of ["select", "in", "gt", "lt", "lte", "order", "limit", "match", "or", "neq", "is", "ilike", "like", "not", "contains", "filter", "range"]) consulta[m] = () => consulta;
    consulta.eq = (coluna: string, valor: unknown) => { if (coluna === "direcao") direcao = valor; return consulta; };
    consulta.gte = (_c: string, valor: string) => { desde = Date.parse(valor); return consulta; };
    const grava = (nome: string, op: string) => (valor: Record<string, any>) => { operacao = op; (gravacoes[nome] ??= []).push(valor); return consulta; };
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
const boasVindasEnviadas = () => enviar.mock.calls.filter(([url]) => String(url).includes("/crm-whatsapp-send")).length;
const AVISO = "Nova inscrição na Escola com a conversa aberta: a boas-vindas não foi enviada de novo";
const naLinhaDoTempo = () => (gravacoes.crm_lead_atividades ?? []).some((a) => a.titulo === AVISO);

describe("cadastro repetido na Escola", () => {
  it("com a boas-vindas de um minuto atrás: nada sai, fica na linha do tempo, e a IA continua ligada para o lead", async () => {
    await cadastrar();
    expect(boasVindasEnviadas()).toBe(0);
    expect(naLinhaDoTempo()).toBe(true);
    expect(gravacoes.cliente_ppg_leads_sdr[0]).toMatchObject({ iniciar_atendimento: true, followup_ativado: true });
  });
  it("de madrugada também não entra na fila da manhã", async () => {
    silencio = "2026-12-25T09:30:00+00:00";
    await cadastrar();
    expect(gravacoes.crm_mensagens_agendadas).toBeUndefined();
    expect(boasVindasEnviadas()).toBe(0);
  });
  it("primeira inscrição, ou conversa parada há mais de um dia: a boas-vindas sai", async () => {
    for (const ha of [null, 30]) {
      enviar.mockClear();
      boasVindasHa = ha;
      await cadastrar();
      expect(boasVindasEnviadas(), String(ha)).toBe(1);
    }
    expect(naLinhaDoTempo()).toBe(false);
  });
  it("boas-vindas antiga, mas ele escreveu hoje: a conversa está aberta, e nada sai", async () => {
    boasVindasHa = 50;
    escreveuHa = 5;
    await cadastrar();
    expect(boasVindasEnviadas()).toBe(0);
  });
  it("a leitura falhou: a boas-vindas sai, para o cadastro não ficar sem mensagem", async () => {
    leituraFalha = true;
    await cadastrar();
    expect(boasVindasEnviadas()).toBe(1);
  });
  it("o modelo de uma pós e a chave desligada seguem como sempre", async () => {
    modelo = "avi_t01_vend_txt_v1";
    await cadastrar();
    expect(boasVindasEnviadas()).toBe(1);
    modelo = "escola_link_de_acesso_utility_v1";
    chave = false;
    await cadastrar();
    expect(boasVindasEnviadas()).toBe(2);
  });
});
