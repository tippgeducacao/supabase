// Pedir confirmação do e-mail por WhatsApp (31/12/2026): botão "Pedir confirmação" da Gestão de Embaixadores.
// Texto aprovado pelo usuário em 31/12/2026. Puro (sem Deno) para rodar no vitest. Ver docs/Embaixadores.md.

/** "LARISSA DE OLIVEIRA" → "Larissa" (muita gente se cadastra com o nome todo em maiúsculas). */
export function primeiroNomeDoCadastro(nome: string): string {
  const p = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  return p ? p.charAt(0).toLocaleUpperCase("pt-BR") + p.slice(1).toLocaleLowerCase("pt-BR") : "";
}

export function textoDoPedidoDeConfirmacao(nome: string, link: string): string {
  const primeiro = primeiroNomeDoCadastro(nome);
  return `${primeiro ? `Oi, ${primeiro}!` : "Oi!"} Aqui é da PPGVET, do Programa de Embaixadores. 💜\n\n` +
    "Falta só um passo para liberar o seu acesso: confirmar o seu e-mail. O link anterior venceu, " +
    "então aqui vai um novo, que vale por 7 dias:\n\n" +
    `${link}\n\n` +
    "Qualquer dúvida, é só responder por aqui.";
}

/** WhatsApp aos embaixadores só das 8h às 21h de Brasília (a mesma janela do aviso de indicado novo). */
export function horarioDeWhatsapp(agora: Date = new Date()): boolean {
  const h = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", hour12: false }).format(agora));
  return h >= 8 && h < 21;
}

/** Dois gestores clicando juntos não mandam duas mensagens: um pedido por WhatsApp a cada hora. */
export const INTERVALO_DO_PEDIDO_MS = 60 * 60 * 1000;
