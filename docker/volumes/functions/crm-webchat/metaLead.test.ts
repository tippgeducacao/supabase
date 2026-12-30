import { afterEach, describe, expect, it, vi } from "vitest";
import { enviarLeadDoChat, montarLead } from "./metaLead";

const AGORA = Date.UTC(2026, 11, 30);
const base = {
  nome: "Ana Souza", telefone: "(46) 99999-0000", curso: "Sanidade Avícola",
  url: "https://site.ppgvet.com.br/pos-sa?utm_source=meta&fbclid=NOVO", ip: "1.2.3.4", userAgent: "Safari",
  meta: { event_id: "00000000-0000-4000-8000-000000000001", fbp: "fb.1.1700000000000.123", fbc: "" },
};
afterEach(() => vi.unstubAllGlobals());

describe("Lead do chat na Meta", () => {
  it("dado pessoal só em hash, com o id do navegador e o clique da URL", async () => {
    const e = await montarLead(base, AGORA);
    const s = JSON.stringify(e);
    expect(s).not.toMatch(/Ana|Souza|99999/i);
    expect(e).toMatchObject({
      event_name: "Lead", event_id: base.meta.event_id, event_source_url: "https://site.ppgvet.com.br/pos-sa",
      user_data: { fbp: base.meta.fbp, fbc: `fb.1.${AGORA}.NOVO` },
      custom_data: { content_name: "Sanidade Avícola" },
    });
  });

  it("cookie do mesmo clique fica; vencido sai", async () => {
    const cookie = `fb.1.${AGORA - 1000}.NOVO`;
    const fbc = async (meta: object, url = base.url) =>
      ((await montarLead({ ...base, url, meta: { ...base.meta, ...meta } }, AGORA))!.user_data as { fbc?: string }).fbc;
    expect(await fbc({ fbc: cookie })).toBe(cookie);
    expect(await fbc({ fbc: "fb.1.1000.VELHO" }, "https://site.ppgvet.com.br/")).toBeUndefined();
  });

  it("sem o id do widget, sem navegador ou sem endereço, não há evento", async () => {
    expect(await montarLead({ ...base, meta: undefined })).toBeNull();
    expect(await montarLead({ ...base, userAgent: "" })).toBeNull();
    expect(await montarLead({ ...base, url: null })).toBeNull();
  });

  it("Meta fora do ar não derruba a conversa", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("rede")));
    await expect(enviarLeadDoChat(base, async () => "t")).resolves.toBeUndefined();
  });
});
