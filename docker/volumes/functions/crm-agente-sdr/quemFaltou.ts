// Quem faltou à reunião, lido da agenda e do funil (22/12/2026, decisão do Gustavo).
//
// A IA só sabia que o lead tinha faltado quando alguém gravava `modo_recontato` no cadastro do SDR. A cadência de
// 5 dias do 1.7 (18/12) não grava essa marca: de 59 leads que entraram nela, 2 estavam marcados. Os outros
// respondiam à mensagem "sua reunião não aconteceu" e eram atendidos como primeiro contato. Caso real: "ocorreu
// um imprevisto, pode ser amanhã umas 11h" recebeu "sem problema" e o áudio de abertura, sem horário.
//
// Aqui a falta é fato, não marca: a última reunião do lead (fora as canceladas) está registrada como não
// compareceu E o card dela está aberto no 1.7. Remarcou, compareceu ou voltou para o 1.1 (o card do 1.7 é
// arquivado): deixa de valer sozinho, sem ninguém precisar desmarcar.
import { situacaoDaReuniao, type ReuniaoDoLead } from './reunioesDoLead.ts';

export const CHAVE_FALTA_PELO_FUNIL = 'falta_pelo_funil';

/** 1.7 Não comparecidos - RECONTATO. */
export const FUNIL_NAO_COMPARECIDOS = '3adf204b-c3f7-451d-84a9-3fa2ce9745c7';

/** Falta mais antiga que isto não é retomada: o lead segue como os demais (decisão do Gustavo, 22/12/2026). */
export const FALTA_VALE_DIAS = 30;

/** O dossiê no formato de `contexto_recontato` (montarDossieRecontato, prompts-recontato.ts). */
export type DossieDaFalta = { curso?: string; data_reuniao?: string; observacoes?: string; dor?: string; local?: string };

/**
 * A reunião a que ele faltou, quando essa é a situação atual. `lista` vem da mais nova para a mais antiga
 * (crm_sdr_reunioes_do_lead). `campanhaEm` = quando ele entrou na campanha atual (aula, Escola): inscrição
 * posterior à falta é conversa nova.
 */
export function reuniaoQueFaltou(lista: readonly ReuniaoDoLead[] | null, agora: Date, campanhaEm?: string | null): ReuniaoDoLead | null {
  const validas = (lista ?? []).filter((r) => situacaoDaReuniao(r, agora) !== 'cancelada');
  const ultima = validas[0];
  if (!ultima || situacaoDaReuniao(ultima, agora) !== 'nao_compareceu') return null;
  const quando = ultima.data_agendamento ? Date.parse(ultima.data_agendamento) : NaN;
  if (Number.isNaN(quando) || agora.getTime() - quando > FALTA_VALE_DIAS * 24 * 3600_000) return null;
  const entrou = campanhaEm ? Date.parse(campanhaEm) : NaN;
  if (!Number.isNaN(entrou) && entrou > quando) return null;
  return ultima;
}

const texto = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function dataEmBrasilia(iso: string | null): string | undefined {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return undefined;
  const d = new Date(t - 3 * 3600_000);
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

/** O dossiê da falta, ou null se o card dela não está aberto no 1.7. Erro de leitura sobe para quem chama registrar. */
export async function dossieDaFalta(supabase: { from: (tabela: string) => any }, reuniao: ReuniaoDoLead): Promise<DossieDaFalta | null> {
  const { data: ag, error } = await supabase.from('agendamentos')
    .select('lead_id, pos_graduacao_interesse, observacoes, principal_dor_objetivo, local_trabalho').eq('id', reuniao.id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!ag?.lead_id) return null;
  const { data: cards, error: erroCard } = await supabase.from('crm_oportunidades').select('id')
    .eq('lead_id', ag.lead_id).eq('funil_id', FUNIL_NAO_COMPARECIDOS).eq('origem', 'reuniao_nao_compareceu')
    .eq('status', 'aberta').not('arquivada', 'is', true).limit(1);
  if (erroCard) throw new Error(erroCard.message);
  if (!cards?.length) return null;
  return {
    curso: texto(ag.pos_graduacao_interesse), data_reuniao: dataEmBrasilia(reuniao.data_agendamento),
    observacoes: texto(ag.observacoes), dor: texto(ag.principal_dor_objetivo), local: texto(ag.local_trabalho),
  };
}
