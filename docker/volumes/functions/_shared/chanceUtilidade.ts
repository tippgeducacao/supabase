/**
 * CHANCE DE UM MODELO PASSAR COMO UTILIDADE NA META (03/12/2026)
 *
 * Régua PURA (sem Deno, sem rede) usada pela `comercial-planner-gerar` para dar o termômetro das
 * versões de utilidade do Planejamento de Ações Comerciais. A IA escolhe o MOLDE da mensagem e
 * estima a chance; aqui a estimativa é presa à régua medida na casa, para o número não prometer
 * o que os dados não sustentam.
 *
 * A régua (`MOLDES[].base`) veio dos avisos de aprovação da Meta (`crm_whatsapp_alertas`,
 * `dados.message_template_category`) da cadência por pós do novo lead, ~3.400 tentativas
 * submetidas como UTILIDADE em nov/2026, agrupadas pelo toque (T1…T10):
 *
 *   T1  cadastro + pergunta sobre a pessoa ........ 22 de 25   (88%)
 *   T10 confirmar se mantém o cadastro ............ 22 de 24   (92%)
 *   T5  "estou acompanhando o seu cadastro" ....... 53 de 95   (56%)
 *   T7  informação do curso (professor) + pergunta  41 de 234  (18%)
 *   T4/T6 material (checklist, 5 habilidades) ..... 42/304 e 38/339 (14% e 11%)
 *   T8  dado do setor + "como prefere seguir" ..... 51 de 528  (10%)
 *   T2  cena/imagem + "já aconteceu com você?" .... 36 de 453  (8%)
 *   T3/T9 diretor explicando a pós, bolsa, reunião  47/623 e 45/768 (8% e 6%)
 *
 * Testes: chanceUtilidade.test.ts (vitest, junto com o front).
 */

export const MOLDES = {
  cadastro_pergunta: { base: 88, rotulo: "cadastro + pergunta sobre a pessoa (1º toque da cadência: 22 de 25 aprovados)" },
  encerramento: { base: 92, rotulo: "confirmar se mantém o cadastro (último toque da cadência: 22 de 24 aprovados)" },
  acompanhamento: { base: 56, rotulo: "acompanhando o cadastro + como prefere receber (5º toque: 53 de 95 aprovados)" },
  conteudo_pergunta: { base: 18, rotulo: "informação do curso + pergunta (7º toque: 41 de 234 aprovados)" },
  material: { base: 13, rotulo: "material do curso, checklist ou resumo (4º e 6º toques: ~12% aprovados)" },
  dado_setor: { base: 10, rotulo: "dado do setor + pergunta (8º toque: 51 de 528 aprovados)" },
  cena: { base: 8, rotulo: "cena ou situação + \"já aconteceu com você?\" (2º toque: 36 de 453 aprovados)" },
  diretor_explica: { base: 7, rotulo: "alguém explicando a pós, bolsa ou reunião (3º e 9º toques: ~7% aprovados)" },
} as const;

export type Molde = keyof typeof MOLDES;
export const IDS_MOLDES = Object.keys(MOLDES) as Molde[];

/** Folga acima da régua: um texto bem escrito pode passar mais que a média das tentativas. */
export const FOLGA_SOBRE_A_BASE = 20;
/** Nunca 100: a Meta reclassifica depois de aprovado. */
export const CHANCE_MAXIMA = 95;

