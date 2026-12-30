// Quem já faz outra pós (30/12/2026, fluxo aprovado pelo Gustavo; chave de ensaio `outra_pos_retorno`).
//
// O que havia: na segunda vez em que o lead dizia que cursa outra pós, a resposta era a de quem FECHOU em outra ("sucesso na
// sua pós"). O lead de final 1362 disse "quando eu tiver finalizando, eu vejo pra falar com vocês": recebeu o argumento da
// rotina, repetiu, ganhou a despedida e ficou sem retorno, com a IA e o follow-up ligados. Em 14 dias, pelo menos 14 leads
// disseram que fariam a nossa depois.
//
// O que passa a ser, com a situação lida pela IA e a decisão em código:
//  - "já faço outra": o argumento da rotina, uma vez (como antes);
//  - repetiu, ou disse que só depois de terminar: perguntamos quando termina;
//  - disse quando: o retorno fica no temporizador, a IA pausa até o dia e o follow-up desliga;
//  - não sabe, ou não respondeu à pergunta: retorno em 6 meses;
//  - fechou em outra: despedida, IA pausada e follow-up desligado, sem retorno.
// No dia do retorno a conversa volta para o time às 09:00. Nenhuma mensagem sai sozinha.
import { textoDe } from './etapa.ts';
import { lerConclusao } from './elegibilidadeFormatura.ts';
import { minutosAteORetorno } from './estudanteForaDoPrazo.ts';
import type { Msg } from './historico.ts';

export const CHAVE_OUTRA_POS_RETORNO = 'outra_pos_retorno';
export const TIPO_OUTRA_POS_DEPOIS = 'outra_pos_depois_de_terminar';
export const TIPO_OUTRA_POS_FECHADA = 'outra_pos_fechada';
/** Texto aprovado (30/12/2026). */
export const PERGUNTA_FIM_DA_OUTRA_POS = 'entendi. e quando vc termina essa pós?';
export const DIAS_SEM_DATA = 180;

const RE_PERGUNTA_DO_FIM = /quando (?:vc |voc[êe] )?(?:termina|conclui|acaba|finaliza)[^?]{0,30}p[óo]s[^?]*\?/i;
export const jaPerguntamosOFim = (historico: readonly Msg[]): boolean =>
  historico.some((m) => m?.role === 'assistant' && RE_PERGUNTA_DO_FIM.test(textoDe(m)));

export type PassoDaOutraPos = { passo: 'argumento' } | { passo: 'pergunta' } | { passo: 'despedida' } | { passo: 'retorno'; dias: number; semData: boolean };

/** `termino`: MM/AAAA que a IA entendeu, "nao_sabe" ou vazio. Data que já passou conta como sem data. */
export function passoDaOutraPos(o: { tipo: string; vezesCursando: number; termino?: unknown; historico: readonly Msg[]; agora?: Date }): PassoDaOutraPos | null {
  if (o.tipo === 'outra_pos_fechou_em_outra') return { passo: 'despedida' };
  if (o.tipo !== TIPO_OUTRA_POS_DEPOIS && o.tipo !== 'outra_pos_cursando') return null;
  const agora = o.agora ?? new Date();
  const termino = String(o.termino ?? '').trim();
  const leitura = lerConclusao(termino, agora);
  if (leitura.tipo === 'data' && leitura.data > agora) {
    return { passo: 'retorno', dias: Math.max(1, Math.floor((leitura.data.getTime() - agora.getTime()) / 86_400_000)), semData: false };
  }
  if (/^n[ãa]o[ _]sabe/i.test(termino) || jaPerguntamosOFim(o.historico)) return { passo: 'retorno', dias: DIAS_SEM_DATA, semData: true };
  if (o.tipo === 'outra_pos_cursando' && o.vezesCursando <= 1) return { passo: 'argumento' };
  return { passo: 'pergunta' };
}

export const INSTRUCAO_PERGUNTA_DO_FIM = 'Responda só com esta pergunta, com estas palavras, sem argumento, sem horário e sem segunda pergunta. '
  + `Quando ele responder, chame consulta_objecoes de novo com tipo_objecao=${TIPO_OUTRA_POS_DEPOIS} e termino_outra_pos (nao_sabe se ele não souber).`;

/** As falas do retorno (encerramento.ts). Não prometem dia: quem retoma é o time. */
export const DESPEDIDA_RETORNO_COM_DATA = 'combinado, deixo anotado pra te procurar quando vc terminar. bons estudos.';
export const DESPEDIDA_RETORNO_SEM_DATA = 'sem problema, deixo anotado pra te procurar mais pra frente. bons estudos.';

/** Retorno no temporizador (a RPC já desliga o follow-up) e IA pausada até 08:00 do dia. */
export async function agendarRetornoDaOutraPos(supabase: any, o: { telefone: string; dias: number; semData: boolean }): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc('crm_agente_timer_retorno', {
    p_telefone: o.telefone, p_dias: o.dias, p_motivo: o.semData ? 'Não sabe quando termina a outra pós' : 'Quer ver a nossa quando terminar a outra pós',
    p_tipo: 'outra_pos', p_meses: null,
  });
  if (error) throw new Error(`crm_agente_timer_retorno: ${error.message}`);
  if (data?.ok !== true) throw new Error(`crm_agente_timer_retorno: ${data?.erro ?? 'sem retorno'}`);
  const minutos = minutosAteORetorno(data.retorno_em);
  let pausada = false;
  if (minutos !== null) {
    const pausa = await supabase.rpc('crm_set_pausa_ia', {
      p_telefone: o.telefone, p_pausa: true, p_motivo: `Cursando outra pós: volta em ${data.retorno_em}`, p_minutos: minutos,
    });
    if (pausa.error) console.error('[crm-agente-sdr] pausa da outra pós:', pausa.error.message);
    else pausada = true;
  }
  return {
    resultado: `Retorno agendado para ${data.retorno_em}. Não prometa o dia ao lead.`, retorno_em: data.retorno_em, ...(pausada ? { ia_pausada: true } : {}),
    encerramento: { tool: 'agendar_retorno', input: { tipo: 'outra_pos', sem_data: o.semData } },
  };
}

/** Fechou em outra: IA pausada sem prazo e follow-up desligado. A fala é a da linha da tabela. */
export async function encerrarOutraPosFechada(supabase: any, o: { telefone: string; fala: string; desligarFollowup: () => Promise<void> }): Promise<Record<string, unknown>> {
  const { error } = await supabase.rpc('crm_set_pausa_ia', { p_telefone: o.telefone, p_pausa: true, p_motivo: 'Fechou a pós em outra instituição' });
  if (error) throw new Error(`crm_set_pausa_ia: ${error.message}`);
  try { await o.desligarFollowup(); } catch (e) { console.error('[crm-agente-sdr] follow-up (outra pós fechada):', (e as Error)?.message ?? e); }
  return { ia_pausada: true, encerramento: { tool: 'pausa_ia', input: { tipo: TIPO_OUTRA_POS_FECHADA, despedida: o.fala } } };
}
