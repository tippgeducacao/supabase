// Trava da chave `horarios_do_mesmo_dia` (11/12/2026).
// Caso real: lead pediu o valor às 12h01 de uma sexta e recebeu "tenho hoje às 13h30 ou segunda-feira, dia 14/12,
// às 10h". O segundo horário em outro dia dá ao lead a saída de adiar três dias com ele na conversa.
// Regra: os dois horários saem do dia do mais próximo. Outro dia só chega pela consulta da agenda, quando o lead
// pede um dia ou período sem vaga.
import { describe, expect, it } from 'vitest';
import { escolherHorarios, listaDeHorarios } from './followupToques';
import { horarioDeSlot } from './horarioNoEnvio';
import { fechoDaQuebra, horariosDaQuebra } from './pedidoDeValor';

const AGORA = Date.parse('2026-12-11T12:01:00-03:00');
const HOJE = '2026-12-11';
const SEGUNDA = '2026-12-14';
const slot = (data: string, horario: string) => horarioDeSlot({ data, horario, vendedor_id: 'v1', vendedor_nome: 'Monitor' });
const lista = (hs: ReturnType<typeof slot>[]) => hs.map((h) => `${h.data} ${h.horario}`);

describe('horários do mesmo dia', () => {
  const agenda = [slot(HOJE, '13:30'), slot(HOJE, '14:00'), slot(HOJE, '16:00'), slot(SEGUNDA, '10:00')];

  it('com vaga hoje, os dois horários são de hoje (o caso da sexta, 12h01)', () => {
    const escolhidos = horariosDaQuebra(agenda, AGORA, HOJE, false, true);
    expect(lista(escolhidos)).toEqual([`${HOJE} 13:30`, `${HOJE} 16:00`]);
    expect(fechoDaQuebra(escolhidos, HOJE)).toBe('tenho hoje às 13h30 ou 16h. qual fica melhor pra vc?');
  });

  it('sem duas horas de distância, vale o horário seguinte do mesmo dia', () => {
    expect(lista(escolherHorarios([slot(HOJE, '13:30'), slot(HOJE, '14:00'), slot(SEGUNDA, '10:00')], AGORA, 20, true)))
      .toEqual([`${HOJE} 13:30`, `${HOJE} 14:00`]);
  });

  it('um horário só hoje: oferece esse, sem puxar outro dia', () => {
    const escolhidos = horariosDaQuebra([slot(HOJE, '13:30'), slot(SEGUNDA, '10:00'), slot(SEGUNDA, '15:00')], AGORA, HOJE, false, true);
    expect(lista(escolhidos)).toEqual([`${HOJE} 13:30`]);
    expect(fechoDaQuebra(escolhidos, HOJE)).toBe('tenho hoje às 13h30. esse horário fica bom pra vc?');
  });

  it('hoje sem vaga: os dois são do primeiro dia com horário', () => {
    const escolhidos = escolherHorarios([slot(SEGUNDA, '10:00'), slot(SEGUNDA, '15:00'), slot('2026-12-15', '09:00')], AGORA, 60, true);
    expect(lista(escolhidos)).toEqual([`${SEGUNDA} 10:00`, `${SEGUNDA} 15:00`]);
    expect(listaDeHorarios(escolhidos, HOJE)).toBe('segunda-feira, dia 14/12, às 10h ou 15h');
  });

  it('o lead disse que hoje não dá: os dois são do dia seguinte com vaga', () => {
    expect(lista(horariosDaQuebra([...agenda, slot(SEGUNDA, '14:00')], AGORA, HOJE, true, true)))
      .toEqual([`${SEGUNDA} 10:00`, `${SEGUNDA} 14:00`]);
  });

  it('chave desligada: segue como antes (segundo horário em outro dia)', () => {
    expect(lista(horariosDaQuebra(agenda, AGORA, HOJE))).toEqual([`${HOJE} 13:30`, `${SEGUNDA} 10:00`]);
  });
});
