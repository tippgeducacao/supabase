// Regras puras da ped-gravacao-google (sem import por URL: carregam no vitest).

export interface EventoPendente {
  id: string;
  convite_id: string;
  dia: number;
  ativo: boolean;
  data: string | null; // AAAA-MM-DD
  hora: string | null; // HH:MI
  duracao_min: number | null;
  titulo: string;
  descricao: string;
  codigo: string;
  ref: string;
  evento_id: string | null;
  formato: "presencial" | "remoto" | null;
}

/** Id do evento no Google: base32hex (a–v, 0–9), 5 a 1024 letras. O uuid da linha da agenda
 *  (hex) cabe; o "gv" na frente (g e v estão no alfabeto) marca de onde veio. Criar com id fixo
 *  faz a 2ª tentativa dar 409 em vez de criar um evento repetido. */
export function idDoEvento(agendaId: string): string {
  return "gv" + agendaId.replace(/-/g, "").toLowerCase();
}

function somarDias(data: string, n: number): string {
  const d = new Date(`${data}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Fim do bloco no horário de Brasília. Passou da meia-noite: corta às 23:59 do mesmo dia. */
export function fimDoBloco(hora: string, duracaoMin: number): string {
  const [h, m] = hora.split(":").map((x) => Number(x));
  const total = Math.min(h * 60 + m + Math.max(30, duracaoMin || 60), 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Corpo do evento. Sem convidados: o convite do Google deixaria o professor propor outro
 *  horário, e a data é travada. Remoto ganha sala do Meet (só na criação ou se ainda não tem). */
export function corpoDoEvento(e: EventoPendente, criarMeet: boolean) {
  if (!e.data) throw new Error("evento sem data");
  const corpo: Record<string, unknown> = {
    summary: e.titulo,
    description: e.descricao,
    status: "confirmed",
    transparency: "opaque",
    guestsCanInviteOthers: false,
    guestsCanModify: false,
    reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 60 }] },
    start: e.hora
      ? { dateTime: `${e.data}T${e.hora}:00`, timeZone: "America/Sao_Paulo" }
      : { date: e.data },
    end: e.hora
      ? { dateTime: `${e.data}T${fimDoBloco(e.hora, e.duracao_min ?? 60)}:00`, timeZone: "America/Sao_Paulo" }
      : { date: somarDias(e.data, 1) },
    extendedProperties: { private: { ppgvet_gravacao: e.id, ppgvet_codigo: e.codigo } },
  };
  if (criarMeet && e.formato === "remoto" && e.hora) {
    corpo.conferenceData = {
      createRequest: { requestId: `${e.id}-${e.ref.slice(0, 8)}`, conferenceSolutionKey: { type: "hangoutsMeet" } },
    };
  }
  return corpo;
}

export interface ArquivoDrive {
  id: string;
  name: string;
  webViewLink?: string;
  createdTime?: string;
  mimeType?: string;
}

/** Entre os documentos com o código da gravação no nome, a transcrição do Meet vem antes das
 *  anotações do Gemini e de qualquer outro documento; empate, o mais antigo (o da gravação). */
export function escolherTranscricao(arquivos: ArquivoDrive[], codigo: string): ArquivoDrive | null {
  const comCodigo = arquivos.filter((a) => a.name?.toUpperCase().includes(codigo.toUpperCase()));
  if (comCodigo.length === 0) return null;
  const peso = (a: ArquivoDrive) => (/transcri|transcript/i.test(a.name) ? 0 : /anota|notes|gemini/i.test(a.name) ? 1 : 2);
  return [...comCodigo].sort((a, b) => peso(a) - peso(b) || String(a.createdTime ?? "").localeCompare(String(b.createdTime ?? "")))[0];
}

/** Nome de pasta comparável: sem acento, sem caixa, sem espaço sobrando. */
export function normalizarNome(nome: string): string {
  return (nome ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Aspas e barra invertida escapadas para a busca do Drive (q=name = '...'). */
export function textoDaBusca(nome: string): string {
  return (nome ?? "").replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}
