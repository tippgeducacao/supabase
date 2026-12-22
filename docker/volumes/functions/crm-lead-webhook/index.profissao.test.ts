import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { profissaoDepoisDoCadastro } from "./profissaoDoCadastro.ts";

// Trava de 22/12/2026 (decisão do Gustavo): vale a profissão do cadastro mais recente, em todo formulário. O cadastro
// novo só preenchia a profissão vazia, e quem se formou depois do primeiro cadastro seguia como estudante.
describe("profissão depois do cadastro novo", () => {
  it.each([
    ["Na faculdade - 1º e 2º Período", "Médico Veterinário", "Médico Veterinário"],
    ["Médico Veterinário (a)", "Engenheiro de Alimentos", "Engenheiro de Alimentos"],
    [null, "Biólogo", "Biólogo"],
    ["", " Zootecnista ", "Zootecnista"],
    ["Biólogo", "Não possuo formação", "Não possuo formação"],
  ])("%s + %s = %s", (guardada, recebida, esperada) => {
    expect(profissaoDepoisDoCadastro(guardada, recebida)).toBe(esperada);
  });
  it.each([
    ["Biólogo", null], ["Biólogo", "  "], ["Biólogo", "biologo"], ["Biólogo", "Não informado"], ["Biólogo", "Outro"], [null, null],
  ])("%s + %s: nada muda", (guardada, recebida) => {
    expect(profissaoDepoisDoCadastro(guardada, recebida)).toBeNull();
  });
});

const cliente = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("https://esm.sh/@supabase/supabase-js@2.49.4", () => ({ createClient: () => cliente }));
let atender: (req: Request) => Promise<Response>;
let gravacoes: Record<string, Array<Record<string, unknown>>>;
let contato: Record<string, unknown>;
let mapeamento: Record<string, unknown>;
let config: Record<string, unknown>;

beforeAll(async () => {
  vi.stubGlobal("Deno", { env: { get: () => "valor-sintetico" }, serve: (h: typeof atender) => { atender = h; } });
  await import("./index.ts");
});
beforeEach(() => {
  vi.clearAllMocks();
  gravacoes = {};
  contato = { id: "contato-sintetico", nome: "Lead Sintético", email: "sintetico@example.invalid", profissao: "Na faculdade - 1º e 2º Período" };
  mapeamento = { nome: "lead.nome", email: "lead.email" };
  config = { semearAgente: false, criacaoAutomatica: { habilitada: true, campos: [{ campo: "campo:eu_sou", valor: "{webhook=profissao}" }] } };
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Teste não permite rede externa"); }));
  cliente.rpc.mockImplementation(async () => ({ data: null, error: null }));
  cliente.from.mockImplementation((tabela: string) => {
    let operacao = "select";
    const resultado = (unico = false) => {
      if (tabela === "crm_webhook_integrations") return { data: { id: "i", slug: "teste", nome: "Formulário sintético", secret: "segredo-sintetico", ativa: true, field_mapping: mapeamento, config }, error: null };
      if (tabela === "leads" && operacao === "select") return { data: unico ? contato : [contato], error: null };
      if (tabela === "crm_campos") return { data: [{ id: "campo-eu-sou", alias: "eu_sou", lead_coluna: "profissao", tipo: "texto" }], error: null };
      if (operacao === "insert") return { data: { id: `${tabela}-novo` }, error: null };
      return { data: unico ? null : [], error: null };
    };
    const consulta: Record<string, unknown> = {
      insert: (v: Record<string, unknown>) => { operacao = "insert"; (gravacoes[tabela] ??= []).push(v); return consulta; },
      upsert: (v: Record<string, unknown>) => { operacao = "insert"; (gravacoes[tabela] ??= []).push(v); return consulta; },
      update: (v: Record<string, unknown>) => { operacao = "update"; (gravacoes[`${tabela}:update`] ??= []).push(v); return consulta; },
      single: async () => resultado(true), maybeSingle: async () => resultado(true),
      then: (r: (v: unknown) => unknown) => Promise.resolve(resultado()).then(r),
    };
    for (const m of ["select", "gt", "gte", "lt", "order", "limit", "match", "or", "neq", "is", "ilike", "not", "eq", "in"]) consulta[m] = () => consulta;
    return consulta;
  });
});
afterAll(() => vi.unstubAllGlobals());

async function cadastrar(profissao: string) {
  const r = await atender(new Request("https://edge.invalid/crm-lead-webhook?int=teste", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Webhook-Secret": "segredo-sintetico" },
    body: JSON.stringify({ nome: "Lead Sintético", email: "sintetico@example.invalid", profissao }),
  }));
  expect(r.status).toBe(200);
  return (gravacoes["leads:update"] ?? []).filter((u) => "profissao" in u).map((u) => u.profissao);
}

describe("cadastro novo de contato que já existia", () => {
  it("grava a profissão nova e deixa o antes e o depois no histórico do contato", async () => {
    expect(await cadastrar("Médico Veterinário")).toEqual(["Médico Veterinário"]);
    expect(JSON.stringify(gravacoes)).toContain("Na faculdade - 1º e 2º Período → Médico Veterinário");
  });
  it("o texto cru do formulário da Meta é comparado já padronizado pelo banco", async () => {
    const padrao: Record<string, string> = { "médico_veterinário_(a)": "Médico Veterinário (a)", "outra_formação": "Não informado" };
    cliente.rpc.mockImplementation(async (nome: string, a: { p_texto?: string }) => ({ data: nome === "crm_formacao_canonizar" ? padrao[a.p_texto ?? ""] ?? null : null, error: null }));
    expect(await cadastrar("médico_veterinário_(a)")).toEqual(["Médico Veterinário (a)"]);
    contato.profissao = "Médico Veterinário (a)";
    gravacoes = {};
    expect(await cadastrar("médico_veterinário_(a)")).toEqual([]);
    expect(await cadastrar("outra_formação")).toEqual([]);
    expect(JSON.stringify(gravacoes)).not.toContain("Profissão atualizada");
  });
  it("a mesma profissão, ou uma resposta que não diz nenhuma, não regrava", async () => {
    contato.profissao = "Biólogo";
    expect(await cadastrar("Biólogo")).toEqual([]);
    expect(await cadastrar("Outro")).toEqual([]);
  });
});
