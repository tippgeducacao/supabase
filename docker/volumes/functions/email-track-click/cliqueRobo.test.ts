import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Clique de robô (24/12/2026): antivírus abre todos os links em menos de 1 s, ~30 s depois do envio.
 * A regra mora na RPC `email_registrar_clique` (atômica por envio); aqui travamos o contrato dela e da edge.
 */
const sql = () => readFileSync("supabase/migrations/20261224210000_email_cliques_robo.sql", "utf-8");
const edge = () => readFileSync("supabase/functions/email-track-click/index.ts", "utf-8");

describe("clique de robô", () => {
  it("robô = até 60 s do envio ou 3º clique do mesmo envio em menos de 2 s", () => {
    const s = sql();
    expect(s).toContain("v_agora - coalesce(v_e.enviado_em, v_e.criado_em) < interval '60 seconds' or v_recentes >= 2");
    expect(s).toContain("c.criado_em > v_agora - interval '2 seconds'");
  });

  it("guarda o robô (coluna), não apaga, e marca os anteriores da rajada", () => {
    const s = sql();
    expect(s).toContain("add column if not exists robo boolean not null default false");
    expect(s).toMatch(/update public\.email_cliques c set robo = true\s+where c\.email_enviado_id = p_envio/);
    expect(s).not.toMatch(/delete from public\.email_cliques/i);
  });

  it("contadores só com clique de gente e trava a linha do envio (rajada em paralelo)", () => {
    const s = sql();
    expect(s).toContain("for update;");
    expect(s).toContain("from public.email_cliques c where c.email_enviado_id = p_envio and not c.robo;");
    expect(s).toContain("clicado_count = v_n");
    // bounce/spam/falhou nunca viram "clicado"
    expect(s).toContain("when v_n > 0 and e.status::text in ('enviado', 'entregue', 'aberto') then 'clicado'");
  });

  it("score da nutrição ignora o clique marcado", () => {
    const s = sql();
    expect(s).toContain("where k.criado_em > v_desde and not k.robo;");
    expect(s).toContain("pg_get_functiondef('public.crm_lead_score_engajamento_atualizar()'::regprocedure)");
  });

  it("RPC fechada para fora e a edge só chama a RPC (sem escrita direta)", () => {
    expect(sql()).toMatch(/revoke execute on function public\.email_registrar_clique\(uuid, text, text, text\) from anon, public, authenticated;/);
    const e = edge();
    expect(e).toContain('rpc("email_registrar_clique"');
    expect(e).not.toContain('from("email_cliques").insert');
    expect(e.indexOf("Response.redirect(destino, 302)")).toBeLessThan(e.indexOf('rpc("email_registrar_clique"'));
  });
});
