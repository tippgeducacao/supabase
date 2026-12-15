// A situação da formação do lead, lida de UM lugar só (15/12/2026, desenho aprovado pelo Gustavo; chave de ensaio
// `formacao_dono_unico`).
//
// O que havia: cada parte decidia sozinha se o lead tinha formação. A trava do agendamento lia a aprovação gravada,
// o prompt lia a conferência na conversa, o envio do cronograma lia a ficha e a guarda do encerramento relia a frase
// do lead. O follow-up e as objeções não liam nada disso. Caso de 15/12: o lead respondeu "nunca nem comecei a
// faculdade", a IA anotou "graduação concluída: não" na ficha e, duas horas depois, o follow-up ofereceu "tenho
// hoje às 14h30 ou 16h30". Medido de 08/12 a 15/12: 71 toques (16 de horário, para 8 leads) saíram para quem a
// ficha já dizia que não tem graduação.
//
// O que passa a ser: esta função junta o que o sistema já sabe (a ficha e a conferência feita na conversa) numa
// situação só, e quem precisa saber da formação pergunta aqui. Não lê a fala do lead: só fatos já registrados.
import type { Msg } from './historico.ts';
import { formacaoNaConversa } from './etapa.ts';

export const CHAVE_FORMACAO_DONO_UNICO = 'formacao_dono_unico';

export type SituacaoDaFormacao =
  /** O lead disse que não tem graduação nem está cursando (ficha). */
  | 'sem_graduacao'
  /** A conferência reprovou a graduação dele para esta pós. */
  | 'nao_aceita'
  /** A conferência aprovou, ou ele já compareceu a uma reunião desta pós. */
  | 'aprovada'
  /** Ainda cursa a graduação e a conferência não decidiu. */
  | 'estudante'
  | 'nao_conferida';

type Coleta = { graduacao_concluida?: unknown; tempo_formacao?: unknown } | null | undefined;

export function situacaoDaFormacao(o: {
  historico: readonly Msg[];
  /** `jornada.coleta` do lead (fichaAtendimento.ts). */
  coleta?: Coleta;
  /** Registro COMPARECEU_REUNIAO desta pós em crm_agente_elegibilidade. */
  conferidaPorComparecimento?: boolean;
}): SituacaoDaFormacao {
  const disse = String(o.coleta?.graduacao_concluida ?? '');
  // O que ele disse por último sobre ter graduação vale mais que uma aprovação antiga (fichaAtendimento.ts, 09/12).
  if (disse === 'nao') return 'sem_graduacao';
  const conferencia = formacaoNaConversa(o.historico);
  if (conferencia === 'reprovada') return 'nao_aceita';
  if (conferencia === 'aprovada') return 'aprovada';
  if (disse === 'cursando') return 'estudante';
  return o.conferidaPorComparecimento === true ? 'aprovada' : 'nao_conferida';
}

/** Estudante que ainda não disse quando se forma: não cabe oferta de horário antes dessa resposta. */
export function estudanteSemData(situacao: SituacaoDaFormacao, coleta?: Coleta): boolean {
  return situacao === 'estudante' && !String(coleta?.tempo_formacao ?? '').trim();
}
