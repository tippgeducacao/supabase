// Cadastro novo de quem já estava na base da IA (29/12/2026, pedido do Gustavo de 24/12).
//
// O webhook ligava a IA e esquecia o follow-up: 91 pessoas em 14 dias se cadastraram de novo e, se não respondessem, a IA
// não voltava a chamar. A regra (quem volta e quem não volta para o follow-up) mora no banco, em `crm_sdr_ligar_ia`, a
// mesma que a automação do CRM usa.

type Banco = {
  rpc(nome: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente do banco sem tipo neste arquivo
  from(tabela: string): any;
};

/** Liga a IA (e o follow-up, quando nada impede). true = o follow-up estava desligado e voltou. */
export async function ligarIaDeQuemVoltou(admin: Banco, idNaBaseDaIa: number): Promise<boolean> {
  const { data, error } = await admin.rpc("crm_sdr_ligar_ia", { p_id: idNaBaseDaIa, p_ligar_followup: true });
  if (!error) return (data as { ligou?: unknown } | null)?.ligou === true;
  console.error("[crm-lead-webhook] crm_sdr_ligar_ia falhou:", error.message);
  // A IA não pode deixar de responder por causa do follow-up.
  const { error: erroDireto } = await admin.from("cliente_ppg_leads_sdr").update({ iniciar_atendimento: true }).eq("id", idNaBaseDaIa);
  if (erroDireto) console.error("[crm-lead-webhook] ligar a IA de quem voltou falhou:", erroDireto.message);
  return false;
}
