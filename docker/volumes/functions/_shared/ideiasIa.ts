// Chamada à IA com saída em JSON, para as edges das Ideias comprovadas (27/12/2026):
// `ideias-contexto-classificar` e `ideias-relatorio-semanal`. Mesmo caminho do
// `comercial-planner-gerar`: chave em ai_api_keys, JSON garantido por schema, modelo de reserva
// quando a conta aceita, e o JSON recortado do texto se o schema cair.

// O cliente do Supabase vem do esm.sh em cada edge; tipar aqui amarraria a versão.
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function chaveAnthropic(db: any): Promise<string> {
  const { data, error } = await db
    .from("ai_api_keys")
    .select("api_key")
    .eq("provider", "anthropic")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Erro ao ler a chave da Anthropic: " + error.message);
  if (!data?.api_key) throw new Error("Nenhuma chave Anthropic ativa em ai_api_keys (/ia-config).");
  return data.api_key as string;
}

export interface PedidoJson {
  apiKey: string;
  modelo: string;
  sistema: string;
  pedido: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
  esforco?: "low" | "medium" | "high";
  timeoutMs?: number;
}

/** Devolve o objeto JSON da resposta ou lança Error com mensagem legível (sem segredo). */
export async function pedirJson<T>(p: PedidoJson): Promise<T> {
  const signal = AbortSignal.timeout(p.timeoutMs ?? 85_000);
  const chamar = (o: { reserva: boolean; formato: boolean }) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal,
      headers: {
        "x-api-key": p.apiKey,
        "anthropic-version": "2023-06-01",
        ...(o.reserva ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: p.modelo,
        max_tokens: p.maxTokens ?? 8000,
        ...(o.reserva ? { fallbacks: "default" } : {}),
        output_config: {
          effort: p.esforco ?? "low",
          ...(o.formato ? { format: { type: "json_schema", schema: p.schema } } : {}),
        },
        system: p.sistema,
        messages: [{ role: "user", content: p.pedido }],
      }),
    });

  let res = await chamar({ reserva: true, formato: true });
  if (res.status === 400 && /fallback/i.test(await res.clone().text())) res = await chamar({ reserva: false, formato: true });
  if (!res.ok && res.status >= 500 && /grammar/i.test(await res.clone().text())) res = await chamar({ reserva: true, formato: false });
  if (!res.ok) {
    const txt = await res.text();
    console.error("[ideiasIa] anthropic", res.status, txt.slice(0, 400));
    throw new Error(`Erro da IA (${res.status}).`);
  }
  const msg = await res.json();
  if (msg.stop_reason === "refusal") throw new Error("A IA recusou o pedido.");
  if (msg.stop_reason === "max_tokens") throw new Error("A resposta da IA foi cortada.");
  const bruto: string = (msg.content ?? [])
    .filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("")
    .trim();
  const ini = bruto.indexOf("{");
  const fim = bruto.lastIndexOf("}");
  if (ini < 0 || fim <= ini) throw new Error("A IA respondeu fora do formato.");
  return JSON.parse(bruto.slice(ini, fim + 1)) as T;
}
