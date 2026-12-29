import { describe, expect, it, vi } from "vitest";
import { grupoContaComoLead } from "./entradaDoLead";

const banco = (data: unknown, error: unknown = null) => ({ from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) })) });

describe("a chegada conta como cadastro do lead?", () => {
  it("quem diz é o grupo da integração", async () => {
    expect(await grupoContaComoLead(banco({ conta_como_lead: true }), "g")).toBe(true);
    expect(await grupoContaComoLead(banco({ conta_como_lead: false }), "g")).toBe(false);
  });
  it("sem grupo não consulta, e falha do banco não derruba a captação", async () => {
    const b = banco({ conta_como_lead: true });
    expect(await grupoContaComoLead(b, null)).toBe(false);
    expect(b.from).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    expect(await grupoContaComoLead(banco(null, { message: "fora" }), "g")).toBe(false);
  });
});
