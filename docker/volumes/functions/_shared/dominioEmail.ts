/**
 * Domínio do destinatário (auditoria de e-mail, 24/12/2026): bounce na captação vinha de
 * domínio que não recebe e-mail (sem MX) e de erro de digitação (gmail.com.br, gmail.con,
 * gamil.com…: 51 leads em 90 dias).
 *
 * - Sem MX → o `email-send` não envia e suprime como bounce (`dominio_sem_mx`).
 * - Erro de digitação conhecido → NÃO corrigimos sozinhos (pode ser endereço de verdade);
 *   o webhook só registra a sugestão no histórico do lead para a equipe conferir.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteSupabase = any;

export type SituacaoMx = "tem_mx" | "sem_mx" | "desconhecido";
export type ResolverMx = (dominio: string) => Promise<Array<{ exchange: string }>>;

export const CACHE_MX_DIAS = 7;

/** Provedores grandes: nem consulta (economiza DNS e banco a cada envio). */
const COM_MX_SEMPRE = new Set([
  "gmail.com", "hotmail.com", "outlook.com", "live.com", "yahoo.com", "yahoo.com.br", "icloud.com",
  "uol.com.br", "bol.com.br", "terra.com.br", "msn.com", "hotmail.com.br", "outlook.com.br",
]);

export function dominioDoEmail(email: string): string | null {
  const partes = String(email ?? "").trim().toLowerCase().split("@");
  return partes.length === 2 && partes[1].includes(".") ? partes[1].replace(/\.$/, "") : null;
}

const resolverDoDeno: ResolverMx = (dominio) =>
  (globalThis as { Deno?: { resolveDns?: (d: string, t: "MX", o: { signal: AbortSignal }) => Promise<Array<{ exchange: string }>> } })
    .Deno!.resolveDns!(dominio, "MX", { signal: AbortSignal.timeout(3_000) });

/**
 * Consulta o MX. `NotFound` (domínio inexistente ou sem registro) e MX nulo (RFC 7505, ".")
 * = sem MX. Qualquer outro erro (timeout, runtime sem `resolveDns`) = desconhecido: o envio
 * segue, porque DNS piscando não pode suprimir endereço bom.
 */
export async function consultarMx(dominio: string, resolver: ResolverMx = resolverDoDeno): Promise<SituacaoMx> {
  try {
    const registros = await resolver(dominio);
    return registros.some((r) => r.exchange && r.exchange !== ".") ? "tem_mx" : "sem_mx";
  } catch (e) {
    return (e as { name?: string })?.name === "NotFound" ? "sem_mx" : "desconhecido";
  }
}

/** MX com cache por domínio (`email_dominios_mx`, 7 dias). Desconhecido não entra no cache. */
export async function situacaoMxDoEmail(
  supabase: ClienteSupabase, email: string, resolver?: ResolverMx, agora: Date = new Date(),
): Promise<SituacaoMx> {
  const dominio = dominioDoEmail(email);
  if (!dominio) return "desconhecido";
  if (COM_MX_SEMPRE.has(dominio)) return "tem_mx";
  const desde = new Date(agora.getTime() - CACHE_MX_DIAS * 86_400_000).toISOString();
  const { data } = await supabase.from("email_dominios_mx").select("tem_mx")
    .eq("dominio", dominio).gte("conferido_em", desde).maybeSingle();
  if (data) return data.tem_mx ? "tem_mx" : "sem_mx";
  const situacao = await consultarMx(dominio, resolver);
  if (situacao !== "desconhecido") {
    await supabase.from("email_dominios_mx")
      .upsert({ dominio, tem_mx: situacao === "tem_mx", conferido_em: agora.toISOString() }, { onConflict: "dominio" });
  }
  return situacao;
}

/** Erros de digitação comuns → domínio certo. Só sugestão: ninguém troca o e-mail sozinho. */
const DIGITACAO: Record<string, string> = {
  "gnail.com": "gmail.com", "gmial.com": "gmail.com", "gmai.com": "gmail.com", "gmal.com": "gmail.com",
  "gamil.com": "gmail.com", "gmaill.com": "gmail.com", "gmail.co": "gmail.com", "gmail.con": "gmail.com",
  "gmail.cm": "gmail.com", "gmail.om": "gmail.com", "gmail.com.br": "gmail.com", "gmeil.com": "gmail.com",
  "hotmial.com": "hotmail.com", "hotmal.com": "hotmail.com", "hotmai.com": "hotmail.com", "hotmil.com": "hotmail.com",
  "hotmail.co": "hotmail.com", "hotmail.con": "hotmail.com", "hotmaill.com": "hotmail.com", "homail.com": "hotmail.com",
  "outllok.com": "outlook.com", "outlok.com": "outlook.com", "outloo.com": "outlook.com", "outlook.con": "outlook.com",
  "outlook.co": "outlook.com", "yaho.com.br": "yahoo.com.br", "yahoo.com.b": "yahoo.com.br", "yahoo.con.br": "yahoo.com.br",
  "icloud.co": "icloud.com", "icloud.con": "icloud.com", "iclod.com": "icloud.com",
};

export function sugestaoDeEmail(email: string | null | undefined): string | null {
  const dominio = dominioDoEmail(email ?? "");
  const certo = dominio ? DIGITACAO[dominio] : undefined;
  return certo ? `${String(email).trim().toLowerCase().split("@")[0]}@${certo}` : null;
}
