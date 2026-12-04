// crm-chegada-rastro-ia — análise por IA das chegadas "Sem rastreio" (Gerenciar CRM › Histórico › Chegadas, 04/12/2026).
//
// A tela manda os ids (até 10) das chegadas sem UTM que as regras fixas (rastroDeduzido.ts) não explicaram.
// Aqui: confere quem chama, reserva a vaga no banco (`crm_chegada_rastro_ia_reservar`: só com a análise ligada,
// respeita o teto do dia e nunca analisa a mesma chegada duas vezes), lê o envio, tira o dado pessoal
// (`_shared/rastroChegadaIa.ts`) e pede ao Claude Haiku 5.5 (barato e rápido, decisão do José: "limite pra não gastar
// muito token") a dedução. O resultado fica em `crm_chegada_rastro_ia` e aparece no balão da coluna "De onde veio".
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.2";
import { corsHeaders } from "../_shared/cors.ts";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import {
  FERRAMENTA_RASTRO,
  type MaterialChegada,
  montarPedido,
  normalizarDeducao,
  SISTEMA_RASTRO,
} from "../_shared/rastroChegadaIa.ts";

const MODELO = "claude-haiku-5-5";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONCLUSAO_REGRAS =
  "nenhuma pista (sem site de origem, sem app reconhecido, sem marca de clique recente, sem UTM no link e sem cadastro anterior com UTM)";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

const admin = () => createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function chaveAnthropic(db: ReturnType<typeof admin>): Promise<string | null> {
  try {
    const { data } = await db
      .from("ai_api_keys")
      .select("api_key")
      .eq("provider", "anthropic")
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data?.api_key) return data.api_key as string;
  } catch (e) {
    console.error("[crm-chegada-rastro-ia] chave no banco", e); // cai na variável de ambiente
  }
  return Deno.env.get("ANTHROPIC_API_KEY") ?? null;
}

async function analisar(chave: string, pedido: string) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 60_000);
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: ctrl.signal,
      headers: { "x-api-key": chave, "anthropic-version": "2023-06-01", "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODELO,
        max_tokens: 1500,
        output_config: { effort: "low" },
        system: SISTEMA_RASTRO,
        tools: [FERRAMENTA_RASTRO],
        tool_choice: { type: "tool", name: FERRAMENTA_RASTRO.name },
        messages: [{ role: "user", content: pedido }],
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
    const body = await res.json();
    if (body.stop_reason === "refusal") throw new Error("a IA recusou analisar");
    const uso = body.content?.find((c: { type: string }) => c.type === "tool_use");
    const deducao = normalizarDeducao(uso?.input);
    if (!deducao) throw new Error("resposta sem dedução");
    return { deducao, entrada: body.usage?.input_tokens ?? null, saida: body.usage?.output_tokens ?? null };
  } finally {
    clearTimeout(t);
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  let usuarioId: string;
  try {
    const quem = await exigirAcesso(req, { usuario: true, rpcPermissao: "crm_gerenciar_paginas_pode" });
    if (quem.tipo !== "usuario") return json({ ok: false, error: "Só colaborador logado" }, 403);
    usuarioId = quem.usuarioId;
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  try {
    const { ids } = await req.json().catch(() => ({ ids: null }));
    const lista = Array.isArray(ids) ? [...new Set(ids.filter((x: unknown) => typeof x === "string" && UUID.test(x)))].slice(0, 10) : [];
    if (!lista.length) return json({ ok: false, error: "Nenhuma chegada válida" }, 400);

    const db = admin();
    const { data: reservados, error: eRes } = await db.rpc("crm_chegada_rastro_ia_reservar", { p_ids: lista, p_usuario: usuarioId });
    if (eRes) throw new Error(`reserva: ${eRes.message}`);
    const ids10 = (reservados ?? []) as string[];
    if (!ids10.length) return json({ ok: true, analisadas: 0 });

    const chave = await chaveAnthropic(db);
    const { data: material, error: eMat } = await db.rpc("crm_chegada_rastro_ia_material", { p_ids: ids10 });
    if (eMat || !chave) {
      const erro = !chave ? "Chave da Anthropic não configurada" : `material: ${eMat?.message}`;
      await db.from("crm_chegada_rastro_ia").update({ status: "erro", erro, concluido_em: new Date().toISOString() }).in("log_id", ids10);
      return json({ ok: false, error: erro }, 500);
    }

    let feitas = 0;
    await Promise.all(
      ((material ?? []) as MaterialChegada[]).map(async (m) => {
        try {
          const r = await analisar(chave, montarPedido(m, CONCLUSAO_REGRAS));
          await db.from("crm_chegada_rastro_ia").update({
            status: "ok", rotulo: r.deducao.rotulo, explicacao: r.deducao.explicacao, certeza: r.deducao.certeza,
            modelo: MODELO, tokens_entrada: r.entrada, tokens_saida: r.saida, concluido_em: new Date().toISOString(),
          }).eq("log_id", m.id);
          feitas++;
        } catch (e) {
          console.error("[crm-chegada-rastro-ia]", m.id, e);
          await db.from("crm_chegada_rastro_ia").update({
            status: "erro", modelo: MODELO, erro: (e instanceof Error ? e.message : String(e)).slice(0, 500), concluido_em: new Date().toISOString(),
          }).eq("log_id", m.id);
        }
      }),
    );
    return json({ ok: true, analisadas: feitas, reservadas: ids10.length });
  } catch (e) {
    console.error("[crm-chegada-rastro-ia]", e);
    return json({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
