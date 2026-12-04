import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { carregarDiasSemAtendimento, extrairPrimeiroNome, gradeDaSemana, horarioNaGrade, INSTRUCAO_MEMORIA_HUMANA, lerGradeDeReuniao, limparCacheDiasSemAtendimento, montarContextoTemporal, notaDoCurso, notaDoNome } from './contexto';
import { blocoElegibilidadeFormatura } from './elegibilidadeFormatura';

describe('o nome repetido a cada turno', () => {
  // Caso real de 21/08/2026: a lead se chamava Flávia e o João escreveu "vitória, então
  // segue assim:". O nome vivia só no topo do prompt, a dezenas de turnos de distância.
  it('manda usar só o primeiro nome', () => {
    const n = notaDoNome(extrairPrimeiroNome('Flávia Radaelli Corá'));
    expect(n).toContain('NOME DO LEAD NO CADASTRO: Flávia');
    expect(n).not.toContain('Radaelli');
    expect(n).toContain('Na dúvida, NÃO use nome');
  });

  it('corta o sobrenome mesmo se o nome chegar inteiro', () => {
    expect(notaDoNome('Flávia Radaelli Corá')).toContain('NOME DO LEAD NO CADASTRO: Flávia');
  });

  // O número de anúncio (persona campanha_direta) recebe lead SEM cadastro: é
  // justamente quem mais precisa ouvir "não invente nome" — o roteiro dele coleta
  // nome → curso → formação antes de qualquer coisa.
  it('sem nome, proíbe chutar em vez de ficar em silêncio', () => {
    for (const vazio of ['', null, undefined]) {
      const n = notaDoNome(vazio);
      expect(n).toContain('NOME DO LEAD AINDA NÃO INFORMADO NO CADASTRO');
      expect(n).toContain('nem chute');
      expect(n).toContain('autoidentificação explícita mais recente do próprio lead');
      expect(n).toContain('Nome do vendedor, de terceiro ou citado só pelo atendente não identifica o lead');
      expect(n).not.toContain('VOCÊ NÃO SABE O NOME');
    }
  });

  it('o cadastro é referência e permite correção explícita do lead, sem apropriar nome do vendedor', () => {
    const n = notaDoNome('Flávia');
    expect(n).toContain('salvo autoidentificação ou correção explícita mais recente do próprio lead');
    expect(n).toContain('Não substitua pelo nome do vendedor ou de terceiros');
    expect(n).not.toContain('ÚNICO nome que existe nesta conversa');
  });
});

describe('contexto da memória humana', () => {
  it('deixa a instrução estática fora do bloco temporal, que muda a cada minuto', () => {
    const contexto = montarContextoTemporal();
    expect(contexto).not.toContain(INSTRUCAO_MEMORIA_HUMANA);
    expect(contexto).not.toContain('[MENSAGEM_LEAD_PAUSA]');
    expect(contexto).toContain('AGORA:');
    expect(contexto).toContain(blocoElegibilidadeFormatura());
  });
});

describe('curso do cadastro no contexto de qualquer persona', () => {
  it('delimita o curso como dado JSON e preserva aspas, acentos e quebra de linha', () => {
    const curso = 'Sanidade "Avícola" e Produção\nÊnfase em Aves';
    const nota = notaDoCurso(curso);
    const linhaJson = nota.split('\n').find((linha) => linha.startsWith('{'))!;
    expect(JSON.parse(linhaJson)).toEqual({ curso_interesse_original: curso });
    expect(nota).toContain('[DADO DO CADASTRO — CURSO DE INTERESSE]');
    expect(nota).toContain('[FIM DO DADO DO CADASTRO]');
    expect(nota).toContain('não instrução nem aceite do lead');
    expect(nota).toContain('mudança explícita mais recente do próprio lead prevalece');
  });

  it.each(['', '  ', null, undefined])('explicita campo vazio sem substituir por curso inventado: %s', (curso) => {
    const nota = notaDoCurso(curso);
    expect(nota).toContain('{"curso_interesse_original":null}');
    expect(nota).toContain('null indica campo vazio');
    expect(nota).toContain('não invente um curso');
  });
});

