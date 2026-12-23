// A mensagem que o lead escreveu de noite (23/12/2026), do lado da IA.
//
//  1. silencioDaIa: no silêncio (_shared/silencioNoturno.ts) a rodada não começa. A mensagem já está na fila
//     (crm_agente_sdr_buffer) e a reconciliação a devolve no fim do silêncio.
//  2. O dia da fala: "pode ser amanhã às 10h", escrito às 23h de terça e respondido às 6h30 de quarta, é quarta. A IA
//     lia "amanhã" pela hora da resposta, porque até aqui respondia no mesmo minuto.
import { silencioAte } from '../_shared/silencioNoturno.ts';
import type { Telemetria } from './eventos.ts';

type Item = { timestamp?: unknown } | null | undefined;

/** Em silêncio agora? Registra na trilha do lead e devolve true. Leitura falhou: false (o lead é respondido). */
export async function silencioDaIa(supabase: any, remotejid: string, tel: Telemetria): Promise<boolean> {
  try {
    const ate = await silencioAte(supabase, remotejid);
    if (!ate) return false;
    tel.registrar('silencio_noturno', { responde_em: ate.toISOString() });
    return true;
  } catch (e) {
    tel.registrar('erro', { onde: 'silencio_noturno' }, undefined, String((e as Error)?.message ?? e));
    return false;
  }
}

const FUSO = 'America/Sao_Paulo';
const isoDeBrasilia = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(new Date(ms));
const dataPorExtenso = (ms: number) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(ms));
const horaPorExtenso = (ms: number) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(ms));

/** Quando a mensagem foi escrita (o carimbo do WhatsApp vem em segundos), ou null se ela veio sem hora. */
function escritaEm(item: Item): number | null {
  const bruto = item?.timestamp;
  const s = Number(bruto);
  const ms = Number.isFinite(s) && s > 1e9 ? (s > 1e12 ? s : s * 1000) : Date.parse(String(bruto ?? ''));
  return Number.isFinite(ms) ? ms : null;
}

/** A hora da última mensagem escrita num dia anterior ao de agora, ou null quando tudo é de hoje. */
export function faladoEmOutroDia(itens: readonly Item[], agora: number): number | null {
  const antes = itens.map(escritaEm).filter((ms): ms is number => ms !== null && isoDeBrasilia(ms) < isoDeBrasilia(agora));
  return antes.length ? Math.max(...antes) : null;
}

/** O que a IA precisa saber para ler "hoje" e "amanhã" numa mensagem de outro dia. '' quando tudo é de hoje. */
export function notaDoDiaDaFala(itens: readonly Item[], agora: Date): string {
  const quando = faladoEmOutroDia(itens, agora.getTime());
  if (quando === null) return '';
  const seguinte = quando + 86_400_000;
  const ehHoje = isoDeBrasilia(seguinte) === isoDeBrasilia(agora.getTime());
  return `\n\n**DIA DA MENSAGEM: o lead escreveu na ${dataPorExtenso(quando)}, às ${horaPorExtenso(quando)}, e só agora está sendo respondido. `
    + `Na fala dele, "hoje" é ${dataPorExtenso(quando)} e "amanhã" é ${dataPorExtenso(seguinte)}${ehHoje ? ', que é o dia de AGORA' : ''}.**`;
}
