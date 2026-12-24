import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Bounce/spam depois de um descadastro não pode se perder no `on conflict (email) do nothing` (24/12/2026). */
const sql = () => readFileSync("supabase/migrations/20261224210300_email_supressao_descadastro_so_marketing.sql", "utf-8");

describe("gatilho que promove descadastro para bounce/spam", () => {
  it("roda antes do insert e só promove a partir de descadastro", () => {
    const s = sql();
    expect(s).toContain("before insert on public.email_supressoes");
    expect(s).toContain("if new.motivo in ('bounce', 'spam') then");
    expect(s).toContain("where s.email = lower(trim(new.email)) and s.motivo = 'descadastro';");
    expect(s).toContain("return new;");
  });

  it("função do gatilho fechada para fora", () => {
    expect(sql()).toMatch(/revoke execute on function public\.email_supressoes_promove_descadastro\(\) from anon, public, authenticated;/);
  });
});
