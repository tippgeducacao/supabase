import { describe, expect, it } from 'vitest';
import { blocoConviteAgenda, fraseConviteAgenda, variantesConviteAgenda } from './contexto';

// dia: 0 = domingo … 6 = sábado (hora de Brasília)
describe('CONVITE DE AGENDA calculado pelo relógio', () => {
  it('dentro do expediente: ainda hoje', () => {
    expect(fraseConviteAgenda({ dia: 4, hora: 15, minuto: 0 })).toBe('procuro um encaixe pra ainda hoje?');
    expect(fraseConviteAgenda({ dia: 1, hora: 9, minuto: 45 })).toBe('procuro um encaixe pra ainda hoje?');
  });
  it('intervalo do almoço ainda é hoje', () => {
    expect(fraseConviteAgenda({ dia: 2, hora: 12, minuto: 30 })).toBe('procuro um encaixe pra ainda hoje?');
  });
  it('depois do último horário do dia: amanhã cedo', () => {
    expect(fraseConviteAgenda({ dia: 4, hora: 19, minuto: 0 })).toBe('procuro um encaixe pra amanhã cedo, no primeiro horário?');
    expect(fraseConviteAgenda({ dia: 1, hora: 21, minuto: 0 })).toBe('procuro um encaixe pra amanhã cedo, no primeiro horário?');
  });
  it('sábado à tarde pula o domingo; domingo aponta para amanhã', () => {
    expect(fraseConviteAgenda({ dia: 6, hora: 14, minuto: 0 })).toBe('procuro um encaixe pra segunda-feira cedo, no primeiro horário?');
    expect(fraseConviteAgenda({ dia: 0, hora: 10, minuto: 0 })).toBe('procuro um encaixe pra amanhã cedo, no primeiro horário?');
  });
  it('três formas do mesmo convite, sempre no dia certo', () => {
    const hoje = variantesConviteAgenda({ dia: 1, hora: 10, minuto: 0 });
    expect(hoje).toHaveLength(3);
    expect(new Set(hoje).size).toBe(3);
    expect(hoje[1]).toBe('hoje fica melhor de manhã, à tarde ou à noite?');
    // Quinta o expediente vai até 18h30: o horário das 18h é noite desde 14/12/2026. Sexta para às 17h30: só tarde.
    expect(variantesConviteAgenda({ dia: 4, hora: 15, minuto: 0 })[1]).toBe('hoje fica melhor à tarde ou à noite?');
    expect(variantesConviteAgenda({ dia: 5, hora: 15, minuto: 0 })[1]).toBe('consegue conversar ainda hoje?');
    const amanha = variantesConviteAgenda({ dia: 4, hora: 19, minuto: 0 });
    expect(amanha.every((f) => f.includes('amanhã') && !f.includes('hoje'))).toBe(true);
    expect(variantesConviteAgenda({ dia: 6, hora: 14, minuto: 0 }).every((f) => f.includes('segunda-feira'))).toBe(true);
  });
  it('quarta oferece noite até 20:00 (expediente até 20:30 desde 02/12/2026)', () => {
    expect(variantesConviteAgenda({ dia: 3, hora: 10, minuto: 0 })[1]).toBe('hoje fica melhor de manhã, à tarde ou à noite?');
    expect(fraseConviteAgenda({ dia: 3, hora: 19, minuto: 45 })).toBe('procuro um encaixe pra ainda hoje?');
    expect(fraseConviteAgenda({ dia: 3, hora: 20, minuto: 0 })).toBe('procuro um encaixe pra amanhã cedo, no primeiro horário?');
  });
  it('segunda e terça também param às 20:00 (expediente até 20:30 desde 02/12/2026)', () => {
    for (const dia of [1, 2]) {
      expect(fraseConviteAgenda({ dia, hora: 19, minuto: 45 })).toBe('procuro um encaixe pra ainda hoje?');
      expect(fraseConviteAgenda({ dia, hora: 20, minuto: 0 })).toBe('procuro um encaixe pra amanhã cedo, no primeiro horário?');
    }
  });
  it('o bloco traz a frase entre aspas para o modelo copiar', () => {
    expect(blocoConviteAgenda({ dia: 3, hora: 10, minuto: 0 })).toContain('"procuro um encaixe pra ainda hoje?"');
    expect(blocoConviteAgenda({ dia: 3, hora: 10, minuto: 0 })).toContain('CONVITE DE AGENDA');
  });
});
