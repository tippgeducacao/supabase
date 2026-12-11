// O fuso do lead pelo DDD (11/12/2026, chave de ensaio `fuso_pelo_ddd`).
//
// A agenda e a reunião são em horário de Brasília. Em 30 dias, 671 de 8.187 leads (8,20%) tinham DDD de estado
// com outro fuso (MT, MS, AM, RO, RR, AC). A IA fazia a conta de cabeça ("14h30 daqui são 13h30 aí"), a trava de
// horário barrava a conversão como horário inventado (8 de 21 bloqueios de 06 a 11/12) e o lead ficava sem saber
// em que horário era a conversa.
//
// O DDD não diz onde a pessoa está: cruzado com a região do cadastro, 173 de 730 (23,70%) apareciam em outro
// estado. Por isso a fala nunca afirma. A frase aprovada pelo Gustavo oferece em Brasília e mostra a conversão
// como condição: "tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc
// estiver no MT. qual fica melhor pra vc?".
//
// O que o código garante, para a reunião não sair na hora errada:
//   · a reunião é sempre criada no horário de Brasília (slots_raw não muda);
//   · o horário de lá entra como horário conhecido na trava de horário e na leitura da escolha do lead;
//   · na criação, a hora de lá no lugar da de Brasília é recusada com o horário certo, e a hora que serve aos
//     dois fusos (14h30 de Brasília e 14h30 de lá, que é 15h30 de Brasília) volta para a IA confirmar com o lead.
//
// DDD 97 (interior do Amazonas) tem cidades com 1h e com 2h a menos: fica sem conversão.

export const CHAVE_FUSO_PELO_DDD = 'fuso_pelo_ddd';

/** `diferenca` = horas em relação a Brasília (-1 = uma hora a menos). `onde` = como se fala ("no MT", "em RO"). */
export type FusoDoLead = { sigla: string; onde: string; diferenca: number };

const POR_DDD: Record<string, FusoDoLead> = {
  '65': { sigla: 'MT', onde: 'no MT', diferenca: -1 },
  '66': { sigla: 'MT', onde: 'no MT', diferenca: -1 },
  '67': { sigla: 'MS', onde: 'no MS', diferenca: -1 },
  '69': { sigla: 'RO', onde: 'em RO', diferenca: -1 },
  '95': { sigla: 'RR', onde: 'em RR', diferenca: -1 },
  '92': { sigla: 'AM', onde: 'no AM', diferenca: -1 },
  '68': { sigla: 'AC', onde: 'no AC', diferenca: -2 },
};

/** O DDD de um telefone brasileiro (com ou sem o 55). '' quando não dá para ler. */
export function dddDe(telefone: string | null | undefined): string {
  const d = String(telefone ?? '').split('@')[0].replace(/\D/g, '');
  return /^(?:55)?(\d{2})\d{8,9}$/.exec(d)?.[1] ?? '';
}

/** O fuso que o DDD sugere. null = DDD de Brasília, DDD misto (97) ou telefone ilegível. */
export function fusoPeloDdd(telefone: string | null | undefined): FusoDoLead | null {
  return POR_DDD[dddDe(telefone)] ?? null;
}

/** "14:30" de Brasília no fuso do lead ("13:30"). '' quando a conta muda o dia. */
export function horaNoFuso(horario: string, fuso: FusoDoLead | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(horario ?? '').trim());
  if (!m || !fuso) return '';
  const h = Number(m[1]) + fuso.diferenca;
  return h < 0 || h > 23 ? '' : `${String(h).padStart(2, '0')}:${m[2]}`;
}

const falada = (horario: string) => { const [h, min] = horario.split(':'); return `${Number(h)}h${min && min !== '00' ? min : ''}`; };

type ComFuso = { horario: string; fuso?: FusoDoLead | null };

/** O fuso que os horários carregam (a agenda põe em cada um quando a chave está ligada). */
export function fusoDosHorarios(horarios: readonly ComFuso[]): FusoDoLead | null {
  const fuso = horarios.find((h) => h?.fuso)?.fuso ?? null;
  return fuso && horarios.every((h) => horaNoFuso(h.horario, fuso)) ? fuso : null;
}

/** ", horário de Brasília" depois da lista de horários, quando o lead tem outro fuso pelo DDD. */
export function marcaDeBrasilia(horarios: readonly ComFuso[]): string {
  return fusoDosHorarios(horarios) ? ', horário de Brasília' : '';
}

