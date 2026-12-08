// ============================================================================
// claudeModelo: qual modelo Claude chamar e como ler a resposta dele.
// ----------------------------------------------------------------------------
// A Anthropic aposenta modelos e a chamada vira 404 sem aviso na tela:
//   · Sonnet 4.0 em 15/06/2026 (7 funções de IA paradas por quase um mês);
//   · Sonnet 4.5 em 30/11/2026 (Mimosa, copiloto pedagógico e análise de
//     recontato; a Anthropic mandou o aviso por e-mail em 07/12/2026).
// O id chega do código, de env ou de configuração gravada no banco
// (ped_configuracoes, tela Configurações de IA). Por isso a troca é feita
// aqui, na hora da chamada: um id aposentado gravado em qualquer um desses
// lugares vira o substituto oficial da mesma linha, em vez de um 404.
//
// Os modelos da geração 5 mudam o pedido e a resposta:
//   · pensam antes de responder quando `thinking` é omitido. Sem `effort`
//     explícito, pensam em quase toda resposta: mais lento e o raciocínio
//     consome o `max_tokens`;
//   · recusam `temperature`/`top_p`/`top_k` fora do padrão (400);
//   · a resposta pode começar por um bloco `thinking` vazio, então
//     `content[0].text` vem undefined. Ler sempre pelo tipo do bloco.
// ============================================================================

/** Sonnet atual: o substituto oficial do Sonnet 4.5 e do Sonnet 4.0. */
export const SONNET_ATUAL = "claude-sonnet-5-5";

/** Aposentados (404 na API) → substituto da mesma linha. */
const APOSENTADOS: Record<string, string> = {
  "claude-sonnet-4-5-20250929": "claude-sonnet-5-5",
  "claude-sonnet-4-5": "claude-sonnet-5-5",
  "claude-sonnet-4-20250514": "claude-sonnet-5-5",
  "claude-opus-4-1-20250805": "claude-opus-5-5",
  "claude-opus-4-20250514": "claude-opus-5-5",
  "claude-3-7-sonnet-20250219": "claude-sonnet-5-5",
  "claude-3-5-sonnet-20241022": "claude-sonnet-5-5",
  "claude-3-5-haiku-20241022": "claude-haiku-5-5",
  "claude-3-haiku-20240307": "claude-haiku-5-5",
};

/** O id a chamar: vazio vira `padrao`; aposentado vira o substituto. */
export function modeloVigente(id: string | null | undefined, padrao: string = SONNET_ATUAL): string {
  const m = String(id ?? "").trim();
  if (!m) return padrao;
  return APOSENTADOS[m] ?? m;
}

/** Geração 5 (Sonnet/Opus/Haiku 5.x, Fable, Mythos). */
export function ehGeracao5(id: string): boolean {
  return /^claude-[a-z]+-5(-|$)/.test(id);
}

// Só estes aceitam `fallbacks: "default"`: o Haiku 5.5 não tem fallback do lado
// do servidor, e os anteriores não conhecem o campo. Em laço com ferramentas,
// desligue (`fallback: false`): devolver ao modelo um turno que trocou de modelo
// no meio exige regra própria (o bloco `fallback` e o que vem antes dele).
const COM_FALLBACK = new Set(["claude-sonnet-5-5", "claude-opus-5-5"]);
const BETA_FALLBACK = "server-side-fallback-2026-07-01";

export type Esforco = "low" | "medium" | "high";

/**
 * Campos do corpo do pedido que dependem do modelo.
 *  · Geração 5: `effort` explícito, nada de temperature e, quando o modelo
 *    recusa por política, o próprio servidor tenta de novo num modelo aceito
 *    (`fallbacks: "default"`, exige o cabeçalho de `cabecalhosDoModelo`).
 *  · Anteriores (Haiku 4.5, Sonnet 4.6): a temperature de antes, se houver.
 */
export function camposDoModelo(
  id: string,
  opts: { esforco?: Esforco; temperatura?: number; fallback?: boolean } = {},
): Record<string, unknown> {
  if (!ehGeracao5(id)) return opts.temperatura == null ? {} : { temperature: opts.temperatura };
  const campos: Record<string, unknown> = { output_config: { effort: opts.esforco ?? "low" } };
  if (opts.fallback !== false && COM_FALLBACK.has(id)) campos.fallbacks = "default";
  return campos;
}

/** Cabeçalhos extras do pedido que acompanham `camposDoModelo`. */
export function cabecalhosDoModelo(id: string, opts: { fallback?: boolean } = {}): Record<string, string> {
  return opts.fallback !== false && COM_FALLBACK.has(id) ? { "anthropic-beta": BETA_FALLBACK } : {};
}

/**
 * O texto da resposta: junta os blocos `text`, na ordem. Ignora raciocínio,
 * ferramenta e qualquer outro bloco. Recusa por política (`stop_reason:
 * "refusal"`) devolve vazio, e quem chama trata como resposta vazia.
 */
export function textoDaResposta(data: unknown): string {
  const content = (data as { content?: unknown })?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b: any) => b?.type === "text" && typeof b.text === "string")
    .map((b: any) => b.text as string)
    .join("\n")
    .trim();
}
