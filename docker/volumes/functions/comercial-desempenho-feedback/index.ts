// Feedback semanal do Painel de Desempenho Comercial (etapa 3, 10/12/2026).
// O sistema calcula, a IA escreve (especificação do João, capítulo 12): recebe só os números
// agregados da pessoa e devolve resumo, reconhecimentos, pontos de ação, plano e perguntas.
// Resposta fora do formato: nova tentativa; número que não existe na entrada ou IA fora do ar:
// textos-modelo do Anexo B (o motivo fica gravado no relatório).
//
// Quem chama:
//   · o banco (pg_cron `comercial-desempenho-feedback-gerar`, terça 21h05 a 00h55, a cada 10 min,
//     chave de serviço): gera até 3 pessoas da última semana fechada que ainda não têm relatório.
//     Responde 202 na hora e escreve em segundo plano (pg_net não fica preso).
//   · a tela (gestor ou quem vê todos): { semana, usuario_id } = gerar de novo, só antes de publicar.
// Mapa: docs/Painel de Desempenho Comercial.md.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { modeloVigente, SONNET_ATUAL, textoDaResposta } from "../_shared/claudeModelo.ts";
import { tirarTravessao } from "../_shared/limparSaidaIA.ts";
import { type Base, montarEntrada, type Entrada, type Unidade } from "./entrada.ts";
import { conferirSaida, duasCasas, type Saida } from "./conferir.ts";
import { completarPontos, textosModelo } from "./modelos.ts";
import { ORIENTACOES, promptDoSistema, SCHEMA_SAIDA, VERSAO_PROMPT } from "./prompt.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODELO = modeloVigente(Deno.env.get("COMERCIAL_DESEMPENHO_MODEL"), SONNET_ATUAL);
// Uma chamada da IA; duas tentativas cabem antes do limite de ~100 s do Cloudflare.
const TIMEOUT_MS = 40_000;
const POR_RODADA = 3;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente sem os tipos do banco (RPCs novas)
type Db = any;

async function chaveAnthropic(db: Db): Promise<string | null> {
  const { data } = await db
    .from("ai_api_keys").select("api_key")
    .eq("provider", "anthropic").eq("is_active", true)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  return (data?.api_key as string | undefined) ?? null;
}

type RespostaIA = { ok: true; json: unknown } | { ok: false; motivo: string };

async function chamarIA(apiKey: string, entrada: Entrada): Promise<RespostaIA> {
  const pedir = (reserva: boolean) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        ...(reserva ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODELO,
        max_tokens: 4000,
        ...(reserva ? { fallbacks: "default" } : {}),
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA_SAIDA } },
        system: promptDoSistema(entrada.funcao),
        messages: [{ role: "user", content: JSON.stringify(entrada) }],
      }),
    });
  try {
    let res = await pedir(true);
    if (res.status === 400) {
      const txt = await res.clone().text();
      // A reserva do servidor é beta: se a conta não aceitar, segue sem ela.
      if (/fallback/i.test(txt)) res = await pedir(false);
    }
    if (!res.ok) {
      console.error("[comercial-desempenho-feedback] IA", res.status, (await res.text()).slice(0, 300));
      return { ok: false, motivo: `IA respondeu ${res.status}` };
    }
    const data = await res.json();
    if (data?.stop_reason === "refusal") return { ok: false, motivo: "IA recusou" };
    if (data?.stop_reason === "max_tokens") return { ok: false, motivo: "resposta da IA cortada" };
    const bruto = textoDaResposta(data);
    try {
      return { ok: true, json: JSON.parse(bruto.slice(bruto.indexOf("{"), bruto.lastIndexOf("}") + 1)) };
    } catch {
      return { ok: false, motivo: "IA respondeu fora do formato" };
    }
  } catch (e) {
    return { ok: false, motivo: e instanceof Error && e.name === "TimeoutError" ? "IA demorou demais" : "falha ao chamar a IA" };
  }
}

// Sem travessão e com 2 casas em todo número que tem casa decimal.
const t = (x: string) => duasCasas(tirarTravessao(x));
const limpar = (s: Saida): Saida => ({
  resumo: t(s.resumo),
  reconhecimentos: s.reconhecimentos.map((r) => ({ ...r, texto: t(r.texto) })),
  pontos_acao: s.pontos_acao.map((p) => ({ ...p, texto: t(p.texto), impacto: t(p.impacto) })),
  plano: s.plano.map((p) => ({ ...p, acao: t(p.acao), meta_proxima_semana: t(p.meta_proxima_semana), frequencia: t(p.frequencia) })),
  perguntas_one_on_one: s.perguntas_one_on_one.map(t),
});

interface Gerado {
  usuario_id: string;
  origem: "ia" | "modelo";
  motivo?: string | null;
}

