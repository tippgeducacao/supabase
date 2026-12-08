// A pergunta de conclusão da graduação, num lugar só (08/12/2026). Texto do Gustavo: "uma pergunta simples",
// sem prometer procurar horário. Antes era "vc já se formou em X?", que a IA emendava com "aí procuro um
// horário pra vc". Quem a monta: a verificação de compatibilidade (avaliacaoPelaFicha.ts) e a ficha
// (fichaAtendimento.ts). Quem lê o "sim" curto que a responde: confirmacaoPelaConversa.ts ("esta concluida").

const ABERTURA = 'só me confirma, ';

/** "só me confirma, sua graduação em Medicina Veterinária está concluída?" */
export function perguntaDeConclusao(graduacao: string): string {
  return `${ABERTURA}sua graduação em ${graduacao} está concluída?`;
}

/**
 * A mesma pergunta sem o "só me confirma" do começo, para a fala que já traz a sua abertura ("pra eu ver um
 * horário com o monitor, só me confirma: …"). Outras perguntas passam inteiras.
 */
export function perguntaSemAbertura(pergunta: string): string {
  return String(pergunta ?? '').trim().replace(/^s[óo] me confirma[,:]?\s*/i, '');
}
