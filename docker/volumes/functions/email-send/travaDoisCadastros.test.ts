import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** Mesmo e-mail em 2+ leads: vale a faixa do que interagiu por último (28/12/2026; antes, a mais baixa). */
const sql = () => readFileSync("supabase/migrations/20261224210900_crm_nutricao_trava_faixa_mais_baixa.sql", "utf-8");

describe("crm_nutricao_trava por e-mail", () => {
  it("troca a faixa mais baixa pelo lead que interagiu por último, com âncora conferida", () => {
    const s = readFileSync("supabase/migrations/20261228231000_trava_cadastro_que_interagiu_por_ultimo.sql", "utf-8");
    expect(s).toContain("g.ultimo_engajamento_em desc nulls last,");
    expect(s).toContain("raise exception 'âncora % não encontrada uma única vez'");
    expect(sql()).toContain("select array_agg(l.id) into v_leads from public.leads l");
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
