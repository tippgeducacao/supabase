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
// Siglas e formas curtas (mkt, poa, bea, agro, leite…) viram a palavra do nome antes da busca: siglasDasPos.ts (21/12/2026).
// Os apelidos do banco continuam valendo para o nome inteiro (formulários, webhooks).

import { cursoDaConversa } from './ganchoLote.ts';
import { trocarFormasCurtas, trocarSiglas } from './siglasDasPos.ts';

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

/** As palavras que contam, com as siglas e formas curtas já trocadas. Vale para o pedido e para o nome. */
const palavrasComSiglas = (texto: string): string[] => trocarFormasCurtas(palavrasDoNome(trocarSiglas(texto)));

const SO_BEM_ESTAR = new Set(['comportamento', 'bem', 'estar', 'animal', 'veterinaria']);
/**
 * As palavras do pedido. "Comportamento", "BEA", "bem-estar animal" sem dizer o animal é a pós de companhia e silvestres
 * (Gustavo, 21/12/2026): é a que quase todo mundo pede (mais de 3.000 cadastros, contra 60 da de produção), e quem quer a
 * outra diz "produção". A fala com "né?" deixa o lead corrigir.
 */
function palavrasDoPedido(pedido: string): string[] {
  const palavras = palavrasComSiglas(pedido);
  const semOAnimal = palavras.some((p) => p === 'comportamento' || p === 'estar') && palavras.every((p) => SO_BEM_ESTAR.has(p));
  return semOAnimal ? [...palavras, 'companhia'] : palavras;
}

/** As pós cujo nome contém todas estas palavras. Só palavra genérica não diz qual é. */
function posQueContem<C extends CursoDoCatalogo>(cursos: readonly C[], palavras: readonly string[]): C[] {
  if (!palavras.length || palavras.every((p) => GENERICAS.has(p))) return [];
  return cursos.filter((c) => { const doNome = new Set(palavrasComSiglas(c.nome)); return palavras.every((p) => doNome.has(p)); });
}

/** "avicultura e suinocultura": dois temas nossos num pedido só. Vale se CADA parte for nossa; "clínica e cirurgia de equinos" não é. */
function posDeCadaTema<C extends CursoDoCatalogo>(cursos: readonly C[], pedido: string): C[] {
  const partes = pedido.split(/\s+(?:e|ou)\s+|\s*[,/+]\s*/i).filter((t) => t.trim());
  if (partes.length < 2) return [];
  const achadas = partes.map((t) => posQueContem(cursos, palavrasDoPedido(t)));
  return achadas.every((a) => a.length) ? cursos.filter((c) => achadas.some((a) => a.includes(c))) : [];
}

/** As pós cujo nome contém TODAS as palavras do pedido. */
export function buscarPorPalavras<C extends CursoDoCatalogo>(cursos: readonly C[], pedido: string): BuscaPorPalavras<C> {
  const palavras = palavrasDoPedido(pedido);
  let contem = posQueContem(cursos, palavras);
  // "medicina integrativa e fitoterapia veterinária": o nome não traz "veterinária", e as outras palavras já dizem qual é.
  const semVeterinaria = palavras.filter((p) => p !== 'veterinaria');
  if (!contem.length && semVeterinaria.length >= 2 && semVeterinaria.length < palavras.length) contem = posQueContem(cursos, semVeterinaria);
  if (!contem.length) contem = posDeCadaTema(cursos, pedido);
  if (contem.length === 1) return { tipo: 'uma', curso: contem[0] };
  if (contem.length >= 2 && contem.length <= MAX_OPCOES) return { tipo: 'varias', opcoes: contem };
  return { tipo: 'nenhuma' };
}

// ── as falas (21/12/2026) ───────────────────────────────────────────────────────────────────────────────────
// Palavras do Gustavo: "ela vai falar: ah, você está falando da pós, né? Daí fala o nome da pós inteira. E não vai falar
// não temos um MBA, não temos uma pós, a menos que seja algo totalmente absurdo". A frase "não temos essa pós no
// catálogo" vinha do retorno da ferramenta, que mandava dizer isso.

/** "da pós em sanidade avícola" / "do MBA em gestão da pecuária leiteira": o nome inteiro, como se fala. */
export const posNaFala = (nome: string): string => cursoDaConversa(nome)
  .replace('(3em1)', '(3 em 1)').replace(/\bleitera\b/g, 'leiteira').replace(/\brh\b/g, 'RH').replace(' - ênfase', ', com ênfase');
