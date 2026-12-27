// Ideias comprovadas: a IA lê o contexto das mensagens enviadas · 27/12/2026, pedido do usuário.
//
// O cron de hora em hora (migration 20261227130100) chama esta edge com a chave de serviço; quem vê o
// painel também pode chamar pelo botão "Ler contexto agora". Ela pega as amostras que a IA ainda não leu
// (`ideias_contexto_pendentes`, as mais enviadas primeiro), manda em lotes para o modelo e grava em
// `ideias_contexto_ia`. A amostra é o texto mais enviado em cada disparo (template × número × dia), com o
// nome do lead trocado por {nome}; a regra do banco já deu um contexto provisório, a IA substitui.
// Só lê mensagens que o próprio comercial enviou e grava a classificação; não envia nada a ninguém.
// Desde 27/12 também lê, para cada reunião creditada a um disparo, a conversa entre o disparo e o
// agendamento (`ideias_gatilhos_pendentes`, telefone e e-mail já trocados no banco) e grava o motivo do
// agendamento em `ideias_gatilho_reuniao`. As mensagens vêm primeiro; as conversas usam o tempo que sobra.
// Ver docs/Dashboard Comercial.md → "Ideias comprovadas".

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { chaveAnthropic, pedirJson } from "../_shared/ideiasIa.ts";
import {
  SCHEMA, SCHEMA_GATILHO, SISTEMA, SISTEMA_GATILHO, lerResposta, lerRespostaGatilho, montarPedido,
  montarPedidoGatilho, temFalaDoLead, type GatilhoPendente, type Pendente,
} from "./classificar.ts";

const MODELO = Deno.env.get("IDEIAS_CONTEXTO_MODEL") ?? "claude-sonnet-5-6";
const LOTE = 20;
// Cabe em ~100 s do Cloudflare com folga: 6 lotes de 20.
const MAX_POR_CHAMADA = 120;
const LOTE_CONVERSAS = 10;
const MAX_CONVERSAS = 30;
// Não começa lote novo depois disto (o lote leva até 40 s).
const ORCAMENTO_MS = 55_000;

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  try {
    // Cron (chave de serviço) ou quem vê o painel (mesma régua da tela). IA paga: nunca sem login.
    await exigirAcesso(req, { servico: true, usuario: true, rpcPermissao: "disp_atrib_pode_ver" });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const corpo = await req.json().catch(() => ({}));
  const limite = Math.max(1, Math.min(Number(corpo?.limite) || MAX_POR_CHAMADA, MAX_POR_CHAMADA));
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const inicio = Date.now();
  const temTempo = () => Date.now() - inicio < ORCAMENTO_MS;
  try {
    const { data, error } = await admin.rpc("ideias_contexto_pendentes", { p_limite: limite });
    if (error) throw new Error(error.message);
    const pendentes = (data ?? []) as Pendente[];

    let apiKey: string | null = null;
    const chave = async () => (apiKey ??= await chaveAnthropic(admin));
    let lidas = 0;
    const falhas: string[] = [];
    for (let i = 0; i < pendentes.length && temTempo(); i += LOTE) {
      const lote = pendentes.slice(i, i + LOTE);
      try {
        const resposta = await pedirJson<{ itens?: unknown[] }>({
          apiKey: await chave(), modelo: MODELO, sistema: SISTEMA, pedido: montarPedido(lote), schema: SCHEMA,
          maxTokens: 6000, esforco: "low", timeoutMs: 40_000,
        });
        const linhas = lerResposta(lote, resposta).map((c) => ({ ...c, modelo: MODELO, classificado_em: new Date().toISOString() }));
        if (linhas.length) {
          const { error: e2 } = await admin.from("ideias_contexto_ia").upsert(linhas, { onConflict: "amostra_hash" });
          if (e2) throw new Error(e2.message);
          lidas += linhas.length;
        }
      } catch (e) {
        // Um lote ruim não perde os outros: fica pendente e volta na próxima hora.
        falhas.push((e as Error).message);
        console.error("ideias-contexto-classificar: lote", i / LOTE, (e as Error).message);
      }
    }

    // O que fez agendar: só com o tempo que sobrou das mensagens.
    let conversas = 0;
    if (temTempo()) {
      const { data: gp, error: eg } = await admin.rpc("ideias_gatilhos_pendentes", { p_limite: MAX_CONVERSAS, p_dias: 30 });
      if (eg) falhas.push(eg.message);
      const todas = (gp ?? []) as GatilhoPendente[];
      // Sem fala do lead não há o que ler: grava "outro" para não voltar toda hora.
      const vazias = todas.filter((g) => !temFalaDoLead(g.conversa)).map((g) => ({
        agendamento_id: g.agendamento_id, template_name: g.template_name, disparo_dia: g.disparo_dia, faixa: g.faixa,
        gatilho: "outro", resumo: "Conversa sem fala do lead registrada", modelo: null, classificado_em: new Date().toISOString(),
      }));
      if (vazias.length) await admin.from("ideias_gatilho_reuniao").upsert(vazias, { onConflict: "agendamento_id" });
      const comFala = todas.filter((g) => temFalaDoLead(g.conversa));
      for (let i = 0; i < comFala.length && temTempo(); i += LOTE_CONVERSAS) {
        const lote = comFala.slice(i, i + LOTE_CONVERSAS);
        try {
          const resposta = await pedirJson<{ itens?: unknown[] }>({
            apiKey: await chave(), modelo: MODELO, sistema: SISTEMA_GATILHO, pedido: montarPedidoGatilho(lote),
            schema: SCHEMA_GATILHO, maxTokens: 3000, esforco: "low", timeoutMs: 40_000,
          });
          const linhas = lerRespostaGatilho(lote, resposta).map((g) => ({ ...g, modelo: MODELO, classificado_em: new Date().toISOString() }));
          if (linhas.length) {
            const { error: e3 } = await admin.from("ideias_gatilho_reuniao").upsert(linhas, { onConflict: "agendamento_id" });
            if (e3) throw new Error(e3.message);
            conversas += linhas.length;
          }
        } catch (e) {
          falhas.push((e as Error).message);
          console.error("ideias-contexto-classificar: conversas", i / LOTE_CONVERSAS, (e as Error).message);
        }
      }
    }
    return json({ lidas, pendentes: pendentes.length - lidas, conversas, falhas: falhas.slice(0, 3) });
  } catch (e) {
    console.error("ideias-contexto-classificar:", (e as Error).message);
    return json({ erro: "Não deu para ler o contexto agora." }, 422);
  }
});
