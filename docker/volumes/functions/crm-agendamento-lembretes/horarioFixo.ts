// Toque de HORÁRIO FIXO do dia (crm_lembrete_toques.horario_fixo) — funções puras,
// separadas do index.ts para o teste importar sem subir o servidor.

// Brasília = UTC-3 fixo (sem horário de verão desde 2019; mesma premissa do index.ts).
const BR_OFFSET_MS = 3 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

/** Minuto do dia e data (YYYY-MM-DD) de Brasília de um instante. */
export function brMinutoEDia(ms: number): { minuto: number; dia: string } {
  const b = new Date(ms - BR_OFFSET_MS);
  return {
    minuto: b.getUTCHours() * 60 + b.getUTCMinutes(),
    dia: `${b.getUTCFullYear()}-${pad(b.getUTCMonth() + 1)}-${pad(b.getUTCDate())}`,
  };
}

const minutoDoHorario = (h: string) => {
  const [hh, mm] = h.split(':').map(Number);
  return hh * 60 + (mm || 0);
};

/** Banda depois do horário em que o toque ainda sai (o cron roda a cada 5 min). */
export const JANELA_FIXO_MIN = 30;
/** Nunca lembrar com menos de 10 min (mesmo piso dos toques por antecedência). */
const PISO_MIN = 10;
/**
 * Reunião a menos de 2 h do HORÁRIO do toque não recebe o toque fixo (09/12/2026, pedido do
 * usuário: "se tem um agendamento às 10 horas, o lembrete de 2 horas antes já serve"). Conta a
 * partir do horário nominal (08h30 / 13h30), não da hora em que o cron rodou.
 */
export const DISTANCIA_MIN_FIXO_MIN = 120;

/**
 * O toque de horário fixo é devido AGORA para esta reunião?
 *  - hora de Brasília em [horario, horario + 30 min];
 *  - reunião no MESMO dia de Brasília;
 *  - reunião pelo menos 2 h depois do horário do toque (senão o de 2 h antes já serve);
 *  - reunião ainda faltando pelo menos 10 min.
 */
export function fixoDevido(horario: string, agoraMs: number, reuniaoMs: number): boolean {
  const agora = brMinutoEDia(agoraMs);
  const alvo = minutoDoHorario(horario);
  if (agora.minuto < alvo || agora.minuto > alvo + JANELA_FIXO_MIN) return false;
  const reuniao = brMinutoEDia(reuniaoMs);
  if (reuniao.dia !== agora.dia) return false;
  if (reuniao.minuto - alvo < DISTANCIA_MIN_FIXO_MIN) return false;
  return (reuniaoMs - agoraMs) / 60_000 >= PISO_MIN;
}
