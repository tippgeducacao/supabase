import { describe, expect, it } from "vitest";
import { icsDaReuniao } from "./agendaIcs";

const ics = (q: string) => icsDaReuniao(new URLSearchParams(q), Date.UTC(2026, 11, 30));

describe("convite de agenda da reunião do chat", () => {
  it("30 minutos, com o link do Meet e a marca", () => {
    const s = ics("agenda=20270105T133000Z&meet=abc-defg-hij&marca=ppg");
    expect(s).toContain("DTSTART:20270105T133000Z\r\nDTEND:20270105T140000Z");
    expect(s).toContain("URL:https://meet.google.com/abc-defg-hij");
    expect(s).toContain("SUMMARY:Conversa com o monitor da PPG\r\n");
  });

  it.each([
    "agenda=20270231T133000Z&meet=abc-defg-hij",
    "agenda=20270105T133000Z&meet=outro.site/x",
    "agenda=20270105T133000Z",
    "",
  ])("recusa %s", (q) => expect(ics(q)).toBeNull());
});
