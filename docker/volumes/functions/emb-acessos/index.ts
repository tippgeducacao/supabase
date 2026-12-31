// Edge Function: emb-acessos — Programa de Embaixadores (23/11/2026).
//
// A tela Gestão de Embaixadores (colaborador com a tela "embaixadores" liberada — emb_pode_gerir)
// cria e desliga LINKS DE CADASTRO, CONVIDA uma pessoa pelo e-mail, REENVIA o link e ANEXA o contrato
// assinado. O token do link aparece uma vez só, na resposta; no banco fica o hash. A conta do
// embaixador é criada pela edge emb-cadastro-publico, quando ele preenche o cadastro.
// 10/12/2026: o pagamento do mês — a nota que o embaixador mandou vai ao financeiro, é recusada (com motivo)
// ou recebe o comprovante e vira paga. A regra mora no banco (emb_pagamento_aplicar, só service_role), que
// também move a tarefa da lista Pagamento de Embaixadores no Gestor; recusa e pagamento avisam por e-mail.
// Ver docs/Embaixadores.md.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import {
  emailValido, enviarEmailDoEmbaixador, enviarEmailDoPagamento, hashToken, linkDoToken, novoToken, origemDoPortal,
  VALIDADE_CONFIRMAR_EMAIL_MS, VALIDADE_CONVITE_MS, VALIDADE_NOVA_SENHA_MS,
} from "../_shared/embaixadores.ts";
import {
  arquivoDoDataUrl, caminhoDoComprovante, statusDoErroDoBanco, TIPOS_COMPROVANTE,
} from "../_shared/embNotaFiscal.ts";
import { normalizarWhatsapp } from "../_shared/embaixadorCadastro.ts";
import { horarioDeWhatsapp, INTERVALO_DO_PEDIDO_MS, textoDoPedidoDeConfirmacao } from "../_shared/embPedirConfirmacao.ts";
import { carregarLinhaWeb, enviarPelaLinha } from "../emb-avisos/linhaWeb.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface Corpo {
  acao?: "criar_link" | "convidar" | "reenviar" | "reenviar_confirmacao" | "anexar_contrato"
    | "pagamento_enviar_financeiro" | "pagamento_recusar" | "pagamento_pagar";
  rotulo?: string;
  usos_max?: number | null;
  validade_dias?: number | null;
  nome?: string;
  email?: string;
  whatsapp?: string;
  embaixador_id?: string;
  /** reenviar_confirmacao: manda também o WhatsApp, pela linha dos avisos (botão "Pedir confirmação"). */
  com_whatsapp?: boolean;
  arquivo?: string;
  data?: string;
  /** pagamento_*: a linha de emb_fechamentos (embaixador × mês). */
  fechamento_id?: string;
  /** pagamento_recusar: o motivo, que o embaixador lê no painel. */
  motivo?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const literalIlike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  let usuarioId: string;
  try {
    const quem = await exigirAcesso(req, { usuario: true, rpcPermissao: "emb_pode_gerir" });
    if (quem.tipo !== "usuario") return json({ error: "Só pela tela Gestão de Embaixadores." }, 403);
    usuarioId = quem.usuarioId;
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const corpo = (await req.json().catch(() => ({}))) as Corpo;
    const origem = origemDoPortal(req.headers.get("origin"));
    const registrar = (embaixadorId: string | null, acao: string, alvo: string | null, detalhe?: Record<string, unknown>) =>
      admin.from("emb_registros").insert({ embaixador_id: embaixadorId, user_id: usuarioId, quem: "ppgvet", acao, alvo, detalhe: detalhe ?? {} });

    // --- Link de cadastro (multiuso, desligável) ---------------------------------------------------
    if (corpo.acao === "criar_link") {
      const rotulo = (corpo.rotulo ?? "").trim().replace(/\s+/g, " ");
      if (rotulo.length < 3 || rotulo.length > 80) return json({ error: "Dê um nome ao link (ex.: Lote 1 · médicos veterinários)." }, 400);
      const usosMax = corpo.usos_max == null ? null : Math.floor(Number(corpo.usos_max));
      if (usosMax !== null && (!Number.isFinite(usosMax) || usosMax < 1 || usosMax > 10000)) return json({ error: "Limite de cadastros inválido." }, 400);
      const dias = corpo.validade_dias == null ? null : Math.floor(Number(corpo.validade_dias));
      if (dias !== null && (!Number.isFinite(dias) || dias < 1 || dias > 365)) return json({ error: "Validade inválida (1 a 365 dias)." }, 400);
      const token = novoToken();
      const { data, error } = await admin.from("emb_convites").insert({
        token_hash: await hashToken(token), motivo: "cadastro", rotulo, usos_max: usosMax,
        expira_em: dias ? new Date(Date.now() + dias * 86400000).toISOString() : null, criado_por: usuarioId,
      }).select("id").single();
      if (error) return json({ error: error.message }, 500);
      await registrar(null, "criou_link_cadastro", data.id, { rotulo, usos_max: usosMax, validade_dias: dias });
      return json({ ok: true, id: data.id, link: linkDoToken(origem, "cadastro", token) });
    }

    // --- Convite pessoal ---------------------------------------------------------------------------
    if (corpo.acao === "convidar") {
      const nome = (corpo.nome ?? "").trim().replace(/\s+/g, " ");
      const email = (corpo.email ?? "").trim().toLowerCase();
      const whatsapp = corpo.whatsapp ? normalizarWhatsapp(corpo.whatsapp) : null;
      if (nome.length < 5 || !nome.includes(" ")) return json({ error: "Informe o nome completo." }, 400);
      if (!emailValido(email)) return json({ error: "E-mail inválido." }, 400);
      if (corpo.whatsapp && !whatsapp) return json({ error: "WhatsApp inválido (use DDD)." }, 400);
      for (const [tabela, coluna, msg] of [
        ["profiles", "id", "Este e-mail é de um colaborador da PPGVET."],
        ["ies_portal_usuarios", "user_id", "Este e-mail já tem acesso ao Portal da IES."],
        ["emb_embaixadores", "id", "Este e-mail já está no programa. Use Reenviar link."],
      ] as const) {
        const { data, error } = await admin.from(tabela).select(coluna).ilike("email", literalIlike(email)).limit(1);
        if (error) return json({ error: "Não foi possível conferir o e-mail. Tente de novo." }, 503);
        if (data?.length) return json({ error: msg }, 409);
      }
      const { data: emb, error: e1 } = await admin.from("emb_embaixadores").insert({
        nome, email, whatsapp, status: "convidado", convidado_em: new Date().toISOString(), convidado_por: usuarioId,
      }).select("id").single();
      if (e1) return json({ error: e1.message }, 500);
      const r = await novoConvitePessoal(emb.id, nome, email);
      await registrar(emb.id, "convidou", nome, { email_enviado: r.email_enviado });
      return json({ ok: true, embaixador_id: emb.id, ...r });
    }

    // --- Reenviar: convite (ainda não se cadastrou) ou nova senha (já tem conta) -------------------
    if (corpo.acao === "reenviar") {
      if (!corpo.embaixador_id || !UUID.test(corpo.embaixador_id)) return json({ error: "Embaixador inválido." }, 400);
      const { data: emb } = await admin.from("emb_embaixadores").select("id, nome, email, status, user_id")
        .eq("id", corpo.embaixador_id).maybeSingle();
      if (!emb) return json({ error: "Embaixador não encontrado." }, 404);
      if (emb.status === "convidado") {
        const r = await novoConvitePessoal(emb.id, emb.nome, emb.email);
        await registrar(emb.id, "reenviou_convite", emb.nome, { email_enviado: r.email_enviado });
        return json({ ok: true, ...r });
      }
      if (!emb.user_id) return json({ error: "Este embaixador ainda não tem conta." }, 409);
      await admin.from("emb_convites").update({ ativo: false }).eq("embaixador_id", emb.id).eq("motivo", "nova_senha").eq("usos", 0);
      const token = novoToken();
      const { data: conv, error } = await admin.from("emb_convites").insert({
        token_hash: await hashToken(token), motivo: "nova_senha", embaixador_id: emb.id, usos_max: 1, criado_por: usuarioId,
        expira_em: new Date(Date.now() + VALIDADE_NOVA_SENHA_MS).toISOString(),
      }).select("id").single();
      if (error) return json({ error: error.message }, 500);
      const link = linkDoToken(origem, "nova_senha", token);
      const enviado = await enviarEmailDoEmbaixador(admin, { para: emb.email, nome: emb.nome, link, motivo: "nova_senha", chave: conv.id });
      await registrar(emb.id, "reenviou_senha", emb.nome, { email_enviado: enviado });
      return json({ ok: true, link, email_enviado: enviado });
    }

    // --- Reenviar a confirmação do e-mail (17/12/2026) ---------------------------------------------
    // Quem se cadastrou pelo link e não abriu o e-mail fica parado em onboarding (Ativar exige o e-mail
    // confirmado). O link antigo que não foi usado é desligado: vale só o mais novo, por 7 dias.
    if (corpo.acao === "reenviar_confirmacao") {
      if (!corpo.embaixador_id || !UUID.test(corpo.embaixador_id)) return json({ error: "Embaixador inválido." }, 400);
      const { data: emb } = await admin.from("emb_embaixadores").select("id, nome, email, whatsapp, status, user_id, email_confirmado_em")
        .eq("id", corpo.embaixador_id).maybeSingle();
      if (!emb) return json({ error: "Embaixador não encontrado." }, 404);
      if (emb.email_confirmado_em) return json({ error: "Este e-mail já foi confirmado. Recarregue a página." }, 409);
      if (!["onboarding", "ativo"].includes(emb.status) || !emb.user_id) {
        return json({ error: "Só para quem já respondeu o formulário e ainda não confirmou o e-mail." }, 409);
      }
      // 31/12/2026: com WhatsApp. As recusas vêm antes de desligar o link antigo.
      const comWhatsapp = corpo.com_whatsapp === true;
      if (comWhatsapp) {
        if (!horarioDeWhatsapp()) return json({ error: "O WhatsApp sai só das 8h às 21h (horário de Brasília)." }, 409);
        const { data: recente, error: eRecente } = await admin.from("emb_registros").select("id")
          .eq("embaixador_id", emb.id).eq("acao", "reenviou_confirmacao_email").contains("detalhe", { whatsapp_enviado: true })
          .gte("criado_em", new Date(Date.now() - INTERVALO_DO_PEDIDO_MS).toISOString()).limit(1);
        if (eRecente) return json({ error: "Não foi possível conferir o último pedido. Tente de novo." }, 503);
        if (recente?.length) return json({ error: "Esta pessoa já recebeu o pedido há menos de 1 hora." }, 409);
      }
      await admin.from("emb_convites").update({ ativo: false })
        .eq("embaixador_id", emb.id).eq("motivo", "confirmar_email").eq("usos", 0);
      const token = novoToken();
      const { data: conv, error } = await admin.from("emb_convites").insert({
        token_hash: await hashToken(token), motivo: "confirmar_email", embaixador_id: emb.id, usos_max: 1, criado_por: usuarioId,
        expira_em: new Date(Date.now() + VALIDADE_CONFIRMAR_EMAIL_MS).toISOString(),
      }).select("id").single();
      if (error) return json({ error: error.message }, 500);
      const link = linkDoToken(origem, "confirmar_email", token);
      const enviado = await enviarEmailDoEmbaixador(admin, { para: emb.email, nome: emb.nome, link, motivo: "confirmar_email", chave: conv.id });
      let whatsappEnviado: boolean | null = null;
      if (comWhatsapp) {
        whatsappEnviado = false;
        const { data: cfg } = await admin.from("emb_whatsapp_config").select("ligado, wa_conexao_id").eq("id", 1).maybeSingle();
        const linha = emb.whatsapp && cfg?.ligado && cfg.wa_conexao_id ? await carregarLinhaWeb(admin, cfg.wa_conexao_id) : null;
        if (linha) {
          const erro = await enviarPelaLinha(linha, emb.whatsapp, textoDoPedidoDeConfirmacao(emb.nome, link));
          if (erro) console.error("[emb-acessos] pedido de confirmação", emb.id, erro);
          whatsappEnviado = !erro;
        } else console.error("[emb-acessos] pedido de confirmação sem linha ou sem número", emb.id);
      }
      await registrar(emb.id, "reenviou_confirmacao_email", emb.nome,
        { email_enviado: enviado, ...(comWhatsapp ? { whatsapp_enviado: whatsappEnviado } : {}) });
      return json({ ok: true, link, email_enviado: enviado, whatsapp_enviado: whatsappEnviado });
    }

    // --- Contrato assinado (PDF) -------------------------------------------------------------------
    if (corpo.acao === "anexar_contrato") {
      if (!corpo.embaixador_id || !UUID.test(corpo.embaixador_id)) return json({ error: "Embaixador inválido." }, 400);
      const m = /^data:(application\/pdf|image\/jpeg|image\/png);base64,([A-Za-z0-9+/=]+)$/.exec(corpo.arquivo ?? "");
      if (!m) return json({ error: "Envie o contrato em PDF (ou foto JPG/PNG)." }, 400);
      const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
      if (bytes.length > 10 * 1024 * 1024) return json({ error: "Arquivo acima de 10 MB." }, 400);
      // Data da assinatura; sem ela, o dia de hoje em São Paulo (toISOString viraria amanhã depois das 21h).
      const hojeSP = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
      const data = /^\d{4}-\d{2}-\d{2}$/.test(corpo.data ?? "") ? corpo.data! : null;
      const assinadoEm = data ?? hojeSP;
      const { data: emb } = await admin.from("emb_embaixadores").select("id, nome, status").eq("id", corpo.embaixador_id).maybeSingle();
      if (!emb || !["onboarding", "ativo"].includes(emb.status)) return json({ error: "Só depois do formulário respondido." }, 409);
      const ext = m[1] === "application/pdf" ? "pdf" : m[1] === "image/png" ? "png" : "jpg";
      // 22/12/2026: a data da assinatura vai no nome do arquivo. O contrato anterior continua no bucket (ninguém
      // apaga) e a Gestão lista todos como histórico, cada um com a sua data.
      const path = `${emb.id}/contrato-${assinadoEm}-${Date.now()}.${ext}`;
      const { error: eUp } = await admin.storage.from("emb-docs").upload(path, bytes, { contentType: m[1], upsert: false });
      if (eUp) return json({ error: "Não foi possível guardar o arquivo." }, 500);
      const { error } = await admin.from("emb_embaixadores").update({
        contrato_path: path, contrato_assinado_em: assinadoEm, atualizado_em: new Date().toISOString(),
      }).eq("id", emb.id);
      if (error) return json({ error: error.message }, 500);
      await registrar(emb.id, "anexou_contrato", emb.nome, { data: assinadoEm, path });
      return json({ ok: true, path });
    }

    // --- Pagamento do mês (10/12/2026) --------------------------------------------------------------
    if (corpo.acao === "pagamento_enviar_financeiro" || corpo.acao === "pagamento_recusar" || corpo.acao === "pagamento_pagar") {
      if (!corpo.fechamento_id || !UUID.test(corpo.fechamento_id)) return json({ error: "Pagamento inválido." }, 400);
      const { data: linha } = await admin.from("emb_fechamentos").select("id, embaixador_id, competencia, etapa")
        .eq("id", corpo.fechamento_id).maybeSingle();
      const f = linha as { id: string; embaixador_id: string; competencia: string; etapa: string } | null;
      if (!f) return json({ error: "Pagamento não encontrado." }, 404);

      let comprovante: string | null = null;
      let pagoEm: string | null = null;
      if (corpo.acao === "pagamento_pagar") {
        if (!["nf_enviada", "no_financeiro"].includes(f.etapa)) {
          return json({ error: "Este mês já foi pago ou está com a nota recusada. Recarregue a página." }, 409);
        }
        pagoEm = /^\d{4}-\d{2}-\d{2}$/.test(corpo.data ?? "") ? corpo.data! : null;
        if (!pagoEm) return json({ error: "Informe a data do pagamento." }, 400);
        const arquivo = arquivoDoDataUrl(corpo.arquivo, TIPOS_COMPROVANTE);
        if (!arquivo) return json({ error: "Envie o comprovante em PDF, JPG ou PNG, com até 10 MB." }, 400);
        comprovante = caminhoDoComprovante(f.embaixador_id, f.competencia, Date.now(), arquivo.tipo);
        const { error: eUp } = await admin.storage.from("emb-docs")
          .upload(comprovante, arquivo.bytes, { contentType: arquivo.mime, upsert: false });
        if (eUp) return json({ error: "Não foi possível guardar o comprovante." }, 500);
      }

      const acao = corpo.acao === "pagamento_enviar_financeiro" ? "enviar_financeiro" : corpo.acao === "pagamento_recusar" ? "recusar" : "pagar";
      const { data: feito, error: erroBanco } = await admin.rpc("emb_pagamento_aplicar", {
        p_id: f.id, p_acao: acao, p_por: usuarioId, p_motivo: corpo.motivo ?? null, p_comprovante: comprovante, p_pago_em: pagoEm,
      });
      if (erroBanco) {
        if (comprovante) await admin.storage.from("emb-docs").remove([comprovante]);
        const status = statusDoErroDoBanco((erroBanco as { code?: string }).code);
        if (status === 500) console.error("[emb-acessos] pagamento", erroBanco);
        return json({ error: status === 500 ? "Não foi possível registrar. Tente de novo." : erroBanco.message }, status);
      }
      const r = feito as {
        etapa: string; competencia: string; valor: number; motivo: string | null; pago_em: string | null; envio: number;
        embaixador: { nome: string; email: string };
      };
      let emailEnviado: boolean | null = null;
      if (acao !== "enviar_financeiro" && r.embaixador?.email) {
        emailEnviado = await enviarEmailDoPagamento(admin, {
          para: r.embaixador.email, nome: r.embaixador.nome, mes: r.competencia, valor: r.valor,
          situacao: acao === "pagar" ? "pago" : "recusada", motivo: r.motivo, pagoEm: r.pago_em, origem,
          chave: `${f.id}:${acao === "pagar" ? "pago" : `recusada:${r.envio}`}`,
        });
      }
      return json({ ok: true, etapa: r.etapa, email_enviado: emailEnviado });
    }

    return json({ error: "Ação desconhecida." }, 400);

    async function novoConvitePessoal(embaixadorId: string, nome: string, email: string) {
      await admin.from("emb_convites").update({ ativo: false }).eq("embaixador_id", embaixadorId).eq("motivo", "convite").eq("usos", 0);
      const token = novoToken();
      const { data: conv, error } = await admin.from("emb_convites").insert({
        token_hash: await hashToken(token), motivo: "convite", embaixador_id: embaixadorId, usos_max: 1, criado_por: usuarioId,
        expira_em: new Date(Date.now() + VALIDADE_CONVITE_MS).toISOString(),
      }).select("id").single();
      if (error) throw error;
      const link = linkDoToken(origem, "convite", token);
      const email_enviado = await enviarEmailDoEmbaixador(admin, { para: email, nome, link, motivo: "convite", chave: conv.id });
      return { link, email_enviado };
    }
  } catch (e) {
    console.error("[emb-acessos]", e);
    return json({ error: e instanceof Error ? e.message : "Erro inesperado." }, 500);
  }
});