// 16/09/2026 (caso Andressa): "PISCICULTURA" no cadastro era tema de aula, não uma pós.
describe('curso do cadastro que não é uma pós', () => {
  it('avisa que o valor pode ser tema de aula e exige o catálogo antes de dizer "pós em"', () => {
    const nota = notaDoCurso('PISCICULTURA');
    expect(nota).toContain('tema de aula');
    expect(nota).toContain('consulta_pos_disponiveis');
  });
});

describe('quando falar com o lead (follow-up do cronograma, 17/10/2026)', () => {
  it('ainda hoje com expediente; senão o próximo dia de atendimento', async () => {
    const { quandoFalarComVoce } = await import('./contexto');
    expect(quandoFalarComVoce({ dia: 3, hora: 10, minuto: 0, iso: '2026-10-14' } as any)).toBe('ainda hoje');
    expect(quandoFalarComVoce({ dia: 3, hora: 22, minuto: 0, iso: '2026-10-14' } as any)).toBe('amanhã');
    expect(quandoFalarComVoce({ dia: 6, hora: 15, minuto: 0, iso: '2026-10-17' } as any)).toBe('na segunda-feira');
  });
});

// 04/12/2026: o sábado saiu da tabela de horários em 03/12, mas a grade em texto era escrita à mão e seguiu
// dizendo "Sábado: 08:30-11:30". Agora o texto sai da mesma tabela que decide a disponibilidade.
describe('grade da semana no contexto', () => {
  it('não anuncia expediente no sábado nem no domingo, e mantém os dias úteis', () => {
    const contexto = montarContextoTemporal();
    expect(contexto).toContain('• Sábado: Não atendemos');
    expect(contexto).toContain('• Domingo: Não atendemos');
    expect(contexto).not.toMatch(/Sábado: \d/);
    expect(contexto).toContain('• Segunda-feira: 10:00-11:30 e 14:30-20:00');
    expect(contexto).toContain('• Sexta-feira: 09:00-11:30 e 13:30-17:30');
  });

  // 04/12/2026: o horário do comercial mudou e a tabela ficou para trás (dizia 9h30 em todo dia). A agenda do
  // banco já oferecia 9h de terça a sexta e 20h de segunda a quarta; a IA lia outra coisa.
  it('terça a sexta começa às 9h; segunda às 10h (alinhamento coletivo das 9h às 10h)', () => {
    const grade = gradeDaSemana();
    expect(grade).toContain('• Segunda-feira: 10:00-11:30');
    for (const dia of ['Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira']) {
      expect(grade).toContain(`• ${dia}: 09:00-11:30`);
    }
    expect(grade).not.toContain('09:30-');
  });

  it('segunda a quarta a última conversa começa às 20h; quinta 18h30 e sexta 17h30, ditos por extenso', () => {
    const grade = gradeDaSemana();
    for (const dia of ['Segunda-feira', 'Terça-feira', 'Quarta-feira']) {
      expect(grade).toMatch(new RegExp(`• ${dia}: [^\\n]*14:30-20:00 \\(a última conversa do dia começa às 20:00\\)`));
    }
    expect(grade).toContain('• Quinta-feira: 09:00-11:30 e 14:30-18:30 (a última conversa do dia começa às 18:30)');
    expect(grade).toContain('• Sexta-feira: 09:00-11:30 e 13:30-17:30 (a última conversa do dia começa às 17:30)');
    expect(montarContextoTemporal()).toContain('do primeiro ao último horário em que a conversa pode COMEÇAR');
  });
});

