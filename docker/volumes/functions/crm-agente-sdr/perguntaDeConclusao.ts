// A pergunta de conclusão da graduação, num lugar só (08/12/2026). Texto do Gustavo: "uma pergunta simples",
// sem prometer procurar horário. Antes era "vc já se formou em X?", que a IA emendava com "aí procuro um
// horário pra vc". Quem a monta: a verificação de compatibilidade (avaliacaoPelaFicha.ts) e a ficha
// (fichaAtendimento.ts). Quem lê o "sim" curto que a responde: confirmacaoPelaConversa.ts ("esta concluida").

const ABERTURA = 'só me confirma, ';

/** "só me confirma, sua graduação em Medicina Veterinária está concluída?" */
export function perguntaDeConclusao(graduacao: string): string {
  return `${ABERTURA}sua graduação em ${graduacao} está concluída?`;
}

// Quem já marcou no formulário que está na faculdade, ou que não tem formação (22/12/2026). Texto aprovado pelo
// Gustavo. Os dois ouviam "qual é a sua graduação e vc já concluiu?", que é o que tinham acabado de responder: 104 de
// 245 cadastros da Escola em 15 dias. Quem escolhe entre as duas é a ficha (fichaAtendimento.ts, perguntaDoCadastro).
export const PERGUNTA_ESTUDANTE_DO_CADASTRO = 'Vi que vc ainda está na faculdade. Qual curso vc faz e quando se forma?';
/** A mesma, para quem marcou o período na LP de pós (periodoDaFaculdade.ts, 29/12/2026). */
export const perguntaDoEstudante = (periodo?: string | null): string =>
  periodo ? `Vi que vc está no ${periodo}. Qual curso vc faz e quando se forma?` : PERGUNTA_ESTUDANTE_DO_CADASTRO;
export const PERGUNTA_SEM_FORMACAO_DO_CADASTRO = 'Vi que vc ainda não tem graduação. Está cursando alguma?';
/** Ele disse na conversa que cursa: faltam o curso e a data, numa pergunta só. */
export const PERGUNTA_CURSO_E_DATA = 'qual curso vc faz e quando se forma?';

/**
 * A mesma pergunta para a fala que já traz a sua abertura ("pra eu ver um horário com o monitor, só me confirma: …"):
 * sem o "só me confirma" do começo, e com o "Vi que…" emendado numa frase só. Outras perguntas passam inteiras.
 */
export function perguntaSemAbertura(pergunta: string): string {
  return String(pergunta ?? '').trim().replace(/^s[óo] me confirma[,:]?\s*/i, '')
    .replace(/^vi que ([^.?!]+)\.\s*(\S)/i, (_, fato, letra) => `vi que ${fato}, ${letra.toLowerCase()}`);
}
