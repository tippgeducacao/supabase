// Trava do fuso pelo DDD (11/12/2026, chave `fuso_pelo_ddd`).
// A agenda e a reunião são de Brasília. O DDD sugere o fuso do lead, sem garantir: a fala oferece em Brasília e
// mostra o horário de lá como condição, e a criação da reunião nunca troca um pelo outro em silêncio.
import { describe, expect, it } from 'vitest';
import { dddDe, fraseDoFuso, fusoPeloDdd, horaNoFuso } from './fusoDoLead';
import { escolheuHorarioOfertado } from './agendaEscolhida';
import { falaDoHorario } from './followupToques';
import { slotEscolhidoNaFala } from './horarioEscolhido';
import { horarioDeSlot } from './horarioNoEnvio';
import { fechoDaQuebra, horariosDaQuebra } from './pedidoDeValor';
import { conferirHorarioDaFerramenta, historicoDeConsultas, horariosNaoOfertados } from './travasDeterministicas';
import type { Msg } from './historico';

const AGORA = Date.parse('2026-12-11T12:01:00-03:00');
const HOJE = '2026-12-11';
const MT = fusoPeloDdd('5565999990000')!;
const AC = fusoPeloDdd('5568999990000')!;
const slot = (horario: string, fuso = MT) => horarioDeSlot({ data: HOJE, horario, vendedor_id: 'v1', vendedor_nome: 'Monitor', fuso });
const consulta = (...horas: string[]): Msg[] => historicoDeConsultas([horas.map((horario) => ({ data: HOJE, horario, vendedor_id: 'v1', vendedor_nome: 'Monitor' }))]);
const agendar = (horario: string, historico: Msg[], fuso = MT) =>
  conferirHorarioDaFerramenta({ data_escolhida: HOJE, horario_escolhido: horario, vendedor_id: 'v1' }, historico, { vendedorObrigatorio: true, agora: new Date(AGORA), fuso });

describe('o fuso pelo DDD', () => {
  it('lê o DDD com e sem o 55, e do remotejid', () => {
    expect(dddDe('5565999990000')).toBe('65');
    expect(dddDe('65999990000')).toBe('65');
    expect(dddDe('556599990000@s.whatsapp.net')).toBe('65');
    expect(dddDe('123')).toBe('');
  });

  it('MT, MS, AM, RO e RR: 1h a menos; AC: 2h a menos', () => {
    for (const ddd of ['65', '66', '67', '69', '95', '92']) expect(fusoPeloDdd(`55${ddd}999990000`)?.diferenca).toBe(-1);
    expect(AC.diferenca).toBe(-2);
  });

  it('DDD de Brasília e o DDD misto do Amazonas (97) ficam sem conversão', () => {
    for (const ddd of ['11', '46', '61', '91', '63', '97']) expect(fusoPeloDdd(`55${ddd}999990000`)).toBeNull();
  });

  it('a hora de lá', () => {
    expect(horaNoFuso('14:30', MT)).toBe('13:30');
    expect(horaNoFuso('14:30', AC)).toBe('12:30');
    expect(horaNoFuso('14:30', null)).toBe('');
  });
});

describe('a fala dos horários', () => {
  it('a frase aprovada pelo Gustavo', () => {
    expect(fechoDaQuebra([slot('14:30'), slot('17:00')], HOJE))
      .toBe('tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. qual fica melhor pra vc?');
  });

  it('um horário só, e Acre', () => {
    expect(fechoDaQuebra([slot('14:30', AC)], HOJE))
      .toBe('tenho hoje às 14h30, horário de Brasília. pelo seu DDD, aí seria 12h30 se vc estiver no AC. esse horário fica bom pra vc?');
  });

  it('a escolha dos horários não perde o fuso', () => {
    const escolhidos = horariosDaQuebra([slot('14:30'), slot('17:00')], AGORA, HOJE, false, true);
    expect(fraseDoFuso(escolhidos)).toBe('pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. ');
  });

  it('lead sem fuso: a fala não muda', () => {
    const sem = (h: string) => horarioDeSlot({ data: HOJE, horario: h, vendedor_id: 'v1' });
    expect(fechoDaQuebra([sem('14:30'), sem('17:00')], HOJE)).toBe('tenho hoje às 14h30 ou 17h. qual fica melhor pra vc?');
  });

  it('o toque de follow-up leva a mesma condição', () => {
    const base = { horarios: [slot('14:30'), slot('17:00')], hojeIso: HOJE, nome: '', pos: 'a pós em clínica' };
    expect(falaDoHorario({ ...base, conviteFeito: true }))
      .toBe('pra sua conversa com o monitor tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. qual fica melhor pra vc?');
    expect(falaDoHorario({ ...base, conviteFeito: false }))
      .toContain('tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. qual fica melhor pra vc?');
  });
});

