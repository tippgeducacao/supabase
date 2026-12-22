import { afterEach, describe, expect, it, vi } from "vitest";
import { gerarResumosPendentes, motivoErroAnthropic } from "./biosSiteGerar.ts";

const BIO_LONGA = `Médica Veterinária formada pela UFPR, Mestre e Doutora em Ciência Animal. ${"Atua em sanidade de aves há 16 anos. ".repeat(8)}`;

// Cliente falso: chave ativa, N pendentes e o que foi gravado em cada tabela.
function adminFalso(pendentes: number) {
  const gravado: Record<string, unknown[]> = {};
  const fila = Array.from({ length: pendentes }, (_, i) => ({ professor_id: `p${i}`, nome: `Prof ${i}`, bio: BIO_LONGA, fonte_hash: `h${i}` }));
  const consulta = { select: () => consulta, eq: () => consulta, order: () => consulta, limit: () => consulta, maybeSingle: async () => ({ data: { api_key: "sk-ant-teste" } }) };
  return {
    gravado,
    from: (t: string) => ({
      ...consulta,
      upsert: async (l: unknown) => { (gravado[t] ??= []).push(l); return { error: null }; },
      insert: async (l: unknown) => { (gravado[t] ??= []).push(l); return { error: null }; },
    }),
    rpc: async () => ({ data: fila, error: null }),
  };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("motivoErroAnthropic", () => {
  it("guarda o status e a mensagem da API, cortada e sem chave", async () => {
    const r = new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: `Your credit balance is too low (sk-ant-abc_123). ${"x".repeat(300)}` } }), { status: 400 });
    const m = await motivoErroAnthropic(r);
    expect(m.startsWith("anthropic 400: Your credit balance is too low ([chave]).")).toBe(true);
    expect(m).not.toContain("sk-ant");
    expect(m.length).toBeLessThanOrEqual("anthropic 400: ".length + 200);
  });

  it("corpo sem JSON fica só com o status", async () => {
    expect(await motivoErroAnthropic(new Response("<html>bad gateway</html>", { status: 502 }))).toBe("anthropic 502");
  });
});

describe("gerarResumosPendentes", () => {
  it("API recusando: grava a mensagem nos motivos e avisa que o lote inteiro falhou", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "credit balance is too low" } }), { status: 400 })));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const admin = adminFalso(2);
    const r = await gerarResumosPendentes(admin);
    expect(r).toMatchObject({ ok: true, feitos: 0, falhas: 2, motivos: { "anthropic 400: credit balance is too low": 6 } });
    const log = admin.gravado.mkt_bios_site_tentativas as { ok: boolean; motivos: string[] }[];
    expect(log).toHaveLength(2);
    expect(log[0]).toMatchObject({ ok: false, motivos: Array(3).fill("anthropic 400: credit balance is too low") });
    expect(erro.mock.calls.some((c) => String(c[0]).includes("LOTE INTEIRO FALHOU"))).toBe(true);
  });

  it("resposta boa grava o resumo e não avisa", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: "Médica Veterinária, Doutora em Ciência Animal pela UFPR, com 16 anos em sanidade de aves." }] }))));
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
    const admin = adminFalso(1);
    expect(await gerarResumosPendentes(admin)).toMatchObject({ ok: true, feitos: 1, falhas: 0 });
    expect(admin.gravado.mkt_professores_bio_site).toHaveLength(1);
    expect(erro).not.toHaveBeenCalled();
  });

  it("prazo curto: não chama o modelo e deixa os pendentes para o próximo lote", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await gerarResumosPendentes(adminFalso(3), { prazoMs: 1000 })).toMatchObject({ ok: true, feitos: 0, falhas: 0, restam: true });
    expect(f).not.toHaveBeenCalled();
  });
});
