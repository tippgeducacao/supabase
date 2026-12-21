import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { contextoDepoisDaInscricao, contextoDoProduto, PERSONAS_DE_PRODUTO_NO_LEAD } from './personaDoProduto.ts';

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

describe('contexto de quem já tem cadastro: o mais recente vence (21/12/2026)', () => {
  const escola = contextoDoProduto('escola', 'escola', new Date('2026-12-21T12:00:00Z'));
  it('lead de pós (sem contexto) que se cadastra na Escola vira lead da Escola', () => {
    expect(contextoDepoisDaInscricao(null, escola, 'escola')).toEqual({ mudar: true, contexto: escola });
  });
  it('quem já é da Escola e se cadastra de novo não é regravado', () => {
    expect(contextoDepoisDaInscricao({ persona: 'escola', disparado_em: 'x' }, escola, 'escola').mudar).toBe(false);
  });
  it('lead da Escola que se inscreve numa pós volta ao atendimento padrão', () => {
    expect(contextoDepoisDaInscricao({ persona: 'escola' }, null, 'pos')).toEqual({ mudar: true, contexto: null });
  });
  it('contexto de aula (com a aula carregada) não é mexido por inscrição nenhuma', () => {
    const aula = { persona: 'aula', aula_id: 'a1' };
    expect(contextoDepoisDaInscricao(aula, escola, 'escola')).toEqual({ mudar: false, contexto: aula });
    expect(contextoDepoisDaInscricao(aula, null, 'pos')).toEqual({ mudar: false, contexto: aula });
  });
  it('inscrição em pós de quem não tem contexto, e produto sem persona, não mudam nada', () => {
    expect(contextoDepoisDaInscricao(null, null, 'pos').mudar).toBe(false);
    expect(contextoDepoisDaInscricao({ persona: 'escola' }, null, 'ebook').mudar).toBe(false);
    expect(contextoDepoisDaInscricao({ persona: 'escola' }, null, null).mudar).toBe(false);
  });
  it('o webhook decide por essa função', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('contextoDepoisDaInscricao(ls.contexto_campanha, produtoIaCtx, produtoDaInscricao)');
    expect(fonte).not.toContain('!ls.contexto_campanha) patch.contexto_campanha');
  });
});
