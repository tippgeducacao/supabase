import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { carregarQuemIndicou, falaComQuemIndicou, nomeDeQuemIndicou, notaQuemIndicou } from './quemIndicou';
import { FALA_DEPOIS_DO_PORTFOLIO_INDICACAO } from './indicacaoPortfolio';

// Quem indicou chega à IA (11/12/2026). Caso real de 10/12: "Qual colega?" → "O nome do colega eu não tenho aqui,
// só sei que foi uma indicação", com o nome cadastrado na indicação.
describe('quem indicou o lead', () => {
  it('o nome sai com a caixa acertada, como está no cadastro', () => {
    expect(nomeDeQuemIndicou('SARA TEIXEIRA GOMES')).toBe('Sara Teixeira Gomes');
    expect(nomeDeQuemIndicou('  maria  das dores e silva ')).toBe('Maria das Dores e Silva');
    expect(nomeDeQuemIndicou('rálida')).toBe('Rálida');
    expect(nomeDeQuemIndicou(null)).toBe('');
  });

  it('lê pelo telefone do lead e devolve vazio quando não há indicação ou a leitura falha', async () => {
    const chamadas: unknown[] = [];
    const banco = (data: unknown, error: unknown = null) => ({ rpc: async (nome: string, args: Record<string, unknown>) => { chamadas.push([nome, args]); return { data, error }; } });
    expect(await carregarQuemIndicou(banco('SARA TEIXEIRA GOMES'), '55 (14) 99999-0000')).toBe('Sara Teixeira Gomes');
    expect(chamadas[0]).toEqual(['sdr_quem_indicou', { p_telefone: '5514999990000' }]);
    expect(await carregarQuemIndicou(banco(null), '5514999990000')).toBe('');
    expect(await carregarQuemIndicou(banco('X', { message: 'fora' }), '5514999990000')).toBe('');
    expect(await carregarQuemIndicou({ rpc: async () => { throw new Error('rede'); } }, '5514999990000')).toBe('');
    expect(await carregarQuemIndicou(banco('X'), '123')).toBe('');
  });

  it('o fato no contexto manda responder com o nome e não inventar o resto', () => {
    const nota = notaQuemIndicou('Sara Teixeira Gomes');
    expect(nota).toMatch(/passado por Sara Teixeira Gomes\./);
    expect(nota).toMatch(/responda com esse nome/);
    expect(nota).toMatch(/não invente/);
    expect(nota).toMatch(/não é desconfiança nem objeção/);
    expect(nota).toMatch(/por que ela indicou/);
  });

  it('a abertura da indicação troca "um colega seu" pelo nome; sem nome fica como era', () => {
    expect(falaComQuemIndicou(FALA_DEPOIS_DO_PORTFOLIO_INDICACAO, 'Sara Teixeira Gomes')).toMatch(/formados\. Sara Teixeira Gomes passou o seu contato pra gente,/);
    expect(falaComQuemIndicou(FALA_DEPOIS_DO_PORTFOLIO_INDICACAO, '')).toBe(FALA_DEPOIS_DO_PORTFOLIO_INDICACAO);
  });

  it('a função do banco é só do service_role e tira a indicação em que o indicador é o próprio indicado', () => {
    const sql = readFileSync(join(__dirname, '../../migrations/20261211140000_sdr_quem_indicou.sql'), 'utf8');
    expect(sql).toMatch(/revoke all on function public\.sdr_quem_indicou\(text\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.sdr_quem_indicou\(text\) to service_role;/);
    expect(sql).toMatch(/lower\(trim\(i\.nome_aluno\)\) <> lower\(trim\(coalesce\(i\.nome_indicado, ''\)\)\)/);
    expect(sql).toMatch(/order by i\.created_at desc/);
  });
});
