// Recontato no motor por etapa do SDR Pós (10/12/2026, decisão do Gustavo: "pode seguir pelo caminho 1").
//
// Até aqui o lead em `modo_recontato` (teve reunião marcada e faltou) lia um prompt próprio e ficava fora do
// prompt por etapa em seis pontos do código. Toda melhoria feita no SDR Pós (leitura da etapa, horário junto
// com outro assunto, pergunta de formação pronta, pedido de valor pela ferramenta, horário no envio do
// cronograma) precisava ser lembrada duas vezes, e não era.
//
// Com a chave `recontato_por_etapa`, o lead de recontato é atendido pelo mesmo motor do SDR Pós. O que
// continua sendo dele é só fato:
//   1. o convite já foi feito: ele teve reunião marcada. A etapa nunca volta para a abordagem (perguntas de
//      carreira e abertura da oferta seriam a segunda conversa);
//   2. o dossiê da reunião a que faltou e a nota de retomada, no contexto.
// A nota de retomada usa as frases do prompt de recontato (prompts-luna-v2.ts), sem texto novo.
// Chave desligada, lead sem pós definida, aula na campanha ou prompt por etapa desligado: o recontato segue
// pelo prompt próprio, como antes.
import type { LeituraDaEtapa } from './etapa.ts';

export const CHAVE_RECONTATO_POR_ETAPA = 'recontato_por_etapa';

export const NOTA_RETOMADA = '[RETOMADA — gerada pelo sistema, não é fala do lead]\n'
  + 'Este lead tinha reunião marcada e não compareceu. Você é o mesmo João, retomando uma reunião em que o lead não compareceu. '
  + 'Reabra com leveza, sem cobrança nem culpa. Não repita abertura, pitch ou entrevista que já aconteceram.\n'
  + 'Reunião passada não comprova reunião futura e o link dela não vale mais.';

/** O que o recontato soma ao contexto do SDR Pós: a nota de retomada e o dossiê da reunião (quando existe). */
export function contextoDoRecontato(dossie: string): string {
  return `\n\n${NOTA_RETOMADA}${dossie ? `\n\n${dossie}` : ''}`;
}

/**
 * A etapa de quem já teve reunião marcada nunca é a abordagem: o convite foi feito antes. Vale para a leitura
 * que não passa por `lerEtapa` com a opção (o híbrido, que lê os fatos por modelo).
 */
export function etapaDeQuemTeveReuniao<T extends Pick<LeituraDaEtapa, 'etapa' | 'convite'>>(leitura: T): T {
  return leitura.etapa === 'abordagem' ? { ...leitura, etapa: 'convite', convite: true } : leitura;
}
