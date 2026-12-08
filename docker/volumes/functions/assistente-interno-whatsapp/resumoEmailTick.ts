// Tick do resumo dos e-mails da manhã (`?cron=resumo_email`, cron `assistente-resumo-email-tick`,
// a cada 10 min das 7h às 11h50). A régua e o texto moram em resumoEmail.ts.
//
//   · 7h às 8h59: tenta com a IA. Falhou, a próxima rodada tenta de novo.
//   · 9h às 11h59: se a IA ainda falhar, manda o resumo sem ela (contagem + quem não é automático).
//   · Um resumo por dono por dia: a trava é a chave em assistente_avisos (avisarUmaVez).
//
// Parâmetros de teste: `previa=1` monta o texto (com a IA) e devolve SEM enviar e sem gravar a
// trava; `agora=1` ignora o horário (envia fora da janela, ainda uma vez por dia).
import { carregarLinha } from "./wa.ts";
import { avisarUmaVez, type DonoAgenda } from "./entrevistas.ts";
import { hojeSP } from "./datas.ts";
import { getAnthropicKey, MODELO } from "./anthropic.ts";
import { limparSaidaIA } from "../_shared/limparSaidaIA.ts";
import {
  entradaIa, lerCaixasResumo, lerResumoIa, SCHEMA_RESUMO, SISTEMA_RESUMO, textoResumo, textoSemIa,
  type CaixaResumo, type ConversaEmail,
} from "./resumoEmail.ts";

const HORA_RESUMO = 7;
const HORA_SEM_IA = 9;
const HORA_LIMITE = 12;
const JANELA_MS = 24 * 3600 * 1000;
/** ~80 por dia hoje (08/12/2026); o teto só segura um dia fora da curva. */
const MAX_CONVERSAS = 250;
/** O cron passa pelo Kong, que corta em ~60 s: leitura (1 a 3 s) + IA + envio têm de caber. */
const TEMPO_MAX_IA_MS = 40_000;
const LOTE_IN = 50; // .in() com muitos uuid estoura a URL (414)

export const MODELO_RESUMO = Deno.env.get("RESUMO_EMAIL_MODEL") || "claude-opus-5-5";

const spShift = (t: number) => new Date(t - 3 * 3600 * 1000);
const chamarPor = (d: DonoAgenda) => (d.apelido || (d.nome || "").split(" ")[0] || "").trim();

interface DonoResumo extends DonoAgenda { caixas: CaixaResumo[] }

async function donosComResumo(admin: any): Promise<DonoResumo[]> {
  const { data: cfg, error } = await admin.from("assistente_resumo_email").select("canon, caixas").eq("ativo", true);
  if (error) throw new Error(`assistente_resumo_email: ${error.message}`);
  if (!cfg?.length) return [];
  const { data: donos, error: e2 } = await admin.from("assistente_donos")
    .select("canon, nome, apelido").eq("ativo", true).in("canon", cfg.map((c: any) => c.canon));
  if (e2) throw new Error(`assistente_donos: ${e2.message}`);
  const porCanon = new Map((donos ?? []).map((d: any) => [d.canon, d]));
  return cfg
    .filter((c: any) => porCanon.has(c.canon))
    .map((c: any) => ({ ...(porCanon.get(c.canon) as DonoAgenda), caixas: lerCaixasResumo(c.caixas) }))
    .filter((d: DonoResumo) => d.caixas.length > 0);
}

