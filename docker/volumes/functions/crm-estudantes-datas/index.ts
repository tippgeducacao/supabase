// crm-estudantes-datas: mantém a data de formatura de cada estudante (funil 2.5 ESTUDANTES).
//
// Cron 'crm-estudantes-datas' (10 min). Pega quem teve novidade (a IA anotou, alguém corrigiu o campo do contato,
// um retorno de formatura foi agendado), calcula com a mesma régua da IA e grava. Não envia mensagem nem move card:
// quem move são as automações visíveis do CRM, avisadas pelo banco quando a data muda.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { calcular, limiteDeHoje, type Calculado, type Pendente } from "./situacao.ts";

const LOTE = 300;
/** Cada gravação pode mover cards: pedaço pequeno cabe com folga no limite de 8 s do banco. */
const PEDACO = 20;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  try {
    await exigirAcesso(req, { servico: true });
  } catch (e) {
    return respostaAcessoNegado(e);
  }

  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const agora = new Date();
  const limite = limiteDeHoje(agora);

  const { data, error } = await supabase.rpc("crm_estudantes_pendentes", { p_limite: LOTE });
  if (error) {
    console.error("[crm-estudantes-datas] pendentes:", error.message);
    return json({ error: error.message }, 500);
  }
  const pendentes = (data ?? []) as Pendente[];
  const itens = pendentes.map((p) => calcular(p, agora)).filter((c): c is Calculado => c !== null);

  let gravados = 0;
  const erros: string[] = [];
  // Roda ao menos uma vez, mesmo sem novidade: é o que atualiza quem passou a caber no prazo.
  for (let i = 0; i === 0 || i < itens.length; i += PEDACO) {
    const r = await supabase.rpc("crm_estudantes_gravar", { p_itens: itens.slice(i, i + PEDACO), p_prazo: limite });
    if (r.error) {
      console.error("[crm-estudantes-datas] gravar:", r.error.message);
      erros.push(r.error.message);
    } else gravados += Number(r.data ?? 0);
  }
  return json({ pendentes: pendentes.length, gravados, aguardando: pendentes.length - itens.length, erros }, erros.length ? 500 : 200);
});
