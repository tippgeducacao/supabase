// Primeira mensagem do cadastro feito de noite (pedido do Gustavo, 23/12/2026).
//
// No silêncio da noite (_shared/silencioNoturno.ts) o template não sai na hora: entra na fila que já envia as
// mensagens agendadas (crm_mensagens_agendadas, a cada minuto) com a hora em que o silêncio acaba. O contexto
// { origem: 'cadastro' } diz à fila para mandar o mesmo corpo do envio direto (crm-agendadas-dispatch).
import { horaDeBrasilia, silencioAte } from "../_shared/silencioNoturno.ts";

export type PrimeiraMensagem = {
  telefone: string;
  leadId: string | null;
  waAccountId: string | null;
  templateName: string;
  templateLang: string;
  components: unknown[];
  headerMediaUrl?: string;
  headerMediaFormat?: string;
};

/** Só o cadastro que entrega o lead à IA espera a manhã; aviso de outro setor sai como sempre. Falhou = não espera. */
export async function esperaAManha(admin: any, telefone: string, ativarIa: boolean): Promise<Date | null> {
  if (!ativarIa) return null;
  try {
    return await silencioAte(admin, telefone);
  } catch (e: any) {
    console.error("[crm-lead-webhook] silêncio da noite não lido (envia agora):", e?.message);
    return null;
  }
}

/** Guarda a primeira mensagem para `ate`. false = não deu para guardar, e quem chamou envia na hora. */
export async function guardarPrimeiraMensagem(admin: any, m: PrimeiraMensagem, ate: Date): Promise<boolean> {
  try {
    // Dois cadastros na mesma noite com a mesma mensagem: uma basta.
    const { data: jaGuardada } = await admin
      .from("crm_mensagens_agendadas")
      .select("id")
      .eq("telefone", m.telefone)
      .eq("template_name", m.templateName)
      .eq("status", "agendado")
      .eq("contexto_campanha->>origem", "cadastro")
      .limit(1);
    if (Array.isArray(jaGuardada) && jaGuardada.length) return true;
    const { error } = await admin.from("crm_mensagens_agendadas").insert({
      wa_account_id: m.waAccountId,
      telefone: m.telefone,
      lead_id: m.leadId,
      tipo_mensagem: "template",
      template_name: m.templateName,
      template_lang: m.templateLang,
      template_components: m.components,
      enviar_em: ate.toISOString(),
      status: "agendado",
      criado_por_nome: "Cadastro feito de noite",
      contexto_campanha: {
        origem: "cadastro",
        ...(m.headerMediaUrl ? { header_media_url: m.headerMediaUrl, header_media_format: m.headerMediaFormat ?? null } : {}),
      },
    });
    if (error) throw new Error(error.message);
    return true;
  } catch (e: any) {
    console.error("[crm-lead-webhook] primeira mensagem não foi guardada (envia agora):", e?.message);
    return false;
  }
}

export const tituloDaMensagemGuardada = (ate: Date): string =>
  `Primeira mensagem agendada para as ${horaDeBrasilia(ate)}: o cadastro foi feito de noite`;
