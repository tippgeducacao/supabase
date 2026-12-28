// A fala de modelo aprovado (template) na memória da IA (28/12/2026).
//
// O que havia: o template que o crm-whatsapp-send envia entrava na memória da IA como fala dela, sem marca nenhuma.
// Um disparo em massa que saía depois da pergunta da IA virava "a última fala nossa", e o follow-up perdia a
// pergunta que o lead tinha deixado sem resposta.
//
// O que passa a ser: quem grava o template carimba `origem: 'modelo'`; quem lê a memória tira o carimbo da mensagem
// (ela vai para o modelo de linguagem, que só aceita role e content) e guarda à parte quais eram de template.
export const ORIGEM_MODELO = 'modelo';

/** O que se grava em `conversation_history` quando sai um template. */
export function falaDeModelo(conteudo: string): { role: 'assistant'; content: string; origem: string } {
  return { role: 'assistant', content: conteudo, origem: ORIGEM_MODELO };
}

const modelos = new WeakSet<object>();

/** A mensagem gravada, pronta para uso: sem o carimbo, e lembrada como template quando o tinha. */
export function semCarimboDeModelo<T extends object>(gravada: T): T {
  if ((gravada as { origem?: unknown }).origem !== ORIGEM_MODELO) return gravada;
  const { origem: _origem, ...limpa } = gravada as T & { origem?: unknown };
  modelos.add(limpa);
  return limpa as unknown as T;
}

export function ehFalaDeModelo(mensagem: object | null | undefined): boolean {
  return Boolean(mensagem) && modelos.has(mensagem as object);
}
