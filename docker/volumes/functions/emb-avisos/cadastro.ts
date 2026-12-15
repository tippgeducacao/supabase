// Aviso de cadastro novo para o embaixador (14/12/2026): e-mail na hora e WhatsApp das 8h às 21h.
// Quem decide o que está pendente (embaixador ativo e ainda dono, horário, modelo aprovado) é
// emb_avisos_cadastro_pendentes; aqui só envia e marca em emb_avisos_cadastro (até 3 tentativas).
// Desde 15/12/2026, com wa_conexao_id na config, o WhatsApp sai pela linha Web (a do TI) como texto
// comum, sem modelo aprovado (linhaWeb.ts).
// Ver docs/Embaixadores.md.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { remetenteDoPrograma } from "../_shared/embaixadores.ts";
import { type AvisoCadastro, emailDeCadastro, parametrosDoCadastro, textoDoCadastro } from "./avisoCadastro.ts";
import { carregarLinhaWeb, enviarPelaLinha, type LinhaWeb } from "./linhaWeb.ts";
import { chamar } from "./whatsapp.ts";

interface ConfigWhatsapp {
  ligado: boolean;
  wa_account_id: string;
  wa_conexao_id?: string | null;
  idioma: string;
  modelo_cadastro?: string | null;
  status_modelos: Record<string, string> | null;
}

export async function avisosDeCadastro(admin: SupabaseClient, urlDosIndicados: string) {
  const { data, error } = await admin.rpc("emb_avisos_cadastro_pendentes");
  if (error) {
    console.error("[emb-avisos] cadastro: pendentes", error.message);
    return { cadastro: "erro_pendentes" };
  }
  const pendentes = (data ?? []) as AvisoCadastro[];
  if (!pendentes.length) return { cadastro_pendentes: 0 };

  const remetente = pendentes.some((a) => a.canal === "email") ? await remetenteDoPrograma(admin) : null;
  let cfg: ConfigWhatsapp | null = null;
  if (pendentes.some((a) => a.canal === "whatsapp")) {
    const { data: linha } = await admin.from("emb_whatsapp_config").select("*").eq("id", 1).maybeSingle();
    cfg = linha as ConfigWhatsapp | null;
  }
  const modelo = cfg?.modelo_cadastro ?? "";
  // Pela linha Web basta a linha estar de pé; pelo número oficial, o modelo aprovado.
  const linha: LinhaWeb | null = cfg?.ligado && cfg.wa_conexao_id ? await carregarLinhaWeb(admin, cfg.wa_conexao_id) : null;
  if (cfg?.ligado && cfg.wa_conexao_id && !linha) console.error("[emb-avisos] cadastro: linha web indisponível", cfg.wa_conexao_id);
  const whatsappPronto = !!cfg?.ligado && (cfg.wa_conexao_id
    ? !!linha
    : !!modelo && cfg?.status_modelos?.[modelo] === "APPROVED");

  let enviados = 0;
  for (const a of pendentes) {
    // Sem como enviar agora não gasta tentativa: fica pendente para a próxima rodada.
    if (a.canal === "email" && !remetente) continue;
    if (a.canal === "whatsapp" && !whatsappPronto) continue;

    const chave = { captacao_id: a.captacao_id, canal: a.canal };
    const { data: ja } = await admin.from("emb_avisos_cadastro").select("tentativas").match(chave).maybeSingle();
    const tentativas = ((ja as { tentativas?: number } | null)?.tentativas ?? 0) + 1;
    // Conta a tentativa ANTES de enviar: se a função morrer no meio, não repete para sempre.
    const { error: erroMarca } = await admin.from("emb_avisos_cadastro")
      .upsert({ ...chave, embaixador_id: a.embaixador_id, tentativas }, { onConflict: "captacao_id,canal" });
    if (erroMarca) { console.error("[emb-avisos] cadastro: marcar", erroMarca.message); continue; }

    let erro: string | null = null;
    if (a.canal === "email") {
      const { assunto, html, texto } = emailDeCadastro(a, urlDosIndicados);
      const r = await chamar("email-send", {
        remetente_id: remetente,
        destinatario_email: a.destino,
        destinatario_nome: a.embaixador,
        assunto,
        corpo_html: html,
        corpo_texto: texto,
        contexto_tipo: "emb_cadastro",
        idempotencia_key: `emb_cadastro:${a.captacao_id}`,
      });
      if (!r.ok) erro = `${r.status} ${JSON.stringify(r.dados).slice(0, 300)}`;
    } else if (linha) {
      erro = await enviarPelaLinha(linha, a.destino, textoDoCadastro(a, urlDosIndicados));
    } else {
      const r = await chamar("crm-whatsapp-send", {
        telefone: a.destino,
        tipo: "template",
        template_name: modelo,
        template_lang: cfg!.idioma,
        template_components: [{
          type: "body",
          parameters: parametrosDoCadastro(a, urlDosIndicados).map((text) => ({ type: "text", text })),
        }],
        wa_account_id: cfg!.wa_account_id,
        // Aviso ao embaixador é UTILITY: não passa pela trava de 24 h de marketing (igual ao da reunião).
        forcar_template: true,
      });
      if (!r.ok || r.dados?.success === false || r.dados?.error) erro = `${r.status} ${JSON.stringify(r.dados).slice(0, 300)}`;
    }
    if (erro) {
      console.error("[emb-avisos] cadastro:", a.canal, a.captacao_id, erro);
      await admin.from("emb_avisos_cadastro").update({ erro }).match(chave);
      continue;
    }
    await admin.from("emb_avisos_cadastro").update({ enviado_em: new Date().toISOString(), erro: null }).match(chave);
    enviados += 1;
  }
  return { cadastro_pendentes: pendentes.length, cadastro_enviados: enviados };
}
