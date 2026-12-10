// Convite sem a abertura da oferta (16/10/2026, caso Antônio).
//
// Sanidade Avícola (exclusiva de vet) → "quer conhecer gestão e produção avícola?" → "Sim". A IA tratou o
// "Sim" como aceite da reunião, checou a formação (APROVADO), consultou horários e mandou "é uma conversa
// individual de 10 minutos com o monitor… quer marcar?". A abertura (o lote promocional, o que o monitor
// mostra e por que a condição só sai no meet) nunca foi dita, mesmo com o bloco do mapa dizendo "hora da
// abertura" nas três rodadas: a regra "com APROVADO, todo convite leva horário" passou na frente.
//
// Conferência na fala, como as de valor e de reunião (travasDeterministicas.ts): convite pro meet ou horário
// sem a abertura feita nesta conversa volta UMA vez para a IA refazer começando por ela.
import { cortar } from './textoSeguro.ts';
import type { Msg } from './historico.ts';
import { resultadosDeFerramenta } from './travasDeterministicas.ts';
import { cursoDaConversa } from './ganchoLote.ts';

const textoDe = (m: Msg): string => typeof m.content === 'string' ? m.content
  : Array.isArray(m.content) ? m.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n') : '';

const RE_CONVITE = /\b(?:monitor|meet|reuni[aã]o)\b|\b(?:[01]?\d|2[0-3])h(?:[0-5]\d)?\b/i;
// Abertura feita = o lote E o porquê do meet. Só "nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro" (o toque da
// pendência do follow-up, 17/10/2026) não explica o meet e não conta.
const aberturaFeita = (t: string) => /condi[cç][aã]o promocional exclusiva/i.test(t)
  || (/primeiro lote promocional|valor(?:es)? de 2026/i.test(t) && /\b(?:meet|monitor)\b/i.test(t));

/** A fala convida pro meet (ou oferece horário) sem que a abertura da oferta tenha sido feita na conversa? */
export function conviteSemAbertura(resposta: string, historico: readonly Msg[]): boolean {
  if (!RE_CONVITE.test(resposta) || aberturaFeita(resposta)) return false;
  // A 1ª fala nossa é o template; o vendedor humano também conta (se ele já apresentou, não repetimos).
  return !historico.some((m) => m?.role === 'assistant' && aberturaFeita(textoDe(m)));
}

// A abertura da oferta, como o prompt a escreve, em duas frases.
const RE_GANCHO_DA_OFERTA = /nessa reta final de ano a gente ainda t[áa] trabalhando com o valor de 2026/gi;
const RE_ABERTURA_1 = /nessa reta final de ano a gente ainda t[áa] trabalhando com o valor de 2026[^.?!\n]*?e eu queria te mostrar a condi[çc][ãa]o[^.?!\n]*[.?!]\s*/i;
const RE_ABERTURA_2 = /[ée] uma conversa r[áa]pida no meet com um monitor especialista, uns 10 minutos, e vc j[áa] tira suas d[úu]vidas[.?!]?\s*/i;

/**
 * Tira a abertura da oferta de uma fala em que ela sobra (10/12/2026, caso do lead final 8180: "nessa reta final de
 * ano…" saiu duas vezes seguidas, na fala do valor e na abertura). Sobra quando a mesma fala já traz a frase do
 * valor de 2026 em outro trecho, ou quando o áudio de abertura sai logo depois (`sempre`): aí a abertura é o áudio.
 * Se tirar a abertura deixaria a fala vazia, ela fica como está.
 */
export function semAberturaSobrando(texto: string, sempre = false): string {
  if (!RE_ABERTURA_1.test(texto)) return texto;
  if (!sempre && (texto.match(RE_GANCHO_DA_OFERTA) ?? []).length < 2) return texto;
  const novo = texto.replace(RE_ABERTURA_1, '').replace(RE_ABERTURA_2, '').replace(/\n{3,}/g, '\n\n').trim();
  return novo || texto;
}

/** O curso da abertura: o último APROVADO da conversa (a alternativa aceita) ou o do cadastro. */
export function cursoDaAbertura(historico: readonly Msg[], cadastro: string | null | undefined): string {
  const aprovados = resultadosDeFerramenta(historico).filter((r) => r?.compativel === true && typeof r?.curso_solicitado === 'string');
  return String(aprovados.at(-1)?.curso_solicitado ?? cadastro ?? '');
}

export function correcaoDaAbertura(texto: string, curso: string): string {
  const abertura = `nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 ${cursoDaConversa(curso)}, antes do reajuste de janeiro, e eu queria te mostrar a condição, `
    + 'como funcionam as aulas, o cronograma e quem são os professores. é uma conversa rápida no meet com um monitor especialista, '
    + 'uns 10 minutos, e vc já tira suas dúvidas.';
  return '[CORRECAO_INTERNA_AUTO_IGNORE] Sua última mensagem NÃO foi enviada ao lead: ela convida pra conversa com o monitor (ou '
    + 'oferece horário) sem a abertura da oferta, que ainda não foi feita nesta conversa. O lead precisa saber POR QUE ir ao meet. '
    + `Refaça começando pela abertura, com estas palavras: "${abertura}" e depois o resto (os horários, se você já tinha). `
    + 'Não use "conversa individual". O texto barrado foi:\n"""\n' + cortar(texto, 600) + '\n"""\nNão mencione esta correção ao lead.';
}
