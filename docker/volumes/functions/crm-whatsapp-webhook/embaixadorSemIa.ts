// Resposta de EMBAIXADOR no número dos avisos do Programa de Embaixadores (10/12/2026).
// O embaixador recebe o convite e os lembretes da reunião do indicado pelo número oficial (que tem
// o agente SDR ligado). Se ele responder, a mensagem fica no SAC para atendimento humano: a IA não
// pode tratá-lo como lead. A lista de quem é embaixador e qual é o número mora no banco
// (emb_telefone_no_numero_dos_avisos). Falha ABERTA: erro na consulta segue o caminho normal (nunca
// engolir mensagem de lead). Ver docs/Embaixadores.md.

// deno-lint-ignore no-explicit-any
type Admin = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: any }>; from: (t: string) => any };

export async function ehEmbaixadorNoNumeroDosAvisos(admin: Admin, waAccountId: string, telefone: string): Promise<boolean> {
  try {
    const { data, error } = await admin.rpc("emb_telefone_no_numero_dos_avisos", {
      p_wa_account_id: waAccountId,
      p_telefone: telefone,
    });
    if (error) {
      console.error("[crm-whatsapp-webhook] embaixador: consulta falhou, segue para a IA:", error.message);
      return false;
    }
    return data === true;
  } catch (e) {
    console.error("[crm-whatsapp-webhook] embaixador: consulta falhou, segue para a IA:", (e as Error)?.message);
    return false;
  }
}

/** Marca a mensagem como tratada para o reconciliador do agente não a reenviar à IA. */
export async function marcarSemIa(admin: Admin, msgId: string | undefined, remotejid: string, conteudo: string) {
  if (!msgId) return;
  const { error } = await admin
    .from("crm_agente_sdr_reconciliados")
    .upsert(
      { wa_message_id: msgId, remotejid, conteudo: `[embaixador — IA não responde] ${conteudo}`.slice(0, 500) },
      { onConflict: "wa_message_id", ignoreDuplicates: true },
    );
  if (error) {
    console.error("[crm-whatsapp-webhook] embaixador: falha ao marcar em reconciliados (cron pode reinjetar):", error.message);
  }
}
