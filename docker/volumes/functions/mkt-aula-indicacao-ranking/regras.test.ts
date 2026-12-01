import { describe, expect, it } from "vitest";
import { cruzarComCrm, type CardCrm, type LeadCrm } from "./regras";

const lead = (o: Partial<LeadCrm>): LeadCrm => ({
  id: "l1", email: "ana@x.com", whatsapp: "5511999990000", profissao: "Veterinária", cargo: null,
  empresa_id: null, mesclado_para: null, arquivado: false, created_at: "2026-11-01T00:00:00Z", ...o,
});
const card = (o: Partial<CardCrm>): CardCrm => ({
  id: "c1", lead_id: "l1", empresa_id: null, status: "aberta", criada_em: "2026-11-01T00:00:00Z",
  etapa: "Novo", vendedor: "Bia", ...o,
});

describe("cruzarComCrm", () => {
  it("acha pelo e-mail sem diferenciar maiúsculas e pega o card mais novo do lead", () => {
    const r = cruzarComCrm(
      ["ana@x.com"],
      [lead({ email: "Ana@X.com" })],
      [card({}), card({ id: "c2", criada_em: "2026-11-20T00:00:00Z", etapa: "Em contato" })],
      new Map(),
    );
    expect(r["ana@x.com"]).toMatchObject({ leadId: "l1", etapa: "Em contato", vendedor: "Bia" });
  });

  it("prefere o lead não mesclado e, sem card do lead, usa o card da empresa", () => {
    const r = cruzarComCrm(
      ["ana@x.com"],
      [lead({ id: "velho", mesclado_para: "l2", created_at: "2026-11-30T00:00:00Z" }), lead({ id: "l2", empresa_id: "e1", cargo: "RH" })],
      [card({ id: "c9", lead_id: null, empresa_id: "e1", etapa: "Leads NR 01" })],
      new Map([["e1", "Fazenda Boa"]]),
    );
    expect(r["ana@x.com"]).toMatchObject({ leadId: "l2", empresa: "Fazenda Boa", profissao: "RH", etapa: "Leads NR 01" });
  });

  it("quem não está no CRM fica de fora", () => {
    expect(cruzarComCrm(["fake@x.com"], [lead({})], [], new Map())).toEqual({});
  });
});
