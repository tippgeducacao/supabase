// Busca da pós pelas PALAVRAS que o lead disse (08/12/2026, chave de ensaio `catalogo_por_palavras`).
//
// O catálogo comparava o nome inteiro: igual, apelido cadastrado (cursos_aliases) ou semelhança da frase toda.
// "Medicina Integrativa" são duas palavras de um nome de nove ("Medicina Integrativa e Fitoterapia com Ênfase em
// Cães e Gatos"): não passava em nenhuma das três, e a ferramenta respondia "Não temos essa pós no catálogo
// ativo. Diga isso claramente". Em 7 dias foram 174 respostas de "não achei" ou "não confirmei" para 155 leads;
// 69 pediam uma pós nossa (23 só de "medicina integrativa") e 15 cabiam em mais de uma ("cooperativas").
//
// Apelido não resolve nome curto: depende de alguém cadastrar cada um, e fica velho. O que resolve é procurar
// as palavras do lead DENTRO dos nomes:
//   · uma pós contém todas → é ela;
//   · de duas a quatro contêm → devolve as opções, para a IA perguntar qual;
//   · nenhuma, ou muitas (termo genérico) → segue o caminho de antes (apelido, semelhança, "não temos").
// Todas as palavras precisam estar no nome: "clínica de pequenos animais" não vira Clínica de Bovinos.
// Os apelidos continuam valendo para sigla e nome que não está no título (BEA, POA, 3 em 1, suinocultura).

export const CHAVE_CATALOGO_POR_PALAVRAS = 'catalogo_por_palavras';

type CursoDoCatalogo = { id: string; nome: string };

