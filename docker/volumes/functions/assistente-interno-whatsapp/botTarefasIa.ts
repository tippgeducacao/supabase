// Chamada à IA que escreve a tarefa (a régua pura mora em botTarefas.ts). Lança em qualquer falha:
// quem chama tenta de novo e, na última, avisa a pessoa. Nada é criado pela metade.
import { getAnthropicKey } from "./anthropic.ts";
import { ESQUEMA_TAREFA, lerTarefa, SISTEMA_TAREFA, textoDoLote, type MensagemFila, type TarefaLida } from "./botTarefas.ts";

const MODELO_TAREFA = "claude-opus-5-5";
const TETO_MS = 60_000;

/** `numero` é como a IA se refere à imagem; `mensagemId` diz em que mensagem ela veio. */
export interface ImagemIa { base64: string; mime: string; numero: number; mensagemId: number }

export async function escreverTarefa(admin: any, mensagens: MensagemFila[], imagens: ImagemIa[]): Promise<TarefaLida> {
  const key = await getAnthropicKey(admin);
  if (!key) throw new Error("sem chave Anthropic");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TETO_MS);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        // Recusa do modelo cai num modelo de reserva escolhido pela própria API.
        "anthropic-beta": "server-side-fallback-2026-07-01",
      },
      body: JSON.stringify({
        model: MODELO_TAREFA,
        max_tokens: 8000,
        fallbacks: "default",
        output_config: { effort: "medium", format: { type: "json_schema", schema: ESQUEMA_TAREFA } },
        system: SISTEMA_TAREFA,
        messages: [{
          role: "user",
          content: [
            ...imagens.flatMap((i) => [
              { type: "text", text: `Imagem ${i.numero}:` },
              { type: "image", source: { type: "base64", media_type: i.mime, data: i.base64 } },
            ]),
            { type: "text", text: textoDoLote(mensagens, new Map(imagens.map((i) => [i.mensagemId, i.numero]))) },
          ],
        }],
      }),
    });
    if (!res.ok) throw new Error(`anthropic ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const lida = lerTarefa(await res.json());
    if (!lida) throw new Error("resposta da IA fora do esquema");
    return lida;
  } finally {
    clearTimeout(timer);
  }
}
