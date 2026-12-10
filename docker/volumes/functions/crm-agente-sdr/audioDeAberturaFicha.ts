// As palavras do áudio de abertura que a ficha mostra à IA. Arquivo folha (sem importar nada do agente), para a
// ficha poder usá-lo sem ciclo de importação. As regras do áudio estão em audioDeAbertura.ts.

/** O que o áudio diz, para a ficha (a IA não ouve o arquivo). Vale para os dois roteiros. */
export const RESUMO_DO_AUDIO = 'o atendimento é por reunião no Google Meet, para explicar a metodologia e os detalhes da especialização; '
  + 'o valor reajusta em 1º de janeiro, ainda vale o de 2026 e há bolsas promocionais liberadas; os horários seguem logo abaixo';


/** A linha da ficha. Estado, não instrução: a IA fica sabendo o que o sistema manda depois da resposta dela. */
export function linhaDoAudioDeAbertura(estado: { previsto?: boolean; enviadoEm?: string | null }): string {
  if (estado.enviadoEm) return `Áudio de abertura: já enviado ao lead pelo sistema. O áudio diz: ${RESUMO_DO_AUDIO}.\n`;
  if (estado.previsto) {
    return 'Áudio de abertura: logo depois da sua resposta desta rodada o sistema envia um áudio gravado e, em seguida, dois horários '
      + `conferidos na agenda. O áudio diz: ${RESUMO_DO_AUDIO}. O convite e os horários desta rodada são dele.\n`;
  }
  return '';
}
