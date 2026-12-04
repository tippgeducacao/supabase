// Chamada à IA que monta o "Vendas - Descoberta". Qualquer falha devolve `null`: a reunião continua
// registrada com a recapitulação padrão do Read.
import { ESQUEMA_DESCOBERTA, INSTRUCOES_DESCOBERTA, materialParaIA, validarDescoberta, type Descoberta } from "./descoberta.ts";
import type { Payload } from "./registro.ts";

// O Kong corta a requisição em ~60 s e o waitUntil não sobrevive no self-hosted: a IA roda dentro dela.
const TEMPO_MAXIMO_MS = 45_000;

export interface DepsIA {
  lerChave: () => Promise<string | null>;
  modelo: string;
  buscar?: typeof fetch;
}

export async function gerarDescoberta(payload: Payload, deps: DepsIA): Promise<Descoberta | null> {
  const material = materialParaIA(payload);
  if (!material) return null;
  try {
    const chave = await deps.lerChave();
    if (!chave) {
      console.warn("[read-ai-webhook] sem chave da Anthropic ativa em ai_api_keys");
      return null;
    }
    const prazo = AbortSignal.timeout(TEMPO_MAXIMO_MS);
    // A reserva automática (`fallbacks`) é beta: se a conta recusar o recurso, vai sem ela.
    const pedir = (comReserva: boolean) =>
      (deps.buscar ?? fetch)("https://api.anthropic.com/v1/messages", {
        method: "POST",
        signal: prazo,
        headers: {
          "content-type": "application/json",
          "x-api-key": chave,
          "anthropic-version": "2023-06-01",
          ...(comReserva ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
        },
        body: JSON.stringify({
          model: deps.modelo,
          max_tokens: 8000,
          ...(comReserva ? { fallbacks: "default" } : {}),
          system: INSTRUCOES_DESCOBERTA,
          messages: [{ role: "user", content: material }],
          output_config: { effort: "low", format: { type: "json_schema", schema: ESQUEMA_DESCOBERTA } },
        }),
      });

    let r = await pedir(true);
    if (r.status === 400 && /fallback/i.test(await r.clone().text())) r = await pedir(false);
    if (!r.ok) {
      console.warn(`[read-ai-webhook] IA respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`);
      return null;
    }
    const resposta = await r.json();
    if (resposta.stop_reason !== "end_turn") {
      console.warn(`[read-ai-webhook] IA parou em ${resposta.stop_reason}`);
      return null;
    }
    const texto = (resposta.content ?? []).find((b: { type: string }) => b.type === "text")?.text ?? "";
    return validarDescoberta(JSON.parse(texto));
  } catch (e) {
    console.warn("[read-ai-webhook] IA falhou:", e instanceof Error ? e.message : e);
    return null;
  }
}
