// WhatsApp da reunião para o embaixador (10/12/2026). Puro (sem Deno) para rodar no vitest.
// Os dois modelos são UTILITY (aviso de reunião, sem promoção) e a edge os cria na Meta quando
// faltam. Mudou o texto? Mude o nome do modelo também (a Meta não troca o texto de um modelo
// aprovado sem nova análise) e a config emb_whatsapp_config.
import { quandoPorExtenso } from "./aviso.ts";

export interface AvisoWhatsapp {
  agendamento_id: string;
  embaixador_id: string;
  data_agendamento: string;
  /** 'marcada' | 'remarcada' | 'cancelada' | id do toque espelhado do indicado */
  momento: string;
  whatsapp: string;
  embaixador: string;
  indicado: string;
  consultor: string;
  link: string | null;
}

export const TEXTO_MARCADA =
  "Olá, {{1}}! A reunião do seu indicado {{2}} foi {{3}} (horário de Brasília), com {{4}}.\n\n" +
  "Para entrar: {{5}}\n\n" +
  "Entre no horário e peça para participar: o consultor libera a sua entrada.\n\n" +
  "Programa de Embaixadores PPGVET";

export const TEXTO_LEMBRETE =
  "Olá, {{1}}! Lembrete: a reunião do seu indicado {{2}} é {{3}} (horário de Brasília).\n\n" +
  "Para entrar: {{4}}\n\n" +
  "Entre no horário e peça para participar: o consultor libera a sua entrada.\n\n" +
  "Programa de Embaixadores PPGVET";

// Cancelamento (21/12/2026): só sai pela linha do WhatsApp Web (texto comum), sem modelo da Meta.
export const TEXTO_CANCELADA =
  "Olá, {{1}}! A reunião do seu indicado {{2}}, que estava marcada para {{3}} (horário de Brasília), foi cancelada.\n\n" +
  "Programa de Embaixadores PPGVET";

const EXEMPLO_LINK = "https://meet.google.com/abc-defg-hij";

/** O que a edge manda ao crm-whatsapp-templates (action "create") quando o modelo falta. */
export function modelosDoEmbaixador(nomes: { marcada: string; lembrete: string }, idioma: string) {
  const corpo = (text: string, exemplo: string[]) => [{ type: "BODY", text, example: { body_text: [exemplo] } }];
  return [
    {
      name: nomes.marcada,
      language: idioma,
      category: "UTILITY",
      components: corpo(TEXTO_MARCADA, ["Ana", "Carlos S.", "marcada para quinta-feira, 11/12, às 19:00", "Bruno", EXEMPLO_LINK]),
    },
    {
      name: nomes.lembrete,
      language: idioma,
      category: "UTILITY",
      components: corpo(TEXTO_LEMBRETE, ["Ana", "Carlos S.", "hoje, às 19:00", EXEMPLO_LINK]),
    },
  ];
}

const FUSO = "America/Sao_Paulo";
const diaEmSP = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const horaEmSP = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" }).format(d);

/** "hoje, às 19:00", "amanhã, às 09:00" ou "quinta-feira, 11/12, às 19:00" (Brasília). */
export function quandoRelativo(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  const amanha = new Date(agora.getTime() + 24 * 60 * 60 * 1000);
  if (diaEmSP(d) === diaEmSP(agora)) return `hoje, às ${horaEmSP(d)}`;
  if (diaEmSP(d) === diaEmSP(amanha)) return `amanhã, às ${horaEmSP(d)}`;
  return quandoPorExtenso(iso);
}

/** Primeiro nome com inicial maiúscula ("gabriel betiolo" → "Gabriel"). */
export function primeiroNome(nome: string): string {
  const p = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  return p ? p.charAt(0).toLocaleUpperCase("pt-BR") + p.slice(1) : "";
}

/** Link da sala, ou o caminho da agenda do painel quando a reunião ainda não tem link. */
export function ondeEntrar(link: string | null, urlDaAgenda: string): string {
  const l = (link ?? "").trim();
  return /^https?:\/\/\S+$/i.test(l) ? l : `o link aparece na sua agenda, ${urlDaAgenda}`;
}

/** Nome do modelo e parâmetros do corpo ({{1}}…) para um aviso. Nenhum parâmetro sai vazio. */
export function mensagemDoAviso(
  a: AvisoWhatsapp,
  nomes: { marcada: string; lembrete: string },
  urlDaAgenda: string,
  agora: Date = new Date(),
): { modelo: string; parametros: string[] } {
  const nome = primeiroNome(a.embaixador) || "embaixador";
  const indicado = (a.indicado ?? "").trim() || "cadastrado pela sua página";
  const onde = ondeEntrar(a.link, urlDaAgenda);
  if (a.momento === "marcada" || a.momento === "remarcada") {
    return {
      modelo: nomes.marcada,
      parametros: [
        nome,
        indicado,
        `${a.momento} para ${quandoPorExtenso(a.data_agendamento)}`,
        (a.consultor ?? "").trim() || "a equipe PPGVET",
        onde,
      ],
    };
  }
  return { modelo: nomes.lembrete, parametros: [nome, indicado, quandoRelativo(a.data_agendamento, agora), onde] };
}

/** Troca {{1}}, {{2}}… pelos parâmetros: é como o texto sai pela linha Web, que não usa modelo. */
export function preencher(texto: string, parametros: string[]): string {
  return texto.replace(/\{\{(\d+)\}\}/g, (todo, n) => parametros[Number(n) - 1] ?? todo);
}

/** O aviso de reunião como texto comum (linha do WhatsApp Web): o mesmo do modelo, já preenchido. */
export function textoDoAviso(
  a: AvisoWhatsapp,
  nomes: { marcada: string; lembrete: string },
  urlDaAgenda: string,
  agora: Date = new Date(),
): string {
  if (a.momento === "cancelada") {
    const nome = primeiroNome(a.embaixador) || "embaixador";
    const indicado = (a.indicado ?? "").trim() || "cadastrado pela sua página";
    return preencher(TEXTO_CANCELADA, [nome, indicado, quandoPorExtenso(a.data_agendamento)]);
  }
  const { modelo, parametros } = mensagemDoAviso(a, nomes, urlDaAgenda, agora);
  return preencher(modelo === nomes.marcada ? TEXTO_MARCADA : TEXTO_LEMBRETE, parametros);
}

/** Os dois modelos aprovados na Meta? Só então a edge envia. */
export function modelosProntos(status: Record<string, string> | null | undefined, nomes: { marcada: string; lembrete: string }) {
  return status?.[nomes.marcada] === "APPROVED" && status?.[nomes.lembrete] === "APPROVED";
}
