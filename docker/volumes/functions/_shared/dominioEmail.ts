/**
 * Domínio do destinatário (auditoria de e-mail, 24/12/2026): bounce na captação vinha de
 * domínio que não recebe e-mail (sem MX) e de erro de digitação (gmail.com.br, gmail.con,
 * gamil.com…: 51 leads em 90 dias).
 *
 * - Não recebe e-mail → o `email-send` não envia e suprime como bounce (`dominio_sem_mx`).
 * - Digitado errado e com servidor de TERCEIROS → o `email-send` não envia nada (`DOMINIO_DE_ESTRANHO`).
 * - Erro de digitação conhecido → corrigido na ENTRADA do lead, antes do dedup (`corrigirEmail`, 28/12/2026).
 *   A lista de estranhos fica como rede para lead antigo ou que entrou por outro caminho.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteSupabase = any;

export type SituacaoMx = "tem_mx" | "sem_mx" | "desconhecido";
export interface RespostaDns { Status: number; Answer?: Array<{ type: number; data: string }> }
export type ConsultaDns = (dominio: string, tipo: "MX" | "A" | "AAAA") => Promise<RespostaDns>;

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

/**
 * Domínio antigo parado (dono, 29/12/2026): na Spamhaus e com ~5% de devolução. Nenhum e-mail sai mais por estes
 * endereços; o Gmail da equipe (`@ppgeducacao.com`) não entra aqui. Devolve quem assina no lugar; null = não sai.
 */
export function substitutoDoDominioParado(remetente: string, marketing: boolean): { parado: boolean; por: string | null } {
  const de = dominioDoEmail(remetente);
  // O consultor nunca fica sem enviar: o mesmo nome no .com.br, que não tem limite por dia.
  if (de === "comercial.ppgeducacao.com") return { parado: true, por: `${remetente.trim().toLowerCase()}.br` };
  // Teste e envio avulso saem por um endereço novo qualquer; disparo que não coube no novo não sai.
  if (de === "email.ppgeducacao.com") return { parado: true, por: marketing ? null : "novidades@news.ppgvet.com.br" };
  return { parado: false, por: null };
}

/**
 * DNS por HTTPS, e não `Deno.resolveDns` (28/12/2026): o do Deno devolve `NotFound` tanto para domínio que
 * não existe quanto para DNS que FALHOU (SERVFAIL; conferido com gmai.com e dnssec-failed.org), e falha de
 * DNS não pode barrar endereço bom. Aqui o `Status` diz qual foi: 0 respondeu, 2 falhou, 3 não existe.
 */