/** A fala de quem entendeu o nome curto. */
export const falaEntendi = (nome: string): string => `ah, vc tá falando ${posNaFala(nome)}, né?`;
/** A pergunta de quando o nome curto cabe em mais de uma pós. */
export function falaQualDelas(nomes: readonly string[]): string {
  const falas = nomes.map(posNaFala);
  return `vc tá falando ${falas.filter((_, i) => i < falas.length - 1).join(', ')} ou ${falas[falas.length - 1]}?`;
}

/** O que a IA faz quando o nome curto cabe em mais de uma pós. */
export const instrucaoVariasPos = (nomes: readonly string[]) => 'O lead usou um nome curto que cabe em mais de uma pós nossa. '
  + `Não diga que não temos. Pergunte qual delas é: "${falaQualDelas(nomes)}" Não troque o interesse nem ofereça horário antes da resposta.`;

/** O lead escreveu o nome da pós quase inteiro? Aí não há o que confirmar. */
export function disseONomeQuaseInteiro(pedido: string, nome: string): boolean {
  const literais = (t: string) => palavrasDoNome(t).map((p) => (p === 'leitera' ? 'leiteira' : p));
  const doPedido = new Set(literais(pedido));
  const doNome = literais(nome);
  return doNome.filter((p) => doPedido.has(p)).length >= doNome.length * 0.75;
}

/** O que a IA faz quando o nome curto é de uma pós só. '' quando ele já disse o nome quase inteiro. */
export const notaDoNomeCurto = (pedido: string, nome: string) => disseONomeQuaseInteiro(pedido, nome) ? ''
  : ` "${pedido}" é esta pós. Se foi assim que o lead escreveu agora, comece a resposta com "${falaEntendi(nome)}" e siga, na mesma mensagem, com o próximo passo da conversa. Depois pode chamá-la pelo nome curto que ele usou.`;

/** Há só semelhança na escrita: a IA confirma antes de adotar. */
export const instrucaoParecida = (nome: string) => `A escrita é parecida com a de uma pós nossa. Pergunte só: "${falaEntendi(nome)}" `
  + 'Aguarde a resposta e, se ele confirmar, consulte de novo com o nome em possivel_correspondencia antes de registrar o interesse ou seguir.';

/** Tema que não é nosso, para quem já recebeu o portfólio. Palavras do Gustavo (21/12/2026). */
export const FALA_NAO_TEMOS = 'De <tema> a gente não tem pós. Das que te mandei no portfólio, alguma é do seu interesse?';
const TEMA_QUE_NAO_TEMOS = 'Não prometa matrícula nem horário para um tema que não temos, e não fale em catálogo, sistema ou "com esse nome".';

/** O tema não é nosso: a honestidade em uma frase, e a volta para as pós que ele já tem em mãos. */
export const instrucaoNaoTemos = (portfolioEnviado: boolean) => (portfolioEnviado
  ? `responda só, com o tema que ele disse: "${FALA_NAO_TEMOS}" `
  : 'seja honesto em uma frase curta, dizendo o tema: "de <tema> a gente não tem pós", e cite a que chega mais perto do que ele busca, se houver. ') + TEMA_QUE_NAO_TEMOS;

/** Nada foi achado pelo nome. A IA olha a lista antes de dizer que o tema não existe. */
export const instrucaoNaoAchei = (portfolioEnviado: boolean) => 'Nenhuma pós foi achada por essas palavras. Olhe alternativas_disponiveis: se uma delas é o que ele quis dizer (sigla, abreviação, erro de digitação, '
  + 'outro jeito de dizer o mesmo tema), pergunte só "ah, vc tá falando da pós em <nome completo>, né?" e aguarde a resposta antes de trocar o interesse. '
  + `Se ele pediu outro tema e nenhuma trata dele, ${instrucaoNaoTemos(portfolioEnviado)}`;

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
export const INSTRUCAO_PELO_ASSUNTO = 'Pelo assunto, as pós em opcoes tratam do que o lead pediu: leia o assunto de cada uma. '
  + 'Apresente as que de fato tratam do que ele busca, dizendo do que cada uma trata, e pergunte se é uma delas. Não diga que não temos com esse nome. '
  + 'Se o assunto de nenhuma for o que ele pediu, diga com naturalidade que esse tema a gente não tem. Não troque o interesse nem ofereça horário antes de ele escolher.';
