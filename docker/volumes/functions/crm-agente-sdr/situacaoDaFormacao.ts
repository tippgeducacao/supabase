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
import { MARCADOR_ATENDIMENTO_HUMANO, type Msg } from './historico.ts';
import { ehFalaDoLead, formacaoNaConversa, textoDe } from './etapa.ts';
import { PERGUNTA_TER_GRADUACAO, perguntaSobreAGraduacao } from './avaliacaoPelaFicha.ts';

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

// ── "Não tem graduação" só vale como resposta a uma pergunta nossa de graduação (15/12/2026, 3ª entrega) ──────────
// O que havia (evidenciaFormacao.ts): a guarda do encerramento relia a fala do lead por uma lista de frases. "Nunca
// comecei faculdade" passava; "nunca nem comecei a faculdade" e "não fiz faculdade" não. De 07/12 a 15/12 ela barrou
// 28 de 32 pedidos de encerramento. Pior: uma frase fora da lista com a palavra "faculdade" contava como "outra
// informação acadêmica" e barrava todas as respostas seguintes. No ensaio de 15/12 o lead disse três vezes que não
// tinha graduação e a IA perguntou três vezes.
//
// O que passa a ser: quem lê a resposta é o modelo (é ele que pede o encerramento ou anota "nao"); o código confere
// um fato de estrutura: a fala do lead responde a uma pergunta nossa sobre a graduação. A lista de frases nasceu de
// um erro real (12/09, "nenhuma" sobre a ÁREA DE ATUAÇÃO virou arquivamento): esse caso continua barrado, porque
// ali ninguém tinha perguntado da graduação. Sem a pergunta, a IA faz a pergunta uma vez e a resposta vale.
const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const RE_CITACAO = /\[Em resposta [^\n]*?: "([^"]*)"\]/gi;

/**
 * A última fala do lead responde a uma pergunta nossa sobre a graduação? Vale a leva de mensagens da IA logo antes
 * dele (a pergunta pode não ser a última da leva) e a mensagem que ele citou ao responder. Fala de vendedor não conta.
 * `soTerGraduacao`: só vale a pergunta "vc chegou a cursar alguma graduação?" (para quem já tinha dito outra coisa).
 */
export function respondeAPerguntaDeGraduacao(historico: readonly Msg[], o: { soTerGraduacao?: boolean } = {}): boolean {
  const ehPergunta = (t: string) => o.soTerGraduacao === true
    ? semAcento(t).includes(semAcento(PERGUNTA_TER_GRADUACAO))
    : perguntaSobreAGraduacao(t);
  let i = historico.length - 1;
  while (i >= 0 && !ehFalaDoLead(historico[i], textoDe(historico[i]))) i--;
  if (i < 0) return false;
  // As falas dele em sequência (resultado de ferramenta e marcador interno no meio não interrompem).
  for (; i >= 0; i--) {
    const m = historico[i];
    const t = textoDe(m);
    if (ehFalaDoLead(m, t)) {
      if ([...t.matchAll(RE_CITACAO)].some((c) => ehPergunta(c[1]))) return true;
      continue;
    }
    if (m?.role === 'assistant' && t.trim()) break;
  }
  // A leva nossa antes dele, até a fala anterior do lead.
  for (; i >= 0; i--) {
    const m = historico[i];
    const t = textoDe(m);
    if (ehFalaDoLead(m, t)) return false;
    if (m?.role !== 'assistant' || !t.trim()) continue;
    if (t.trimStart().startsWith(MARCADOR_ATENDIMENTO_HUMANO)) continue;
    if (ehPergunta(t)) return true;
  }
  return false;
}

/** O retorno de quando o lead ainda não respondeu a uma pergunta nossa de graduação: nada foi encerrado e a IA recebe a pergunta. */
export function faltaPerguntarAGraduacao(id: string): Record<string, unknown> {
  return {
    id, status: 'bloqueado', codigo: 'SEM_EVIDENCIA_SEM_GRADUACAO', pergunta: PERGUNTA_TER_GRADUACAO,
    resultado: 'Nada foi pausado nem arquivado: o lead ainda não respondeu a uma pergunta nossa sobre a graduação.',
    instrucao: `Responda agora perguntando diretamente: "${PERGUNTA_TER_GRADUACAO}". A pergunta vai sozinha. `
      + 'Quando ele responder que não tem graduação nem está cursando, chame esta função de novo: aí o encerramento vale. '
      + 'Se ele disser que cursa ou que é formado, siga a verificação de compatibilidade com o que ele respondeu.',
  };
}

// ── Objeção de quem não pode fazer a pós não recebe argumento de oferta (15/12/2026, 2ª entrega) ──────────────────
// Caso de 15/12: o lead disse que trancou a faculdade e "quando concluir eu entro em contato"; a IA leu como
// adiamento e a ferramenta de objeções devolveu "não garanto que essa condição dure muito tempo". A ferramenta
// respondia pela frase, sem saber da formação. Agora ela pergunta a situação antes: sem graduação, estudante ou
// graduação não aceita nesta pós não recebem argumento de venda; o retorno diz qual é o caminho.
// Perguntas de fato (modalidade, conteúdo, duração) seguem respondidas para qualquer situação.
const RE_OBJECAO_DE_VENDA = /^(?:objecao_|adiamento_|outra_pos_)/;

export function objecaoSemArgumento(situacao: SituacaoDaFormacao, tipoDaObjecao: string): Record<string, unknown> | null {
  if (!RE_OBJECAO_DE_VENDA.test(String(tipoDaObjecao ?? ''))) return null;
  const base = { resposta_objecao: 'SEM_ARGUMENTO_PELA_FORMACAO', situacao_da_formacao: situacao };
  if (situacao === 'sem_graduacao') {
    return { ...base,
      resultado: 'Nenhum argumento: este lead disse que não tem graduação, e a pós exige graduação concluída.',
      instrucao: 'Não use argumento de oferta, prazo ou condição e não ofereça horário. Siga o encerramento de quem não tem graduação (pausa_ia tipo=sem_graduacao).' };
  }
  if (situacao === 'estudante') {
    return { ...base,
      resultado: 'Nenhum argumento: este lead ainda cursa a graduação e a formação dele não foi aprovada para esta pós.',
      instrucao: 'Não use argumento de oferta, prazo ou condição e não ofereça horário. Se ele ainda não disse quando se forma, pergunte só isso. '
        + 'Com a previsão, chame verificar_compatibilidade_curso: é ela que decide entre seguir e combinar o retorno perto da formatura.' };
  }
  if (situacao === 'nao_aceita') {
    return { ...base,
      resultado: 'Nenhum argumento: a graduação deste lead não é aceita nesta pós.',
      instrucao: 'Não use argumento de oferta, prazo ou condição e não ofereça horário para esta pós. Siga o que a verificação de compatibilidade orientou (outra pós aceita, ou o encerramento).' };
  }
  return null;
}
