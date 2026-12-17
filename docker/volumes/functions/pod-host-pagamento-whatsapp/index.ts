// WhatsApp do pagamento do host (guia de Podcasts v20, Etapa 06 — 17/12/2026).
//
// Só a tela do Controle chama, com o clique de alguém do Pedagógico. Nada aqui roda por cron.
//   pedir_nf            — pedido de nota (pagamento_nf_host) ou de recibo (pagamento_recibo_host),
//                         logo depois de a coordenação confirmar o pagamento. Uma vez por pagamento
//                         (reenviar=true para mandar de novo).
//   previa_comprovante  — devolve QUAL arquivo iria como comprovante, sem enviar nada.
//   comprovante         — manda o comprovante ao host (pagamento_comprovante_host, documento no
//                         cabeçalho). O arquivo vem, nesta ordem: anexo "comprovante" do pagamento no
//                         Controle → anexo da tarefa com nome de comprovante → chat/descrição da tarefa.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { enviarModeloPodcast, formatPhone, modeloAprovadoPorUso, renderModelo } from "../_shared/podcastEnvio.ts";
import {
  type ArquivoTarefa, ehAcao, escolherComprovanteDaTarefa, motivoNaoComprovante, motivoNaoPedirNf,
  nomeDoArquivo, parametrosPagamento, usoDoPedido,
} from "./regras.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const BUCKET = "pod-host-pagamentos";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  let usuarioId: string;
  try {
    const c = await exigirAcesso(req, { usuario: true });
    if (c.tipo !== "usuario") return json({ ok: false, error: "só colaborador logado" }, 403);
    usuarioId = c.usuarioId;
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: pode } = await admin.rpc("user_can_access_pedagogico", { _user_id: usuarioId });
  if (!pode) return json({ ok: false, error: "sem permissão (pedagógico)" }, 403);

  const body = await req.json().catch(() => ({} as Record<string, unknown>));
  const acao = body?.acao;
  const pagamentoId = String(body?.pagamento_id ?? "");
  if (!ehAcao(acao) || !/^[0-9a-f-]{36}$/i.test(pagamentoId)) {
    return json({ ok: false, error: "pagamento_id e acao (pedir_nf | previa_comprovante | comprovante) são obrigatórios" }, 400);
  }

  const { data: pag, error: ePag } = await admin
    .from("pod_host_pagamentos")
    .select("id, status, host_id, tarefa_gestor_id, nf_pedido_enviado_em, comprovante_enviado_em")
    .eq("id", pagamentoId).maybeSingle();
  if (ePag) return json({ ok: false, error: ePag.message }, 500);
  if (!pag) return json({ ok: false, error: "pagamento não encontrado" }, 404);

  const [{ data: prof }, { data: host }, { data: eps }] = await Promise.all([
    admin.from("ped_professores").select("id, nome, contato_whatsapp").eq("id", pag.host_id).maybeSingle(),
    admin.from("pod_hosts").select("emite_nf").eq("professor_id", pag.host_id).maybeSingle(),
    admin.from("ped_podcast_participacoes")
      .select("valor, episodio:ped_podcast_episodios(podcast:ped_podcasts(nome))")
      .eq("pagamento_id", pagamentoId),
  ]);
  const lista = (eps ?? []) as any[];
  const dados = {
    nomeHost: prof?.nome ?? null,
    podcasts: lista.map((e) => e?.episodio?.podcast?.nome ?? null),
    total: lista.reduce((s, e) => s + Number(e?.valor ?? 0), 0),
    episodios: lista.length,
  };

  // ── comprovante: achar o arquivo ──
  async function acharComprovante(): Promise<{ link: string; nome: string; origem: string } | null> {
    const { data: anexo } = await admin.from("pod_host_pagamento_anexos")
      .select("nome, storage_path, url").eq("pagamento_id", pagamentoId).eq("tipo", "comprovante")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (anexo?.storage_path) {
      const { data: s } = await admin.storage.from(BUCKET).createSignedUrl(anexo.storage_path, 86400);
      if (s?.signedUrl) return { link: s.signedUrl, nome: nomeDoArquivo(anexo.nome, s.signedUrl), origem: "Controle (anexo do pagamento)" };
    }
    if (anexo?.url && /^https?:\/\//i.test(anexo.url)) {
      return { link: anexo.url, nome: nomeDoArquivo(anexo.nome, anexo.url), origem: "Controle (link do pagamento)" };
    }
    if (!pag!.tarefa_gestor_id) return null;
    const { data: arqs } = await admin.from("gt_task_attachments")
      .select("file_name, file_url, created_at").eq("task_id", pag!.tarefa_gestor_id);
    const daTarefa = escolherComprovanteDaTarefa(((arqs ?? []) as any[]).map((a): ArquivoTarefa => ({
      nome: a.file_name ?? "", url: a.file_url ?? "", criado_em: a.created_at ?? "",
    })));
    if (daTarefa) return { link: daTarefa.url, nome: nomeDoArquivo(daTarefa.nome, daTarefa.url), origem: "anexo da tarefa no Gestor" };
    const { data: t } = await admin.from("gt_tasks").select("description").eq("id", pag!.tarefa_gestor_id).maybeSingle();
    const { data: url } = await admin.rpc("ped_gt_comprovante_da_tarefa", { p_task_id: pag!.tarefa_gestor_id, p_descricao: t?.description ?? "" });
    if (typeof url === "string" && /^https?:\/\//i.test(url)) return { link: url, nome: nomeDoArquivo(null, url), origem: "chat da tarefa no Gestor" };
    return null;
  }

  if (acao === "previa_comprovante") {
    const arq = await acharComprovante();
    return json({ ok: true, arquivo: arq ? { nome: arq.nome, origem: arq.origem, link: arq.link } : null, enviado_em: pag.comprovante_enviado_em });
  }

  // ── envio ──
  const motivo = acao === "pedir_nf" ? motivoNaoPedirNf(pag) : motivoNaoComprovante(pag);
  if (motivo) return json({ ok: false, error: motivo }, 409);
  if (acao === "pedir_nf" && pag.nf_pedido_enviado_em && body?.reenviar !== true) {
    return json({ ok: true, ja_enviado: true, enviado_em: pag.nf_pedido_enviado_em });
  }

  const uso = acao === "pedir_nf" ? usoDoPedido(host?.emite_nf ?? null) : "podcast_pagamento_comprovante";
  const colErro = acao === "pedir_nf" ? "nf_pedido_erro" : "comprovante_erro";
  const falhar = async (msg: string, status = 409, extra: Record<string, unknown> = {}) => {
    await admin.from("pod_host_pagamentos").update({ [colErro]: msg }).eq("id", pagamentoId);
    return json({ ok: false, error: msg, ...extra }, status);
  };

  const tpl = await modeloAprovadoPorUso(admin, [uso]);
  if (!tpl) {
    // Texto pronto para mandar à mão enquanto o modelo não é aprovado na Meta (caso do recibo).
    const { data: rasc } = await admin.from("ped_wa_templates").select("corpo, variaveis_mapping").eq("uso_cadencia", uso).maybeSingle();
    const texto = rasc ? renderModelo(rasc.corpo, parametrosPagamento(rasc.variaveis_mapping, dados).params) : null;
    return falhar(`O modelo de WhatsApp (${uso}) ainda não está aprovado. Mande a mensagem à mão.`, 409, { texto_manual: texto });
  }
  const { params, vazios } = parametrosPagamento(tpl.variaveis_mapping, dados);
  if (vazios.length) return falhar(`Faltou preencher no modelo: ${vazios.join(", ")}.`);

  const to = formatPhone(prof?.contato_whatsapp ?? null);
  if (!to) return falhar("O host está sem WhatsApp no cadastro (Professores / Podcast).");

  const { data: waRow } = await admin.rpc("get_wa_account_podcast");
  const wa = Array.isArray(waRow) ? waRow[0] : waRow;
  if (!wa?.phone_number_id || !wa?.access_token) return falhar("Sem conta de WhatsApp do Pedagógico configurada.", 503);

  let documento: { link: string; filename: string } | null = null;
  if (acao === "comprovante") {
    const arq = await acharComprovante();
    if (!arq) return falhar("Nenhum comprovante encontrado: anexe o comprovante no pagamento (Controle) ou na tarefa.");
    documento = { link: arq.link, filename: arq.nome };
  }

  const env = await enviarModeloPodcast(admin, {
    wa, to, tpl, params,
    sac: { professorId: pag.host_id, telefone: prof?.contato_whatsapp ?? null, nome: prof?.nome ?? null },
    documento,
  });
  if (!env.ok) {
    const msg = typeof env.erro === "string" ? env.erro : JSON.stringify(env.erro ?? {}).slice(0, 500);
    return falhar(`A Meta recusou o envio: ${msg}`, 502);
  }

  const agora = new Date().toISOString();
  const patch = acao === "pedir_nf"
    ? { nf_pedido_enviado_em: agora, nf_pedido_enviado_por: usuarioId, nf_pedido_erro: null }
    : { comprovante_enviado_em: agora, comprovante_enviado_por: usuarioId, comprovante_erro: null };
  await admin.from("pod_host_pagamentos").update(patch).eq("id", pagamentoId);
  return json({ ok: true, enviado_em: agora, modelo: tpl.nome, wamid: env.wamid });
});
