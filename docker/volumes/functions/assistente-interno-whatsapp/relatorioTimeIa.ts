// Os textos da IA do Relatório do time: a leitura do funil, o alerta dos SDRs e o raio-x de cada
// pessoa (uma frase de leitura + uma sugestão). Uma chamada por relatório.
//
// Saída ESTRUTURADA (output_config.format com JSON Schema), não tool_choice forçado: os modelos
// mais novos recusam tool_choice "tool"/"any" com 400, e o schema vale em todos.
// Modelo: RELATORIO_TIME_MODEL (env) ou claude-opus-5-5, com a reserva de recusa do servidor
// (fallbacks: "default"). Se a chamada for recusada por parâmetro/modelo (4xx), uma segunda
// tentativa sai com o modelo do assistente (ASSIST_MODEL) e sem a reserva. Se as duas falharem, o
// relatório sai SEM os textos da IA: os números nunca dependem dela.
import { getAnthropicKey, MODELO } from "./anthropic.ts";
import { limparSaidaIA } from "../_shared/limparSaidaIA.ts";
import { entradaIa, lerTextosIa, SCHEMA_IA, SISTEMA_IA, type SnapshotRelatorio, type TextosIa } from "./relatorioTime.ts";

export const MODELO_RELATORIO = Deno.env.get("RELATORIO_TIME_MODEL") || "claude-opus-5-5";
/**
 * Teto de uma chamada. A edge roda síncrona (waitUntil é cortado no self-hosted) e o cron passa
 * pelo Kong, que corta em ~60 s: números (até 8 s) + IA + PDF + upload têm de caber nisso. Uma
 * tentativa só por rodada: a próxima rodada (5 min) tenta de novo, e na 2ª o relatório sai sem IA.
 */
const TEMPO_MAX_MS = 35_000;

class Recusado extends Error {}

// deno-lint-ignore no-explicit-any
async function chamar(key: string, corpo: Record<string, unknown>, beta: string | null): Promise<any> {
  const ctrl = new AbortController();
  const relogio = setTimeout(() => ctrl.abort(), TEMPO_MAX_MS);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": key,
        "anthropic-version": "2023-06-01",
        ...(beta ? { "anthropic-beta": beta } : {}),
      },
      body: JSON.stringify(corpo),
      signal: ctrl.signal,
    });
    if (res.ok) return await res.json();
    const txt = await res.text().catch(() => "");
    // 4xx (fora o 429) é o pedido: com outro modelo/parâmetro pode passar. O resto, na próxima rodada.
    if (res.status < 500 && res.status !== 429) throw new Recusado(`anthropic ${res.status}: ${txt.slice(0, 300)}`);
    throw new Error(`anthropic ${res.status}: ${txt.slice(0, 200)}`);
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new Error(`anthropic: sem resposta em ${TEMPO_MAX_MS / 1000} s`);
    throw e;
  } finally {
    clearTimeout(relogio);
  }
}

// deno-lint-ignore no-explicit-any
function textoDaResposta(resp: any): string {
  if (resp?.stop_reason === "refusal") throw new Error("a IA recusou o pedido");
  if (resp?.stop_reason === "max_tokens") throw new Error("a resposta da IA foi cortada (max_tokens)");
  // deno-lint-ignore no-explicit-any
  const bloco = (resp?.content ?? []).find((b: any) => b?.type === "text" && typeof b.text === "string");
  if (!bloco) throw new Error("a IA não devolveu texto");
  return bloco.text;
}

export async function escreverTextos(admin: unknown, s: SnapshotRelatorio): Promise<{ textos: TextosIa; modelo: string }> {
  if (!s.pessoas.length && !s.gerais.reunioes) {
    return { textos: { leituraFunil: "", alertaSdrs: null, pessoas: {} }, modelo: "nenhum (sem atividade no período)" };
  }
  const key = await getAnthropicKey(admin);
  if (!key) throw new Error("sem chave da Anthropic");
  const corpo = {
    max_tokens: 12_000,
    system: SISTEMA_IA,
    messages: [{ role: "user", content: JSON.stringify(entradaIa(s)) }],
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA_IA } },
  };
  let resp;
  let modelo = MODELO_RELATORIO;
  try {
    resp = await chamar(key, { model: MODELO_RELATORIO, fallbacks: "default", ...corpo }, "server-side-fallback-2026-07-01");
  } catch (e) {
    if (!(e instanceof Recusado) || MODELO === MODELO_RELATORIO) throw e;
    console.warn(`[relatorio-time] ${MODELO_RELATORIO} recusou (${(e as Error).message}); tentando ${MODELO}`);
    modelo = MODELO;
    resp = await chamar(key, { model: MODELO, ...corpo }, null);
  }
  const bruto = JSON.parse(textoDaResposta(resp));
  return { textos: lerTextosIa(bruto, s, limparSaidaIA), modelo: String(resp?.model ?? modelo) };
}
