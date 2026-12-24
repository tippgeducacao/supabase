// Chave de ensaio do Agente SDR (crm_agente_sdr_config): a coluna ligada vale para todos; desligada, só para os telefones
// da lista `<coluna>_telefones`. Mora aqui porque o webhook do cadastro também lê uma delas (24/12/2026).

/** `coluna` ligada para todos, ou o telefone em `coluna_telefones`. Falha = desligada. */
export async function chaveDeEnsaioLigada(supabase: { from: (tabela: string) => any }, coluna: string, telefone: string | null | undefined): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config').select(`${coluna}, ${coluna}_telefones`).eq('id', 1).maybeSingle();
    if (error || !data) return false;
    if (data[coluna] === true) return true;
    const fim = String(telefone ?? '').replace(/\D/g, '').slice(-8);
    const lista: unknown[] = Array.isArray(data[`${coluna}_telefones`]) ? data[`${coluna}_telefones`] : [];
    return fim.length === 8 && lista.some((t) => String(t).replace(/\D/g, '').slice(-8) === fim);
  } catch { return false; }
}
