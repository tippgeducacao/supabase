// Ficha tirada da conversa (10/12/2026): lê as conversas de WhatsApp com o Claude Haiku e guarda o que o
// lead já disse sobre si (graduação, onde trabalha, objetivo, objeções...) para a aba Jornada do lead.
// Regra, instrução do modelo e conferência do trecho em ./ficha.ts; mapa em docs/CRM Comercial.md.
//
// Quem chama: só o banco (pg_cron `crm-ficha-extracao`, de 5 em 5 min, com a chave de serviço).
// Cada rodada: marca as conversas que ganharam fala nova, recolhe os lotes que a Anthropic terminou e
// envia o próximo lote (Message Batches: metade do preço, resposta em minutos).
//
// A resposta e o log nunca trazem telefone nem texto de conversa: só contagens e o id do lote.

import Anthropic from "npm:@anthropic-ai/sdk@0.128.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { type Conversa, type Dependencias, type Estado, Falha, type Resultado, rodar } from "./ficha.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// O cron espera 60 s. A rodada não começa etapa nova depois de 30 s: o pg_net só solta a fila quando o
// lote dele termina, então rodada comprida atrasa os outros pedidos do banco.
const SEGUNDOS_DA_RODADA = 30;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try { await exigirAcesso(req, { servico: true }); } catch (e) { return respostaAcessoNegado(e, corsHeaders); }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Mesma ordem das outras IAs do sistema: chave cadastrada na tela de IA, depois o env.
  const chave = await supabase.from("ai_api_keys").select("api_key")
    .eq("provider", "anthropic").eq("is_active", true)
    .order("created_at", { ascending: false }).limit(1).maybeSingle()
    .then((r) => (r.data?.api_key ? String(r.data.api_key) : null), () => null)
    ?? Deno.env.get("ANTHROPIC_API_KEY") ?? null;
  if (!chave) return json({ ok: false, erro: "SEM_CHAVE_ANTHROPIC" }, 500);
  const ia = new Anthropic({ apiKey: chave, maxRetries: 1, timeout: 45_000 });

  const rpc = async <T>(nome: string, args: Record<string, unknown>, codigo: string): Promise<T> => {
    const r = await supabase.rpc(nome, args);
    if (r.error) throw new Falha(codigo);
    return r.data as T;
  };

  const agora = new Date();
  const dependencias: Dependencias = {
    agoraMs: () => Date.now(),
    ateMs: Date.now() + SEGUNDOS_DA_RODADA * 1000,
    primeiraRodadaDaHora: agora.getUTCMinutes() < 5,
    varrer: () => rpc<number>("crm_ficha_extracao_varrer", {}, "VARRER").then((n) => Number(n ?? 0)),
    estado: () => rpc<Estado>("crm_ficha_extracao_estado", {}, "ESTADO"),
    loteTerminou: async (lote) => {
      try {
        return (await ia.messages.batches.retrieve(lote)).processing_status === "ended";
      } catch {
        throw new Falha("LOTE_STATUS");
      }
    },
    resultados: async (lote) => {
      const lista: Resultado[] = [];
      try {
        for await (const r of await ia.messages.batches.results(lote)) {
          const res = r.result;
          if (res.type !== "succeeded") {
            lista.push({ custom_id: r.custom_id, tipo: res.type });
            continue;
          }
          const m = res.message;
          lista.push({
            custom_id: r.custom_id,
            tipo: "succeeded",
            parou: m.stop_reason,
            texto: m.content.filter((b): b is Anthropic.TextBlock => b.type === "text").map((b) => b.text).join(""),
            entrada: m.usage.input_tokens,
            saida: m.usage.output_tokens,
          });
        }
      } catch {
        throw new Falha("LOTE_RESULTADOS");
      }
      return lista;
    },
    falas: async (ids) => {
      const linhas = await rpc<{ id: number; falas: string }[]>("crm_ficha_extracao_falas", { p_ids: ids }, "FALAS");
      return new Map((linhas ?? []).map((l) => [Number(l.id), l.falas ?? ""]));
    },
    gravar: (lote, itens) => rpc<number>("crm_ficha_extracao_gravar", { p_lote: lote, p_itens: itens }, "GRAVAR").then((n) => Number(n ?? 0)),
    fechar: (lote, f) => rpc<null>("crm_ficha_extracao_fechar_lote", { p_lote: lote, p_resumo: f }, "FECHAR").then(() => undefined),
    proximas: async (limite) => {
      const linhas = await rpc<Conversa[]>("crm_ficha_extracao_proximas", { p_limite: limite }, "PROXIMAS");
      return (linhas ?? []).map((l) => ({ id: Number(l.id), fala_id: Number(l.fala_id), transcricao: l.transcricao }));
    },
    criarLote: async (pedidos) => {
      try {
        // `output_config` ainda não está nos tipos desta versão do SDK (mesmo molde do copiloto-reuniao).
        return (await ia.messages.batches.create({ requests: pedidos } as never)).id;
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new Falha("CHAVE_RECUSADA");
        if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(e.message)) throw new Falha("SEM_CREDITO");
        if (e instanceof Anthropic.RateLimitError) throw new Falha("LIMITE_DA_ANTHROPIC");
        if (e instanceof Anthropic.BadRequestError) throw new Falha("PEDIDO_RECUSADO");
        throw new Falha("LOTE_CRIAR");
      }
    },
    registrar: (lote, itens) => rpc<null>("crm_ficha_extracao_registrar_lote", { p_lote: lote, p_itens: itens }, "REGISTRAR").then(() => undefined),
  };

  try {
    const resumo = await rodar(dependencias);
    console.log(JSON.stringify({ fn: "crm-ficha-extracao", ...resumo }));
    return json({ ok: true, ...resumo });
  } catch (erro) {
    // Só o código nosso sai: erro do SDK ou do PostgREST pode trazer trecho de conversa.
    const codigo = erro instanceof Falha ? erro.codigo : "OPERACAO_INCOMPLETA";
    console.error("[crm-ficha-extracao]", codigo);
    // O vigia do TI (assistente-interno-whatsapp/alertaIa.ts, falhaDaFicha) lê daqui.
    const { error } = await supabase.from("crm_ficha_extracao_config")
      .update({ falha_codigo: codigo, falha_em: new Date().toISOString() }).eq("id", true);
    if (error) console.error("[crm-ficha-extracao] falha não registrada:", error.message);
    return json({ ok: false, erro: codigo }, 502);
  }
});
