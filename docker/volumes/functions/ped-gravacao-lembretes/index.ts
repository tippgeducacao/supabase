// ped-gravacao-lembretes: mensagens automáticas ao PROFESSOR que grava um módulo EAD
// (23/12/2026; régua aprovada pelo Rafael antes de ir ao ar).
//
// O QUANDO de cada mensagem NÃO mora aqui: é o plano do banco (`_ped_gravacao_plano`, migration
// 20261228115216), o mesmo que a tela Cronograma EAD → "Mensagens ao professor" mostra. Esta edge
// só pergunta o que está devido (`ped_gravacao_lembretes_devidos`), RESERVA cada envio
// (`ped_gravacao_lembrete_reservar` trava a linha e confere o plano de novo), manda o modelo pela
// Graph API do número do Pedagógico, registra (`ped_gravacao_lembrete_registrar`) e espelha a
// mensagem no SAC do pedagógico.
//
// Duas portas:
//  · cron de 15 em 15 min, 8h às 20h45 de Brasília (cabeçalho X-Cron-Token, segredo em app_secrets:
//    a chave de service role do banco está inválida, ver docs/Infraestrutura e Deploy.md);
//  · a tela, logo depois de "Programar mensagens" (usuário do Pedagógico), só aquele convite, para a
//    confirmação sair na hora.
//
// Modo DESLIGADO (ped_configuracoes.gravacao_ead_lembretes_mode = 'off', o padrão): devolve o que
// SAIRIA e não reserva nem registra nada. Diferente do dispatch-gravacao-convite antigo, que em
// "off" fingia o envio e gastava as tentativas.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { getSegredo } from "../_shared/segredos.ts";
import { formatPhone, META_GRAPH, renderModelo } from "../_shared/podcastEnvio.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SEND_DELAY_MS = 200;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");

  let chamador;
  try {
    chamador = await exigirAcesso(req, {
      usuario: true,
      servico: true,
      segredo: { cabecalho: "X-Cron-Token", valor: await getSegredo(admin as any, "PED_GRAVACAO_EAD_CRON_TOKEN") },
    });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const body = await req.json().catch(() => ({} as any));
  let soConvite: string | null = body?.convite_id ? String(body.convite_id) : null;

  // Pela tela: só quem é do Pedagógico, e só o convite que acabou de programar.
  if (chamador.tipo === "usuario") {
    const { data: pode } = await admin.rpc("user_can_access_pedagogico", { _user_id: chamador.usuarioId });
    if (pode !== true) return json({ ok: false, error: "sem permissão (pedagógico)" }, 403);
    if (!soConvite) return json({ ok: false, error: "convite_id obrigatório" }, 400);
  }

  try {
    const { data: modo } = await admin.rpc("ped_gravacao_lembretes_modo");
    const { data: devidos, error: dErr } = await admin.rpc("ped_gravacao_lembretes_devidos", { p_convite_id: soConvite });
    if (dErr) throw new Error(`ped_gravacao_lembretes_devidos: ${dErr.message}`);
    const lista = (devidos ?? []) as Array<{ convite_id: string; chave: string; modelo: string | null; situacao: string; detalhe: string | null }>;

    if (modo !== "on") {
      return json({ ok: true, modo: "off", sairiam: lista.filter((d) => d.situacao === "devida"), aguardando: lista.filter((d) => d.situacao !== "devida") });
    }

    const { data: waRow, error: waErr } = await admin.rpc("get_wa_account_pedagogico");
    const wa = Array.isArray(waRow) ? waRow[0] : waRow;
    if (waErr || !wa?.phone_number_id || !wa?.access_token) {
      return json({ ok: false, error: `conta de WhatsApp do pedagógico: ${waErr?.message ?? "incompleta"}` }, 500);
    }

    const r = { enviados: 0, falhas: 0, aguardando: 0, pulados_corrida: 0 };
    for (const d of lista) {
      if (d.situacao !== "devida") { r.aguardando++; continue; }
      const { data: res } = await admin.rpc("ped_gravacao_lembrete_reservar", { p_convite_id: d.convite_id, p_chave: d.chave });
      if (!res) { r.pulados_corrida++; continue; } // outra rodada pegou, ou o estado mudou

      const to = formatPhone(res.telefone);
      const params = ((res.parametros ?? []) as string[]).map((t) => ({ type: "text", text: String(t) }));
      const corpo = renderModelo(res.corpo, params as any) || res.modelo;
      if (!to) {
        await admin.rpc("ped_gravacao_lembrete_registrar", {
          p_convite_id: d.convite_id, p_chave: d.chave, p_status: "falhou", p_detalhe: "WhatsApp do professor inválido", p_corpo: corpo,
        });
        r.falhas++;
        continue;
      }

      let wamid: string | null = null;
      let erro: string | null = null;
      try {
        const resp = await fetch(`${META_GRAPH}/${wa.phone_number_id}/messages`, {
          method: "POST",
          headers: { Authorization: `Bearer ${wa.access_token}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            messaging_product: "whatsapp", to, type: "template",
            template: { name: res.modelo, language: { code: res.idioma || "pt_BR" }, components: [{ type: "body", parameters: params }] },
          }),
        });
        const out = await resp.json().catch(() => ({} as any));
        if (resp.ok) wamid = out?.messages?.[0]?.id ?? null;
        else erro = `${resp.status} ${out?.error?.message ?? "Meta recusou"}`;
      } catch (fe) {
        erro = `fetch: ${String(fe)}`;
      }

      // O registro é o que impede o reenvio: se não gravar, tenta mais uma vez. Se ainda assim
      // falhar, a reserva vence em 30 min e vira "falhou (sem confirmação)" no plano: ninguém
      // reenvia sozinho uma mensagem que a Meta pode ter entregue.
      const registro = {
        p_convite_id: d.convite_id, p_chave: d.chave, p_status: erro ? "falhou" : "enviado",
        p_wamid: wamid, p_detalhe: erro, p_corpo: corpo,
      };
      let { error: regErr } = await admin.rpc("ped_gravacao_lembrete_registrar", registro);
      if (regErr) {
        await sleep(1000);
        ({ error: regErr } = await admin.rpc("ped_gravacao_lembrete_registrar", registro));
        if (regErr) console.error("[ped-gravacao-lembretes] registro não gravou", d.convite_id, d.chave, wamid, regErr.message);
      }
      if (erro) { r.falhas++; console.error("[ped-gravacao-lembretes] falha", d.convite_id, d.chave, erro); continue; }
      r.enviados++;

      await espelharNoSac(admin, {
        professorId: res.professor_id, nome: res.professor_nome, telefone: to, conviteId: d.convite_id,
        moduloGravacaoId: res.modulo_gravacao_id, modelo: res.modelo, corpo, wamid, waAccountId: wa.id ?? null,
      });
      await sleep(SEND_DELAY_MS);
    }
    // o aviso do sino (recusadas 3 vezes ou sem confirmação de entrega) acompanha a rodada
    const { error: avErr } = await admin.rpc("ped_v2_aviso_gravacao_ead_refresh");
    if (avErr) console.error("[ped-gravacao-lembretes] aviso do sino", avErr.message);
    return json({ ok: true, modo: "on", ...r });
  } catch (e) {
    console.error("[ped-gravacao-lembretes] fatal", String(e));
    return json({ ok: false, error: String(e) }, 500);
  }
});

// A mensagem enviada aparece na conversa do professor no SAC do pedagógico: ped_conversas_avulsas
// (1 por telefone) + ped_conversas_mensagens; os gatilhos sac_mirror_from_ped_* levam ao funil.
// Falha aqui não desfaz o envio (já registrado).
async function espelharNoSac(admin: any, m: {
  professorId: string; nome: string | null; telefone: string; conviteId: string; moduloGravacaoId: string;
  modelo: string; corpo: string; wamid: string | null; waAccountId: string | null;
}) {
  try {
    const agora = new Date().toISOString();
    const { data: existentes } = await admin.from("ped_conversas_avulsas").select("id")
      .contains("metadata", { telefone: m.telefone })
      .order("ultima_atividade_em", { ascending: false }).limit(1);
    let conversaId: string | null = existentes?.[0]?.id ?? null;
    if (conversaId) {
      await admin.from("ped_conversas_avulsas").update({ ultima_atividade_em: agora }).eq("id", conversaId);
    } else {
      const { data: nova } = await admin.from("ped_conversas_avulsas").insert({
        tipo: "outbound_template", assunto: "Gravação EAD", professores_alvo: [m.professorId], status: "enviada",
        primeira_mensagem_em: agora, ultima_atividade_em: agora,
        metadata: {
          telefone: m.telefone, profile_name: m.nome, prof_id: m.professorId, fluxo: "gravacao_ead",
          gravacao_convite_id: m.conviteId, modulo_gravacao_id: m.moduloGravacaoId, wa_account_id: m.waAccountId,
        },
      }).select("id").single();
      conversaId = nova?.id ?? null;
    }
    if (!conversaId) return;
    await admin.from("ped_conversas_mensagens").insert({
      conversa_id: conversaId, direcao: "outbound", conteudo: m.corpo, template_name: m.modelo,
      professor_id: m.professorId, wa_message_id: m.wamid, enviada_em: agora, status_envio: "enviada",
    });
  } catch (e) {
    console.error("[ped-gravacao-lembretes] espelho no SAC:", String(e));
  }
}
