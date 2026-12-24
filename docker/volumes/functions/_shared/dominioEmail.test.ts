import { describe, expect, it, vi } from "vitest";
import { consultarMx, dominioDoEmail, situacaoMxDoEmail, sugestaoDeEmail } from "./dominioEmail.ts";

describe("consultarMx", () => {
  it("MX válido = tem; NotFound ou MX nulo (RFC 7505) = sem; outro erro = desconhecido", async () => {
    expect(await consultarMx("x.com", async () => [{ exchange: "mx.x.com" }])).toBe("tem_mx");
    expect(await consultarMx("x.com", async () => [{ exchange: "." }])).toBe("sem_mx");
    expect(await consultarMx("x.com", async () => { throw Object.assign(new Error(), { name: "NotFound" }); })).toBe("sem_mx");
    expect(await consultarMx("x.com", async () => { throw new TypeError("resolveDns indisponível"); })).toBe("desconhecido");
  });
});

describe("situacaoMxDoEmail (cache de 7 dias)", () => {
  const banco = (linha: unknown) => {
    const upsert = vi.fn(async () => ({ error: null }));
    const q = { select: () => q, eq: () => q, gte: () => q, maybeSingle: async () => ({ data: linha }), upsert };
    return { cliente: { from: () => q }, upsert };
  };

  it("cache fresco responde sem DNS", async () => {
    const { cliente } = banco({ tem_mx: false });
    const resolver = vi.fn();
    expect(await situacaoMxDoEmail(cliente, "a@dominio-ruim.com", resolver)).toBe("sem_mx");
    expect(resolver).not.toHaveBeenCalled();
  });

  it("provedor grande nem consulta", async () => {
    const { cliente } = banco(null);
    const resolver = vi.fn();
    expect(await situacaoMxDoEmail(cliente, "a@gmail.com", resolver)).toBe("tem_mx");
    expect(resolver).not.toHaveBeenCalled();
  });

  it("sem cache: consulta e grava", async () => {
    const { cliente, upsert } = banco(null);
    expect(await situacaoMxDoEmail(cliente, "a@novo.com.br", async () => [{ exchange: "mx" }])).toBe("tem_mx");
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ dominio: "novo.com.br", tem_mx: true }), { onConflict: "dominio" });
  });
});

describe("sugestaoDeEmail (só sugere, não troca)", () => {
  it("erros comuns viram sugestão; domínio certo ou desconhecido não", () => {
    expect(sugestaoDeEmail("Maria@GMAIL.COM.BR")).toBe("maria@gmail.com");
    expect(sugestaoDeEmail("joao@gnail.com")).toBe("joao@gmail.com");
    expect(sugestaoDeEmail("ana@hotmial.com")).toBe("ana@hotmail.com");
    expect(sugestaoDeEmail("ana@outllok.com")).toBe("ana@outlook.com");
    expect(sugestaoDeEmail("ana@gmail.com")).toBeNull();
    expect(sugestaoDeEmail("ana@empresa.com.br")).toBeNull();
    expect(sugestaoDeEmail(null)).toBeNull();
  });
  it("dominioDoEmail", () => {
    expect(dominioDoEmail(" A@B.Com ")).toBe("b.com");
    expect(dominioDoEmail("sem-arroba")).toBeNull();
  });
});

describe("migration do cache de MX", () => {
  it("tabela com RLS, sem acesso de fora", async () => {
    const { readFileSync } = await import("node:fs");
    const s = readFileSync("supabase/migrations/20261224210700_email_dominios_mx.sql", "utf-8");
    expect(s).toContain("alter table public.email_dominios_mx enable row level security;");
    expect(s).toContain("revoke all on table public.email_dominios_mx from anon, authenticated, public;");
  });
});