/** Conversas da caixa de entrada com mensagem nas últimas 24 h, da mais nova para a mais antiga. */
async function lerConversas(admin: any, caixas: CaixaResumo[], agora: number): Promise<ConversaEmail[]> {
  const { data: cx, error } = await admin.from("email_caixas_conectadas")
    .select("id, email_caixa").eq("ativo", true).in("email_caixa", caixas.map((c) => c.email));
  if (error) throw new Error(`email_caixas_conectadas: ${error.message}`);
  if (!cx?.length) return [];
  const rotuloPorCaixa = new Map<string, string>(
    cx.map((c: any) => [c.id, caixas.find((x) => x.email === String(c.email_caixa).toLowerCase())?.rotulo ?? c.email_caixa]),
  );

  const desde = new Date(agora - JANELA_MS).toISOString();
  const { data: th, error: e2 } = await admin.from("email_threads")
    .select("id, caixa_id, assunto, snippet, ultima_mensagem_em, ultima_mensagem_outgoing_em, nao_lido")
    .in("caixa_id", cx.map((c: any) => c.id))
    .eq("pasta", "inbox")
    .gte("ultima_mensagem_em", desde)
    .order("ultima_mensagem_em", { ascending: false })
    .limit(MAX_CONVERSAS);
  if (e2) throw new Error(`email_threads: ${e2.message}`);
  if (!th?.length) return [];

  // Remetente = a última mensagem RECEBIDA da conversa (a última pode ser a resposta dele).
  const remetente = new Map<string, { nome: string; email: string }>();
  for (let i = 0; i < th.length; i += LOTE_IN) {
    const lote = th.slice(i, i + LOTE_IN).map((t: any) => t.id);
    const { data: ms, error: e3 } = await admin.from("email_mensagens")
      .select("thread_id, from_nome, from_email, enviado_em")
      .in("thread_id", lote).eq("is_outgoing", false)
      .order("enviado_em", { ascending: false });
    if (e3) throw new Error(`email_mensagens: ${e3.message}`);
    for (const m of ms ?? []) {
      if (!remetente.has(m.thread_id)) remetente.set(m.thread_id, { nome: m.from_nome ?? "", email: m.from_email ?? "" });
    }
  }

  return th.map((t: any, i: number) => {
    const de = remetente.get(t.id) ?? { nome: "", email: "" };
    const ultima = new Date(t.ultima_mensagem_em).getTime();
    const sua = t.ultima_mensagem_outgoing_em ? new Date(t.ultima_mensagem_outgoing_em).getTime() : 0;
    return {
      id: i + 1,
      caixa: rotuloPorCaixa.get(t.caixa_id) ?? "",
      de_nome: String(de.nome ?? "").trim(),
      de_email: String(de.email ?? "").trim(),
      assunto: t.assunto ?? "",
      trecho: t.snippet ?? "",
      quando: t.ultima_mensagem_em,
      nao_lida: !!t.nao_lido,
      respondida: sua > 0 && sua >= ultima,
    };
  });
}

class Recusado extends Error {}

async function chamarIa(key: string, corpo: Record<string, unknown>, beta: string | null): Promise<any> {
  const ctrl = new AbortController();
  const relogio = setTimeout(() => ctrl.abort(), TEMPO_MAX_IA_MS);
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
    if (res.status < 500 && res.status !== 429) throw new Recusado(`anthropic ${res.status}: ${txt.slice(0, 300)}`);
    throw new Error(`anthropic ${res.status}: ${txt.slice(0, 200)}`);
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new Error(`anthropic: sem resposta em ${TEMPO_MAX_IA_MS / 1000} s`);
    throw e;
  } finally {
    clearTimeout(relogio);
  }
}

function jsonDaResposta(resp: any): unknown {
  if (resp?.stop_reason === "refusal") throw new Error("a IA recusou o pedido");
  if (resp?.stop_reason === "max_tokens") throw new Error("a resposta da IA foi cortada");
  const bloco = (resp?.content ?? []).find((b: any) => b?.type === "text" && typeof b.text === "string");
  if (!bloco) throw new Error("a IA não devolveu texto");
  return JSON.parse(bloco.text);
}

