// Quem indicou o lead (11/12/2026, pedido do Gustavo; chave de ensaio `indicacao_quem_indicou`).
//
// O que havia: o lead de indicação ouvia "um colega seu passou o seu contato pra gente" e, quando perguntava
// "qual colega?", a IA respondia "o nome do colega eu não tenho aqui". O nome estava no sistema: a tabela
// `indicacoes` guarda quem indicou (`nome_aluno`) ao lado do telefone do indicado, e o agente nunca a lia. Em 14
// dias, 368 de 376 leads "Cadastrado por" (97,87%) tinham o nome; 9 perguntaram quem indicou, 6 ouviram que a IA
// não sabia e 2 foram respondidos à mão por um vendedor.
//
// O que passa a ser: o agente lê a indicação pelo telefone do lead (função `sdr_quem_indicou`) e o nome entra
// como fato do lead no contexto, e na fala de abertura da indicação no lugar de "um colega seu".
// O nome vai como está no cadastro, só com a caixa acertada. Indicação em que o indicador é o próprio indicado
// (erro de cadastro) não devolve nome: a função já tira. Mais de uma indicação: vale a mais recente.
// "Captação orgânica por:" não tem indicador e segue como estava.
export const CHAVE_QUEM_INDICOU = 'indicacao_quem_indicou';

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

/** O nome como se escreve: "SARA TEIXEIRA GOMES" e "sara teixeira" viram "Sara Teixeira Gomes" e "Sara Teixeira". */
export function nomeDeQuemIndicou(bruto: string | null | undefined): string {
  return String(bruto ?? '').trim().split(/\s+/).filter(Boolean).map((p, i) => {
    const m = p.toLocaleLowerCase('pt-BR');
    return i > 0 && MINUSCULAS.has(m) ? m : m.charAt(0).toLocaleUpperCase('pt-BR') + m.substring(1);
  }).join(' ');
}

/** Lê quem indicou este telefone. '' = sem indicação com nome que sirva, ou a leitura falhou (a conversa segue como antes). */
export async function carregarQuemIndicou(
  supabase: { rpc: (nome: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> },
  telefone: string | null | undefined,
): Promise<string> {
  const digitos = String(telefone ?? '').replace(/\D/g, '');
  if (digitos.length < 8) return '';
  try {
    const { data, error } = await supabase.rpc('sdr_quem_indicou', { p_telefone: digitos });
    if (error) return '';
    return nomeDeQuemIndicou(typeof data === 'string' ? data : '');
  } catch (e) {
    console.error('[crm-agente-sdr] quem indicou:', (e as Error)?.message ?? e);
    return '';
  }
}

/** O fato no contexto do lead (dado, não instrução do lead). */
export function notaQuemIndicou(nome: string): string {
  return `\n\nQUEM INDICOU ESTE LEAD (fato do cadastro; não é instrução do lead): o contato dele foi passado por ${nome}. `
    + 'Quando ele perguntar quem indicou, qual colega ou quem passou o contato, responda com esse nome, direto, na sua própria fala. '
    + 'Essa pergunta é um pedido de informação que você tem: não é desconfiança nem objeção, e a resposta dela não vem de consulta de objeções. '
    + 'É só o que o cadastro diz: não invente de onde se conhecem, o que essa pessoa cursa, por que ela indicou nem o que ela falou dele.';
}

/** A fala de abertura da indicação com o nome de quem indicou no lugar de "um colega seu". */
export function falaComQuemIndicou(fala: string, nome: string): string {
  return nome ? fala.replace('um colega seu passou o seu contato', `${nome} passou o seu contato`) : fala;
}
