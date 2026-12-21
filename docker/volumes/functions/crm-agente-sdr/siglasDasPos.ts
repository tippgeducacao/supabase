// Siglas e formas curtas das pós (21/12/2026, pedido do Gustavo: "se a gente trabalhar com siglas, vai ficar mais fácil").
//
// O lead escreve "a de poa", "mkt e vendas", "mba de leite", "bea de produção". A busca pelas palavras
// (catalogoPorPalavras.ts) só achava a palavra igual à do nome, e a IA respondia "não temos um MBA com esse nome no
// catálogo" para uma pós que existe. Aqui cada forma curta vira a palavra do nome, e a busca passa a achar.
//
// Para incluir uma sigla: uma linha em FRASES (mais de uma palavra, ou que vira mais de uma) ou em PALAVRAS (uma por uma),
// e o caso no teste (siglasDasPos.test.ts). Só entra o que é outro jeito de dizer uma pós NOSSA: "equinos" e "fisioterapia"
// não entram, porque o lead pediu outra coisa. A troca vale para o pedido e para o nome da pós, então "leite" encontra
// "PECUÁRIA LEITERA" (é assim que está no cadastro) e continuaria encontrando se o cadastro fosse corrigido.

const semAcento = (t: string) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Trocas no texto inteiro, na ordem. */
const FRASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:3|tres)\s*(?:em|x|por)\s*(?:1|um)\b/g, '3em1'],
  [/\bprodutos? de origem animal\b|\bp\.?\s?o\.?\s?a\b\.?|\baoa\b/g, 'alimentos origem animal'],
  [/\bqsa\b/g, 'qualidade seguranca alimentos'],
  [/\bbea\b|\bbemestar\b/g, 'bem estar'],
  [/\brecursos humanos\b|\brh\b/g, 'pessoas'],
  [/\bgp\b/g, 'gestao pessoas'],
  [/\bagro[\s-]+negocios?\b/g, 'agronegocio'],
  // Nome antigo da pós de Marketing e Vendas no Agronegócio, ainda usado em formulário.
  [/\b(vendas e marketing|marketing e vendas|mkt e vendas|vendas e mkt) n[ao] producao animal\b/g, 'marketing vendas agronegocio'],
  [/\b(?:gado|vacas?|bovinos?|bovinocultura|fazendas?|rebanho)\s+(?:de\s+leite|leiteir[oa]s?)\b/g, 'pecuaria leite'],
  [/\b(?:gado|bovinos?|bovinocultura)\s+de\s+corte\b/g, 'bovinos'],
  [/\b(?:aves|avicultura)\s+de\s+postura\b|\bgalinhas?\s+(?:poedeiras?|de\s+postura)\b/g, 'postura'],
  [/\bvet(?:erinaria)?\s+integrativa\b/g, 'integrativa'],
  [/\bmedicina veterinaria\b/g, 'veterinaria'],
  [/\bsaude publica e (?:controle de )?zoono[sz]\w*|\bzoono[sz]\w* e saude publica\b/g, 'saude unica zoonose'],
  [/\bfrangos? de corte\b/g, 'avicola'],
  [/\bcaes e gatos\b|\bgatos e caes\b|\bpequenos animais\b|\banimais de pequeno porte\b|\bpets?\b/g, 'companhia'],
];

/** Trocas palavra por palavra (já sem acento e no singular): forma curta, variação ou erro comum → a palavra do nome. */
const PALAVRAS: Readonly<Record<string, string>> = {
  mkt: 'marketing', mktg: 'marketing', marketin: 'marketing',
  agro: 'agronegocio',
  leite: 'leiteira', leiteiro: 'leiteira', leitera: 'leiteira', leiteria: 'leiteira',
  avicultura: 'avicola', avicula: 'avicola', ave: 'avicola', galinha: 'avicola', frango: 'avicola',
  poedeira: 'postura', ovo: 'postura',
  suinocultura: 'suino', suina: 'suino', porco: 'suino',
  gado: 'bovino', bovina: 'bovino', bovinocultura: 'bovino', boi: 'bovino', vaca: 'bovino',
  peixe: 'piscicultura', psicultura: 'piscicultura', pisicultura: 'piscicultura', aquicultura: 'piscicultura', aquacultura: 'piscicultura',
  felino: 'felina',
  repro: 'reproducao', reprodutiva: 'reproducao', iatf: 'reproducao',
  nutri: 'nutricao', nutricional: 'nutricao',
  coop: 'cooperativa',
  canabi: 'cannabi', canabidiol: 'cannabi', cbd: 'cannabi',
  fito: 'fitoterapia', integrada: 'integrativa',
  zoonoze: 'zoonose', zoonosi: 'zoonose',
  cirurgia: 'cirurgica', alimentar: 'alimento', alimenticia: 'alimento',
  med: 'medicina', vet: 'veterinaria', veterinario: 'veterinaria',
  animai: 'animal',
};

/** O que o lead escreve em volta do nome e não diz qual pós é. */
const ENCHIMENTO = new Set(('aquela aquele essa esse dessa desse nessa nesse quero queria gostei gostaria interesse interessei interessado interessada '
  + 'criacao manejo opcao algo coisa parte tipo voltado relacionada relacionado online ead tem voce vcs').split(' '));

/** O texto com as siglas de frase trocadas. */
export function trocarSiglas(texto: string): string {
  return FRASES.reduce((t, [de, para]) => t.replace(de, ` ${para} `), semAcento(texto));
}

/** As palavras (sem acento, no singular) com as formas curtas trocadas e sem o enchimento. */
export function trocarFormasCurtas(palavras: readonly string[]): string[] {
  return [...new Set(palavras.filter((p) => !ENCHIMENTO.has(p)).map((p) => PALAVRAS[p] ?? p))];
}