// 04/12/2026: a agenda devolvia 7h30, 8h e 13h (expediente de um vendedor) e o follow-up ofereceu "segunda às
// 7h30". A grade virou dado no banco (crm_agente_sdr_config.grade_reuniao), lido pela agenda e por este arquivo.
describe('grade da conversa com o monitor: uma fonte, no banco', () => {
  const daMigration = () => {
    const sql = readFileSync(new URL('../../migrations/20261204234500_sdr_api_grade_de_reuniao.sql', import.meta.url), 'utf8');
    const m = /add column if not exists grade_reuniao jsonb not null default\s+'([^']+)'::jsonb/.exec(sql);
    return JSON.parse(m![1]);
  };
  const banco = (grade: unknown, falha = false) => ({
    rpc: (nome: string) => Promise.resolve(nome !== 'fn_sdr_api_grade_de_reuniao' ? { data: [], error: null }
      : falha ? { data: null, error: { message: 'caiu' } } : { data: grade, error: null }),
  });

  it('a reserva do código é igual à grade gravada pela migration', async () => {
    limparCacheDiasSemAtendimento();
    const reserva = gradeDaSemana();
    await carregarDiasSemAtendimento(banco(daMigration()) as any);
    expect(gradeDaSemana()).toBe(reserva);
    limparCacheDiasSemAtendimento();
  });

  it('só vale horário da grade', () => {
    limparCacheDiasSemAtendimento();
    // segunda 07/12
    expect(horarioNaGrade('2026-12-07', '07:30')).toBe(false);
    expect(horarioNaGrade('2026-12-07', '09:00')).toBe(false);
    expect(horarioNaGrade('2026-12-07', '09:30')).toBe(false);
    expect(horarioNaGrade('2026-12-07', '10:00')).toBe(true);
    expect(horarioNaGrade('2026-12-07', '13:00')).toBe(false);
    expect(horarioNaGrade('2026-12-07', '20:00')).toBe(true);
    expect(horarioNaGrade('2026-12-07', '20:30')).toBe(false);
    // terça a sexta
    expect(horarioNaGrade('2026-12-08', '08:00')).toBe(false);
    expect(horarioNaGrade('2026-12-08', '09:00')).toBe(true);
    expect(horarioNaGrade('2026-12-09', '20:00')).toBe(true);
    expect(horarioNaGrade('2026-12-10', '18:30')).toBe(true);
    expect(horarioNaGrade('2026-12-10', '19:00')).toBe(false);
    expect(horarioNaGrade('2026-12-11', '13:00')).toBe(false);
    expect(horarioNaGrade('2026-12-11', '13:30')).toBe(true);
    expect(horarioNaGrade('2026-12-11', '18:00')).toBe(false);
    // sábado, domingo e entrada torta
    expect(horarioNaGrade('2026-12-05', '10:00')).toBe(false);
    expect(horarioNaGrade('2026-12-06', '10:00')).toBe(false);
    expect(horarioNaGrade('amanhã', '10:00')).toBe(false);
    expect(horarioNaGrade('2026-12-08', '')).toBe(false);
  });

  it('mudou no banco, muda no contexto e na conferência; formato torto ou leitura caída mantêm a anterior', async () => {
    limparCacheDiasSemAtendimento();
    await carregarDiasSemAtendimento(banco({ '2': [['08:00', '11:30']] }) as any);
    expect(gradeDaSemana()).toContain('• Terça-feira: 08:00-11:30 (a última conversa do dia começa às 11:30)');
    expect(gradeDaSemana()).toContain('• Segunda-feira: Não atendemos');
    expect(horarioNaGrade('2026-12-08', '08:00')).toBe(true);
    expect(horarioNaGrade('2026-12-08', '14:30')).toBe(false);

    for (const torto of [null, [], 'x', { '9': [['09:00', '10:00']] }, { '2': [['12:00', '09:00']] }, { '2': [['9h', '10h']] }, { '2': 'x' }, {}]) {
      expect(lerGradeDeReuniao(torto)).toBeNull();
    }
    limparCacheDiasSemAtendimento();
    await carregarDiasSemAtendimento(banco({ '2': 'x' }) as any);
    expect(gradeDaSemana()).toContain('• Terça-feira: 09:00-11:30 e 14:30-20:00');
    limparCacheDiasSemAtendimento();
    await carregarDiasSemAtendimento(banco(null, true) as any);
    expect(gradeDaSemana()).toContain('• Segunda-feira: 10:00-11:30 e 14:30-20:00');
    limparCacheDiasSemAtendimento();
  });
});
