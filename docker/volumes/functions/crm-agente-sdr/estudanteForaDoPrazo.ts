// Estudante longe de se formar sai do atendimento automático (29/12/2026, erro 3 da avaliação da Escola; chave de ensaio
// `estudante_pausa`). Regra do Gustavo (24/12): "estudante já deveria pausar. Perguntar quando se forma; viu que não vai
// ser dali pra frente, muito tempo: pausa e já pausa o follow-up também".
//
// O que havia:
//  - o retorno perto da formatura dependia de a IA chamar a ferramenta. No final 3691 ela anotou "prevê se formar em
//    2031", não chamou, e o follow-up ofereceu horário com o monitor duas vezes;
//  - quem disse que ainda estuda e não deu a data recebia as perguntas de carreira e de pós (0571, 1510, 4247, 4733);
//  - mesmo com o retorno agendado, a IA continuava ligada.
//
// O que passa a ser, com a data lida pelo código com a mesma régua da verificação (elegibilidadeFormatura.ts):
//  - longe: o retorno é agendado, a IA pausa até 08:00 desse dia e o follow-up desliga, pela IA ou pelo follow-up;
//  - sem data: o follow-up só pergunta quando ele se forma, se ninguém perguntou ainda. Perguntado, silêncio;
//  - dentro do prazo: segue como antes.
import { ehFalaDoLead, textoDe } from './etapa.ts';
import { avaliarConclusao, limiteFormatura } from './elegibilidadeFormatura.ts';
import { MARCADOR_ATENDIMENTO_HUMANO, type Msg } from './historico.ts';
import { PERGUNTA_CURSO_E_DATA } from './perguntaDeConclusao.ts';

export const CHAVE_ESTUDANTE_PAUSA = 'estudante_pausa';
/** A mesma pergunta que a verificação já manda a IA fazer (elegibilidadeFormatura.ts). */
export const PERGUNTA_SO_A_DATA = 'em que mês e ano vc termina a graduação, mais ou menos?';

type Coleta = { graduacao?: string | null; graduacao_concluida?: string | null; tempo_formacao?: string | null; conclusao_prevista?: string | null; atualizado_em?: string | null } | null | undefined;
export type PrazoDoEstudante = { prazo: 'longe'; meses: number } | { prazo: 'cabe' } | { prazo: 'sem_data' };

/** null = não é estudante, pelo que a ficha já anotou. */
export function prazoDoEstudante(coleta: Coleta, agora: Date = new Date()): PrazoDoEstudante | null {
  const concluida = String(coleta?.graduacao_concluida ?? '').trim().toLowerCase();
  if (concluida === 'sim' || concluida === 'nao') return null;
  const tempo = String(coleta?.tempo_formacao ?? '').trim();
  // "Em 2 anos" conta de quando ele disse, não de hoje.
  const dito = Date.parse(String(coleta?.atualizado_em ?? ''));
  const { leitura, veredito } = avaliarConclusao(tempo, coleta?.conclusao_prevista, Number.isFinite(dito) ? new Date(dito) : agora);
  const data = leitura.tipo === 'data' ? leitura.data : null;
  if (concluida !== 'cursando' && !(data && data > agora)) return null;
  if (!data) return { prazo: 'sem_data' };
  if (veredito !== 'fora_do_prazo' || data <= limiteFormatura(agora)) return { prazo: 'cabe' };
  const meses = (data.getUTCFullYear() - agora.getUTCFullYear()) * 12 + data.getUTCMonth() - agora.getUTCMonth();
  return { prazo: 'longe', meses: Math.max(1, meses) };
}

const RE_PERGUNTA_DA_DATA = /m[êe]s e ano|quando (?:vc |voc[êe] )?(?:se forma|termina|conclui|pretende (?:concluir|terminar|se formar))/i;

/** A IA já perguntou a data em algum momento da conversa? Fala de atendente não conta. */
export const jaPerguntamosAData = (historico: readonly Msg[]): boolean => historico.some((m) => {
  const t = textoDe(m);
  return m?.role === 'assistant' && !t.trimStart().startsWith(MARCADOR_ATENDIMENTO_HUMANO)
    && (t.match(/[^.!?\n]*\?/g) ?? []).some((frase) => RE_PERGUNTA_DA_DATA.test(frase));
});

/** O toque de quem ainda estuda e não deu a data: a pergunta, ou null (já perguntamos: silêncio). */
export function perguntaDaDataNoToque(historico: readonly Msg[], coleta: Coleta, nome: string): string | null {
  if (jaPerguntamosAData(historico) || !historico.some((m) => ehFalaDoLead(m, textoDe(m)))) return null;
  const pergunta = String(coleta?.graduacao ?? '').trim() ? PERGUNTA_SO_A_DATA : PERGUNTA_CURSO_E_DATA;
  return nome ? `${nome}, ${pergunta}` : pergunta;
}

/** Minutos de agora até 08:00 (Brasília) do dia "DD/MM/AAAA" do retorno. null = data ilegível. */
export function minutosAteORetorno(dia: unknown, agora: Date = new Date()): number | null {
  const m = String(dia ?? '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  const minutos = Math.round((Date.parse(`${m[3]}-${m[2]}-${m[1]}T08:00:00-03:00`) - agora.getTime()) / 60_000);
  return minutos > 0 ? minutos : null;
}

/**
 * Agenda o retorno perto da formatura (RPC crm_agente_timer_retorno, que já desliga o follow-up) e pausa a IA até o dia.
 * A pausa que falha não desfaz o retorno: `ia_pausada` diz o que valeu.
 */
export async function retornoDaFormatura(supabase: any, o: { telefone: string; meses: number; motivo: string | null; pausar: boolean }): Promise<Record<string, any>> {
  const { data, error } = await supabase.rpc('crm_agente_timer_retorno', {
    p_telefone: o.telefone, p_dias: null, p_motivo: o.motivo, p_tipo: 'formatura', p_meses: o.meses,
  });
  if (error) throw new Error(`crm_agente_timer_retorno: ${error.message}`);
  const d = (data ?? {}) as Record<string, any>;
  if (!o.pausar || d.ok === false) return d;
  const minutos = minutosAteORetorno(d.retorno_em);
  if (minutos === null) return d;
  const pausa = await supabase.rpc('crm_set_pausa_ia', {
    p_telefone: o.telefone, p_pausa: true, p_motivo: `Estudante: volta perto da formatura (${d.retorno_em})`, p_minutos: minutos,
  });
  if (pausa.error) { console.error('[crm-agente-sdr] pausa do estudante:', pausa.error.message); return d; }
  return { ...d, ia_pausada: true };
}
