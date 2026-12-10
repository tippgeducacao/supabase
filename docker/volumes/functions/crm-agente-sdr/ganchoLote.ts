// ── Gancho do "primeiro lote promocional" no João de VENDAS (canário, 19/09/2026) ─────────
//
// Decisão do usuário (18/09/2026): trocar "a secretaria liberou hoje uma condição especial" por
// "nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro", a mesma abordagem que a persona Aula já
// usa desde 17/09 (prompts-aula.ts). Lá a troca é feita na composição do prompt; aqui ela é
// feita sobre o prompt JÁ RENDERIZADO (validação, qualificador ou campanha direta), só para o
// lead do canário. Produção (Claude) segue com o texto antigo até a promoção.
//
// O fecho do convite ("ainda hoje" × "amanhã cedo") NÃO é escrito pelo modelo: vem da frase
// CONVITE DE AGENDA do contexto temporal (contexto.ts → fraseConviteAgenda), relida a cada volta.
//
// 29/09/2026: a Luna (prompts-luna.ts) tem o texto do lote ESCRITO no próprio prompt, com esta
// seção. Prompt que já traz TITULO_SECAO_GANCHO não é tocado: a troca por regex abaixo ficou só
// para os textos da produção (campanha direta e o João do Claude quando cai no canário). Assim o
// .md da Luna mostra exatamente o que ela lê, sem camada escondida.

import { MARCADOR_CURSO } from './prefixoFixo.ts';

export const TITULO_SECAO_GANCHO = '## Gancho e convite (valor de 2026)';

const TROCAS_DO_GANCHO: [RegExp, string][] = [
  [/a secretaria liberou hoje uma condição especial pra matrícula na pós/g, 'nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 da pós, antes do reajuste de janeiro'],
  [/a secretaria liberou hoje uma condição especial/g, 'nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro'],
  [/a condição especial que a secretaria liberou hoje/g, 'a condição com o valor de 2026'],
  [/a condição especial liberada hoje/g, 'a condição com o valor de 2026'],
  [/condição especial liberada hoje/g, 'condição com o valor de 2026'],
  [/a condição especial/g, 'a condição com o valor de 2026'],
  [/condição especial/g, 'condição com o valor de 2026'],
];

// Passo 1 da validação ("Abra pela condição"), já com o curso renderizado no lugar do placeholder.
const RE_PASSO_ABERTURA = /diga primeiro o que ele tem em mãos: a secretaria liberou hoje uma condição especial pra matrícula na pós em \*\*([^*]+)\*\*\. Só então apresente o Meet como o caminho pra acessar isso: uma conversa rápida de poucos minutos com um monitor especialista, onde ele vê a condição, a metodologia, o cronograma das aulas, os professores e tira as dúvidas\. Feche puxando a confirmação \("me confirma que já procuro um encaixe pra hj\?"\)\./;
// 21/09/2026: abertura reescrita com o usuário ("melhorar a colocação das palavras") — "a gente tá
// fechando" no lugar de "estamos no fechamento", "eu queria te mostrar" no lugar de "gostaria de
// te apresentar", sem "preciso marcar", e o nome do curso do jeito que se fala (nomeDeConversa).
const ABERTURA_1 = (curso: string) => `nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 ${cursoComArtigo(curso)}, antes do reajuste de janeiro, e eu queria te mostrar a condição, como funcionam as aulas, o cronograma e quem são os professores.`;
const ABERTURA_2 = 'é uma conversa rápida no meet com um monitor especialista, uns 10 minutos, e vc já tira suas dúvidas.';
const passoAberturaNovo = (curso: string) => `diga primeiro o que está acontecendo, com estas palavras: "${ABERTURA_1(curso)}" Só então apresente o Meet como o caminho: "${ABERTURA_2}" Feche com uma frase do CONVITE DE AGENDA do contexto.`;

/** "MBA GESTÃO DA PECUÁRIA LEITEIRA" → "MBA em gestão da pecuária leiteira"; "PÓS | X" → "x". */
export function nomeDeConversa(curso: string): string {
  const limpo = curso.replace(/^\s*(?:p[oó]s|mba)\s*\|\s*/i, (m) => (/mba/i.test(m) ? 'MBA ' : '')).trim();
  const mba = limpo.match(/^mba\s+(?:em\s+)?(.+)$/i);
  return mba ? `MBA em ${mba[1].toLowerCase()}` : limpo.toLowerCase();
}
/**
 * "da pós em clínica de pequenos animais" / "do MBA em gestão…": o curso como se fala, para o
 * `{{ $json.curso_com_artigo }}` do prompt da Luna. Sem curso no cadastro: "da pós".
 */
export function cursoDaConversa(curso: string | null | undefined): string {
  const c = String(curso ?? '').trim();
  return c ? cursoComArtigo(c) : 'da pós';
}
function cursoComArtigo(curso: string): string {
  // Marcador das instruções fixas (prefixoFixo.ts) já é "da pós do lead": passa como está.
  if (curso === MARCADOR_CURSO) return curso;
  const nome = nomeDeConversa(curso);
  return nome.startsWith('MBA ') ? `do ${nome}` : `da pós em ${nome}`;
}

