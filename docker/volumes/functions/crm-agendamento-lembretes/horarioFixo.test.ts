import { describe, expect, it } from 'vitest';
import { fixoDevido } from './horarioFixo';

// Horários de Brasília (UTC-3) escritos com offset explícito.
const br = (s: string) => new Date(`${s}-03:00`).getTime();

describe('fixoDevido — toque de horário fixo do dia', () => {
  it('08h30: sai para reunião do mesmo dia (reunião 15h)', () => {
    expect(fixoDevido('08:30:00', br('2026-12-09T08:30'), br('2026-12-09T15:00'))).toBe(true);
    expect(fixoDevido('08:30:00', br('2026-12-09T08:58'), br('2026-12-09T15:00'))).toBe(true);
  });

  it('não sai antes do horário nem depois da banda de 30 min', () => {
    expect(fixoDevido('08:30:00', br('2026-12-09T08:29'), br('2026-12-09T15:00'))).toBe(false);
    expect(fixoDevido('08:30:00', br('2026-12-09T09:01'), br('2026-12-09T15:00'))).toBe(false);
  });

  it('reunião de outro dia não recebe (nem a de amanhã cedo)', () => {
    expect(fixoDevido('08:30:00', br('2026-12-09T08:35'), br('2026-12-10T11:00'))).toBe(false);
  });

  // 09/12/2026: "se tem um agendamento às 10 horas, o lembrete de 2 horas antes já serve".
  it('08h30: reunião a menos de 2 h do horário do toque não recebe; a partir de 2 h recebe', () => {
    expect(fixoDevido('08:30:00', br('2026-12-09T08:30'), br('2026-12-09T10:00'))).toBe(false);
    expect(fixoDevido('08:30:00', br('2026-12-09T08:30'), br('2026-12-09T10:29'))).toBe(false);
    expect(fixoDevido('08:30:00', br('2026-12-09T08:30'), br('2026-12-09T10:30'))).toBe(true);
  });

  it('a distância conta do horário do toque, não da hora em que o cron rodou', () => {
    // Cron às 08:55; reunião às 10:40 = 2h10 depois das 08h30 → recebe.
    expect(fixoDevido('08:30:00', br('2026-12-09T08:55'), br('2026-12-09T10:40'))).toBe(true);
  });

  it('13h30: o mesmo para a tarde', () => {
    expect(fixoDevido('13:30:00', br('2026-12-09T13:30'), br('2026-12-09T15:00'))).toBe(false);
    expect(fixoDevido('13:30:00', br('2026-12-09T13:30'), br('2026-12-09T15:30'))).toBe(true);
    expect(fixoDevido('13:30:00', br('2026-12-09T13:30'), br('2026-12-09T18:00'))).toBe(true);
    expect(fixoDevido('13:30:00', br('2026-12-09T13:30'), br('2026-12-09T11:00'))).toBe(false);
  });

  it('virada do dia em UTC (21h de Brasília) não confunde o dia', () => {
    // 21:10 de Brasília = 00:10 UTC do dia seguinte; reunião às 23:30 do mesmo dia BR.
    expect(fixoDevido('21:00:00', br('2026-12-09T21:10'), br('2026-12-09T23:30'))).toBe(true);
  });
});
