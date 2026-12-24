import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Reserva única (e-mail, modelo, dia SP): 2 oportunidades do mesmo lead não mandam o mesmo toque 2 vezes (24/12/2026). */
const sql = () => readFileSync("supabase/migrations/20261224210400_email_reserva_modelo_dia.sql", "utf-8");

describe("email_reservar_modelo_dia", () => {
  it("chave única por e-mail normalizado, modelo e dia em São Paulo", () => {
    const s = sql();
    expect(s).toContain("primary key (email_norm, template_id, dia)");
    expect(s).toContain("v_email text := lower(btrim(p_email));");
    expect(s).toContain("v_dia date := (now() at time zone 'America/Sao_Paulo')::date;");
    expect(s).toContain("on conflict do nothing;");
  });

  it("a mesma chave de idempotência passa de novo; outra não", () => {
    expect(sql()).toContain("and r.dia = v_dia and r.idempotencia_key = p_chave);");
  });

  it("tabela com RLS e RPC fechada para fora", () => {
    const s = sql();
    expect(s).toContain("alter table public.email_reservas_modelo_dia enable row level security;");
    expect(s).toMatch(/revoke execute on function public\.email_reservar_modelo_dia\(text, uuid, text\) from anon, public, authenticated;/);
  });
});
