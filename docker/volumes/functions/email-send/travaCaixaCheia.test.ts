import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Caixa cheia há menos de 30 dias, sem entrega depois, não recebe marketing (28/12/2026). */
const sql = readFileSync("supabase/migrations/20261228170000_crm_nutricao_trava_caixa_cheia.sql", "utf-8");
const corpo = sql.slice(sql.indexOf("$fn$"));

describe("caixa_cheia na crm_nutricao_trava", () => {
  it("olha 30 dias, pelo índice do endereço, e solta quando houve entrega depois", () => {
    expect(corpo).toContain("where lower(btrim(e.destinatario_email)) = lower(btrim(p_email))");
    expect(corpo).toContain("e.criado_em > now() - interval '30 days'");
    expect(corpo).toContain("(e.erro_msg ilike '%inbox was full%' or e.erro_msg ilike '%mailboxfull%')");
    expect(corpo).toContain("d.status in ('entregue', 'aberto', 'clicado') and d.criado_em > e.criado_em");
  });

  it("vem antes do 'sem lead' e dos limites; captação e SAC param aí", () => {
    const ordem = ["then 'caixa_cheia' end;", "p_contexto in ('webhook', 'automacao_sac') then return null;", "if v_lead is null then return null;", "v_motivo := 'limite_diario';"]
      .map((t) => corpo.indexOf(t));
    expect(ordem.every((p) => p > 0)).toBe(true);
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem);
  });

  it("respeita o modo do canal, o log aceita o motivo e a função segue fechada", () => {
    expect(corpo).toContain("return case when v_modo = 'ligado' then 'caixa_cheia' end;");
    expect(sql).toContain("'limite_diario'::text, 'caixa_cheia'::text]");
    expect(corpo).toMatch(/revoke execute on function private\.crm_nutricao_trava\(text, uuid, text, text, text, boolean\) from anon, authenticated, public;/);
  });
});
