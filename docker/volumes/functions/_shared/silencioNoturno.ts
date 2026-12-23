// Silêncio da noite (pedido do Gustavo, 23/12/2026): das 22:00 às 06:30 a IA não responde e o cadastro novo não
// recebe a primeira mensagem. O que chegou fica guardado e sai às 06:30.
//
// O horário mora no banco (crm_sdr_silencio_libera_em, colunas silencio_noturno_* de crm_agente_sdr_config), porque as
// rotinas de retomada também precisam dele. Aqui só se pergunta: nenhum arquivo repete "22" ou "06:30".

type Banco = { rpc: (nome: string, parametros: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message?: string } | null }> };

/**
 * O silêncio vale agora para este telefone? Devolve a hora em que ele acaba, ou null.
 * Telefone null = só o horário, sem olhar a chave (pausa do follow-up). Falha na leitura lança: cada um decide o que
 * fazer com ela (quem responde o lead segue respondendo; o follow-up espera o próximo ciclo).
 */
export async function silencioAte(banco: Banco, telefone: string | null): Promise<Date | null> {
  const { data, error } = await banco.rpc('crm_sdr_silencio_ate', { p_telefone: telefone });
  if (error) throw new Error(`silêncio da noite: ${error.message ?? 'leitura falhou'}`);
  const fim = typeof data === 'string' ? Date.parse(data) : NaN;
  return Number.isFinite(fim) ? new Date(fim) : null;
}

/** "06:30", no relógio de Brasília. */
export const horaDeBrasilia = (quando: Date): string =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(quando);
