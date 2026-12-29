import { describe, expect, it } from 'vitest';
import { avisosDeAbordagem, dadosDaFicha, faltaPerguntar, oQueQuer, oQueTrava, quemE, type FichaDoLead } from './fichaDoLead';

const AGORA = new Date('2026-12-29T15:00:00Z');
const fato = (f: FichaDoLead, campo: string) =>
  [...quemE(dadosDaFicha(f), AGORA), ...oQueQuer(dadosDaFicha(f), AGORA), ...oQueTrava(dadosDaFicha(f), AGORA)].find((l) => l.campo === campo);
const avisos = (f: FichaDoLead) => avisosDeAbordagem(dadosDaFicha(f), AGORA).map((a) => a.aviso);
const ditas = (...objecoes: string[]): FichaDoLead => ({ extraido: { fala_em: '2026-12-22T12:00:00Z', objecoes: objecoes.map((objecao) => ({ objecao, trecho: objecao })) } });

describe('quem vale quando duas fontes falam do mesmo assunto', () => {
  const conversa = { fala_em: '2026-12-22T12:00:00Z', campos: { graduacao: { valor: 'Zootecnia', trecho: 'sou zootecnista' } } };
  const instagram = { situacao: 'estudante', area: 'medicina veterinária', data_formacao: '2027-07-31', em: '2026-12-01T12:00:00Z' };

  it('graduação: IA, conversa, Instagram, formulário', () => {
    const f: FichaDoLead = { coleta: { graduacao: 'Agronomia' }, extraido: conversa, instagram, profissao_formulario: 'Biólogo' };
    expect(fato(f, 'Graduação')?.valor).toBe('Agronomia');
    expect(fato({ ...f, coleta: undefined }, 'Graduação')).toMatchObject({ valor: 'Zootecnia', daConversa: true, fonte: 'escreveu no WhatsApp até 22/12' });
    expect(fato({ instagram, profissao_formulario: 'Biólogo' }, 'Graduação')).toMatchObject({ valor: 'Medicina veterinária', fonte: 'contou no Instagram · 01/12' });
    expect(fato({ profissao_formulario: 'Biólogo' }, 'Graduação')).toMatchObject({ valor: 'Biólogo', fonte: 'formulário' });
  });

  it('estudante do Instagram continua estudante, com o mês em que conclui', () => {
    expect(fato({ instagram, profissao_formulario: 'Estudante da área' }, 'Concluiu')?.valor).toBe('Ainda cursando · conclui em 07/2027');
  });

  it('entre duas falas que se contradizem vale a mais nova', () => {
    const f = (fala_em: string): FichaDoLead => ({
      coleta: { graduacao: 'Agronomia', graduacao_concluida: 'cursando', atualizado_em: '2026-10-01T12:00:00Z' },
      extraido: { fala_em, campos: { situacao_graduacao: { valor: 'concluida', trecho: 'me formei' } } },
    });
    expect(fato(f('2026-12-20T12:00:00Z'), 'Concluiu')).toMatchObject({ valor: 'Sim', daConversa: true });
    expect(fato(f('2026-10-01T13:00:00Z'), 'Concluiu')).toMatchObject({ valor: 'Ainda cursando', fonte: 'contou à IA · 01/10' });
  });

  it('trabalho: a última reunião ganha, mas a de meses atrás perde para a conversa de agora', () => {
    const f = (data: string): FichaDoLead => ({
      reunioes: [{ data, local_trabalho: 'frigorífico' }],
      extraido: { fala_em: '2026-12-22T12:00:00Z', campos: { onde_trabalha: { valor: 'aposentado', trecho: 'me aposentei' } } },
    });
    expect(fato(f('2026-12-20T12:00:00Z'), 'Onde trabalha')).toMatchObject({ valor: 'frigorífico', fonte: 'reunião de 20/12' });
    expect(fato(f('2026-03-10T12:00:00Z'), 'Onde trabalha')).toMatchObject({ valor: 'aposentado', daConversa: true });
  });

  it('pós de interesse: a mais nova entre proposta e reunião; sem nada recente, a memória da IA', () => {
    const f: FichaDoLead = {
      cadastro: { curso_interesse: 'Clínica de Bovinos', curso_ia: 'MBA LIDERANÇA NO AGRO' },
      proposta: { emitida_em: '2026-12-23T12:00:00Z', pos: 'Marketing no Agro' },
      reunioes: [{ data: '2026-12-22T12:00:00Z', pos: 'PÓS | NUTRIÇÃO DE BOVINOS' }],
    };
    expect(fato(f, 'Pós de interesse')).toMatchObject({ valor: 'Marketing no Agro', fonte: 'proposta de 23/12' });
    expect(fato({ ...f, reunioes: [{ data: '2026-12-30T12:00:00Z', pos: 'PÓS | SANIDADE AVÍCOLA' }] }, 'Pós de interesse')?.valor).toBe('Sanidade Avícola');
    expect(fato({ ...f, proposta: undefined, reunioes: [{ data: '2026-05-01T12:00:00Z', pos: 'PÓS | FELINOS' }] }, 'Pós de interesse')?.valor).toBe('MBA Liderança no Agro');
  });

  it('o que travou: motivo da última reunião; horário de reunião não é objeção à pós', () => {
    const f: FichaDoLead = {
      ...ditas('não consegue no horário de hoje', 'prefere áudio em vez de call', 'preço alto', 'horário das aulas'),
      reunioes: [{ data: '2026-12-01T12:00:00Z', resultado: 'compareceu_nao_comprou', motivo: 'achou_caro' }],
    };
    expect(fato(f, 'Por que não comprou')).toMatchObject({ valor: 'Achou caro', fonte: 'reunião de 01/12' });
    expect(fato(f, 'Objeções na conversa')?.valor).toBe('preço alto · horário das aulas');
    expect(fato(f, 'Para marcar a conversa')?.valor).toBe('não consegue no horário de hoje · prefere áudio em vez de call');
  });
});

