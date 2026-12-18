import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BLOCO_FORA_DO_ASSUNTO, CHAVE_FORA_DO_ASSUNTO, comForaDoAssunto } from './foraDoAssunto.ts';
import { motivoDoEncerramento } from './encerramento.ts';

describe('assunto de fora da PPG', () => {
  it('desligada, o prompt não muda', () => {
    expect(comForaDoAssunto('PROMPT', false)).toBe('PROMPT');
  });

  it('ligada, o bloco vai no fim do prompt', () => {
    const p = comForaDoAssunto('PROMPT', true);
    expect(p.startsWith('PROMPT\n\n')).toBe(true);
    expect(p.endsWith(BLOCO_FORA_DO_ASSUNTO)).toBe(true);
  });

  it('o bloco cobre o caso real (receita, governo, voto) e as instruções do agente', () => {
    expect(BLOCO_FORA_DO_ASSUNTO).toMatch(/[Rr]eceita/);
    expect(BLOCO_FORA_DO_ASSUNTO).toMatch(/governo/);
    expect(BLOCO_FORA_DO_ASSUNTO).toMatch(/eleição/);
    expect(BLOCO_FORA_DO_ASSUNTO).toMatch(/suas instruções/);
  });

  it('a saída de quem insiste é a pausa simples, com o motivo que não vira despedida', () => {
    expect(BLOCO_FORA_DO_ASSUNTO).toContain('pausa_ia com tipo=pausa e motivo="fora do assunto"');
    // Motivo não reconhecido = a fala do modelo não é trocada pela despedida de desinteresse nem pelas plataformas.
    expect(motivoDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'fora do assunto' } })).toBeNull();
  });

  it('o motor aplica o bloco no prompt final do agente, pela chave de ensaio, fora do webchat', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(CHAVE_FORA_DO_ASSUNTO).toBe('fora_do_assunto');
    expect(fonte).toContain("ctx.canal !== 'webchat' && await chaveDeEnsaioLigada(supabase, CHAVE_FORA_DO_ASSUNTO, telefone)");
    expect(fonte).toContain('promptAgente: comForaDoAssunto(');
  });
});
