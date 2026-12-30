// Embaixador é atendido só pela equipe (30/12/2026, pedido do Gustavo: "a IA tem que ficar desligada").
// Vale em QUALQUER número, não só no do SAC - Embaixadores. Quem é embaixador mora no banco
// (emb_ia_nao_atende): card aberto no funil 0.1 Marketing, cadastro no programa não encerrado, ou
// atendimento aberto no SAC - Embaixadores (respondeu ao convite e ainda não se inscreveu).
// O card que entra no 0.1 já pausa a IA (gatilho emb_card_pausa_ia). Esta tranca pega o que a pausa não
// pega: quem entrou na base da IA depois do card e quem teve a IA religada por lote ou desbloqueio.
// Ver docs/Embaixadores.md.

export type MotivoSemIa = 'embaixador' | 'sac_embaixadores';
export const SKIP_EMBAIXADOR = 'embaixador_sem_ia';
export const MOTIVO_PAUSA_EMBAIXADOR = 'Embaixador: atendimento só com a equipe';

// deno-lint-ignore no-explicit-any
type Banco = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: any; error: any }> };

/** Falha ABERTA: erro na consulta segue o caminho normal (nunca engolir mensagem de lead). */
export async function motivoSemIa(supabase: Banco, telefone: string): Promise<MotivoSemIa | null> {
  try {
    const { data, error } = await supabase.rpc('emb_ia_nao_atende', { p_telefone: telefone });
    if (error) {
      console.error(`[crm-agente-sdr] emb_ia_nao_atende: ${error.message}`);
      return null;
    }
    return data === 'embaixador' || data === 'sac_embaixadores' ? data : null;
  } catch (e) {
    console.error(`[crm-agente-sdr] emb_ia_nao_atende: ${(e as Error)?.message ?? e}`);
    return null;
  }
}

/**
 * Embaixador: pausa a IA sem prazo (os toques de follow-up param junto). Quem só respondeu ao convite
 * não é pausado: a tranca vale enquanto o atendimento estiver aberto no SAC - Embaixadores.
 */
export async function pausarEmbaixador(supabase: Banco, telefone: string, motivo: MotivoSemIa): Promise<void> {
  if (motivo !== 'embaixador') return;
  const { error } = await supabase.rpc('crm_set_pausa_ia', {
    p_telefone: telefone, p_pausa: true, p_motivo: MOTIVO_PAUSA_EMBAIXADOR,
  });
  if (error) console.error(`[crm-agente-sdr] pausa do embaixador: ${error.message}`);
}
