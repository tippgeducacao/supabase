import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chaveDaObjecao, instrucaoDaObjecao, respostaDaObjecao, type LinhaDaObjecao } from './objecoesPorTipo';

// Sexta 04/12/2026, 14:00 em Brasília.
const AGORA = Date.parse('2026-12-04T17:00:00Z');
const CANAL: LinhaDaObjecao = {
  chave: 'objecao_canal',
  argumento: '{{nome}}, a condição promocional eu não consigo te mandar pelo whatsapp.',
  sobre_a_reuniao: 'ela é somente com o monitor no meet, são 10 minutos.',
  cta: 'quer acessar essa condição ou não?',
};
const consulta = (horarios: string[]) => ({ role: 'user', content: [{ type: 'tool_result', content: JSON.stringify({
  slots_raw: horarios.map((horario) => ({ data: '2026-12-04', horario, vendedor_id: 'v1' })) }) }] });
const situacao = (extra: Partial<Parameters<typeof respostaDaObjecao>[1]> = {}) =>
  ({ conviteFeito: false, reuniaoMarcada: false, historico: [] as any, agora: AGORA, ...extra });

describe('resposta da objeção: argumento, explicação só antes do convite e um CTA no fim', () => {
  it('antes do convite leva a explicação da reunião e fecha com o CTA da linha', () => {
    const r = respostaDaObjecao(CANAL, situacao());
    expect(r.texto).toBe('{{nome}}, a condição promocional eu não consigo te mandar pelo whatsapp. '
      + 'ela é somente com o monitor no meet, são 10 minutos. quer acessar essa condição ou não?');
    expect(r).toMatchObject({ origem_cta: 'da_objecao', explicou_reuniao: true });
  });

  it('com o convite já feito não repete a explicação da reunião', () => {
    const r = respostaDaObjecao(CANAL, situacao({ conviteFeito: true }));
    expect(r.texto).toBe('{{nome}}, a condição promocional eu não consigo te mandar pelo whatsapp. quer acessar essa condição ou não?');
    expect(r.explicou_reuniao).toBe(false);
  });

  it('com horário oferecido que ainda vale, o CTA é o horário, e é o único', () => {
    const r = respostaDaObjecao(CANAL, situacao({ conviteFeito: true, historico: [consulta(['18:30'])] as any }));
    expect(r.texto.endsWith('quer garantir o horário das 18h30 de hoje com o monitor?')).toBe(true);
    expect(r.texto).not.toContain('quer acessar essa condição');
    expect(r.origem_cta).toBe('horario_oferecido');
    expect(r.texto.match(/\?/g)).toHaveLength(1);
  });

  it('horário oferecido que já passou não vira CTA', () => {
    const r = respostaDaObjecao(CANAL, situacao({ conviteFeito: true, historico: [consulta(['09:00'])] as any }));
    expect(r.origem_cta).toBe('da_objecao');
  });

  it('com reunião marcada não convida de novo', () => {
    const r = respostaDaObjecao(CANAL, situacao({ reuniaoMarcada: true, historico: [consulta(['18:30'])] as any }));
    expect(r.texto).toBe('{{nome}}, a condição promocional eu não consigo te mandar pelo whatsapp.');
    expect(r.origem_cta).toBe('sem_cta_reuniao_marcada');
    expect(instrucaoDaObjecao(r.origem_cta)).toContain('não ofereça horário');
  });

  it('a instrução manda terminar na pergunta do texto, sem uma segunda', () => {
    expect(instrucaoDaObjecao('da_objecao')).toContain('sem fazer uma segunda pergunta');
    expect(instrucaoDaObjecao('horario_oferecido')).toContain('não chame consulta_disponibilidade');
  });
});

describe('chave da linha', () => {
  const nada = { dorFinanceira: false, valorVisto: false, rotinaDeEstudo: false };
  it('dor de dinheiro escolhe entre "viu o valor" e "sem dinheiro"', () => {
    expect(chaveDaObjecao('pergunta_condicao', { ...nada, dorFinanceira: true, valorVisto: true })).toBe('objecao_financeira_valor_visto');
    expect(chaveDaObjecao('objecao_financeira', nada)).toBe('objecao_financeira_sem_dinheiro');
  });
  it('"já faço outra pós" em tempo, adiamento ou dúvida vai para a rotina de estudo', () => {
    expect(chaveDaObjecao('objecao_tempo', { ...nada, rotinaDeEstudo: true })).toBe('objecao_rotina_estudo');
    expect(chaveDaObjecao('objecao_canal', { ...nada, rotinaDeEstudo: true })).toBe('objecao_canal');
  });
  it('os demais tipos são a própria chave', () => {
    expect(chaveDaObjecao('objecao_terceiro', nada)).toBe('objecao_terceiro');
  });
});

// Trava do conteúdo: toda linha gravada tem CTA de uma pergunta só, sem dia fixo ("amanhã" numa sexta é sábado,
// e não há reunião no sábado), e a explicação da reunião não fica dentro do CTA.
describe('linhas gravadas em sdr_objecoes', () => {
  const sql = readFileSync(new URL('../../migrations/20261204100000_sdr_objecoes_por_tipo.sql', import.meta.url), 'utf8');
  const linhas = [...sql.matchAll(/\('([a-z_]+)',\s*'((?:[^']|'')*)',\s*(null|'(?:[^']|'')*'),\s*'((?:[^']|'')*)',\s*'/g)]
    .map((m) => ({ chave: m[1], argumento: m[2], sobre: m[3], cta: m[4] }));

  it('tem as onze objeções', () => {
    expect(linhas.map((l) => l.chave).sort()).toEqual(['objecao_adiamento', 'objecao_canal', 'objecao_desconfianca', 'objecao_duvida',
      'objecao_financeira_sem_dinheiro', 'objecao_financeira_valor_visto', 'objecao_rotina_estudo', 'objecao_tempo', 'objecao_terceiro',
      'pergunta_condicao', 'pergunta_instituicao']);
  });

  it.each(linhas)('$chave: CTA é uma pergunta só, sem dia fixo de reunião; o argumento não pergunta', (l) => {
    expect(l.cta.trim().endsWith('?')).toBe(true);
    expect(l.cta.match(/\?/g)).toHaveLength(1);
    // "caberia melhor pra vc hoje" (parcela) não é dia de reunião: a trava é para o dia oferecido no CTA.
    expect(l.cta).not.toMatch(/amanh[ãa]|consegue hoje|hoje ainda|ainda hoje/i);
    expect(l.argumento).not.toContain('?');
    expect(l.sobre).not.toContain('?');
  });
});
