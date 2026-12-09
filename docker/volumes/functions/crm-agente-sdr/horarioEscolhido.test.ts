import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Msg } from './historico';

// Trava da fala do horário escolhido (08/12/2026). Os casos são os de 08/12, sem nome nem telefone: 24 leads
// disseram um horário e ouviram a pergunta da formação; 7 pararam de responder depois de "20h fica reservado",
// "fechado, 14h30 então", "deixo anotado o horário". A frase passa a ser a do código; o que este arquivo trava
// é a LEITURA do momento, que é onde o código pode errar.
let m: typeof import('./horarioEscolhido');
let parDaConsulta: typeof import('./followupToques').parDaConsulta;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => '' } });
  m = await import('./horarioEscolhido');
  ({ parDaConsulta } = await import('./followupToques'));
});

// Terça, 08/12/2026, 14h em Brasília.
const AGORA = Date.parse('2026-12-08T14:00:00-03:00');
const HOJE = '2026-12-08';
const AMANHA = '2026-12-09';
const slot = (data: string, horario: string) => ({ data, horario, vendedor_id: 'v1', vendedor_nome: 'Monitor' });
const oferta = (...slots: ReturnType<typeof slot>[]): Msg[] => [
  { role: 'user', content: 'quero saber mais' },
  ...parDaConsulta('Clínica de Bovinos', { slots_raw: slots }, 'toolu_1'),
  { role: 'assistant', content: 'pra conversa com o monitor tenho esses horários. qual fica melhor pra vc?' },
];
const OFERTA = () => oferta(slot(HOJE, '15:00'), slot(HOJE, '17:30'), slot(AMANHA, '09:00'));
const PERGUNTA_FECHADA = 'só me confirma, sua graduação em Medicina Veterinária está concluída?';
const PERGUNTA_ABERTA = 'qual é a sua graduação, e vc já se formou?';
const IA_PERGUNTOU = 'show, 17h30 então. antes de fechar, qual é a sua graduação e vc já concluiu?';

const decidir = (falaDoLead: string, extra: Partial<Parameters<typeof m.decidirFalaDoHorarioEscolhido>[0]> = {}) =>
  m.decidirFalaDoHorarioEscolhido({ historico: OFERTA(), falaDoLead, falaDaIa: IA_PERGUNTOU, agora: AGORA, reuniaoDePe: false,
    perguntaDaFicha: () => PERGUNTA_FECHADA, ...extra });

describe('a frase aprovada', () => {
  it('diz o horário, pede a resposta e não diz que está reservado', () => {
    expect(m.falaDoHorarioEscolhido(slot(HOJE, '17:30'), HOJE, PERGUNTA_FECHADA))
      .toBe('pra eu fechar o agendamento da reunião das 17h30 de hoje, só me confirma: sua graduação em Medicina Veterinária está concluída?');
    expect(m.falaDoHorarioEscolhido(slot(AMANHA, '09:00'), HOJE, PERGUNTA_ABERTA))
      .toBe('pra eu fechar o agendamento da reunião das 9h de amanhã, só me confirma: qual é a sua graduação, e vc já se formou?');
    expect(m.falaDoHorarioEscolhido(slot('2026-12-11', '14:00'), HOJE, PERGUNTA_ABERTA))
      .toBe('pra eu fechar o agendamento da reunião das 14h de sexta-feira, dia 11/12, só me confirma: qual é a sua graduação, e vc já se formou?');
  });

  it.each(['17h30', 'Melhor amanhã às 9h', 'Pode ser as 17:30', 'Oi as 15h', 'As 15h'])('nenhuma fala gerada promete o que não existe (%s)', (fala) => {
    const d = decidir(fala);
    expect(d.cabe).toBe(true);
    expect(d.cabe && d.fala).not.toMatch(/reservad|fechad|anotad|aguard|garantid|marcad|confirmad[oa]/i);
  });
});

