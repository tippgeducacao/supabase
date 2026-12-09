import type { ResultadoEnvioResposta } from './saida.ts';

/** Envia a fala e devolve o texto que foi para o lead, para quem grava a fala no histórico só depois do envio. */
export async function enviarFala(texto: string, enviar: (fala: string) => Promise<ResultadoEnvioResposta>): Promise<{ texto: string; envio: ResultadoEnvioResposta }> {
  return { texto, envio: await enviar(texto) };
}
