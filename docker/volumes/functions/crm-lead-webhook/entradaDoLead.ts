// A chegada desta integração é "a pessoa se cadastrou"? Quem diz é o grupo dela (Webhooks › grupos, `conta_como_lead`):
// captação conta; Central de Talentos (currículo) e contratação, não. Consulta à parte e à prova de falha: a leitura da
// integração, no começo do webhook, não pode depender dela, ou um erro aqui derrubaria todos os formulários.
// deno-lint-ignore no-explicit-any
export async function grupoContaComoLead(admin: { from: (tabela: string) => any }, grupoId: string | null | undefined): Promise<boolean> {
  if (!grupoId) return false;
  try {
    const { data, error } = await admin.from("crm_webhook_grupos").select("conta_como_lead").eq("id", grupoId).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.conta_como_lead === true;
  } catch (e) {
    console.error("[crm-lead-webhook] grupo da integração:", (e as Error)?.message ?? e);
    return false;
  }
}