describe('o lead escolheu um horário oferecido e a IA perguntou a formação: a fala é a do código', () => {
  it.each([
    ['17h30', 'das 17h30 de hoje'],
    ['17:30', 'das 17h30 de hoje'],
    ['Pode ser as 17:30', 'das 17h30 de hoje'],
    ['Melhor amanhã às 9h', 'das 9h de amanhã'],
    ['Amanhã as 9h', 'das 9h de amanhã'],
    ['As 15h', 'das 15h de hoje'],
    ['Oi as 15 horas', 'das 15h de hoje'],
    ['pode ser às 15h?', 'das 15h de hoje'],          // pergunta de cortesia: é escolha
    ['amanhã às 9h pode?', 'das 9h de amanhã'],
    ['15h fica bom pra mim', 'das 15h de hoje'],
  ])('%s', (fala, quando) => {
    const d = decidir(fala);
    expect(d).toMatchObject({ cabe: true, pergunta: PERGUNTA_FECHADA });
    expect(d.cabe && d.fala).toBe(`pra eu fechar o agendamento da reunião ${quando}, só me confirma: sua graduação em Medicina Veterinária está concluída?`);
  });

  it('a pergunta que a verificação devolveu vale mais que a da ficha, e dispensa a IA ter perguntado', () => {
    const d = decidir('17h30', { perguntaDaFuncao: 'só me confirma, sua graduação em Zootecnia está concluída?',
      falaDaIa: 'beleza, 17h30 fica reservado pra conversa com o monitor.' });
    expect(d.cabe && d.fala).toBe('pra eu fechar o agendamento da reunião das 17h30 de hoje, só me confirma: sua graduação em Zootecnia está concluída?');
  });

  it('a pergunta aberta (cadastro sem profissão) entra como a ficha a escreveu', () => {
    const d = decidir('17h30', { perguntaDaFicha: () => PERGUNTA_ABERTA });
    expect(d.cabe && d.fala).toMatch(/só me confirma: qual é a sua graduação, e vc já se formou\?$/);
  });

  it('a mesma hora oferecida em dois dias: "hoje" e "amanhã" desempatam', () => {
    const historico = oferta(slot(HOJE, '19:00'), slot(AMANHA, '19:00'));
    expect(decidir('19h', { historico })).toMatchObject({ cabe: false, motivo: 'hora_em_mais_de_um_dia' });
    expect(decidir('amanhã às 19h', { historico })).toMatchObject({ cabe: true, slot: { data: AMANHA } });
    expect(decidir('hj 19h', { historico })).toMatchObject({ cabe: true, slot: { data: HOJE } });
  });
});