/** Saída estruturada (schema), não tool_choice forçado: os modelos novos recusam "tool"/"any". */
async function classificar(admin: any, conversas: ConversaEmail[], hoje: string) {
  const key = await getAnthropicKey(admin);
  if (!key) throw new Error("sem chave da Anthropic");
  const corpo = {
    max_tokens: 8000,
    system: SISTEMA_RESUMO,
    messages: [{ role: "user", content: JSON.stringify(entradaIa(conversas, hoje)) }],
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA_RESUMO } },
  };
  let resp;
  try {
    resp = await chamarIa(key, { model: MODELO_RESUMO, fallbacks: "default", ...corpo }, "server-side-fallback-2026-07-01");
  } catch (e) {
    // Pedido recusado pelo modelo/parâmetro (4xx): tenta o modelo do assistente, sem a reserva.
    if (!(e instanceof Recusado) || MODELO === MODELO_RESUMO) throw e;
    console.warn(`[resumo-email] ${MODELO_RESUMO} recusou (${(e as Error).message}); tentando ${MODELO}`);
    resp = await chamarIa(key, { model: MODELO, ...corpo }, null);
  }
  return lerResumoIa(jsonDaResposta(resp), conversas, limparSaidaIA);
}

export async function processarResumoEmail(
  admin: any, opts: { previa?: string | null; agora?: string | null } = {},
): Promise<Record<string, unknown>> {
  const previa = opts.previa === "1";
  const forcar = opts.agora === "1";
  const agora = Date.now();
  const hoje = hojeSP();
  const hora = spShift(agora).getUTCHours();
  if (!previa && !forcar && (hora < HORA_RESUMO || hora >= HORA_LIMITE)) return { resumos: 0, fora_do_horario: true };

  const donos = await donosComResumo(admin);
  if (!donos.length) return { resumos: 0 };

  // Só lê e-mail e chama a IA para quem ainda não recebeu hoje.
  const chaves = donos.map((d) => `resumo_email:${d.canon}:${hoje}`);
  const { data: feitos } = await admin.from("assistente_avisos").select("chave").in("chave", chaves);
  const jaFeito = new Set((feitos ?? []).map((f: any) => f.chave));
  const faltam = previa ? donos : donos.filter((d) => !jaFeito.has(`resumo_email:${d.canon}:${hoje}`));
  if (!faltam.length) return { resumos: 0 };

  const linha = previa ? null : await carregarLinha(admin);
  if (!previa && !linha) return { resumos: 0, erros: ["sem linha WhatsApp ativa"] };

  let resumos = 0;
  const erros: string[] = [];
  const previas: Array<{ canon: string; conversas: number; sem_ia: boolean; texto: string }> = [];
  for (const dono of faltam) {
    try {
      const conversas = await lerConversas(admin, dono.caixas, agora);
      let texto: string;
      let semIa = false;
      if (!conversas.length) {
        texto = textoResumo(chamarPor(dono), hoje, dono.caixas, conversas, { precisa_de_voce: [], agenda: [], confira: [], resolvido: [] });
      } else {
        try {
          texto = textoResumo(chamarPor(dono), hoje, dono.caixas, conversas, await classificar(admin, conversas, hoje));
        } catch (e) {
          // Antes das 9h, a próxima rodada tenta a IA de novo. Depois, vai sem ela.
          if (hora < HORA_SEM_IA && !forcar && !previa) throw e;
          semIa = true;
          texto = textoSemIa(chamarPor(dono), hoje, dono.caixas, conversas, (e as Error).message);
        }
      }
      if (previa) {
        previas.push({ canon: dono.canon, conversas: conversas.length, sem_ia: semIa, texto });
        continue;
      }
      if (await avisarUmaVez(admin, linha!, dono, `resumo_email:${dono.canon}:${hoje}`, "resumo_email", texto)) resumos++;
    } catch (e) {
      erros.push(`resumo_email ${dono.canon}: ${(e as Error).message}`);
    }
  }
  return { resumos, ...(previa ? { previas } : {}), ...(erros.length ? { erros } : {}) };
}