const semAcento = (t: string) => String(t ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Palavras que não distinguem uma pós da outra. As duas listas têm espelho no banco (fn_curso_palavras e o
// resolvedor único, migration 20261209110000): mudou aqui, muda lá. O teste compara as duas.
export const VAZIAS = new Set(('de da do das dos em com na no nas nos para pra por e a o as os um uma que sobre area areas enfase foco focada voltada '
  + 'pos posgraduacao graduacao mba curso cursos especializacao ppg ppgvet').split(' '));
// Sozinhas, não dizem qual pós é: "gestão", "produção", "veterinária".
export const GENERICAS = new Set('veterinaria veterinario animal animai gestao producao agronegocio agro saude medicina'.split(' '));
const MAX_OPCOES = 4;

/** "cães" e "cão", "tilápias" e "tilápia", "bovinos" e "bovino" contam como a mesma palavra. */
const singular = (p: string) => p.length > 3 && p.endsWith('s') ? p.slice(0, -1) : p;

/** As palavras que contam, de um nome ou de um pedido. "ia" vale "inteligência artificial". */
export function palavrasDoNome(texto: string): string[] {
  const palavras = semAcento(texto).replace(/\bia\b/g, 'inteligencia artificial').split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 3 && !VAZIAS.has(p)).map(singular);
  return [...new Set(palavras)];
}

/**
 * O pedido sem o que vem na frente do nome: "Pós em Cannabis…", "Pós-graduação em…", "MBA em…", "curso de…".
 * Sem isso o nome certo com "Pós em" na frente não casava com o nome exato.
 */
export function semPrefixoDePos(texto: string): string {
  return String(texto ?? '').trim()
    .replace(/^(?:p[oó]s[\s-]*gradua[cç][aã]o|p[oó]s|mba|especializa[cç][aã]o|curso)\s*(?:\||em|de|da|do|na|no|para)?\s+/i, '').trim();
}

export type BuscaPorPalavras<C> =
  | { tipo: 'uma'; curso: C }
  | { tipo: 'varias'; opcoes: C[] }
  | { tipo: 'nenhuma' };

/** As pós cujo nome contém TODAS as palavras do pedido. */
export function buscarPorPalavras<C extends CursoDoCatalogo>(cursos: readonly C[], pedido: string): BuscaPorPalavras<C> {
  const palavras = palavrasDoNome(pedido);
  if (!palavras.length || palavras.every((p) => GENERICAS.has(p))) return { tipo: 'nenhuma' };
  const contem = cursos.filter((c) => { const doNome = new Set(palavrasDoNome(c.nome)); return palavras.every((p) => doNome.has(p)); });
  if (contem.length === 1) return { tipo: 'uma', curso: contem[0] };
  if (contem.length >= 2 && contem.length <= MAX_OPCOES) return { tipo: 'varias', opcoes: contem };
  return { tipo: 'nenhuma' };
}

/** O que a IA faz quando o nome curto cabe em mais de uma pós. */
export const INSTRUCAO_VARIAS_POS = 'O lead usou um nome curto que cabe em mais de uma pós nossa. Não diga que não temos. '
  + 'Diga quais são, pelos nomes em opcoes, e pergunte qual delas ele quer conhecer. Não troque o interesse nem ofereça horário antes da resposta.';

/** O que a IA faz quando o nome curto é de uma pós só. */
export const notaDoNomeCurto = (pedido: string) =>
  ` O lead disse "${pedido}": é esta pós. Confirme que temos, dizendo o nome completo uma vez; depois pode chamá-la pelo nome curto que ele usou.`;

// ── busca pelo ASSUNTO (11/12/2026, chave de ensaio `catalogo_pelo_assunto`) ─────────────────────────────────
// A busca acima só olha o NOME. Em 14 dias, 206 de 1.762 consultas voltaram "não temos essa pós" e pelo menos 68
// pediam algo que vendemos, com palavras que não estão no título: "pós em avicultura" (os nomes dizem "avícola"),
// "criação de galinha poedeira" (MBA Postura Comercial), "vendas e marketing na produção animal", "gestão de
// fazenda leiteira". A IA recebia a lista inteira de alternativas e escolhia pelo que entendia do nome.
// Cada pós tem uma linha de assunto (cursos_pos_graduacao.assunto). Sem achar pelo nome, procura as palavras do
// lead no assunto, e fica com as pós que casam mais palavras. Nunca adota a pós sozinha: devolve as
// opções para a IA apresentar pelo assunto e perguntar. Palavra genérica não conta; muitas pós = termo genérico.
export const CHAVE_CATALOGO_PELO_ASSUNTO = 'catalogo_pelo_assunto';

type CursoComAssunto = CursoDoCatalogo & { assunto?: string };

/**
 * O assunto sem a parte que diz o que a pós NÃO é ("NÃO é curso de vendas, de marketing…"). Essa parte existe
 * para a IA ler; na busca, as palavras dela fariam a pós aparecer justamente para quem pede o que ela não é.
 */
const assuntoQueConta = (assunto: string | undefined) => semAcento(String(assunto ?? '')).split(/\bnao\s+e\b/)[0];

/**
 * As pós que tratam do que o lead pediu, pelas palavras do nome e do assunto. [] = nenhuma, ou termo genérico demais.
 * Ficam as pós que casam mais palavras do pedido, e só valem se a melhor casa mais da metade delas ("criação de
 * galinha poedeira") ou se, juntas, cobrem o pedido inteiro ("avicultura e suinocultura"). "Segurança do trabalho"
 * casa só "segurança" com a pós de segurança de alimentos: metade, e o resto sem dono, então não vale.
 */
export function buscarPeloAssunto<C extends CursoComAssunto>(cursos: readonly C[], pedido: string): C[] {
  const palavras = palavrasDoNome(pedido).filter((p) => !GENERICAS.has(p));
  if (!palavras.length) return [];
  const pontos = cursos.map((c) => {
    // Só o assunto, sem o nome: o nome já foi tentado antes (buscarPorPalavras), e é ele que engana. "Gestão
    // comercial" casava com "Postura Comercial" pelo título.
    const doCurso = new Set(palavrasDoNome(assuntoQueConta(c.assunto)));
    return { c, casadas: palavras.filter((p) => doCurso.has(p)) };
  });
  const melhor = Math.max(0, ...pontos.map((x) => x.casadas.length));
  if (!melhor) return [];
  const melhores = pontos.filter((x) => x.casadas.length === melhor);
  const cobertas = new Set(melhores.flatMap((x) => x.casadas));
  if (melhor * 2 <= palavras.length && cobertas.size < palavras.length) return [];
  return melhores.length <= MAX_OPCOES ? melhores.map((x) => x.c) : [];
}

/** O que a IA faz com as pós achadas pelo assunto. */
export const INSTRUCAO_PELO_ASSUNTO = 'Com o nome que o lead disse não temos pós. Pelo assunto, as pós em opcoes tratam do que ele pediu: leia o assunto de cada uma. '
  + 'Diga que com esse nome não temos, apresente as que de fato tratam do que ele busca, dizendo do que cada uma trata, e pergunte se alguma é o que ele procura. '
  + 'Se o assunto de nenhuma for o que ele pediu, diga que não temos pós nesse tema. Não troque o interesse nem ofereça horário antes de ele escolher.';
