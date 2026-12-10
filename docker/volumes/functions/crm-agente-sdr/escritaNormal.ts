// 10/12/2026 (decisão do Gustavo: "escrita normal"): o João escreve com maiúscula no começo
// da frase e no nome do lead. Antes a regra do prompt era "tudo em minúsculo" e o modelo
// obedecia pela metade ("boa noite, Diogo. sou o João, da PPG. Vi que o convite…").
// A garantia mora aqui, na saída por onde todo balão passa, e não só no prompt: vale também
// para as falas fixas em código (quebra do valor, pergunta de formação, confirmação).
// "vc" e "hj" continuam como estão. Roda ANTES do fracionador, por frase: o resto de uma
// frase cortada na vírgula abre o balão seguinte em minúsculo, porque é continuação.

// "ex." não termina frase ("por ex. clínica de bovinos").
const RE_COMECO_DE_FRASE = /(^\s*|(?<!(?:^|[\s(])(?:p\.\s?)?[eE]x)[.?!…]["'”’)\]]*\s+|\n[ \t]*\n\s*)(\p{Ll})(?=(\S*))/gu;
// Link, domínio e e-mail abrindo a frase ficam como vieram: caixa faz parte do endereço.
const RE_ENDERECO = /^(?:https?:\/\/|www\.)|@|^[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:[/?#]|$)/i;

export function comMaiusculaNoComecoDaFrase(texto: string): string {
  return (texto ?? '').replace(RE_COMECO_DE_FRASE, (tudo, antes: string, letra: string, resto: string) =>
    RE_ENDERECO.test(letra + resto) ? tudo : antes + letra.toUpperCase());
}

/** O primeiro nome do lead, quando o modelo o escreve em minúsculo, ganha a inicial maiúscula. */
export function comNomeDoLeadEmMaiuscula(texto: string, nome: string | null | undefined): string {
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0] ?? '';
  // Cadastro com apelido de 1-2 letras, número ou símbolo não é nome para procurar na fala.
  if (primeiro.length < 3 || !/^\p{L}+$/u.test(primeiro)) return texto;
  const minusculo = primeiro.toLowerCase();
  const escapado = minusculo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (texto ?? '').replace(new RegExp(`(?<![\\p{L}\\p{N}_/@.-])${escapado}(?![\\p{L}\\p{N}_@])`, 'gu'),
    minusculo.charAt(0).toUpperCase() + minusculo.slice(1));
}
