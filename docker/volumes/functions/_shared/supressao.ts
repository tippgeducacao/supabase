/**
 * Checagem de supressão — a trava que impede disparo para quem deu bounce duro,
 * marcou spam ou se descadastrou.
 *
 * Estava duplicada em dois lugares (`email-send`, um a um; `email-campaign-dispatcher`,
 * em lote). Duplicar ESTA regra é perigoso: se as duas cópias divergirem, um dos
 * caminhos volta a enviar para quem pediu para sair.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteSupabase = any;

export interface Suprimido {
  email: string;
  motivo: string;
}

/** Normaliza como a coluna é normalizada no banco (trigger `email_supressoes_normaliza`). */
export function normalizarEmail(email: string): string {
  return String(email ?? "").toLowerCase().trim();
}

/**
 * Decide se a supressão vale para este envio.
 *
 * Só vale para DISPARO. O e-mail 1:1 do Gmail (funil de TCC) não é bloqueado — lá a
 * Secretaria decide reenviar, e travar isso quebraria um processo que funciona.
 */
export function supressaoSeAplica(provider: string, ehCampanha: boolean): boolean {
  return provider !== "gmail" || ehCampanha;
}

/**
 * Descadastro vale só para MARKETING (24/12/2026, auditoria de e-mail): quem saiu da lista de
 * novidades continua recebendo o aviso da própria inscrição/matrícula. Bounce, reclamação
 * (spam) e bloqueio manual valem para tudo — mandar para endereço que devolve ou reclama
 * queima o domínio, seja qual for o assunto.
 */
export function supressaoBarraEnvio(motivo: string, ehMarketing: boolean): boolean {
  return motivo !== "descadastro" || ehMarketing;
}

/**
 * Um endereço. `eq` e não `ilike`: em ILIKE o "_" é coringa, e um e-mail como
 * joao_silva@x.com casaria com joaoXsilva@x.com — bloquearia quem nunca foi suprimido.
 */
export async function buscarSupressao(
  supabase: ClienteSupabase,
  email: string,
): Promise<Suprimido | null> {
  const { data, error } = await supabase
    .from("email_supressoes")
    .select("email, motivo")
    .eq("email", normalizarEmail(email))
    .maybeSingle();
  // Falha na consulta não significa lista vazia. Principalmente na troca de
  // provedor, continuar aqui poderia reenviar a quem já pediu descadastro.
  if (error) throw new Error("Não foi possível consultar os bloqueios de e-mail. O envio foi interrompido.");
  return (data as Suprimido | null) ?? null;
}

/**
 * Vários endereços de uma vez — usado ao montar o lote da campanha, para evitar uma
 * chamada de envio por destinatário que já se sabe bloqueado.
 */
export async function buscarSupressoes(
  supabase: ClienteSupabase,
  emails: string[],
): Promise<Set<string>> {
  const alvos = [...new Set(emails.map(normalizarEmail))].filter(Boolean);
  if (alvos.length === 0) return new Set();

  const { data, error } = await supabase
    .from("email_supressoes")
    .select("email")
    .in("email", alvos);
  if (error) throw new Error("Não foi possível consultar os bloqueios de e-mail. O lote foi interrompido.");

  return new Set(((data ?? []) as Array<{ email: string }>).map((s) => normalizarEmail(s.email)));
}

export interface PreferenciaDoEnvio {
  /** A página de preferências vale para este endereço (`crm_disparos_config.email_preferencias_modo`). */
  ativo: boolean;
  tipo?: string;
  /** true = ligou este tipo; false = desligou; null/ausente = nunca escolheu. */
  recebe?: boolean | null;
}

/**
 * O que a pessoa escolheu na página de preferências (28/12/2026) para o tipo deste e-mail.
 * É consentimento, como a supressão: se a consulta falha, o envio para.
 */
export async function buscarPreferencia(
  supabase: ClienteSupabase,
  envio: { email: string; contexto: string | null; templateId: string | null; fluxoId: string | null },
): Promise<PreferenciaDoEnvio> {
  const { data, error } = await supabase.rpc("email_preferencia_do_envio", {
    p_email: envio.email, p_contexto: envio.contexto, p_template_id: envio.templateId, p_fluxo_id: envio.fluxoId,
  });
  if (error) throw new Error("Não foi possível consultar as preferências de e-mail. O envio foi interrompido.");
  return (data as PreferenciaDoEnvio | null) ?? { ativo: false };
}

export const TEXTO_PREFERENCIAS = "Preferências de e-mail ou descadastro";

/** Com a página ligada, o link do rodapé diz o que ela faz. Os modelos ficam guardados com o texto antigo. */
export function textoDoLinkDePreferencias(html: string): string {
  return html.replace(
    /(<a\b[^>]*href="\{\{\s*descadastro_url\s*\}\}"[^>]*>)\s*(?:Não quero mais receber|Descadastrar)\s*(<\/a>)/gi,
    `$1${TEXTO_PREFERENCIAS}$2`,
  );
}
