// As palavras do áudio de abertura que a ficha mostra à IA. Arquivo folha (sem importar nada do agente), para a
// ficha poder usá-lo sem ciclo de importação. As regras do áudio estão em audioDeAbertura.ts.

/** O que o áudio diz, para a ficha (a IA não ouve o arquivo). Vale para os dois roteiros. */
export const RESUMO_DO_AUDIO = 'o atendimento é por reunião no Google Meet, para explicar a metodologia e os detalhes da especialização; '
  + 'o valor reajusta em 1º de janeiro, ainda vale o de 2026 e há bolsas promocionais liberadas; os horários seguem logo abaixo';

/**
 * O que cada áudio diz, palavra por palavra (transcrição dos arquivos gravados pelo comercial). Vai para o
 * histórico da conversa quando o áudio sai: a IA não ouve o arquivo, e sem isso fica sem saber que o convite pro
 * meet e o aviso do reajuste já foram feitos quando o lead responde.
 */
export const TRANSCRICAO_DO_AUDIO: Record<'masculina' | 'feminina', Record<'A' | 'B', string>> = {
  masculina: {
    A: 'Então, deixa eu te falar, nós trabalhamos via Google Meet, né? Nós fazemos reuniões para explicar, de fato, como é que funciona a especialização, a metodologia e te mostrar todos os detalhes, né? E tem mais uma coisa, agora no dia 1º de janeiro, a especialização, ela vai alterar o valor. Então, nós vamos ter alguns reajustes. Nessa reta final do ano, nós ainda estamos trabalhando com o valor de 2026, e a Secretaria liberou cinco bolsas promocionais para a gente conseguir auxiliar ainda mais esse valor para você já ingressar nesse curso, tá? Deixa eu só conferir na minha agenda aqui, que eu já vou te mandar os horários aqui embaixo, e aí a gente deixa travado esse horário disponível para você, tá?',
    B: 'Então, deixa eu te explicar. Nós atendemos via Google Meet, né? A gente faz uma chamada de vídeo e eu quero fazer essa chamada contigo para te explicar a respeito da nossa metodologia, como que funciona o nosso curso, explicar de fato todos os detalhes da nossa especialização. E eu quero te falar também que nós vamos ter reajustes de valores agora dia 1º de janeiro, tá? Então, nós ainda estamos praticando os valores de 2026 e nós ainda temos algumas bolsas promocionais liberadas para trabalhar nesse resto do ano, tá? Então, eu queria entender contigo. Eu vou te mandar os horários aqui, deixa eu só conferir na minha agenda pra gente já deixar travado esse horário reservado para você, tá bom?',
  },
  feminina: {
    A: 'Então, deixa eu te falar, é que a gente trabalha via Google Meet, né? Nós fazemos reuniões justamente para explicar, de fato, como é que funciona a especialização, a metodologia e te mostrar também todos os detalhes. E também tem mais uma coisa, né? Agora no dia 1º de janeiro a especialização vai alterar o valor, a gente vai ter alguns reajustes de preços. Então, nessa reta final de ano, nós estamos trabalhando com o valor de 2026 e a Secretaria liberou cinco bolsas promocionais para a gente conseguir auxiliar também ainda mais esse valor para você já ingressar nesse curso. Deixa eu só conferir aqui na minha agenda, que eu já vou te mandar os horários aqui embaixo e a gente deixa travado esse horário disponível para você, tá?',
    B: 'Então, deixa eu te explicar. Nós atendemos via Google Meet, né? Então, a gente faz uma chamada de vídeo aqui, e eu quero fazer essa chamada contigo para te explicar a respeito da nossa metodologia, como que funciona o nosso curso, explicar de fato todos os detalhes da nossa especialização. E eu quero te falar também que nós vamos ter reajuste de valores, tá? Agora no dia 1º. Então, nós ainda estamos praticando os valores de 2026 e também temos algumas bolsas promocionais liberadas aqui para trabalhar nesse resto de ano, tá? Então, eu vou te mandar os horários aqui, deixa eu só conferir aqui na minha agenda pra gente já deixar travado um horário aqui reservado para você, tá bom?',
  },
};

/** O registro do áudio no histórico da conversa: a marca de que foi áudio e o que ele disse. */
export const MARCA_DO_AUDIO_NO_HISTORICO = '[áudio gravado enviado ao lead]';
export function registroDoAudioNoHistorico(voz: 'masculina' | 'feminina', roteiro: 'A' | 'B'): string {
  return `${MARCA_DO_AUDIO_NO_HISTORICO} ${TRANSCRICAO_DO_AUDIO[voz][roteiro]}`;
}

/** A linha da ficha. Estado, não instrução: a IA fica sabendo o que o sistema manda depois da resposta dela. */
export function linhaDoAudioDeAbertura(estado: { previsto?: boolean; enviadoEm?: string | null }): string {
  if (estado.enviadoEm) return `Áudio de abertura: já enviado ao lead pelo sistema. O áudio diz: ${RESUMO_DO_AUDIO}.\n`;
  if (estado.previsto) {
    return 'Áudio de abertura: logo depois da sua resposta desta rodada o sistema envia um áudio gravado e, em seguida, dois horários '
      + `conferidos na agenda. O áudio diz: ${RESUMO_DO_AUDIO}. O convite e os horários desta rodada são dele: `
      + 'a sua resposta fica só no que o lead disse, curta, sem explicar a oferta ou a reunião de novo e sem pergunta de convite '
      + '(a pergunta de convite desta rodada é a dos horários).\n';
  }
  return '';
}
