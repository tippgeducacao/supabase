import { describe, expect, it, vi } from "vitest";
import { bloqueioJuridico, MOTIVO_JURIDICO } from "./juridico.ts";

function banco(resposta: { data: unknown; error: unknown } | Error) {
  const rpc = vi.fn(() => (resposta instanceof Error ? Promise.reject(resposta) : Promise.resolve(resposta)));
  return { rpc };
}

describe("bloqueioJuridico", () => {
  it("barra o envio automático para aluno Jurídico", async () => {
    const admin = banco({ data: true, error: null });
    const motivo = await bloqueioJuridico(admin, { enviadoPorId: null, tipo: "template", telefone: "+5534984227979" });
    expect(motivo).toBe(MOTIVO_JURIDICO);
    expect(admin.rpc).toHaveBeenCalledWith("crm_juridico_por_telefone", { p_telefone: "+5534984227979" });
  });

  it("deixa passar quem não é Jurídico", async () => {
    const admin = banco({ data: false, error: null });
    expect(await bloqueioJuridico(admin, { enviadoPorId: null, tipo: "text", telefone: "5511999990001" })).toBeNull();
  });

  it("fala de gente da equipe passa sem consultar", async () => {
    const admin = banco({ data: true, error: null });
    expect(await bloqueioJuridico(admin, { enviadoPorId: "perfil-da-adriane", tipo: "text", telefone: "5511999990001" })).toBeNull();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("reação passa sem consultar", async () => {
    const admin = banco({ data: true, error: null });
    expect(await bloqueioJuridico(admin, { enviadoPorId: null, tipo: "reaction", telefone: "5511999990001" })).toBeNull();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  it("erro na consulta não segura o envio", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await bloqueioJuridico(banco({ data: null, error: { message: "timeout" } }),
      { enviadoPorId: null, tipo: "text", telefone: "5511999990001" })).toBeNull();
    expect(await bloqueioJuridico(banco(new Error("rede")),
      { enviadoPorId: null, tipo: "text", telefone: "5511999990001" })).toBeNull();
    erro.mockRestore();
  });

  it("sem telefone não consulta", async () => {
    const admin = banco({ data: true, error: null });
    expect(await bloqueioJuridico(admin, { enviadoPorId: null, tipo: "text", telefone: "  " })).toBeNull();
    expect(admin.rpc).not.toHaveBeenCalled();
  });
});