describe('quando ele disse', () => {
  it('a data é a da fala; sem ela, "até" a última; falas de dias diferentes dizem o intervalo', () => {
    const f = (a?: string, b?: string): FichaDoLead => ({ extraido: { em: '2026-12-10T12:00:00Z', fala_em: '2026-12-01T12:00:00Z', objecoes: [{ objecao: 'preço', em: a }, { objecao: 'tempo', em: b }] } });
    const fonte = (x: FichaDoLead) => fato(x, 'Objeções na conversa')?.fonte;
    expect(fonte(f())).toBe('escreveu no WhatsApp até 01/12');
    expect(fonte(f('2026-11-20T12:00:00Z', '2026-11-20T18:00:00Z'))).toBe('escreveu no WhatsApp em 20/11');
    expect(fonte(f('2026-11-20T12:00:00Z', '2026-09-02T12:00:00Z'))).toBe('escreveu no WhatsApp entre 02/09 e 20/11');
  });
});

describe('campo preenchido que não diz nada', () => {
  it('"med vet" não é onde trabalha; motivo "outros" não é motivo', () => {
    expect(fato({ reunioes: [{ data: '2026-05-25T12:00:00Z', local_trabalho: 'med vet' }] }, 'Onde trabalha')?.valor).toBeNull();
    expect(fato({ reunioes: [{ data: '2026-05-25T12:00:00Z', local_trabalho: 'clínica vet do bairro' }] }, 'Onde trabalha')?.valor).toBe('clínica vet do bairro');
    expect(fato({ reunioes: [{ data: '2026-12-28T12:00:00Z', resultado: 'compareceu_nao_comprou', motivo: 'outros' }] }, 'Por que não comprou')).toBeUndefined();
  });
});

