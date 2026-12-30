/**
 * Convite de agenda (.ics) da reunião marcada no chat do site: o "Agenda da Apple" do cartão.
 * Sem banco e sem dado pessoal no endereço: só a hora, o código do Meet e a marca, cada um em formato fechado.
 */
const RE_UTC = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
const RE_MEET = /^[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
/** A mesma do agendamento no sistema e do cartão (public/webchat-widget.js). */
const DURACAO_MS = 30 * 60_000;

const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");

export function icsDaReuniao(params: URLSearchParams, agora = Date.now()): string | null {
  const d = RE_UTC.exec(params.get("agenda") ?? "");
  const meet = params.get("meet") ?? "";
  if (!d || !RE_MEET.test(meet)) return null;
  const inicio = Date.UTC(+d[1], +d[2] - 1, +d[3], +d[4], +d[5], +d[6]);
  if (utc(inicio) !== d[0]) return null; // 31/02 e afins
  const titulo = `Conversa com o monitor da ${params.get("marca") === "ppg" ? "PPG" : "PPGVET"}`;
  const link = `https://meet.google.com/${meet}`;
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//PPGVET//Webchat//PT-BR",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${meet}-${d[0]}@ppgeducacao.site`,
    `DTSTAMP:${utc(agora)}`,
    `DTSTART:${d[0]}`,
    `DTEND:${utc(inicio + DURACAO_MS)}`,
    `SUMMARY:${titulo}`,
    `DESCRIPTION:${link}`,
    `LOCATION:${link}`,
    `URL:${link}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${titulo}`,
    "TRIGGER:-PT30M",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}
