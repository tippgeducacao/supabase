import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmarNoWhatsapp, parametrosDaConfirmacao } from "./confirmacaoWhatsapp";

const link = "https://meet.google.com/abc-defg-hij";
afterEach(() => vi.unstubAllGlobals());

describe("confirmação da reunião no WhatsApp", () => {
  it("nome, dia, hora e link, na ordem do modelo e numa linha só", () => {
    expect(parametrosDaConfirmacao("Ana Souza", { data: "quarta-feira, 06/01/2027 às 10:30", link }))
      .toEqual(["Ana", "quarta-feira, 06/01", "10:30", link]);
    expect(parametrosDaConfirmacao("", { data: "06/01/2027 às 9h", link: "" }))
      .toEqual(["tudo bem", "06/01", "09:00", "enviaremos por aqui antes da reunião"]);
  });

  it("sem data legível não manda nada", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const base = { url: "https://x.invalid", chave: "k", conta: "c", telefone: "46999990000", nome: "Ana" };
    await confirmarNoWhatsapp({ ...base, confirmacao: { data: "amanhã", link } });
    await confirmarNoWhatsapp({ ...base, confirmacao: undefined });
    expect(f).not.toHaveBeenCalled();
  });

  it("falha no envio não derruba a conversa", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("rede")));
    await expect(confirmarNoWhatsapp({
      url: "https://x.invalid", chave: "k", conta: "c", telefone: "46999990000", nome: "Ana",
      confirmacao: { data: "quarta-feira, 06/01/2027 às 10:30", link },
    })).resolves.toBeUndefined();
  });
});
