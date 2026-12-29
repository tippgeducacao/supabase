// eduq-api-matriculas
// Puxa a consulta 6 da API oficial do EDUQ — "STATUS DOS ALUNOS" — e atualiza
// public.eduq_matriculas (situação de cada matrícula: Confirmada, Trancada, Cancelada…).
//
// Por que existe (29/12/2026): a tabela vinha do n8n (`eduq-sync-alunos`), que parou de
// responder em 08/10/2026 — o endereço do n8n passou a ser o do Agente SDR, sem esse fluxo — e
// em 08/12 o n8n saiu do sistema sem que nada assumisse as matrículas. Ficaram congeladas
// por 82 dias: a EDUQ tinha 10 trancadas e o sistema mostrava 5. Pergunta do Rafael: "mas pq
// parou? precisamos retomar isso, não pode acontecer do nada parar".
//
//   POST /emissao-consulta-personalizada/obter-dados
//   headers: Content-Type + token-auth: <token>
//   body: {"Token": <token>, "ConsultaPersonalizada": {"Id": 6},
//          "Filtros": [{"Chave":"situacoes_matricula_cp","Valor":""},
//                      {"Chave":"curso_ids_cp","Valor":""},
//                      {"Chave":"turma_montada_ids_cp","Valor":""},
//                      {"Chave":"data_referencia_cp","Valor":""}]}
//   colunas (29/12/2026): id_aluno, nome_aluno, cpf, curso, turma_periodo_atual,
//          status_matricula (código), data_matricula, data_status, motivo_cancelamento_trancamento
//
// ⚠️ `data_referencia_cp` PREENCHIDO devolve só quem MUDOU de situação naquele dia (testado: 1
//    linha). Vazio devolve todas as matrículas (2.263 em 29/12/2026). Todas as chaves vão no corpo,
//    mesmo vazias: a API dá HTTP 500 se faltar uma (lição da consulta 11, chamado #13642).
// ⚠️ Rate limit: 1 chamada a cada 5 minutos POR CONSULTA. O cron é de 2 em 2 horas, no :15.
// ⚠️ Trava: se a EDUQ devolver menos da metade do que já foi sincronizado pela API, nada é
//    gravado (resposta parcial não pode "desmatricular" ninguém). Ver eduq_api_matriculas_upsert.
//
// Deploy: git push (deploy-edges.yml). NUNCA "Deploy" do Dokploy.
// Envs: EDUQ_API_TOKEN (obrigatória), EDUQ_API_BASE (opcional),
//       EDUQ_CONSULTA_MATRICULAS_ID (opcional, default 6).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { type ItemMatricula, paraItem } from "./mapear.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-webhook-secret, x-trigger",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const EDUQ_BASE = (Deno.env.get("EDUQ_API_BASE") ?? "https://apisistema.eduqtecnologia.com.br").replace(/\/$/, "");
const EDUQ_TOKEN = Deno.env.get("EDUQ_API_TOKEN") ?? "";
const CONSULTA_ID = Number(Deno.env.get("EDUQ_CONSULTA_MATRICULAS_ID") ?? "6");

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function buscarMatriculas(): Promise<Record<string, unknown>[]> {
  const body = {
    Token: EDUQ_TOKEN,
    ConsultaPersonalizada: { Id: CONSULTA_ID },
    Filtros: [
      { Chave: "situacoes_matricula_cp", Valor: "" },
      { Chave: "curso_ids_cp", Valor: "" },
      { Chave: "turma_montada_ids_cp", Valor: "" },
      { Chave: "data_referencia_cp", Valor: "" },
    ],
  };
  const res = await fetch(`${EDUQ_BASE}/emissao-consulta-personalizada/obter-dados`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "token-auth": EDUQ_TOKEN },
    body: JSON.stringify(body),
  });
  const bruto = await res.text();
  if (!res.ok) {
    // 500 aqui é quase sempre o rate limit de 5 min ou chave de filtro nova do lado da EDUQ.
    throw new Error(`EDUQ HTTP ${res.status}: ${bruto.slice(0, 300)}`);
  }
  let j: { sucesso?: boolean; resultado?: unknown };
  try {
    j = JSON.parse(bruto);
  } catch {
    throw new Error(`EDUQ devolveu algo que não é JSON: ${bruto.slice(0, 300)}`);
  }
  if (j.sucesso === false) throw new Error(`EDUQ sucesso=false: ${String(j.resultado).slice(0, 300)}`);
  let r: unknown = j.resultado;
  // A consulta 5 devolve o array como STRING; a 11, como lista. Aceitamos os dois.
  if (typeof r === "string") {
    try { r = JSON.parse(r); } catch { throw new Error("resultado veio string e não é JSON"); }
  }
  return Array.isArray(r) ? (r as Record<string, unknown>[]) : [];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Só o sistema (cron eduq-api-matriculas-2h): a consulta gasta a janela de 5 min da EDUQ e
  // grava CPF de aluno.
  try {
    await exigirAcesso(req, { servico: true });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const t0 = Date.now();
  const supabase = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");
  // Rastro da última execução: é onde se confere, sem abrir log de container, se a
  // sincronização está viva (o que faltou entre 08/10 e 29/12).
  const registrar = (resultado: Record<string, unknown>) =>
    supabase.from("eduq_api_config").upsert({
      chave: "matriculas_ultima_execucao",
      valor: JSON.stringify({ ...resultado, em: new Date().toISOString() }),
      atualizado_em: new Date().toISOString(),
    }, { onConflict: "chave" });

  try {
    if (!EDUQ_TOKEN) throw new Error("EDUQ_API_TOKEN não configurada");

    const linhas = await buscarMatriculas();
    const itens = linhas.map(paraItem).filter((i): i is ItemMatricula => i !== null);

    const { data, error } = await supabase.rpc("eduq_api_matriculas_upsert", { p_itens: itens });
    if (error) throw new Error(`eduq_api_matriculas_upsert: ${error.message}`);
    const r = (data ?? {}) as Record<string, unknown>;

    const resposta = {
      ok: r.ok !== false,
      consulta_id: CONSULTA_ID,
      recebidas: linhas.length,
      descartadas: linhas.length - itens.length,
      // Nomes de coluna da 1ª linha: é como se confere, sem ler dado de aluno, se a EDUQ
      // mudou o formato da consulta.
      colunas: linhas.length ? Object.keys(linhas[0]) : [],
      ...r,
      duracao_ms: Date.now() - t0,
    };
    await registrar(resposta);
    return json(resposta, resposta.ok ? 200 : 500);
  } catch (e) {
    const resposta = { ok: false, erro: e instanceof Error ? e.message : String(e), duracao_ms: Date.now() - t0 };
    await registrar(resposta);
    return json(resposta, 500);
  }
});
