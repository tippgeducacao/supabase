/**
 * `Lead` do chat do site na Meta pela API de Conversões, par do `fbq` do widget (dono, 30/12/2026).
 * Mesmo pixel, nome e `event_id` nos dois lados: a Meta conta uma vez.
 * https://developers.facebook.com/docs/marketing-api/conversions-api/deduplicate-pixel-and-server-events
 * Só sai quando o widget manda `meta` (site com Pixel e pessoa que ainda não preencheu formulário nesta
 * aba). Mesmas regras da peça dos sites (compartilhado/pecas/metaCapi.server.ts).
 */
const PIXEL = "328582603655865";
const API = "https://graph.facebook.com/v26.0";
/** Curto: a Meta nunca segura a abertura da conversa. */
const TIMEOUT_MS = 2000;
const NOVENTA_DIAS_MS = 90 * 24 * 60 * 60_000;
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type LeadDoChat = {
  nome: string;
  telefone: string;
  curso: string | null;
  url: string | null;
  ip: string;
  userAgent: string;
  /** O que o widget leu no site: `{ event_id, fbp, fbc }`. */
  meta: unknown;
};

async function hash(valor: string): Promise<string[]> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(valor));
  return [Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("")];
}

/** O clique da URL vence o cookie, salvo se for o mesmo; cookie com mais de 90 dias a Meta recusa. */
function escolherFbc(cookie: string, url: URL, agora: number): string | undefined {
  const partes = cookie.split(".");
  const valido = partes.length >= 4 && partes[0] === "fb" && /^\d+$/.test(partes[2])
    && Number(partes[2]) > agora - NOVENTA_DIAS_MS;
  const fbclid = url.searchParams.get("fbclid")?.trim();
  if (fbclid && !(valido && cookie.endsWith(`.${fbclid}`))) return `fb.1.${agora}.${fbclid}`;
  return valido ? cookie : undefined;
}

export async function montarLead(l: LeadDoChat, agora = Date.now()): Promise<Record<string, unknown> | null> {
  const m = (l.meta && typeof l.meta === "object" ? l.meta : {}) as Record<string, unknown>;
  const eventId = typeof m.event_id === "string" ? m.event_id : "";
  // A Meta recusa evento de site sem navegador ou sem endereço.
  if (!RE_UUID.test(eventId) || !l.userAgent || !l.url) return null;
  let url: URL;
  try { url = new URL(l.url); } catch { return null; }
  if (!/^https:$/.test(url.protocol)) return null;

  let ph = l.telefone.replace(/\D/g, "").replace(/^0+/, "");
  if (ph.length <= 11) ph = `55${ph}`;
  const nomes = l.nome.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, "").split(/\s+/).filter(Boolean);
  const fbp = typeof m.fbp === "string" && /^fb\.\d\.\d+\.\d+$/.test(m.fbp) ? m.fbp : "";
  const fbc = escolherFbc(typeof m.fbc === "string" ? m.fbc.slice(0, 4096) : "", url, agora);
  return {
    event_name: "Lead",
    event_time: Math.floor(agora / 1000),
    event_id: eventId,
    action_source: "website",
    event_source_url: url.origin + url.pathname,
    user_data: {
      ph: await hash(ph),
      external_id: await hash(ph),
      ...(nomes[0] ? { fn: await hash(nomes[0]) } : {}),
      ...(nomes.length > 1 ? { ln: await hash(nomes[nomes.length - 1]) } : {}),
      client_user_agent: l.userAgent,
      ...(l.ip ? { client_ip_address: l.ip } : {}),
      ...(fbp ? { fbp } : {}),
      ...(fbc ? { fbc } : {}),
    },
    custom_data: { content_category: "webchat", ...(l.curso ? { content_name: l.curso } : {}) },
  };
}

/** Nunca lança e nunca atrasa mais que o timeout: perder o evento é melhor que perder a conversa. */
export async function enviarLeadDoChat(l: LeadDoChat, lerToken: () => Promise<string | null>): Promise<void> {
  try {
    const evento = await montarLead(l);
    if (!evento) return;
    const token = await lerToken();
    if (!token) { console.error("[crm-webchat] Meta: sem token ativo"); return; }
    const r = await fetch(`${API}/${PIXEL}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: [evento], access_token: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!r.ok) {
      const e = await r.json().catch(() => ({})) as { error?: { message?: string } };
      console.error(`[crm-webchat] Meta HTTP ${r.status}: ${String(e.error?.message ?? "").slice(0, 200)}`);
    }
  } catch (e) {
    console.error(`[crm-webchat] Meta: ${(e as Error).name}`);
  }
}