/** "pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. " ('' sem fuso). Vem antes da pergunta. */
export function fraseDoFuso(horarios: readonly ComFuso[]): string {
  const fuso = fusoDosHorarios(horarios);
  if (!fuso || !horarios.length) return '';
  const horas = horarios.filter((_, i) => i < 2).map((h) => falada(horaNoFuso(h.horario, fuso)));
  return `pelo seu DDD, aí seria ${horas.join(' ou ')} se vc estiver ${fuso.onde}. `;
}

/** A linha do horário na saída da agenda, com o equivalente de lá: " [13h30 no MT]". */
export function horaDeLaNaLinha(h: ComFuso): string {
  const la = horaNoFuso(h.horario, h.fuso);
  return la && h.fuso ? ` [${falada(la)} ${h.fuso.onde}]` : '';
}

const quantas = (f: FusoDoLead) => `${Math.abs(f.diferenca)}h a ${f.diferenca < 0 ? 'menos' : 'mais'}`;

/** O que a IA precisa saber para oferecer e agendar (vai junto dos horários que a agenda devolve). */
export function fatoDoFusoNaAgenda(fuso: FusoDoLead): string {
  return `\nFuso do lead: os horários acima são de Brasília, e a reunião é criada no horário de Brasília. O DDD deste lead é de um estado com ${quantas(fuso)} `
    + `(${fuso.sigla}); entre colchetes está o mesmo horário ${fuso.onde}. O DDD não garante onde ele está, então não afirme: ofereça o horário de Brasília e, `
    + `em seguida, o de lá como condição, neste molde: "tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc estiver ${fuso.onde}. qual fica melhor pra vc?". `
    + 'Se ele responder com o horário de lá, a reunião é a do horário de Brasília correspondente: copie data e horario de slots_raw. '
    + 'Se a hora que ele disser servir para dois horários oferecidos (um contado em Brasília, outro contado de lá), pergunte qual dos dois antes de criar a reunião. '
    + `Ao confirmar a reunião, diga os dois: "14h30 de Brasília, 13h30 aí ${fuso.onde}".`;
}

/** O mesmo fato no contexto da conversa, para as rodadas em que a agenda não foi consultada. */
export function notaDoFuso(fuso: FusoDoLead): string {
  return `\n\nFuso do lead: o DDD dele é de um estado com ${quantas(fuso)} que Brasília (${fuso.sigla}). A agenda e a reunião são sempre em horário de Brasília. `
    + `O DDD não garante onde ele está: ao falar de horário, diga o de Brasília e o equivalente de lá como condição ("se vc estiver ${fuso.onde}"). `
    + 'Se ele disser que está em outro lugar, vale só o horário de Brasília.';
}

/** O fuso deste lead quando a chave está ligada para ele. Telefone da lista de teste pode simular um DDD. */
export async function carregarFusoDoLead(supabase: { from: (tabela: string) => any }, telefone: string | null | undefined): Promise<FusoDoLead | null> {
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config')
      .select(`${CHAVE_FUSO_PELO_DDD}, ${CHAVE_FUSO_PELO_DDD}_telefones, ${CHAVE_FUSO_PELO_DDD}_ddd_de_teste`).eq('id', 1).maybeSingle();
    if (error || !data) return null;
    const fim = String(telefone ?? '').split('@')[0].replace(/\D/g, '').slice(-8);
    const lista: unknown[] = Array.isArray(data[`${CHAVE_FUSO_PELO_DDD}_telefones`]) ? data[`${CHAVE_FUSO_PELO_DDD}_telefones`] : [];
    const deTeste = fim.length === 8 && lista.some((t) => String(t).replace(/\D/g, '').slice(-8) === fim);
    if (data[CHAVE_FUSO_PELO_DDD] !== true && !deTeste) return null;
    // Só o telefone de teste simula outro DDD: é como o número do Gustavo (DDD 46) ensaia um lead do MT ou do AC.
    const simulado = deTeste ? String(data[`${CHAVE_FUSO_PELO_DDD}_ddd_de_teste`] ?? '').replace(/\D/g, '') : '';
    return simulado ? POR_DDD[simulado] ?? null : fusoPeloDdd(telefone);
  } catch { return null; }
}
