// Contato novo na mesma conversa (29/12/2026, erro 1 da avaliação da Escola; chave de ensaio `contato_novo`).
//
// O que havia: a IA lê a conversa inteira com o lead, de meses, sem data nenhuma. Quem voltava meses depois era atendido
// como se a conversa velha fosse a de agora:
//  - final 7776: tocou "Não me notifique" num disparo de julho, cadastrou-se na Escola em dezembro, respondeu "Ainda não"
//    a "você já é formado(a)?" e a IA encerrou com "Lead pediu repetidamente: Não me notifique". O mesmo no final 4592;
//  - no 7776, o convite de julho ainda punha a conversa na etapa de agendamento: as instruções da Escola nem chegaram à IA;
//  - final 6726: reprovada por prazo em setembro, a conversa de dezembro já começava reprovada.
//
// O que passa a ser: a memória sabe a data de cada mensagem (historico.ts, gravadaEm). Quando o lead volta a falar depois
// de DIAS_DO_CONTATO sem dizer nada, começa um contato novo:
//  - a fala com que ele voltou vai para a IA com um aviso de onde o contato começa (só no pedido; nada é gravado);
//  - no lead da Escola, a etapa é lida só do contato de agora (promptPorEtapa.ts).
// O que ele contou sobre si (graduação, área, interesse) continua valendo.
import { ehFalaDoLead, textoDe } from './etapa.ts';
import { gravadaEm, sanitizarHistorico, type Msg } from './historico.ts';

export const CHAVE_CONTATO_NOVO = 'contato_novo';
export const DIAS_DO_CONTATO = 7;
const DIA_MS = 86_400_000;

export type ContatoNovo = {
  /** A primeira mensagem do contato: o que a gente mandou até DIAS_DO_CONTATO antes de ele voltar já é deste contato. */
  inicio: number;
  /** A fala com que o lead voltou. */
  volta: number;
  /** Quantos dias inteiros ele ficou sem falar. */
  dias: number;
};

/** O último contato novo da conversa. null = ele nunca ficou esse tempo sem falar. Mensagem sem data não decide nada. */
export function contatoNovo(historico: readonly Msg[]): ContatoNovo | null {
  let anterior: number | null = null;
  let ultimo: { volta: number; quando: number; dias: number } | null = null;
  historico.forEach((m, i) => {
    const quando = gravadaEm(m);
    if (quando === null || !ehFalaDoLead(m, textoDe(m))) return;
    if (anterior !== null && quando - anterior >= DIAS_DO_CONTATO * DIA_MS) {
      ultimo = { volta: i, quando, dias: Math.floor((quando - anterior) / DIA_MS) };
    }
    anterior = quando;
  });
  if (!ultimo) return null;
  const { volta, quando, dias } = ultimo as { volta: number; quando: number; dias: number };
  // Logo depois da última mensagem antiga, e não a partir da primeira recente: uma mensagem gravada fora de ordem no
  // começo da conversa trazia as antigas de volta (visto no teste de 29/12/2026).
  let inicio = volta;
  while (inicio > 0 && (gravadaEm(historico[inicio - 1]) ?? 0) > quando - DIAS_DO_CONTATO * DIA_MS) inicio--;
  return { inicio, volta, dias };
}

export const avisoDoContatoNovo = (dias: number): string =>
  `[CONTATO NOVO: o lead voltou a falar depois de ${dias} dias. Recusa, pedido de parar e "agora não" que ele disse antes desta `
  + 'linha são de outro contato e não respondem o de agora. O que ele contou sobre si (graduação, área, interesse) continua '
  + 'valendo. Aviso do sistema: não cite.]';

function comAviso(m: Msg, aviso: string): Msg {
  if (typeof m.content === 'string') return { ...m, content: `${aviso}\n${m.content}` };
  return { ...m, content: [{ type: 'text', text: aviso }, ...m.content] };
}

/**
 * As mensagens que vão para a IA, com o aviso na fala em que o lead voltou. `messages` é o histórico já saneado, com o
 * que a rodada acrescentou no fim (a fala reapresentada do lead): o acréscimo é mantido.
 */
export function comAvisoDeContatoNovo(historico: readonly Msg[], messages: readonly Msg[], contato: ContatoNovo | null): Msg[] {
  if (!contato) return [...messages];
  const saneadas = sanitizarHistorico([...historico]).length;
  const aviso = avisoDoContatoNovo(contato.dias);
  return [...sanitizarHistorico(historico.map((m, i) => i === contato.volta ? comAviso(m, aviso) : m)), ...messages.slice(saneadas)];
}

/** Só o contato de agora, para ler a etapa. Sem contato novo = null, e a etapa sai da conversa inteira. */
export function conversaDoContato(historico: readonly Msg[], messages: readonly Msg[], contato: ContatoNovo | null): Msg[] | null {
  if (!contato) return null;
  const saneadas = sanitizarHistorico([...historico]).length;
  return [...sanitizarHistorico(historico.filter((_, i) => i >= contato.inicio)), ...messages.slice(saneadas)];
}
