import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cabeAberturaDaEscola, ehLeadDaEscola, FALA_DEPOIS_DO_PORTFOLIO_ESCOLA, NOTA_SEM_POS_ESCOLA, notaDoCadastroNaEscola, temPosDoCatalogo } from './cadastroNaEscola';
import { portfolioJaEnviado } from './indicacaoPortfolio';

describe('lead que se cadastrou na Escola de Especialização', () => {
  it('sem contexto, ou com outro contexto, não há nota', () => {
    for (const c of [null, undefined, {}, { persona: 'aula', aula_id: 'a1' }, { persona: 'pos' }, 'escola']) {
      expect(notaDoCadastroNaEscola(c)).toBe('');
      expect(ehLeadDaEscola(c)).toBe(false);
    }
  });
  it('com o contexto da Escola, a IA recebe o fato e a data do cadastro', () => {
    const nota = notaDoCadastroNaEscola({ persona: 'escola', produto: 'escola', origem: 'webhook', disparado_em: '2026-12-21T15:00:00.000Z' });
    expect(nota).toContain('CADASTRO NA ESCOLA DE ESPECIALIZAÇÃO');
    expect(nota).toContain('"cadastrou_na_escola_em":"21/12/2026"');
    expect(nota).toContain('aulas gratuitas dos cursos');
  });
  it('é o mesmo nome de persona que o webhook grava e que o banco aceita', () => {
    const webhook = readFileSync(new URL('../crm-lead-webhook/personaDoProduto.ts', import.meta.url), 'utf8');
    expect(webhook).toContain("'escola'");
    const sql = readFileSync(new URL('../../migrations/20260916203000_sdr_persona_aula_minima.sql', import.meta.url), 'utf8');
    expect(sql).toContain("'escola'");
  });
  it('a nota entra no contexto da rodada', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('notaDoCadastroNaEscola(lead?.contexto_campanha)');
  });
});

describe('abertura do lead da Escola: portfólio e a pergunta de qual pós (fluxo aprovado em 21/12/2026)', () => {
  const banco = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) });
  it('cadastro sem curso, ou com curso que o catálogo não reconhece, é lead sem pós', async () => {
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'exato' }), '')).toBe(false);
    expect(await temPosDoCatalogo(banco({ id: null }), 'Curso de Bovinocultura')).toBe(false);
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'fuzzy' }), 'Nutricao')).toBe(false);
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'curso_livre' }), 'Cattle Clinic')).toBe(false);
  });
  it('pós do catálogo no cadastro conta; falha na consulta não vira "sem pós"', async () => {
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'alias' }), 'Medicina Integrativa')).toBe(true);
    expect(await temPosDoCatalogo(banco(null, { message: 'fora' }), 'Medicina Integrativa')).toBe(true);
  });
  it('a abertura sai uma vez, e não sai para quem recusou ou tem reunião marcada', () => {
    const base = { leadDaEscola: true, agendado: false, recusou: false, portfolioJaEnviado: false };
    expect(cabeAberturaDaEscola(base)).toBe(true);
    expect(cabeAberturaDaEscola({ ...base, portfolioJaEnviado: true })).toBe(false);
    expect(cabeAberturaDaEscola({ ...base, recusou: true })).toBe(false);
    expect(cabeAberturaDaEscola({ ...base, agendado: true })).toBe(false);
    expect(cabeAberturaDaEscola({ ...base, leadDaEscola: false })).toBe(false);
  });
  it('a pergunta pede a pós e é reconhecida como "portfólio já enviado" (não repete)', () => {
    expect(FALA_DEPOIS_DO_PORTFOLIO_ESCOLA).toMatch(/qual delas mais chama a sua atenção\?$/);
    expect(portfolioJaEnviado([{ role: 'assistant', content: FALA_DEPOIS_DO_PORTFOLIO_ESCOLA }])).toBe(true);
  });
  it('a nota não diz que ele pediu a pós nem pergunta a formação antes do portfólio', () => {
    expect(NOTA_SEM_POS_ESCOLA).toContain('aulas gratuitas');
    expect(NOTA_SEM_POS_ESCOLA).toContain('sem perguntar a graduação antes');
  });
  it('o index liga o lead da Escola ao trilho do portfólio', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain("ctx.leadDaEscola ? NOTA_SEM_POS_ESCOLA");
    expect(fonte).toContain("'portfolio-escola'");
    expect(fonte).toContain('cabeAberturaDaEscola({');
  });
});
