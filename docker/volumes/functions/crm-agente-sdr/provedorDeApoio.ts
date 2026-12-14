// Chamadas de apoio (14/12/2026, chave `apoio_na_luna`, pilotoOpenai.ts): roteador, leitura de etapa e leitor de
// horário são classificação, não conversa. Com o Claude na conversa, elas saem pelo provedor de apoio (a Luna).
import type { ProvedorIA } from './agente.ts';

/** O provedor das chamadas de apoio: o `apoio` do provedor, quando há; senão, ele mesmo. */
export function apoioDe(p: ProvedorIA | null): ProvedorIA | null {
  return p && p.formato === 'anthropic' && p.apoio ? p.apoio : p;
}
