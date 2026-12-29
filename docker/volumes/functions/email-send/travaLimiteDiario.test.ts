import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/** 1 e-mail de marketing por pessoa por dia, fuso de São Paulo, na trava da nutrição (24/12/2026). */
// CRLF → LF: no checkout do Windows (core.autocrlf) o arquivo vem com \r\n e a quebra de linha do teste 2 não casava.
const sql = () =>
  readFileSync("supabase/migrations/20261224210800_crm_nutricao_trava_limite_diario.sql", "utf-8").replace(/\r\n/g, "\n");

describe("limite_diario na crm_nutricao_trava", () => {
  it("conta o marketing do dia em São Paulo para o e-mail", () => {
    const s = sql();
    expect(s).toContain("e.criado_em >= (date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo')");
    expect(s).toContain("where lower(btrim(e.destinatario_email)) = v_email");
    expect(s).toContain("v_motivo := 'limite_diario';");
  });

  it("marketing = campanha ou automático com modelo de marketing (transacional fora)", () => {
    expect(sql()).toContain("(e.contexto_tipo = 'campanha'\n                or (e.contexto_tipo in ('webhook', 'fluxo', 'automacao_crm', 'automacao_sac') and t.uso = 'marketing'))");
  });

  it("respeita o modo do canal (simulação só registra) e o log aceita o motivo", () => {
    const s = sql();
    expect(s).toContain("return case when v_modo = 'ligado' then v_motivo end;");
    expect(s).toContain("'recusa'::text, 'limite_diario'::text]");
  });

  it("função fechada para fora", () => {
    expect(sql()).toMatch(/revoke execute on function private\.crm_nutricao_trava\(text, uuid, text, text, text, boolean\) from anon, authenticated, public;/);
  });
});