async function gerarUma(admin: Db, apiKey: string | null, semana: string, usuario: string,
  autor: string | null, substituir: boolean): Promise<Gerado> {
  const { data: base, error } = await admin.rpc("comercial_desempenho_feedback_base", { p_semana: semana, p_usuario: usuario });
  if (error) throw new Error(`base: ${error.message}`);
  if (!base) throw new Error("pessoa fora do painel nesta semana");
  const b = base as Base;
  const entrada = montarEntrada(b);
  const unidades: Record<string, Unidade> = Object.fromEntries(b.indicadores.map((i) => [i.codigo, i.unidade]));
  const principal = b.indicadores.find((i) => i.principal)?.codigo;

  let saida: Saida | null = null;
  let motivo: string | null = apiKey ? null : "sem chave da Anthropic ativa";
  for (let tentativa = 1; apiKey && tentativa <= 2 && !saida; tentativa++) {
    const r = await chamarIA(apiKey, entrada);
    if (!r.ok) { motivo = r.motivo; continue; }
    const c = conferirSaida(r.json, entrada, ORIENTACOES[entrada.funcao] ?? "");
    if (c.ok) { saida = limpar(c.saida); break; }
    motivo = c.motivo;
    if (c.motivo.startsWith("número")) break; // número inventado: direto para os modelos (capítulo 12)
  }
  const origem: "ia" | "modelo" = saida ? "ia" : "modelo";
  const modelo = textosModelo(entrada, unidades, principal);
  // Indicador amarelo/vermelho que a IA deixou sem ponto de ação ganha o do modelo.
  const texto = saida ? completarPontos(saida, modelo) : modelo;

  const { error: eg } = await admin.rpc("comercial_desempenho_feedback_gravar", {
    p_semana: semana,
    p_usuario: usuario,
    p_autor: autor,
    p_substituir: substituir,
    p_dados: {
      resumo: texto.resumo,
      reconhecimentos: texto.reconhecimentos,
      pontos_acao: texto.pontos_acao,
      perguntas: texto.perguntas_one_on_one,
      plano: texto.plano,
      caminho_meta: entrada.caminho_meta,
      entrada,
      texto_original: texto,
      origem_texto: origem,
      motivo_modelo: origem === "modelo" ? motivo : null,
      versao_prompt: VERSAO_PROMPT,
      modelo_ia: origem === "ia" ? MODELO : null,
    },
  });
  if (eg) throw Object.assign(new Error(eg.message), { code: eg.code });
  return { usuario_id: usuario, origem, motivo: origem === "modelo" ? motivo : null };
}

/** Trabalho que continua depois da resposta (EdgeRuntime.waitUntil); sem o runtime, espera. */
async function emSegundoPlano(trabalho: Promise<void>): Promise<void> {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) runtime.waitUntil(trabalho);
  else await trabalho;
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  let quem;
  try {
    quem = await exigirAcesso(req, { usuario: true, servico: true });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }
  const admin = createClient(SUPABASE_URL, SERVICE_KEY);
  const body = (await req.json().catch(() => ({}))) as { semana?: unknown; usuario_id?: unknown } | null;

  if (quem.tipo === "servico") {
    const semana = typeof body?.semana === "string" && DATA.test(body.semana) ? body.semana : null;
    const { data: pend, error } = await admin.rpc("comercial_desempenho_feedback_pendentes", { p_semana: semana, p_limite: POR_RODADA });
    if (error) return json({ error: error.message }, 500);
    const lista = (pend ?? []) as Array<{ semana_inicio: string; usuario_id: string }>;
    if (!lista.length) return json({ pendentes: 0 });
    await emSegundoPlano((async () => {
      const apiKey = await chaveAnthropic(admin);
      const res = await Promise.allSettled(lista.map((p) => gerarUma(admin, apiKey, p.semana_inicio, p.usuario_id, null, false)));
      const resumo = res.map((r) => (r.status === "fulfilled" ? r.value.origem : `erro: ${(r.reason as Error)?.message}`));
      console.log("[comercial-desempenho-feedback] rodada", JSON.stringify(resumo));
    })());
    return json({ pendentes: lista.length }, 202);
  }

  if (quem.tipo !== "usuario") return json({ error: "Acesso negado." }, 403);
  const semana = String(body?.semana ?? "");
  const usuario = String(body?.usuario_id ?? "");
  if (!DATA.test(semana) || !UUID.test(usuario)) return json({ error: "Informe a semana e a pessoa." }, 400);

  const doUsuario = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: `Bearer ${quem.token}` } } });
  const { data: pode, error: ep } = await doUsuario.rpc("comercial_desempenho_pode_gerir", { p_semana: semana, p_usuario: usuario });
  if (ep || pode !== true) return json({ error: "Você não pode gerar o feedback desta pessoa." }, 403);

  // Antes de pagar a IA: publicado não se reescreve (o banco recusaria só depois da chamada) e
  // clique repetido no mesmo minuto não gera de novo.
  const { data: atual } = await admin.from("comercial_desempenho_relatorios")
    .select("status, gerado_em").eq("semana_inicio", semana).eq("usuario_id", usuario).maybeSingle();
  if (atual && atual.status !== "gerado") {
    return json({ error: "Este feedback já foi publicado e não pode ser escrito de novo." }, 409);
  }
  if (atual?.gerado_em && Date.now() - new Date(atual.gerado_em).getTime() < 60_000) {
    return json({ error: "O feedback acabou de ser escrito. Espere um minuto para gerar de novo." }, 429);
  }

  try {
    const r = await gerarUma(admin, await chaveAnthropic(admin), semana, usuario, quem.usuarioId, true);
    return json(r);
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === "PT409") return json({ error: (e as Error).message }, 409);
    console.error("[comercial-desempenho-feedback]", (e as Error)?.message);
    return json({ error: "Não foi possível gerar o feedback agora. Tente de novo em instantes." }, 500);
  }
});
