// Duas vozes (01/12/2026, plano IA SDR): em 7 dias, 17% das conversas com vendedor tiveram IA e vendedor
// falando com o lead com até 3 min de diferença. A pausa "atendente em conversa" (respostaAutomatica.ts) só
// vale com 2 falas na memória, e o "vendedor respondeu antes" (historico.ts) olha a ORDEM da memória, onde a
// fala do lead entra depois da do vendedor. Aqui vale o HORÁRIO real, em crm_whatsapp_messages, que também
// tem figurinha, documento e outra conexão (a memória não tem).
//  · vendedorRespondeuOLead: no começo da rodada, a equipe já respondeu a última mensagem do lead → IA quieta.
//    Disparo em massa do vendedor vem ANTES da resposta do lead, então não cala a IA (caso Welinton, 16/10).
//  · equipeEmConversa: a equipe respondeu o lead nos últimos 15 min → IA quieta (parte 2).
//  · equipeFalouDesde: antes de enviar, a equipe falou enquanto a IA escrevia → a fala da IA não sai.
import { phoneVariants } from './conta.ts';

type Mensagem = { direcao?: string | null; metadata?: { origem?: string | null } | null; status_entrega?: string | null; created_at?: string | null };
type Consulta = PromiseLike<{ data: unknown; error: unknown }> & {
  in: (coluna: string, valores: string[]) => Consulta;
  gte: (coluna: string, valor: string) => Consulta;
  order: (coluna: string, opcoes: { ascending: boolean }) => Consulta;
  limit: (quantidade: number) => Consulta;
};
type Banco = { from: (tabela: string) => { select: (colunas: string) => unknown } };

const JANELA_MS = 2 * 3600_000;
const daEquipe = (m: Mensagem) => m.direcao === 'outbound' && m.metadata?.origem === 'humano' && m.status_entrega !== 'failed';
const quando = (m: Mensagem) => Date.parse(String(m.created_at ?? ''));

/** Da mais nova para a mais antiga. A equipe respondeu depois da última mensagem do lead? */
export function vendedorRespondeuOLead(mensagens: readonly Mensagem[]): boolean {
  const lead = mensagens.find((m) => m.direcao === 'inbound');
  const equipe = mensagens.find(daEquipe);
  return Boolean(lead && equipe) && quando(equipe!) > quando(lead!);
}

export function equipeFalouDesdeEm(mensagens: readonly Mensagem[], desdeMs: number): boolean {
  return mensagens.some((m) => daEquipe(m) && quando(m) > desdeMs);
}

/**
 * Parte 2 (01/12/2026): a equipe está NA conversa = respondeu o lead (houve mensagem dele até 60 min antes) nos
 * últimos `minutos`. Mesmo que o lead já tenha respondido de volta, a vez é da equipe (24 h: 60 de 612 rodadas,
 * ex.: vendedora manda áudio, lead "então blz", IA pergunta a colação por cima). Disparo em massa não conta: não
 * responde nada do lead.
 */
export function equipeEmConversa(mensagens: readonly Mensagem[], agora: number, minutos = 15): boolean {
  return mensagens.some((m) => daEquipe(m) && agora - quando(m) <= minutos * 60_000 && mensagens.some((l) =>
    l.direcao === 'inbound' && quando(l) <= quando(m) && quando(m) - quando(l) <= 60 * 60_000));
}

/** Últimas mensagens do telefone (todas as conexões), da mais nova para a mais antiga. Falha → [] (a IA segue). */
export async function ultimasMensagens(supabase: Banco, telefone: string, agora = Date.now()): Promise<Mensagem[]> {
  const telefones = phoneVariants(telefone);
  if (!telefones.length) return [];
  try {
    const { data, error } = await (supabase.from('crm_whatsapp_messages')
      .select('direcao, metadata, status_entrega, created_at') as Consulta)
      .in('telefone', telefones)
      .gte('created_at', new Date(agora - JANELA_MS).toISOString())
      .order('created_at', { ascending: false })
      .limit(40);
    return error || !Array.isArray(data) ? [] : data as Mensagem[];
  } catch {
    return [];
  }
}