// Exemplo "Abertura mais confirmação" da validação.
const RE_EXEMPLO_ABERTURA = /> a secretaria liberou hoje uma condição especial pra matrícula na pós em ([^\n]+?) e pra te passar isso direitinho preciso marcar uma conversa rápida no meet com um dos nossos monitores especialistas, onde vc vê a condição, a metodologia, o cronograma das aulas, os professores e tira todas as dúvidas\. me confirma seu interesse que já procuro um encaixe pra ainda hoje\?/;
const exemploAberturaNovo = (curso: string) => `> ${ABERTURA_1(curso)} ${ABERTURA_2} + uma frase do CONVITE DE AGENDA`;

// Campanha direta (passo 4) e qualquer outro "feche puxando a confirmação".
const RE_FECHO_ANTIGO = /Feche puxando a confirmação \("me confirma que já procuro um encaixe pra hj\?"\)\./g;
const FECHO_NOVO = 'Feche com a frase CONVITE DE AGENDA do contexto, copiada sem mudar uma palavra.';

export function secaoGanchoLote(vars: { nome: string; curso: string }): string {
  const nome = vars.nome.trim() || 'lead';
  const curso = vars.curso.trim() || 'pós de interesse';
  return [
    TITULO_SECAO_GANCHO,
    '⛔ **O nome da oferta é "valor de 2026" (o preço deste ano, antes do reajuste de janeiro de 2027).** Diga "nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro" e "a condição com o valor de 2026". As expressões "condição especial", "condição da secretaria" e "a secretaria liberou" NÃO existem nesta conversa: não as use nem misturadas. Você diz que o valor de 2026 vale até o reajuste de janeiro; o que é a condição, só o monitor apresenta.',
    `- **1ª abordagem (uma mensagem só, com estas palavras):** "${ABERTURA_1(curso)} ${ABERTURA_2}" + uma frase do CONVITE DE AGENDA. Antes dela, UMA reação curta que ligue o que ele disse à pós (o JEITO é "bacana, [o que ELE faz] tem tudo a ver com essa pós": use a palavra dele e nunca copie um exemplo, ele pode não ter falado de leite), nunca um eco ("legal, fazenda de leite"). A reação NUNCA vai sozinha: enquanto a oferta ainda não foi apresentada nesta conversa, a mesma resposta traz a reação + a 1ª abordagem inteira + o convite (21/09: depois de checar a formação o João mandou só uma reação e parou, sem abertura e sem pergunta).`,
    '- **Todo convite para a reunião termina com a frase CONVITE DE AGENDA** que vem no contexto do sistema: elas já dizem "ainda hoje" ou "amanhã cedo" conforme o relógio. Use UMA delas, sem mudar o dia, e nunca repita a que já usou nesta conversa; nunca escreva "ainda hoje" por conta própria.',
    `- **2ª abordagem:** ele respondeu sem confirmar (tirou uma dúvida, comentou, você tratou uma objeção, o material já foi resolvido). Reconduza em uma frase: "${nome}, vamos marcar sua conversa pra garantir essa condição promocional?" + a frase CONVITE DE AGENDA. O nome dele no máximo duas vezes na conversa.`,
  ].join('\n');
}

export type ResultadoGancho = { prompt: string; trocas: { abertura: number; exemplo: number; fecho: number; gancho: number } };

/** Aplica o gancho ao prompt RENDERIZADO do João de vendas. Idempotente: rodar duas vezes não muda nada. */
export function comGanchoDoLote(prompt: string, vars: { nome: string; curso: string }): ResultadoGancho {
  const secao = secaoGanchoLote(vars);
  if (prompt.includes(TITULO_SECAO_GANCHO)) {
    return { prompt, trocas: { abertura: 0, exemplo: 0, fecho: 0, gancho: 0 } };
  }
  const contar = (re: RegExp, texto: string) => (texto.match(new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`)) ?? []).length;
  const abertura = contar(RE_PASSO_ABERTURA, prompt);
  const exemplo = contar(RE_EXEMPLO_ABERTURA, prompt);
  let texto = prompt.replace(RE_PASSO_ABERTURA, (_m, curso: string) => passoAberturaNovo(curso)).replace(RE_EXEMPLO_ABERTURA, (_m, curso: string) => exemploAberturaNovo(curso));
  const fecho = contar(RE_FECHO_ANTIGO, texto);
  texto = texto.replace(RE_FECHO_ANTIGO, FECHO_NOVO);
  let gancho = 0;
  for (const [de, para] of TROCAS_DO_GANCHO) {
    gancho += contar(de, texto);
    texto = texto.replace(de, para);
  }
  return { prompt: `${texto}\n\n${secao}`, trocas: { abertura, exemplo, fecho, gancho } };
}
