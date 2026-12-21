import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ehLeadDaEscola, notaDoCadastroNaEscola } from './cadastroNaEscola';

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
