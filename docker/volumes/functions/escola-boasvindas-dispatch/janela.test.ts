import { describe, expect, it } from "vitest";
import { desdeDoPedido } from "./janela.ts";

const AGORA = new Date("2026-12-24T15:00:00.000Z");

describe("desdeDoPedido (reenvio da Escola, 24/12/2026)", () => {
  it("sem parâmetro (cron): últimos 3 dias", () => {
    expect(desdeDoPedido(null, AGORA)).toBe("2026-12-21T15:00:00.000Z");
  });
  it("?desde=2026-12-01 abre desde a meia-noite de São Paulo", () => {
    expect(desdeDoPedido("2026-12-01", AGORA)).toBe("2026-12-01T03:00:00.000Z");
  });
  it("lixo ou data futura: volta ao padrão; mais de 60 dias: corta em 60", () => {
    expect(desdeDoPedido("ontem", AGORA)).toBe("2026-12-21T15:00:00.000Z");
    expect(desdeDoPedido("2027-01-10", AGORA)).toBe("2026-12-21T15:00:00.000Z");
    expect(desdeDoPedido("2026-01-01", AGORA)).toBe("2026-10-25T15:00:00.000Z");
  });
});
