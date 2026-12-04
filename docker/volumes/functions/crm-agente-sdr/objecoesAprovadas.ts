// Respostas de objeção aprovadas pelo usuário em 01/12/2026 para o que a base (rag_ppg_voyage) não cobre.
//
// Por quê: em 30 dias, a dor de dinheiro apareceu 205 vezes (2ª objeção mais comum) e ia para
// `pergunta_condicao`, que devolve só uma ORIENTAÇÃO ("acolha e pergunte"), sem a quebra; "já faço outra
// pós" / "medo de não dar conta" (27 vezes) caía em `objecao_tempo`, cuja orientação é sobre o horário da
// REUNIÃO. A IA acolhia e não rebatia. Os textos usam só frases e fatos que o comercial já aprovou na base
// e no roteiro (valor integral × condição do lote, "valor mais em conta e parcelamento mais leve", 10 min,
// aulas ao vivo de 2 a 3 h por semana). O valor da condição NUNCA é dito: quem mostra é o monitor no meet.
// Ficam em código (e não na base) porque uma linha nova na base exige embedding Voyage, fora do deploy.
// Chave: `objecoes_novas`.

export const RESPOSTA_VIU_VALOR = '{{nome}}, esse valor que vc viu é o integral. a condição do primeiro lote promocional é bem '
  + 'diferente dele, com valor mais em conta e parcelamento mais leve, e é apresentada só pelo monitor no meet, em 10 minutos. '
  + 'quer ver se ela cabe pra vc?';

export const RESPOSTA_SEM_DINHEIRO = '{{nome}}, entendo o momento. a condição do primeiro lote promocional tem valor mais em conta '
  + 'e parcelamento mais leve que o integral, e é apresentada só pelo monitor no meet, em 10 minutos. quer ver se ela cabe pra vc?';

export const RESPOSTA_ROTINA_ESTUDO = '{{nome}}, faz sentido pensar nisso antes. a pós é online, com aulas ao vivo de umas 2 a 3 '
  + 'horas por semana, então dá pra encaixar na rotina com um pouco de planejamento. quer que o monitor te mostre como fica o '
  + 'cronograma na sua semana?';

const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Vai junto da resposta: no ensaio de 01/12 a IA "adaptava" (regra geral do roteiro) e tirava o argumento. */
export const INSTRUCAO_RESPOSTA_APROVADA = 'Resposta aprovada pelo comercial para esta objeção: responda ao lead com este texto e as mesmas '
  + 'informações. Pode abrir com uma reação curta ao que ele acabou de dizer e ajustar o tom, mas não tire o argumento, não troque '
  + 'por uma pergunta sobre o que ele já respondeu e não acrescente valor ou condição que o texto não traz.';

/** A objeção de dinheiro fala de um valor que ele viu (achou caro) ou só da situação dele (sem dinheiro agora)? */
export function falaDoValorVisto(mensagem: string): boolean {
  return /\b(valor|valores|preco|caro|salgad\w*|orcamento|investimento|acima d\w*|longe d\w*|mensalidade|parcela)\b/.test(sem(mensagem));
}

/** "já faço outra pós", "estou no doutorado", "medo de não dar conta", "sem tempo pra fazer pós". */
export function temRotinaDeEstudo(mensagem: string): boolean {
  const t = sem(mensagem);
  return /\b(ja\s+(estou\s+fazendo|faco|curso|tenho|to\s+fazendo)\s+(uma\s+|outra\s+|a\s+)?(pos|especializacao|mba|curso)|outra\s+pos|doutorado|mestrado|residencia|dar\s+conta|conciliar|muito\s+puxad\w*|tempo\s+(pra|para)\s+estudar|sem\s+tempo(\s+livre)?\s+(pra|para)\s+(fazer\s+)?(uma\s+)?pos|termin(ar|ando)\s+(uma|a|minha)\s+(pos|especializacao|faculdade))\b/.test(t);
}

/** A resposta aprovada para esta objeção, ou null (segue a base como antes). */
export function respostaAprovada(mensagem: string, tipoBruto: string, dorFinanceira: boolean): string | null {
  if (dorFinanceira || tipoBruto === 'objecao_financeira') {
    return falaDoValorVisto(mensagem) ? RESPOSTA_VIU_VALOR : RESPOSTA_SEM_DINHEIRO;
  }
  if (['objecao_tempo', 'objecao_adiamento', 'objecao_duvida'].includes(tipoBruto) && temRotinaDeEstudo(mensagem)) {
    return RESPOSTA_ROTINA_ESTUDO;
  }
  return null;
}

// ── Regras v2 (01/12/2026, chave regras_v2; P3) ──────────────────────────────────────────────────────
// Na v2 as três respostas valem sem as chaves objecoes_novas/objecoes_novas_ensaio.
// 04/12/2026 (decisão do usuário): "achou caro" NÃO pergunta mais o valor da parcela. O SDR não negocia preço;
// a resposta chama para a reunião, onde o monitor mostra o parcelamento. A leitura do valor dito pelo lead
// (parcelaDesejada) e a linha dele no Resumo da IA do vendedor saíram junto.
export const CTA_VIU_VALOR = 'vamos marcar a reunião pra ver uma condição de parcelamento diferenciada que caiba no seu orçamento?';

export const RESPOSTA_VIU_VALOR_V2 = '{{nome}}, esse valor que vc viu é o integral. a condição do primeiro lote promocional é bem '
  + 'diferente dele, com valor mais em conta e parcelamento mais leve, e é apresentada só pelo monitor no meet, em 10 minutos. '
  + CTA_VIU_VALOR;

export const INSTRUCAO_RESPOSTA_APROVADA_V2 = 'Resposta aprovada pelo comercial para esta objeção: responda ao lead com este texto e as mesmas '
  + 'informações (pode abrir com uma reação curta). Não tire o argumento nem acrescente valor ou condição que o texto não traz. '
  + 'Na mesma mensagem, leve à conversa: com a compatibilidade APROVADA, a pergunta final do texto ("quer ver se ela cabe pra vc?", '
  + '"quer que o monitor te mostre...") vira a escolha entre 2 horários reais de consulta_disponibilidade ("pra ver isso com o '
  + 'monitor, tenho 18h ou 19h. qual fica melhor?"); sem ela, vira a pendência da elegibilidade.';

/** A resposta aprovada da v2 (sem chave). "achou caro" fecha chamando para a reunião. */
export function respostaAprovadaV2(mensagem: string, tipoBruto: string, dorFinanceira: boolean): string | null {
  const r = respostaAprovada(mensagem, tipoBruto, dorFinanceira);
  return r === RESPOSTA_VIU_VALOR ? RESPOSTA_VIU_VALOR_V2 : r;
}