describe('não é este o momento: a fala continua sendo a da IA', () => {
  it('tem hora, mas a IA não perguntou a formação (o lead recusou o horário, e ela ofereceu outros)', () => {
    expect(decidir('às 17h30 não consigo', { falaDaIa: 'tranquilo. amanhã tenho 9h ou 14h30, qual fica melhor pra vc?' }))
      .toMatchObject({ cabe: false, motivo: 'ia_nao_perguntou_formacao' });
  });

  it('a IA perguntou outra coisa que só parece formação: pós-graduação não conta', () => {
    expect(decidir('17h30', { falaDaIa: 'show. vc já fez alguma pós-graduação antes?' })).toMatchObject({ cabe: false, motivo: 'ia_nao_perguntou_formacao' });
  });

  it.each([
    ['20h', 'hora_nao_ofertada'],                              // a hora veio do disparo, não da agenda
    ['15h ou 17h30, tanto faz', 'mais_de_uma_hora'],
    ['pode ser', 'sem_hora'],
    ['[Em resposta à mensagem: "tenho dois horários disponíveis 15:00h ou 17:30h"] Confirmar', 'sem_hora'],
    ['10', 'sem_hora'],
  ])('%s → %s', (fala, motivo) => {
    expect(decidir(fala)).toMatchObject({ cabe: false, motivo });
  });

  it('o horário oferecido já passou ou saiu da grade: não é mais escolha', () => {
    const passado = oferta(slot(HOJE, '10:00'), slot(HOJE, '13:30'));
    expect(decidir('10h', { historico: passado })).toMatchObject({ cabe: false, motivo: 'hora_nao_ofertada' });
    expect(decidir('17h30', { historico: [{ role: 'user', content: 'oi' }] })).toMatchObject({ cabe: false, motivo: 'hora_nao_ofertada' });
  });

  it('já existe reunião de pé', () => {
    expect(decidir('17h30', { reuniaoDePe: true })).toMatchObject({ cabe: false, motivo: 'reuniao_de_pe' });
  });

  it('a ficha já tem a graduação e a conclusão: não há pergunta para o código fazer', () => {
    expect(decidir('17h30', { perguntaDaFicha: () => null })).toMatchObject({ cabe: false, motivo: 'ficha_sem_pergunta' });
  });

  it.each(['17h30, mas quanto custa?', '17h30. é online?', 'pode ser 15h, quanto tempo dura a conversa?', 'amanhã 9h. vcs têm certificado do MEC?'])(
    'o lead perguntou outra coisa junto: quem responde é a IA (%s)', (fala) => {
      expect(decidir(fala)).toMatchObject({ cabe: false, motivo: 'lead_perguntou' });
    });

  // Caso real de 09/12: o pedido veio sem "?", e a frase fixa apagaria a resposta da IA ("é online, pelo meet").
  it.each(['15h\nManda localização pra mim', '17h30, me passa o endereço', '15h, que saio cedo hoje'])(
    'outro assunto junto da escolha, mesmo sem interrogação: quem responde é a IA (%s)', (fala) => {
      expect(decidir(fala)).toMatchObject({ cabe: false, motivo: 'lead_perguntou' });
    });

  // As 27 falas reais de 08 e 09/12 em que a frase do código serviu: nenhuma pode sair com a regra nova.
  it.each(['17:30', 'Pode ser as 19:30', 'As 17h', 'Boa noite\nPode ser de 17h', '17 horas', 'Pode ser às 10:30', '20:00 ent',
    '19:30 perfeito', '10hs', 'Às 11h.', 'As 15hrs pode ser', '19h30 fica melhor', 'as 17:00', '11hs.', 'Pode ser às 20'])(
    'só a escolha, do jeito que o lead escreve: não é outro assunto (%s)', (fala) => {
      expect(m.leadFalouDeOutraCoisa(fala)).toBe(false);
    });
});

describe('o motor', () => {
  const index = readFileSync(fileURLToPath(new URL('./index.ts', import.meta.url)), 'utf8');

  it('registra a decisão em toda rodada em que o lead disse uma hora, e só troca a fala com a chave ligada', () => {
    expect(index).toContain("if (decisaoDoHorario.cabe || decisaoDoHorario.motivo !== 'sem_hora') {");
    expect(index).toContain('const aplicar = decisaoDoHorario.cabe && await chaveDeEnsaioLigada(supabase, CHAVE_HORARIO_ESCOLHIDO, ctx.telefone);');
    expect(index).toContain("tel.registrar('horario_escolhido', {");
  });

  it('a fala do código não passa pela conferência das falas da IA, e não se aplica à persona aula', () => {
    expect(index).toContain("resp.origem = 'fala_em_codigo';");
    expect(index).toContain('!aulaPiloto && !aulaDaCampanha && iaTexto && !iaTools.length');
    // Roda em toda rodada: uma falha na leitura não pode derrubar a resposta ao lead.
    expect(index).toContain("tel.registrar('erro', { onde: 'horario_escolhido' }");
  });
});

describe('a leitura da hora na fala do lead', () => {
  it('"às 16:30" é uma hora só (era lida como 16:00 e 16:30)', async () => {
    const { horariosDoLead } = await import('./travasDeterministicas');
    expect([...horariosDoLead('Pode ser às 16:30')]).toEqual(['16:30']);
    expect([...horariosDoLead('Oi as 16:30 h')]).toEqual(['16:30']);
    expect([...horariosDoLead('pode ser às 9')]).toEqual(['09:00']);
    expect([...horariosDoLead('15h ou 15h30')].sort()).toEqual(['15:00', '15:30']);
  });
});
