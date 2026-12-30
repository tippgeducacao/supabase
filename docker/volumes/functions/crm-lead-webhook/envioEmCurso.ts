// O mesmo envio (id externo) já virou lead nesta integração? Devolve o log dele; null = pode processar.
//
// Só ler o log não basta: ele nasce no FIM do processamento, e dois pedidos iguais no mesmo segundo liam antes
// de o outro gravar (7 envios em 30 dias, 1 card em dobro). A linha única em `crm_webhook_envios_em_curso` diz
// quem chegou primeiro; o outro espera o log dele. Na dúvida processa: lead repetido é melhor que lead perdido.
const TENTATIVAS = 15;
const pausa = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function acharEnvioAnterior(admin: any, integrationId: string, idExterno: string, esperar = pausa) {
  const logs = () => admin.from("crm_webhook_logs").select("id, criado_em, status, resultado")
    .eq("integration_id", integrationId).eq("payload->dados_completos->>id", idExterno);

  const { data: pronto } = await logs().in("status", ["ok", "duplicado"])
    .order("criado_em", { ascending: true }).limit(1).maybeSingle();
  if (pronto) return pronto;

  const { error } = await admin.from("crm_webhook_envios_em_curso")
    .insert({ integration_id: integrationId, id_externo: idExterno });
  if (error?.code !== "23505") return null; // reservou agora, ou a reserva falhou: segue como antes dela

  for (let i = 0; i < TENTATIVAS; i++) {
    const { data: ultimo } = await logs().order("criado_em", { ascending: false }).limit(1).maybeSingle();
    // terminou em erro ou descarte: esta chegada é a nova tentativa
    if (ultimo) return ["ok", "duplicado"].includes(ultimo.status) ? ultimo : null;
    await esperar(1000);
  }
  return null;
}
