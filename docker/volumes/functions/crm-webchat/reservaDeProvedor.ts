// Reserva de provedor do chat do site (29/12/2026). De 18 a 21/12 o crédito da Anthropic acabou e quem escrevia lia "um
// monitor vai falar com você": em 19/12 uma pessoa esperou 44,5 h. O Instagram já tenta os dois provedores (ig-agente/
// classificador.ts); aqui é o mesmo caminho, com a Anthropic primeiro.
import { provedorOpenai, type ProvedorIA } from '../crm-agente-sdr/agente.ts';
import { classificarErroIa } from '../assistente-interno-whatsapp/alertaIa.ts';

type Banco = { from: (tabela: string) => { insert: (linha: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }> } };

/** O visitante foi atendido, mas o crédito acabou do mesmo jeito: o vigia (alertaIa.ts) lê daqui e avisa. Nunca derruba a rodada. */
export async function anotarFalhaCoberta(supabase: Banco, sessaoId: string | null, erro: string): Promise<void> {
  try {
    const { error } = await supabase.from('crm_agente_sdr_eventos').insert({
      remotejid: `webchat:${sessaoId}`, rodada_id: crypto.randomUUID(), tipo: 'erro', dados: { onde: 'chat_do_site', coberto_por: 'openai' }, erro,
    });
    if (error) throw new Error(error.message);
  } catch (e) {
    console.error(`[crm-webchat] anotar falha coberta: ${(e as Error)?.message ?? e}`);
  }
}

/**
 * Uma por rodada: sem crédito, chave recusada, limite (429) ou 5xx na Anthropic, a chamada sai pela OpenAI, e as próximas
 * da mesma rodada já vão direto (cada 5xx custa 5 tentativas). Outro erro, ou sem chave da OpenAI: sobe como antes.
 */
export function comReserva(anotar: (erro: string) => Promise<void>) {
  let reserva: ProvedorIA | null = null;
  return async <T>(chamar: (provedor: ProvedorIA | null) => Promise<T>): Promise<T> => {
    if (reserva) return await chamar(reserva);
    try {
      return await chamar(null);
    } catch (e) {
      const erro = String((e as Error)?.message ?? e);
      reserva = classificarErroIa(erro)?.provedor === 'anthropic' ? provedorOpenai() : null;
      if (!reserva) throw e;
      console.error(`[crm-webchat] reserva OpenAI: ${erro.slice(0, 200)}`);
      await anotar(erro.slice(0, 500));
      return await chamar(reserva);
    }
  };
}
