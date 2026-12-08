import { describe, expect, it } from 'vitest';
import { fixoDevido } from './horarioFixo';

// Horários de Brasília (UTC-3) escritos com offset explícito.
const br = (s: string) => new Date(`${s}-03:00`).getTime();

describe('fixoDevido — toque de horário fixo do dia', () => {
  it('07h30: sai para reunião do mesmo dia (exemplo da tarefa: reunião 15h)', () => {
    expect(fixoDevido('07:30:00', br('2026-12-09T07:30'), br('2026-12-09T15:00'))).toBe(true);
    expect(fixoDevido('07:30:00', br('2026-12-09T07:58'), br('2026-12-09T15:00'))).toBe(true);
  });

  it('não sai antes do horário nem depois da banda de 30 min', () => {
    expect(fixoDevido('07:30:00', br('2026-12-09T07:29'), br('2026-12-09T15:00'))).toBe(false);
    expect(fixoDevido('07:30:00', br('2026-12-09T08:01'), br('2026-12-09T15:00'))).toBe(false);
  });

  it('reunião de outro dia não recebe (nem a de amanhã cedo)', () => {
    expect(fixoDevido('07:30:00', br('2026-12-09T07:35'), br('2026-12-10T08:00'))).toBe(false);
  });

  it('12h30: só reunião que ainda falta (piso de 10 min)', () => {
    expect(fixoDevido('12:30:00', br('2026-12-09T12:30'), br('2026-12-09T15:00'))).toBe(true);
    expect(fixoDevido('12:30:00', br('2026-12-09T12:30'), br('2026-12-09T12:35'))).toBe(false);
    expect(fixoDevido('12:30:00', br('2026-12-09T12:30'), br('2026-12-09T11:00'))).toBe(false);
  });

  it('virada do dia em UTC (21h de Brasília) não confunde o dia', () => {
    // 21:10 de Brasília = 00:10 UTC do dia seguinte; reunião às 21:40 do mesmo dia BR.
    expect(fixoDevido('21:00:00', br('2026-12-09T21:10'), br('2026-12-09T21:40'))).toBe(true);
  });
});
