import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Páginas novas das aulas (aula./aulas.ppgvet.com.br/<data>) entram na apresentação da Escola (24/12/2026). */
const sql = () => readFileSync("supabase/migrations/20261224210600_escola_boasvindas_hosts_aula.sql", "utf-8");

describe("escola_boasvindas_candidatos aceita os hosts das aulas", () => {
  const regra = () => new RegExp(sql().match(/~\* '(.+?)'\)/)![1], "i");

  it("aula. e aulas.ppgvet.com.br entram; outros hosts não", () => {
    const r = regra();
    expect(r.test("https://aula.ppgvet.com.br/12-01-27")).toBe(true);
    expect(r.test("https://aulas.ppgvet.com.br/13-01-27")).toBe(true);
    expect(r.test("https://www.ppgvet.com.br/12-01-27")).toBe(false);
    expect(r.test("https://aulasppgvet.com.br/x")).toBe(false);
    expect(r.test("https://aulas.ppgvet.com.br.golpe.com/x")).toBe(false);
  });

  it("mantém a régua antiga, o livro-razão e a trava de acesso", () => {
    const s = sql();
    expect(s).toContain("ilike 'aula%'");
    expect(s).toContain("ilike 'gratuita%'");
    expect(s).toContain("where e.email_norm = lower(btrim(l.email))");
    expect(s).toMatch(/revoke execute on function public\.escola_boasvindas_candidatos\(timestamptz, int\) from anon, public, authenticated;/);
  });
});
