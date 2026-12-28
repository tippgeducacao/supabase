import { describe, expect, it } from "vitest";
import { corpoDoEvento, escolherTranscricao, fimDoBloco, idDoEvento, normalizarNome, textoDaBusca, type EventoPendente } from "./regras";

const base: EventoPendente = {
  id: "8f1c2d3e-0000-4000-8000-00000000abcd",
  convite_id: "c",
  dia: 1,
  ativo: true,
  data: "2027-02-01",
  hora: "14:30",
  duracao_min: 180,
  titulo: "Gravação EAD · Ana · Módulo 01 [GVABC123]",
  descricao: "x",
  codigo: "GVABC123",
  ref: "0123456789abcdef",
  evento_id: null,
  formato: "remoto",
};

describe("ped-gravacao-google: regras", () => {
  it("id do evento é base32hex e estável", () => {
    const id = idDoEvento(base.id);
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(id).toBe(idDoEvento(base.id));
  });

  it("fim do bloco soma a duração e não passa da meia-noite", () => {
    expect(fimDoBloco("14:30", 180)).toBe("17:30");
    expect(fimDoBloco("22:00", 480)).toBe("23:59");
    expect(fimDoBloco("09:00", 0)).toBe("10:00");
  });

  it("remoto com horário ganha sala do Meet; sem convidados", () => {
    const c = corpoDoEvento(base, true) as any;
    expect(c.conferenceData.createRequest.conferenceSolutionKey.type).toBe("hangoutsMeet");
    expect(c.attendees).toBeUndefined();
    expect(c.start).toEqual({ dateTime: "2027-02-01T14:30:00", timeZone: "America/Sao_Paulo" });
    expect(c.end.dateTime).toBe("2027-02-01T17:30:00");
  });

  it("presencial não ganha Meet; sem horário vira dia inteiro", () => {
    const c = corpoDoEvento({ ...base, formato: "presencial", hora: null }, true) as any;
    expect(c.conferenceData).toBeUndefined();
    expect(c.start).toEqual({ date: "2027-02-01" });
    expect(c.end).toEqual({ date: "2027-02-02" });
  });

  it("escolhe a transcrição antes das anotações do Gemini", () => {
    const r = escolherTranscricao(
      [
        { id: "1", name: "Gravação EAD [GVABC123] - Anotações do Gemini", createdTime: "2027-02-01T18:00:00Z" },
        { id: "2", name: "Gravação EAD [GVABC123] - 2027/02/01 14:30 GMT-03:00 - Transcrição", createdTime: "2027-02-01T18:01:00Z" },
        { id: "3", name: "outra coisa", createdTime: "2027-02-01T10:00:00Z" },
      ],
      "GVABC123",
    );
    expect(r?.id).toBe("2");
    expect(escolherTranscricao([{ id: "3", name: "outra coisa" }], "GVABC123")).toBeNull();
  });

  it("nome de pasta comparável e busca escapada", () => {
    expect(normalizarNome("  Medicina   Felina ")).toBe("medicina felina");
    expect(normalizarNome("Gestão")).toBe("gestao");
    expect(textoDaBusca("D'Ávila")).toBe("D\\'Ávila");
  });
});