describe('a trava de horário inventado', () => {
  const historico = consulta('14:30', '17:00');
  const fala = 'tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. qual fica melhor pra vc?';

  it('com o fuso, o horário de lá é conhecido', () => {
    expect(horariosNaoOfertados(fala, historico, { fuso: MT })).toEqual([]);
  });

  it('sem o fuso, segue barrando (lead de Brasília não tem horário de lá)', () => {
    expect(horariosNaoOfertados(fala, historico).sort()).toEqual(['13:30', '16:00']);
  });

  it('horário que não é da agenda nem o de lá segue barrado', () => {
    expect(horariosNaoOfertados('tenho hoje às 15h, pode ser?', historico, { fuso: MT })).toEqual(['15:00']);
  });
});

describe('a escolha do lead', () => {
  const historico = consulta('14:30', '17:00');

  it('respondeu com o horário de lá: é o horário de Brasília correspondente', () => {
    const r = slotEscolhidoNaFala(historico, 'pode ser 13h30', AGORA, MT);
    expect(r.slot?.horario).toBe('14:30');
    expect(escolheuHorarioOfertado(historico, 'pode ser 13h30', AGORA, MT)).toBe(true);
  });

  it('respondeu com o de Brasília: é ele mesmo', () => {
    expect(slotEscolhidoNaFala(historico, '17h', AGORA, MT).slot?.horario).toBe('17:00');
  });

  it('sem o fuso, o horário de lá não é escolha', () => {
    expect(slotEscolhidoNaFala(historico, 'pode ser 13h30', AGORA).slot).toBeNull();
  });

  it('a hora que serve aos dois fusos não é decidida pelo código', () => {
    const r = slotEscolhidoNaFala(consulta('13:30', '14:30'), '13h30', AGORA, MT);
    expect(r).toEqual({ slot: null, motivo: 'hora_em_dois_fusos' });
  });
});

describe('a criação da reunião', () => {
  it('horário de Brasília oferecido: cria', () => {
    expect(agendar('14:30', consulta('14:30', '17:00')).ok).toBe(true);
  });

  it('a IA mandou o horário de lá: recusa e diz o de Brasília', () => {
    const r = agendar('13:30', consulta('14:30', '17:00'));
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.motivo).toBe('horario_do_fuso_do_lead'); expect(r.mensagem).toContain(`${HOJE} 14:30`); }
  });

  it('a hora serve aos dois fusos: volta uma vez para confirmar com o lead, e depois cria', () => {
    const historico = consulta('13:30', '14:30');
    const primeira = agendar('13:30', historico);
    expect(primeira.ok).toBe(false);
    if (!primeira.ok) { expect(primeira.motivo).toBe('horario_em_dois_fusos'); expect(primeira.mensagem).toContain('14:30 de Brasília'); }
    const depois: Msg[] = [...historico, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ trava: 'horario_em_dois_fusos', agendamento_id: null }) }] } as Msg];
    expect(agendar('13:30', depois).ok).toBe(true);
    expect(agendar('14:30', depois).ok).toBe(true);
  });

  // 15/12/2026: a trava lê a fala do lead antes de segurar (caso de 14/12, reunião perdida).
  const comFala = (historico: Msg[], fala: string): Msg[] => [...historico, { role: 'assistant', content: 'qual fica melhor pra vc?' }, { role: 'user', content: fala }];

  it('o lead disse a hora de lá, que não existe em Brasília: cria direto', () => {
    // 15h e 16h de Brasília = 14h e 15h no MT. "14:00 aqui" só pode ser o das 15h.
    expect(agendar('15:00', comFala(consulta('15:00', '16:00'), 'É melhor pela manhã as 14:00 aqui e uma hora a menos.')).ok).toBe(true);
    expect(agendar('15:00', comFala(consulta('15:00', '16:00'), '[Em resposta à mensagem: "tenho 15h ou 16h"] 14h')).ok).toBe(true);
  });

  it('o lead disse a hora e "de Brasília": cria direto', () => {
    expect(agendar('15:00', comFala(consulta('15:00', '16:00'), 'pode ser 15h de Brasília')).ok).toBe(true);
  });

  it('o lead disse só a hora que serve aos dois: continua voltando para confirmar', () => {
    const r = agendar('15:00', comFala(consulta('15:00', '16:00'), '15 h'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe('horario_em_dois_fusos');
    // A hora de lá também foi oferecida em Brasília: 13h30 pode ser o das 13h30 ou o das 14h30.
    const r2 = agendar('14:30', comFala(consulta('13:30', '14:30', '15:30'), '13:30'));
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.motivo).toBe('horario_em_dois_fusos');
  });

  it('Acre: 14h30 e 16h30 de Brasília são 12h30 e 14h30 de lá', () => {
    const r = agendar('14:30', consulta('14:30', '16:30'), AC);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe('horario_em_dois_fusos');
  });

  it('lead sem fuso: nada muda', () => {
    const r = conferirHorarioDaFerramenta({ data_escolhida: HOJE, horario_escolhido: '13:30', vendedor_id: 'v1' }, consulta('13:30', '14:30'), { vendedorObrigatorio: true, agora: new Date(AGORA) });
    expect(r.ok).toBe(true);
  });
});
