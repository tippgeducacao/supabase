/**
 * Confirmação da reunião no WhatsApp, na hora em que a pessoa marca pelo chat do site (dono, 30/12/2026).
 * Antes o link só existia naquele navegador, e quem marcava em cima da hora não recebia nem os lembretes.
 * Usa o modelo da agenda pública, `agenda_reuniao_confirmada`: nome, dia, hora e link, sem botão e sem
 * oferecer remarcação (regra do comercial).
 */
export const TEMPLATE_CONFIRMACAO = "agenda_reuniao_confirmada";

export type DadosDaConfirmacao = { data?: unknown; link?: unknown };

/** "quarta-feira, 06/01/2027 às 10:30" → dia e hora do modelo. Sem data legível, null: não manda. */
export function parametrosDaConfirmacao(nome: string, c: DadosDaConfirmacao | null | undefined): string[] | null {
  const m = /^\s*(?:([\p{L}-]+),\s*)?(\d{2}\/\d{2})(?:\/\d{4})?\s+às\s+(\d{1,2})(?::|h)(\d{2})?/iu.exec(String(c?.data ?? ""));
  if (!m) return null;
  const link = String(c?.link ?? "").trim();
  return [
    nome.trim().split(/\s+/)[0] || "tudo bem",
    m[1] ? `${m[1].toLowerCase()}, ${m[2]}` : m[2],
    `${m[3].padStart(2, "0")}:${m[4] ?? "00"}`,
    /^https:\/\//.test(link) ? link : "enviaremos por aqui antes da reunião",
  ];
}

/** Nunca lança: a reunião já está marcada e o link já vai no chat. */
export async function confirmarNoWhatsapp(
  o: { url: string; chave: string; conta: string; telefone: string; nome: string; confirmacao: DadosDaConfirmacao | null | undefined },
): Promise<void> {
  try {
    const parametros = parametrosDaConfirmacao(o.nome, o.confirmacao);
    if (!parametros || !o.telefone) return;
    const r = await fetch(o.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${o.chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        telefone: o.telefone, tipo: "template", template_name: TEMPLATE_CONFIRMACAO, template_lang: "pt_BR",
        template_components: [{ type: "body", parameters: parametros.map((text) => ({ type: "text", text })) }],
        wa_account_id: o.conta,
      }),
      signal: AbortSignal.timeout(8000),
    });
    const b = await r.json().catch(() => ({})) as { success?: boolean; error?: unknown };
    if (!r.ok || b.success !== true) {
      console.error(`[crm-webchat] confirmação no WhatsApp não saiu: ${String(b.error ?? r.status).slice(0, 200)}`);
    }
  } catch (e) {
    console.error(`[crm-webchat] confirmação no WhatsApp: ${(e as Error).name}`);
  }
}
