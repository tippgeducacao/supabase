import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Mesmo e-mail em 2+ leads: a trava usa a faixa mais baixa entre eles (24/12/2026). */
const sql = () => readFileSync("supabase/migrations/20261224210900_crm_nutricao_trava_faixa_mais_baixa.sql", "utf-8");

describe("crm_nutricao_trava por e-mail", () => {
  it("escolhe o lead de faixa mais baixa (parado < frio < morno < quente), não o mais novo", () => {
    const s = sql();
    expect(s).toContain("case coalesce(g.faixa_engajamento, 'quente') when 'parado' then 0 when 'frio' then 1 when 'morno' then 2 else 3 end");
    expect(s).toMatch(/order by g\.recebe_nutricao desc,\s+case coalesce/);
    expect(s).toContain("select array_agg(l.id) into v_leads from public.leads l");
  });

  it("voltou por qualquer lead do e-mail continua quente", () => {
    const s = sql();
    expect(s).toContain("where m.lead_id = any(v_leads) and m.direcao = 'inbound'");
    expect(s).toContain("where le.lead_id = any(v_leads) and le.created_at > v_g.score_atualizado_em");
  });

  it("mantém o limite diário e a trava de acesso", () => {
    const s = sql();
    expect(s).toContain("v_motivo := 'limite_diario';");
    expect(s).toMatch(/revoke execute on function private\.crm_nutricao_trava\(text, uuid, text, text, text, boolean\) from anon, authenticated, public;/);
  });
});
