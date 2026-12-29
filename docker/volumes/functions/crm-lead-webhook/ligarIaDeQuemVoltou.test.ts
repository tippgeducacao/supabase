import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ligarIaDeQuemVoltou } from "./ligarIaDeQuemVoltou.ts";

// Trava de 29/12/2026: o cadastro novo de quem já estava na base ligava a IA e deixava o follow-up desligado.
function banco(resposta: { data?: unknown; error?: { message: string } | null }) {
  const gravou: unknown[] = [];
  const eq = vi.fn(async () => ({ error: null }));
  return {
    gravou, eq,
    rpc: vi.fn(async () => ({ data: resposta.data ?? null, error: resposta.error ?? null })),
    from: () => ({ update: (v: unknown) => { gravou.push(v); return { eq }; } }),
  };
}

describe("cadastro novo de quem já estava na base da IA", () => {
  it("pede ao banco para ligar a IA com o follow-up, e diz quando ele voltou", async () => {
    const b = banco({ data: { ligou: true, motivo: null } });
    expect(await ligarIaDeQuemVoltou(b, 7)).toBe(true);
    expect(b.rpc).toHaveBeenCalledWith("crm_sdr_ligar_ia", { p_id: 7, p_ligar_followup: true });
    expect(b.gravou).toEqual([]);
  });
  it("com impedimento, não anuncia follow-up", async () => {
    expect(await ligarIaDeQuemVoltou(banco({ data: { ligou: false, motivo: "ia_pausada" } }), 7)).toBe(false);
  });
  it("banco recusou: a IA é ligada mesmo assim", async () => {
    const b = banco({ error: { message: "fora do ar" } });
    expect(await ligarIaDeQuemVoltou(b, 7)).toBe(false);
    expect(b.gravou).toEqual([{ iniciar_atendimento: true }]);
    expect(b.eq).toHaveBeenCalledWith("id", 7);
  });
  it("o webhook usa esta porta, e não liga a IA de quem voltou por conta própria", () => {
    const webhook = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(webhook).toContain("ligarIaDeQuemVoltou(admin, ls.id)");
    expect(webhook).not.toContain("patch.iniciar_atendimento");
  });
  it("a regra do banco segura pausa, não me notifique, recontato, reunião e retorno", () => {
    const sql = readFileSync(new URL("../../migrations/20261230190000_sdr_followup_na_reinscricao.sql", import.meta.url), "utf8");
    for (const motivo of ["ia_pausada", "nao_me_notifique", "recontato", "reuniao_marcada", "retorno_agendado"]) expect(sql).toContain(`then '${motivo}'`);
    expect(sql).toMatch(/revoke execute on function public\.crm_sdr_ligar_ia\(bigint, boolean\) from anon, public/);
  });
});
