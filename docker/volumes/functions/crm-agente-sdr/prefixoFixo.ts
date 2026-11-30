// Instruções iguais para todos os leads (30/11/2026), para o cache da OpenAI valer entre leads.
//
// Por quê: o cache só reaproveita o COMEÇO idêntico do pedido (doc oficial:
// developers.openai.com/api/docs/guides/prompt-caching). O nome e o curso do lead entravam no
// texto da persona logo no começo (prompts-luna.ts L27: "primeiro lote promocional da pós em …"),
// então dois leads tinham só 2,2% das ~10 mil peças de texto iguais e o resto era cobrado cheio
// na 1ª chamada de cada lead e depois de 30 min parado.
//
// Como: com a chave `cache_prefixo_fixo`, as instruções levam MARCADORES no lugar do nome e do
// curso; os valores vão no bloco do fim (onde já vão relógio, nome e curso do cadastro). Rede de
// segurança: se o modelo escrever o marcador, `trocarMarcadores` põe o valor antes do envio.

export const MARCADOR_NOME = '«nome do lead»';
export const MARCADOR_CURSO = '«da pós do lead»';

export type ValoresMarcadores = { nome: string; curso_com_artigo: string };

/** As variáveis que vão PARA AS INSTRUÇÕES: nome e curso viram marcador; o resto fica. */
export function varsComMarcadores<T extends Record<string, string>>(vars: T): T {
  return { ...vars, nome: MARCADOR_NOME, curso_com_artigo: MARCADOR_CURSO };
}

/** O que os marcadores valem nesta conversa. Vai no bloco do fim. */
export function notaDosMarcadores(v: ValoresMarcadores): string {
  const nome = v.nome.trim();
  return '\n\n[MARCADORES DAS INSTRUÇÕES]\n'
    + `${MARCADOR_NOME} = ${nome || '(sem nome: fale sem vocativo)'}\n`
    + `${MARCADOR_CURSO} = ${v.curso_com_artigo.trim() || 'da pós'}\n`
    + 'Nas instruções e exemplos, troque cada marcador pelo valor acima. Nunca escreva o marcador ao lead.';
}

/** Rede de segurança na saída: marcador que escapou vira o valor (sem nome, sai junto com a vírgula). */
export function trocarMarcadores(texto: string, v: ValoresMarcadores | null | undefined): string {
  if (!v || (!texto.includes(MARCADOR_NOME) && !texto.includes(MARCADOR_CURSO))) return texto;
  const nome = v.nome.trim();
  let t = texto.split(MARCADOR_CURSO).join(v.curso_com_artigo.trim() || 'da pós');
  t = nome ? t.split(MARCADOR_NOME).join(nome) : t.replace(new RegExp(`${MARCADOR_NOME},?\\s*`, 'g'), '');
  return t;
}