const dnsPorHttps: ConsultaDns = async (dominio, tipo) => {
  const r = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(dominio)}&type=${tipo}`, {
    signal: AbortSignal.timeout(3_000),
  });
  if (!r.ok) throw new Error(`dns ${r.status}`);
  return await r.json();
};

/**
 * O domínio recebe e-mail? Só dizemos que NÃO quando é certeza: não existe (NXDOMAIN), MX nulo (RFC 7505,
 * "0 .") ou nem MX nem A/AAAA. Sem MX mas com A/AAAA recebe: a RFC 5321 (5.1) manda tentar o endereço do
 * domínio (metachem.com.br foi barrado à toa em 25/12). Falha ou demora = desconhecido, e o envio segue.
 */
export async function consultarMx(dominio: string, consultar: ConsultaDns = dnsPorHttps): Promise<SituacaoMx> {
  const registros = (r: RespostaDns, ...tipos: number[]) => (r.Answer ?? []).filter((x) => tipos.includes(x.type));
  try {
    const mx = await consultar(dominio, "MX");
    if (mx.Status === 3) return "sem_mx";
    if (mx.Status !== 0) return "desconhecido";
    const servidores = registros(mx, 15);
    if (servidores.length) return servidores.some((r) => !/^\d+\s+\.$/.test(r.data.trim())) ? "tem_mx" : "sem_mx";
    const [a, aaaa] = await Promise.all([consultar(dominio, "A"), consultar(dominio, "AAAA")]);
    if (registros(a, 1).length || registros(aaaa, 28).length) return "tem_mx";
    return a.Status === 0 && aaaa.Status === 0 ? "sem_mx" : "desconhecido";
  } catch {
    return "desconhecido";
  }
}

/** MX com cache por domínio (`email_dominios_mx`, 7 dias). Desconhecido não entra no cache. */
export async function situacaoMxDoEmail(
  supabase: ClienteSupabase, email: string, consultar?: ConsultaDns, agora: Date = new Date(),
): Promise<SituacaoMx> {
  const dominio = dominioDoEmail(email);
  if (!dominio) return "desconhecido";
  if (COM_MX_SEMPRE.has(dominio)) return "tem_mx";
  const desde = new Date(agora.getTime() - CACHE_MX_DIAS * 86_400_000).toISOString();
  const { data } = await supabase.from("email_dominios_mx").select("tem_mx")
    .eq("dominio", dominio).gte("conferido_em", desde).maybeSingle();
  if (data) return data.tem_mx ? "tem_mx" : "sem_mx";
  const situacao = await consultarMx(dominio, consultar);
  if (situacao !== "desconhecido") {
    await supabase.from("email_dominios_mx")
      .upsert({ dominio, tem_mx: situacao === "tem_mx", conferido_em: agora.toISOString() }, { onConflict: "dominio" });
  }
  return situacao;
}

/**
 * Domínio digitado errado que TEM servidor de e-mail, de terceiros: a checagem de MX deixa passar e o dado
 * do lead vai para um desconhecido (~755 e-mails em 60 dias). Lista fixa, conferida com dig e com os envios em
 * 28/12/2026; nada por semelhança, para nunca barrar e-mail bom. Não suprime: corrigiu o e-mail, volta a receber.
 */
const DOMINIO_DE_ESTRANHO = new Set([
  "gnail.com", "gamil.com", "gmai.com", "gmil.com", "gemil.com", "gmeil.com", "gmaim.com", "gmail.com.com",
  "hotmial.com", "hotmil.com", "outllok.com", "outook.com", "outloo.com",
]);

export function dominioDigitadoErrado(email: string): boolean {
  return DOMINIO_DE_ESTRANHO.has(dominioDoEmail(email) ?? "");
}

/**
 * Provedor certo → como ele aparece digitado errado. Só erro inequívoco: hmail.com, mail.com, email.com e
 * live.com.br ficam de fora (existem ou são ambíguos).
 */
const DIGITACAO: Record<string, string[]> = {
  gmail: ["gnail", "gmial", "gmai", "gmal", "gamil", "gmaill", "gmeil", "gmil", "gemil", "gmaim", "gemail", "gamail", "gmael", "gimail", "gmali"],
  hotmail: ["hotmial", "hotmal", "hotmai", "hotmil", "hotmaill", "homail", "hormail", "hotnail", "hitmail", "gotmail"],
  outlook: ["outllok", "outlok", "outloo", "outook"],
  icloud: ["iclod"],
  yahoo: ["yaho"],
};
const PROVEDOR = new Map(Object.entries(DIGITACAO).flatMap(([certo, erros]) => [certo, ...erros].map((n) => [n, certo] as const)));

/** Finais que não existem nesses provedores: .con, .vom, .cim, .comj, .com1, .com.com… e o mesmo para .com.br. */
const FIM_COM = /^(com[a-z0-9]{0,2}|com\d+|comcom|com\.com|co(\.com)?|c[io]n|cim|c[klp]m|cm|om|cok|ccom|coom|coim|[vxf]om|vim)$/;
const FIM_COM_BR = /^(com\.?br[a-z]*|c[oi][nm]\.br|[vxf]om\.br|com\.com\.?br|com\.(b|vr))$/;

/**
 * Corrige o domínio digitado errado (gmail.con, gnail.com, hotmal.com…), ou `null` se não há o que corrigir.
 * Regra fixa, nunca por semelhança: provedor que não está na lista e final que existe (hotmail.fr, outlook.pt,
 * yahoo.com.mx) não mudam. O Gmail e o iCloud só existem em .com; Hotmail, Outlook e Yahoo também em .com.br.
 */
export function corrigirEmail(email: string | null | undefined): string | null {
  const dominio = dominioDoEmail(email ?? "") ?? "";
  const [, nome, fim] = /^([a-z]+)\.(.+)$/.exec(dominio) ?? [];
  const provedor = PROVEDOR.get(nome);
  if (!provedor) return null;
  const soCom = provedor === "gmail" || provedor === "icloud";
  const fimCerto = nome === "gmail" ? "com"
    : FIM_COM_BR.test(fim) ? (soCom ? "com" : "com.br")
    : FIM_COM.test(fim) ? "com" : null;
  const certo = `${provedor}.${fimCerto}`;
  return fimCerto && certo !== dominio ? `${String(email).trim().toLowerCase().split("@")[0]}@${certo}` : null;
}

/**
 * Guarda no histórico do lead o que a pessoa digitou (28/12/2026). Uma vez só por correção: o formulário
 * reenvia. Nunca derruba a captação.
 */
export async function registrarEmailCorrigido(
  supabase: ClienteSupabase, leadId: string | null, digitado: string | null | undefined, origem: string,
): Promise<void> {
  const certo = corrigirEmail(digitado);
  if (!certo || !leadId) return;
  const titulo = `E-mail corrigido de ${digitado} para ${certo}`;
  try {
    const { data } = await supabase.from("crm_lead_atividades").select("id").eq("lead_id", leadId).eq("titulo", titulo).limit(1);
    if (data?.length) return;
    const { error } = await supabase.from("crm_lead_atividades").insert({
      lead_id: leadId, user_id: null, user_nome: `${origem} - E-mail corrigido`, tipo: "acao_webhook", titulo,
      detalhe: "Erro de digitação conhecido no domínio, corrigido pelo sistema na entrada.",
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error("registrarEmailCorrigido:", e instanceof Error ? e.message : String(e));
  }
}