// Palavras que a Meta lê como venda. Basta uma para o texto virar marketing.
// `\b` do JS não enxerga letra acentuada ("últimas" começa em "ú"): a borda da palavra é
// "não ter letra nem número do lado", em Unicode.
const palavra = (src: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${src})(?![\\p{L}\\p{N}])`, "iu");
const PALAVRAS_DE_VENDA: Array<[RegExp, string]> = [
  [palavra("vagas?"), "vagas"],
  [palavra("descontos?"), "desconto"],
  [palavra("promo(?:ção|cao|cional|cionais)"), "promoção"],
  [palavra("ofertas?"), "oferta"],
  [palavra("bolsas?"), "bolsa"],
  [palavra("reajust\\p{L}*"), "reajuste"],
  [palavra("valor(?:es)?"), "valor"],
  [palavra("pre[çc]os?"), "preço"],
  [palavra("condi[çc](?:ão|ao|ões|oes)"), "condição"],
  [palavra("[úu]ltim[oa]s?"), "últimas"],
  [palavra("garant(?:a|e|ir|ido|ida)"), "garanta"],
  [palavra("imperd[íi]vel"), "imperdível"],
  [palavra("n[ãa]o perca"), "não perca"],
  [palavra("aproveit\\p{L}*"), "aproveite"],
  [palavra("exclusiv[oa]s?"), "exclusivo"],
  [palavra("s[óo] at[ée]"), "só até"],
  [palavra("prazos?"), "prazo"],
  [palavra("(?:inscri[çc](?:õ|o)es|matr[íi]culas)\\s+abertas"), "inscrições abertas"],
  [palavra("turma[^.?!]{0,40}(?:come[çc]a|abre|fecha|inicia|encerra)\\p{L}*"), "data da turma"],
  [palavra("fechando"), "fechando"],
  [palavra("oportunidades?"), "oportunidade"],
  [palavra("selecionad[oa]s?|separei"), "selecionado/separei"],
];

// O que a pessoa começou: tem que aparecer logo no começo.
const ALGO_QUE_A_PESSOA_COMECOU = /cadastr|interesse|inscri(ç|c)|inscrev|matr(í|i)cula|atendimento|proposta|conversa|pediu|solicit|buscando|procurando/i;

export interface Teto {
  teto: number;
  motivo: string | null;
}

export interface OpcoesChance {
  /** O modelo vai com botões de resposta rápida: terminar chamando para o botão também pede resposta. */
  temBotoes?: boolean;
}

/** O teto que o texto permite, pelas regras duras (independe da IA). */
export function tetoDaChance(corpo: string, opcoes: OpcoesChance = {}): Teto {
  const texto = String(corpo ?? "");
  for (const [re, palavra] of PALAVRAS_DE_VENDA) {
    if (re.test(texto)) return { teto: 20, motivo: `Tem "${palavra}", palavra de venda: a Meta costuma ler como marketing.` };
  }
  if (!ALGO_QUE_A_PESSOA_COMECOU.test(texto.slice(0, 220))) {
    return { teto: 40, motivo: "Não diz logo no começo o que a pessoa começou (o cadastro, o interesse na pós)." };
  }
  if (texto.length > 600) return { teto: 50, motivo: "Texto longo: utilidade que passa costuma ter até 400 caracteres." };
  if (!texto.includes("?") && !opcoes.temBotoes) return { teto: 60, motivo: "Não termina pedindo uma resposta da pessoa." };
  return { teto: CHANCE_MAXIMA, motivo: null };
}

export function ehMolde(x: unknown): x is Molde {
  return typeof x === "string" && x in MOLDES;
}

/**
 * A chance final: a estimativa da IA, presa à régua do molde (+ folga) e ao teto das regras.
 * Sem número válido da IA, vale a base do molde.
 */
export function chanceFinal(
  chanceIA: unknown, molde: unknown, corpo: string, motivoIA: unknown, opcoes: OpcoesChance = {},
): { chance: number; motivo: string } {
  const m: Molde = ehMolde(molde) ? molde : "conteudo_pergunta";
  const base = MOLDES[m].base;
  const n = Number(chanceIA);
  let chance = Number.isFinite(n) ? n : base;
  chance = Math.min(chance, base + FOLGA_SOBRE_A_BASE, CHANCE_MAXIMA);
  const { teto, motivo: motivoTeto } = tetoDaChance(corpo, opcoes);
  chance = Math.max(1, Math.round(Math.min(chance, teto)));
  const motivo = String(motivoIA ?? "").trim();
  return {
    chance,
    motivo: (motivoTeto && chance >= teto ? motivoTeto : motivo || `Molde: ${MOLDES[m].rotulo}.`).slice(0, 300),
  };
}

export interface VariacaoUtilidade {
  angulo: string;
  corpo: string;
  exemplos: string[];
  chance: number;
  motivo: string;
}

/** Até 3 variações, sem texto repetido, da maior chance para a menor. */
export function ordenarVariacoes(lista: VariacaoUtilidade[]): VariacaoUtilidade[] {
  const vistos = new Set<string>();
  return lista
    .filter((v) => {
      const chave = v.corpo.replace(/\s+/g, " ").trim().toLowerCase();
      if (!chave || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    })
    .sort((a, b) => b.chance - a.chance)
    .slice(0, 3);
}
