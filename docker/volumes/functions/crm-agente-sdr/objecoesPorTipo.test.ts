import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { chaveDaObjecao, chaveDaOutraPos, ehAdiamentoPorSituacao, ehOutraPos, TIPOS_ADIAMENTO_POR_SITUACAO, instrucaoDaObjecao, respostaDaObjecao, TIPOS_OUTRA_POS, type LinhaDaObjecao } from './objecoesPorTipo';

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
    const r = respostaDaObjecao(CANAL, situacao({ conviteFeito: true, historico: [consulta(['17:00'])] as any }));
    expect(r.texto.endsWith('quer garantir o horário das 17h de hoje com o monitor?')).toBe(true);
    expect(r.texto).not.toContain('quer acessar essa condição');
    expect(r.origem_cta).toBe('horario_oferecido');
    expect(r.texto.match(/\?/g)).toHaveLength(1);
  });

  it('horário oferecido que já passou não vira CTA', () => {
    const r = respostaDaObjecao(CANAL, situacao({ conviteFeito: true, historico: [consulta(['09:00'])] as any }));
    expect(r.origem_cta).toBe('da_objecao');
  });

  it('com reunião marcada não convida de novo', () => {
    const r = respostaDaObjecao(CANAL, situacao({ reuniaoMarcada: true, historico: [consulta(['17:00'])] as any }));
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
  const nada = { dorFinanceira: false, falaDeValor: false, cronogramaEnviado: false, rotinaDeEstudo: false };
  it('dor de dinheiro escolhe entre "viu o valor" e "sem dinheiro"', () => {
    expect(chaveDaObjecao('pergunta_condicao', { ...nada, dorFinanceira: true, falaDeValor: true, cronogramaEnviado: true })).toBe('objecao_financeira_valor_visto');
    expect(chaveDaObjecao('objecao_financeira', nada)).toBe('objecao_financeira_sem_dinheiro');
    expect(chaveDaObjecao('objecao_financeira', { ...nada, cronogramaEnviado: true })).toBe('objecao_financeira_sem_dinheiro');
  });
  // 08/12/2026, teste real: "vê se está dentro do meu orçamento" depois da quebra do valor recebeu "esse valor
  // que vc viu é o integral", sem o lead ter recebido valor nenhum. Valor visto é o cronograma enviado.
  it('falou de valor ou orçamento sem ter recebido o cronograma: não é "valor visto"', () => {
    expect(chaveDaObjecao('objecao_financeira', { ...nada, falaDeValor: true })).toBe('objecao_financeira_valor_nao_visto');
    expect(chaveDaObjecao('pergunta_condicao', { ...nada, dorFinanceira: true, falaDeValor: true })).toBe('objecao_financeira_valor_nao_visto');
    expect(chaveDaObjecao('objecao_financeira', { ...nada, falaDeValor: true, cronogramaEnviado: true })).toBe('objecao_financeira_valor_visto');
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
  const sql = ['20261204100000_sdr_objecoes_por_tipo.sql', '20261208170000_sdr_objecao_valor_nao_visto.sql']
    .map((arquivo) => readFileSync(new URL(`../../migrations/${arquivo}`, import.meta.url), 'utf8')).join('\n');
  const linhas = [...sql.matchAll(/\('([a-z_]+)',\s*'((?:[^']|'')*)',\s*(null|'(?:[^']|'')*'),\s*'((?:[^']|'')*)',\s*'/g)]
    .map((m) => ({ chave: m[1], argumento: m[2], sobre: m[3], cta: m[4] }));

  it('tem as doze objeções', () => {
    expect(linhas.map((l) => l.chave).sort()).toEqual(['objecao_adiamento', 'objecao_canal', 'objecao_desconfianca', 'objecao_duvida',
      'objecao_financeira_sem_dinheiro', 'objecao_financeira_valor_nao_visto', 'objecao_financeira_valor_visto', 'objecao_rotina_estudo', 'objecao_tempo', 'objecao_terceiro',
      'pergunta_condicao', 'pergunta_instituicao']);
  });

  it('a linha de quem não recebeu o valor não diz que ele viu valor, nem cita o integral', () => {
    const l = linhas.find((x) => x.chave === 'objecao_financeira_valor_nao_visto')!;
    expect(l.argumento).toBe('{{nome}}, orçamento a gente resolve na conversa. o monitor vê com vc um parcelamento que caiba no seu bolso.');
    expect(`${l.argumento} ${l.sobre} ${l.cta}`).not.toMatch(/que vc viu|integral|cronograma/i);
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

// "Outra pós" (09/12/2026): tipo próprio, com a situação lida pela IA. O fecho da linha diz como ela termina.
describe('outra pós: a linha de cada situação e o fecho', () => {
  const DESPEDIDA: LinhaDaObjecao = { chave: 'outra_pos_fechou_em_outra', argumento: '{{nome}}, entendi, sem problema. sucesso na sua pós!',
    sobre_a_reuniao: null, cta: 'se mais pra frente quiser conhecer outra área, é só me chamar por aqui.', fecho: 'despedida' };
  const PERGUNTA: LinhaDaObjecao = { chave: 'outra_pos_ja_concluiu', argumento: '{{nome}}, que bom que vc já tem uma pós.',
    sobre_a_reuniao: null, cta: 'vc tá buscando se especializar em outra área agora?', fecho: 'pergunta' };

  it('cursando: rotina na 1ª vez, despedida depois; as outras duas são a própria chave', () => {
    expect(chaveDaOutraPos('outra_pos_cursando', 1)).toBe('objecao_rotina_estudo');
    expect(chaveDaOutraPos('outra_pos_cursando', 2)).toBe('outra_pos_fechou_em_outra');
    // Chave outra_pos_retorno desligada: "só depois de terminar" vale como cursando.
    expect(chaveDaOutraPos('outra_pos_depois_de_terminar', 1)).toBe('objecao_rotina_estudo');
    expect(chaveDaOutraPos('outra_pos_fechou_em_outra', 1)).toBe('outra_pos_fechou_em_outra');
    expect(chaveDaOutraPos('outra_pos_ja_concluiu', 3)).toBe('outra_pos_ja_concluiu');
    expect(ehOutraPos('objecao_duvida')).toBe(false);
  });

  it('despedida e pergunta não viram o horário oferecido, mesmo com um que ainda vale', () => {
    const historico = [consulta(['18:30'])] as any;
    const d = respostaDaObjecao(DESPEDIDA, situacao({ historico }));
    expect(d).toMatchObject({ origem_cta: 'despedida', explicou_reuniao: false });
    expect(d.texto).not.toMatch(/18h30|\?/);
    const p = respostaDaObjecao(PERGUNTA, situacao({ historico }));
    expect(p.origem_cta).toBe('pergunta_da_linha');
    expect(p.texto.endsWith('vc tá buscando se especializar em outra área agora?')).toBe(true);
    expect(instrucaoDaObjecao('despedida')).toMatch(/sem argumento, sem pergunta e sem oferecer horário/);
    expect(instrucaoDaObjecao('pergunta_da_linha')).toMatch(/sem oferecer horário/);
  });

  it('a migration grava as duas linhas com o fecho certo, e a IA recebe as três situações fora da dúvida', () => {
    const sql = readFileSync(new URL('../../migrations/20261209140000_sdr_objecao_outra_pos.sql', import.meta.url), 'utf8');
    expect(sql).toMatch(/'outra_pos_fechou_em_outra',[\s\S]*?'despedida'/);
    expect(sql).toMatch(/'outra_pos_ja_concluiu',[\s\S]*?'pergunta'/);
    const v2 = readFileSync(new URL('./tools-luna-v2.ts', import.meta.url), 'utf8');
    for (const t of TIPOS_OUTRA_POS) expect(v2).toContain(`'${t}'`);
    expect(v2).not.toMatch(/'objecao_duvida' \([^)]*outra pós/);
    const v1 = readFileSync(new URL('./tools-luna.ts', import.meta.url), 'utf8');
    for (const t of TIPOS_OUTRA_POS) expect(v1.split(`"${t}",`).length - 1).toBe(5);
  });
});

describe('adiamento pela situação: contrato com a IA e com a tabela', () => {
  it('as duas situações estão no enum das 5 cópias, na descrição da v2 e na migration', () => {
    const v1 = readFileSync(new URL('./tools-luna.ts', import.meta.url), 'utf8');
    const v2 = readFileSync(new URL('./tools-luna-v2.ts', import.meta.url), 'utf8');
    const sql = readFileSync(new URL('../../migrations/20261209150000_sdr_adiamento_por_situacao.sql', import.meta.url), 'utf8');
    for (const t of TIPOS_ADIAMENTO_POR_SITUACAO) {
      expect(v1.split(`"${t}",`).length - 1).toBe(5);
      expect(v2).toContain(`'${t}'`);
      expect(sql.split(`('${t}',`)[1] ?? '').toContain("'pergunta'");
    }
    // Nenhuma das duas linhas fala que a condição pode acabar nem cobra prazo.
    const novas = sql.slice(sql.indexOf('insert into'), sql.indexOf('on conflict'));
    expect(novas).not.toMatch(/condição|até quando/);
    expect(ehAdiamentoPorSituacao('objecao_adiamento')).toBe(false);
  });
});
