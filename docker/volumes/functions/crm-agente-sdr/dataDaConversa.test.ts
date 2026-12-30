import { describe, expect, it } from 'vitest';
import { avaliarConclusao, decidirPrazoEstudante, lerConclusao } from './elegibilidadeFormatura.ts';
import { prazoDoEstudante } from './estudanteForaDoPrazo.ts';
import { fichaDaMemoria, prepararAvaliacao } from './avaliacaoPelaFicha.ts';
import { aplicarColetaNaJornada } from './fichaAtendimento.ts';

// 30/12/2026, final 9256: "vou concluir ano que vem" → "em que mês de 2027?" → "no fim do ano". A IA mandou 12/2027, o
// código releu só a última frase como 12/2026, aprovou e a reunião foi marcada. A data da conversa inteira é a que vale.

const HOJE = new Date('2026-12-30T12:01:29Z'); // limite: 31/03/2027
const mes = (l: unknown) => { const d = (l as { data?: Date }).data; return d ? `${d.getUTCMonth() + 1}/${d.getUTCFullYear()}` : null; };

describe('a data que a IA entendeu na conversa vale sobre a última frase', () => {
  it.each([
    ['no fim do ano', '12/2027', 'fora_do_prazo'],                                                        // 9256
    ['Esse semestre termino meu TCC Início de fevereiro pra término em junho', '06/2027', 'fora_do_prazo'], // 0008
    ['Outubro', '10/2027', 'fora_do_prazo'],                                                              // Paulo Renato, 21/09
    ['Dezembro mas colo grau só em fevereiro de 2028', '12/2027', 'fora_do_prazo'],                        // 2383
    ['Termino em dezembro, mas a colação é só em abril', '04/2027', 'apto'],
    ['em 2027, logo no começo', '01/2027', 'apto'],
    ['no fim do ano', '12/2026', 'apto'],
    ['no fim do ano', null, 'apto'],
  ])('%s + %s ⇒ %s', (frase, data, esperado) => {
    expect(avaliarConclusao(frase, data, HOJE).veredito).toBe(esperado);
  });

  it('a decisão reprova o caso real', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao: '12/2027', conclusao_graduacao_bruta: 'no fim do ano' }, HOJE).acao).toBe('reprova');
  });

  it('posição no curso, colação de grau e data que já passou continuam pela frase', () => {
    expect(avaliarConclusao('2 semestre', '12/2026', HOJE).veredito).toBe('indeterminado');
    expect((avaliarConclusao('Colo grau em abril de 2027', '04/2027', HOJE).leitura as { soColacao?: boolean }).soColacao).toBe(true);
    expect(avaliarConclusao('já terminei as aulas, só falta colar grau', '05/2027', HOJE).veredito).toBe('apto');
    expect(mes(avaliarConclusao('em março', '03/2026', HOJE).leitura)).toBe('3/2027');
  });
});

describe('a ficha guarda a data entendida, não só a frase', () => {
  const coletar = (j: object, i: Record<string, unknown>) => aplicarColetaNaJornada(j as never, i, HOJE);
  const j = coletar({}, { formacao: 'Medicina Veterinária', graduacao_concluida: 'cursando', tempo_formacao: 'no fim do ano', conclusao_prevista: '12/2027' });

  it('o follow-up lê o prazo por ela', () => {
    expect(prazoDoEstudante(j.coleta, HOJE)).toEqual({ prazo: 'longe', meses: 12 });
  });

  it('a verificação seguinte recebe a data mesmo que a IA não a repita', () => {
    const r = prepararAvaliacao(fichaDaMemoria({ cadastro: 'Médico Veterinário (a)', jornada: j }), null, 'PÓS | SAÚDE ÚNICA E ZOONOSES');
    expect(r.input).toMatchObject({ contexto_qualificacao: 'estudante', conclusao_graduacao: '12/2027', conclusao_graduacao_bruta: 'no fim do ano' });
  });

  it('outra resposta sobre a formatura apaga a data antiga; repetir a mesma, não', () => {
    expect(coletar(j, { tempo_formacao: 'fevereiro de 2027' }).coleta?.conclusao_prevista).toBeUndefined();
    expect(coletar(j, { tempo_formacao: 'no fim do ano' }).coleta?.conclusao_prevista).toBe('12/2027');
    expect(coletar({}, { conclusao_prevista: 'fim do ano' }).coleta?.conclusao_prevista).toBeUndefined();
  });
});

describe('ano em dois dígitos e "do ano que vem" não se perdem (falas reais de dezembro)', () => {
  it.each([
    ['Dezembro de 27', '12/2027'], ['Eu termino em dezembro de 28', '12/2028'], ['Fevereiro/28', '2/2028'], ['Agosto/27', '8/2027'], ['12/27', '12/2027'],
    ['Me formo em dezembro do ano que vem. Em fevereiro iniciarei o 9º período', '12/2027'], ['Junho do próximo ano', '6/2027'],
    ['dezembro', '12/2026'], ['28 de dezembro', '12/2026'],
  ])('%s ⇒ %s', (frase, esperado) => { expect(mes(lerConclusao(frase, HOJE))).toBe(esperado); });

  it('dia do mês não vira ano', () => {
    expect(lerConclusao('colo grau em 29/01/27', HOJE).tipo).toBe('ilegivel');
    expect(lerConclusao('28/2', HOJE).tipo).toBe('ilegivel');
  });
});
