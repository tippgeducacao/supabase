import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emailEhMarketing } from "../email-send/renderizacaoWebhook.ts";

const edge = readFileSync("supabase/functions/escola-boasvindas-dispatch/index.ts", "utf8");

describe("apresentação da Escola é marketing (28/12/2026)", () => {
  it("sai pelo news. e por um contexto que passa por descadastro, supressão e rastreio", () => {
    const id = /const REMETENTE_ID = '([^']+)'/.exec(edge)?.[1];
    const sql = readFileSync("supabase/migrations/20261228142500_remetente_escola_news_e_gmail_pessoal.sql", "utf8");
    expect(sql).toContain(`'${id}', 'Escola de Especialização | PPGVET', 'escola@news.ppgvet.com.br'`);
    const contexto = /contexto_tipo: '([^']+)'/.exec(edge)?.[1];
    expect(emailEhMarketing(contexto, "marketing")).toBe(true);
  });

  it("resposta 200 sem envio não vira 'enviado'", () => {
    expect(edge).toMatch(/corpo\?\.suprimido \|\| corpo\?\.duplicado/);
    expect(edge).toContain("corpo?.log_id");
  });
});
