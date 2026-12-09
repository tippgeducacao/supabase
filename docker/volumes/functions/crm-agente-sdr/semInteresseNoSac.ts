// Desinteresse (09/12/2026, decisão do Gustavo): o card aberto do lead no SAC vai para a etapa "Sem interesse"
// do quadro, para a equipe analisar o que aconteceu. Antes o lead era arquivado e o card ficava na etapa em que
// estava, misturado com os demais.
//
// O banco decide quais quadros têm a etapa (`crm_agente_sac_sem_interesse`): apagar ou desativar a etapa num
// funil desliga a movimentação ali, sem deploy. Falha aqui nunca desfaz a pausa nem o arquivamento, que já
// valeram: por isso devolve 0 e registra o erro.
// deno-lint-ignore-file no-explicit-any

export async function moverCardParaSemInteresse(supabase: any, telefone: string): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('crm_agente_sac_sem_interesse', { p_telefone: telefone });
    if (error) throw new Error(error.message);
    return Number((data as Record<string, unknown> | null)?.movidos ?? 0);
  } catch (e) {
    console.error(`[crm-agente-sdr] card para "Sem interesse" falhou: ${(e as Error).message}`);
    return 0;
  }
}
