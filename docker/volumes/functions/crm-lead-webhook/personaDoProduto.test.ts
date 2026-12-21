import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contextoDoProduto, PERSONAS_DE_PRODUTO_NO_LEAD } from './personaDoProduto.ts';

describe('persona do produto no lead do agente', () => {
  it('só grava a persona que a coluna contexto_campanha aceita', () => {
    const sql = readFileSync(new URL('../../migrations/20260916203000_sdr_persona_aula_minima.sql', import.meta.url), 'utf8');
    const aceitas = /contexto_campanha->>'persona'\) in \(([^)]+)\)/.exec(sql)![1].split(',').map((s) => s.trim().replace(/'/g, ''));
    for (const p of PERSONAS_DE_PRODUTO_NO_LEAD) expect(aceitas).toContain(p);
  });

  it.each(['qualificador', 'ebook', 'rh', 'aluno', 'aula', '', null, undefined])('persona %s do produto não vira contexto (o cadastro do lead não pode ser recusado)', (p) => {
    expect(contextoDoProduto(p as any, 'pos')).toBeNull();
  });

  it('pos e escola viram contexto', () => {
    const agora = new Date('2026-12-20T12:00:00Z');
    expect(contextoDoProduto('escola', 'escola', agora)).toEqual({ persona: 'escola', produto: 'escola', origem: 'webhook', disparado_em: '2026-12-20T12:00:00.000Z' });
    expect(contextoDoProduto('pos', 'pos', agora)).toMatchObject({ persona: 'pos' });
  });

  it('o webhook usa a função e lê o erro do cadastro na base do agente', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('contextoDoProduto(produto.ia_persona, produtoChave)');
    expect(fonte).not.toMatch(/produtoIaCtx = \{ persona: produto\.ia_persona/);
    expect(fonte).toContain('seed cliente_ppg_leads_sdr recusado');
  });
});
