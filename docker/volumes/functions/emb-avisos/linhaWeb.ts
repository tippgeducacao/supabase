// Envio pela linha do WhatsApp Web (Uazapi) da config — desde 15/12/2026 a linha "WHATSAPP - TI"
// (emb_whatsapp_config.wa_conexao_id). Texto comum, sem modelo da Meta. Direto pelo provider: nada passa
// por crm-whatsapp-send. O token mora em wa_conexoes_secrets (só service_role) e nunca sai daqui.
// Ver docs/Embaixadores.md → "WhatsApp pela linha do TI".
import { getWaProvider } from "../_shared/waProviders.ts";

// Sem `import type` por URL (esm.sh): o teste do painel (vitest) importa este arquivo e o check:tipos não a resolve.
// deno-lint-ignore no-explicit-any
type SupabaseClient = any;

export interface LinhaWeb {
  id: string;
  provider: string;
  server_url: string;
  token: string;
}

/** A linha ativa e conectável da config, ou null (aí ninguém gasta tentativa: fica para a próxima rodada). */
export async function carregarLinhaWeb(admin: SupabaseClient, conexaoId: string): Promise<LinhaWeb | null> {
  const { data: linha, error } = await admin.from("wa_conexoes")
    .select("id, provider, server_url")
    .eq("id", conexaoId)
    .eq("ativo", true)
    .maybeSingle();
  if (error) console.error("[emb-avisos] linha web:", error.message);
  const l = linha as { id: string; provider: string | null; server_url: string | null } | null;
  if (!l?.server_url) return null;
  const { data: sec } = await admin.from("wa_conexoes_secrets").select("token").eq("conexao_id", l.id).maybeSingle();
  const token = (sec as { token?: string } | null)?.token;
  if (!token) return null;
  return { id: l.id, provider: l.provider || "uazapi", server_url: l.server_url, token };
}

/** Só dígitos, com o 55 quando o número veio sem o código do país. */
export function numeroParaEnvio(telefone: string): string {
  const d = (telefone ?? "").replace(/\D/g, "");
  return d.length === 10 || d.length === 11 ? `55${d}` : d;
}

/**
 * O número tem WhatsApp? (15/12/2026, troca de número no painel do embaixador.) Pergunta à linha
 * (Uazapi `POST /chat/check`, `{ numbers: [...] }` → `[{ query, isInWhatsapp, ... }]`). Não manda mensagem.
 * true/false quando a linha respondeu; null quando não deu para conferir (linha fora, resposta estranha,
 * provider sem a consulta): quem chama decide, e o painel deixa salvar.
 */
export async function conferirNoWhatsapp(
  linha: LinhaWeb, telefone: string, buscar: typeof fetch = fetch,
): Promise<boolean | null> {
  if ((linha.provider || "uazapi") !== "uazapi") return null;
  const numero = numeroParaEnvio(telefone);
  try {
    const r = await buscar(`${linha.server_url.replace(/\/+$/, "")}/chat/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", token: linha.token },
      body: JSON.stringify({ numbers: [numero] }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) {
      console.error(`[linha web] chat/check ${r.status}`);
      return null;
    }
    const lista = await r.json() as Array<{ query?: string; isInWhatsapp?: unknown }> | null;
    const item = Array.isArray(lista) ? (lista.find((x) => x?.query === numero) ?? lista[0]) : null;
    return typeof item?.isInWhatsapp === "boolean" ? item.isInWhatsapp : null;
  } catch (e) {
    console.error(`[linha web] chat/check: ${((e as Error)?.message ?? String(e)).slice(0, 200)}`);
    return null;
  }
}

/** Manda o texto. Devolve o erro (texto curto) ou null quando a linha aceitou. */
export async function enviarPelaLinha(linha: LinhaWeb, telefone: string, texto: string): Promise<string | null> {
  try {
    const r = await getWaProvider(linha.provider).sendText(linha.server_url, linha.token, numeroParaEnvio(telefone), texto);
    return r.ok ? null : `linha web: ${JSON.stringify(r.raw ?? null).slice(0, 300)}`;
  } catch (e) {
    return `linha web: ${((e as Error)?.message ?? String(e)).slice(0, 300)}`;
  }
}