describe('fala que muda a abordagem', () => {
  // Falas reais de dezembro/2026, sem quem disse.
  const pos = (trecho: string, qual = ''): FichaDoLead => ({ extraido: { campos: { possui_pos: { valor: 'sim', trecho }, ...(qual ? { qual_pos: { valor: qual, trecho } } : {}) } } });

  it('já está em outra pós: só quem está fazendo, não quem já terminou ou desistiu', () => {
    for (const t of ['Olha, eu já estou fazendo uma pós agora no momento.', 'eu ja estou matriculada em pos para 2027', 'No nomento já estou cursando uma pós graduação', 'Já contratei uma pós, obrigada', 'atualmente já faço duas pós na minha área']) {
      expect(avisos(pos(t)), t).toEqual(['Já está em outra pós']);
    }
    for (const t of ['Já tenho pós', 'Acabei de finalizar uma.', 'Já fiz a Pos', 'Últimos dois anos terminei 2 pos graduação.', 'Tinha iniciado uma pós em cannabis mas tive que desistir do curso']) {
      expect(avisos(pos(t)), t).toEqual([]);
    }
    expect(avisos(ditas('já está cursando outra pós'))).toEqual(['Já está em outra pós']);
  });

  it('quer esperar: objeção de momento ou o "quando" que ele deu; falta de dinheiro não é esperar', () => {
    for (const o of ['adiar para o ano que vem', 'não é o momento', 'prefere a próxima turma', 'sem interesse no momento', 'não quer fazer agora', 'quer deixar para depois', 'quer deixar para mais para frente']) {
      expect(avisos(ditas(o)), o).toEqual(['Quer esperar para começar']);
    }
    for (const o of ['sem condições financeiras no momento', 'preço alto', 'falta de tempo', 'não consegue conversar hoje']) expect(avisos(ditas(o)), o).toEqual([]);
    const quando = (valor: string): FichaDoLead => ({ extraido: { campos: { quando_comecar: { valor, trecho: valor } } } });
    expect(avisos(quando('depois da formatura'))).toEqual(['Quer esperar para começar']);
    expect(avisos(quando('agora'))).toEqual([]);
  });

  it('decide com alguém: na conversa, no motivo ou na objeção que o vendedor anotou', () => {
    const reuniao = (extra: object): FichaDoLead => ({ reunioes: [{ data: '2026-12-28T12:00:00Z', resultado: 'compareceu_nao_comprou', ...extra }] });
    expect(avisos(ditas('precisa conversar com o marido'))).toEqual(['Precisa falar com alguém antes']);
    expect(avisos(reuniao({ motivo: 'decisor' }))).toEqual(['Precisa falar com alguém antes']);
    expect(avisos(reuniao({ motivo: 'outros', objecoes: 'preço, a mae não deixou' }))).toEqual(['Precisa falar com alguém antes']);
    expect(avisos(reuniao({ motivo: 'achou_caro', objecoes: 'preço' }))).toEqual([]);
  });

  // Caso real de 28/12/2026: "me chama na próxima turma" era de 10/08, e ele tinha acabado de voltar pedindo o preço.
  it('fala com mais de 60 dias de quem voltou a conversar não vira aviso; continua na ficha, com a data em que foi dita', () => {
    const f = (em: string): FichaDoLead => ({ extraido: { fala_em: '2026-12-28T12:00:00Z', objecoes: [{ objecao: 'quer ser chamado na próxima turma', trecho: 'me chama na próxima turma', em }] } });
    expect(avisos(f('2026-08-10T20:44:04Z'))).toEqual([]);
    expect(fato(f('2026-08-10T20:44:04Z'), 'Objeções na conversa')?.fonte).toBe('escreveu no WhatsApp em 10/08');
    expect(avisosDeAbordagem(dadosDaFicha(f('2026-12-22T12:00:00Z')), AGORA)).toEqual([{ aviso: 'Quer esperar para começar', prova: 'me chama na próxima turma', fonte: 'escreveu no WhatsApp em 22/12' }]);
  });

  it('quem já comprou não tem aviso', () => {
    expect(avisos({ ...ditas('não é o momento'), reunioes: [{ data: '2026-12-28T12:00:00Z', resultado: 'comprou' }] })).toEqual([]);
  });
});

describe('falta perguntar', () => {
  it('quem decide some da lista quando a objeção já diz quem é, e fica quando o vendedor só marcou o motivo', () => {
    const f = (extra: object): FichaDoLead => ({
      coleta: { graduacao: 'Agronomia', graduacao_concluida: 'sim', area_atuacao: 'granja', possui_pos: 'nao' }, objetivo: 'crescer',
      reunioes: [{ data: '2026-12-28T12:00:00Z', resultado: 'compareceu_nao_comprou', ...extra }],
    });
    expect(faltaPerguntar(dadosDaFicha(f({ motivo: 'outros', objecoes: 'a mae não deixou' })), AGORA)).not.toContain('Quem decide junto');
    expect(faltaPerguntar(dadosDaFicha(f({ motivo: 'decisor' })), AGORA)).toContain('Quem decide junto');
  });

  it('some o que já foi respondido em qualquer fonte e mostra no máximo 3, na ordem que ajuda a vender', () => {
    expect(faltaPerguntar(dadosDaFicha({}), AGORA)).toEqual(['Qual é a graduação', 'Se já concluiu a graduação', 'Por que quer fazer a pós']);
    expect(faltaPerguntar(dadosDaFicha({
      coleta: { graduacao: 'Agronomia', graduacao_concluida: 'sim', area_atuacao: 'granja', possui_pos: 'nao' }, objetivo: 'crescer',
    }), AGORA)).toEqual(['Quem decide junto', 'Quando quer começar', 'Que parcela cabe']);
  });
});
