// Aviso de cadastro novo para o embaixador (14/12/2026): alguém entrou pela página ou pelo link
// dele ⇒ e-mail na hora e WhatsApp das 8h às 21h (o banco decide o horário). Puro (sem Deno) para
// rodar no vitest. Só o primeiro nome com a inicial do sobrenome e a pós: nunca telefone nem e-mail
// da pessoa. Mudou o texto do WhatsApp? Mude o nome do modelo também (emb_whatsapp_config).
import { preencher, primeiroNome } from "./avisoWhatsapp.ts";

export interface AvisoCadastro {
  captacao_id: string;
  embaixador_id: string;
  canal: "email" | "whatsapp";
  /** e-mail ou WhatsApp do EMBAIXADOR, conforme o canal */
  destino: string;
  embaixador: string;
  indicado: string;
  pos: string | null;
  cadastrado_em: string;
}

export const TEXTO_CADASTRO =
  "Olá, {{1}}! Uma pessoa nova se cadastrou pela sua indicação: {{2}}, com interesse em {{3}}.\n\n" +
  "Acompanhe os seus indicados no painel: {{4}}\n\n" +
  "Programa de Embaixadores PPGVET";

const SEM_NOME = "nome não informado";
const SEM_POS = "uma pós da PPGVET";

/** O que a edge manda ao crm-whatsapp-templates (action "create") quando o modelo falta. */
export function modeloDoCadastro(nome: string, idioma: string) {
  return {
    name: nome,
    language: idioma,
    category: "UTILITY",
    components: [{
      type: "BODY",
      text: TEXTO_CADASTRO,
      example: { body_text: [["Ana", "Carlos S.", "Clínica Médica de Felinos", "https://sistema.exemplo/embaixador/painel/indicados"]] },
    }],
  };
}

/** Sem quebra de linha nem espaço sobrando: a Meta recusa parâmetro assim. */
const umaLinha = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Parâmetros do corpo ({{1}}…{{4}}). Nenhum sai vazio. */
export function parametrosDoCadastro(a: AvisoCadastro, urlDosIndicados: string): string[] {
  return [
    primeiroNome(a.embaixador) || "embaixador",
    umaLinha(a.indicado) || SEM_NOME,
    umaLinha(a.pos) || SEM_POS,
    urlDosIndicados,
  ];
}

/** O aviso de cadastro como texto comum (linha do WhatsApp Web): o mesmo do modelo, já preenchido. */
export function textoDoCadastro(a: AvisoCadastro, urlDosIndicados: string): string {
  return preencher(TEXTO_CADASTRO, parametrosDoCadastro(a, urlDosIndicados));
}

const FUSO = "America/Sao_Paulo";
const diaEmSP = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

/** "hoje, às 14:32", "ontem, às 23:10" ou "em 12/12, às 09:05" (Brasília). */
export function quandoSeCadastrou(iso: string, agora: Date = new Date()): string {
  const d = new Date(iso);
  const hora = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, hour: "2-digit", minute: "2-digit" }).format(d);
  if (diaEmSP(d) === diaEmSP(agora)) return `hoje, às ${hora}`;
  if (diaEmSP(d) === diaEmSP(new Date(agora.getTime() - 24 * 60 * 60 * 1000))) return `ontem, às ${hora}`;
  const dia = new Intl.DateTimeFormat("pt-BR", { timeZone: FUSO, day: "2-digit", month: "2-digit" }).format(d);
  return `em ${dia}, às ${hora}`;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function emailDeCadastro(a: AvisoCadastro, urlDosIndicados: string, agora: Date = new Date()) {
  const indicado = umaLinha(a.indicado) || SEM_NOME;
  const pos = umaLinha(a.pos);
  const assunto = `Novo indicado: ${indicado}`;
  const frase = `${indicado} se cadastrou pela sua indicação ${quandoSeCadastrou(a.cadastrado_em, agora)} (horário de Brasília)` +
    (pos ? `, com interesse em ${pos}.` : ".");
  const depois = "Acompanhe a pessoa na aba Indicados do seu painel. Quando a reunião dela for marcada, você recebe o aviso com o link para participar.";
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:14px;color:#1f2937;line-height:1.55;max-width:520px">
  <p style="margin:0 0 12px">Olá, ${esc(primeiroNome(a.embaixador) || "embaixador")}.</p>
  <p style="margin:0 0 12px"><strong>${esc(frase)}</strong></p>
  <p style="margin:0 0 16px">${esc(depois)}</p>
  <p style="margin:0 0 14px"><a href="${esc(urlDosIndicados)}" style="display:inline-block;padding:10px 18px;background:#7B2D7E;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">Ver os meus indicados</a></p>
  <p style="margin:0;font-size:12px;color:#6b7280">PPGVET Educação · Programa de Embaixadores</p>
</div>`;
  const texto = [frase, depois, `Indicados: ${urlDosIndicados}`].join("\n\n");
  return { assunto, html, texto };
}
