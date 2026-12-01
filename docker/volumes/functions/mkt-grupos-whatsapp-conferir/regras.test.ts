import { describe, expect, it } from "vitest";
import { lerInviteInfo } from "./regras";

describe("lerInviteInfo", () => {
  it("lê nome e ParticipantCount", () => {
    expect(lerInviteInfo(200, { group: { JID: "1@g.us", Name: " Grupo SA ", Participants: [{}], ParticipantCount: 512 } }))
      .toEqual({ situacao: "ok", nome: "Grupo SA", participantes: 512 });
  });

  it("sem ParticipantCount, conta a lista", () => {
    expect(lerInviteInfo(200, { group: { JID: "1@g.us", Name: "G", Participants: [{}, {}, {}] } }))
      .toEqual({ situacao: "ok", nome: "G", participantes: 3 });
  });

  it("convite revogado vira quebrado", () => {
    expect(lerInviteInfo(500, { error: "error getting group info: invite link has been revoked" }).situacao).toBe("quebrado");
  });

  it("limite de uso, linha fora e resposta vazia não marcam quebrado", () => {
    expect(lerInviteInfo(429, { error: "rate-overlimit" }).situacao).toBe("falhou");
    expect(lerInviteInfo(500, { error: "error getting group info: websocket not connected" }).situacao).toBe("falhou");
    expect(lerInviteInfo(401, {}).situacao).toBe("falhou");
    expect(lerInviteInfo(200, {}).situacao).toBe("falhou");
  });
});
