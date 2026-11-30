import { describe, expect, it } from 'vitest';
import { LUNA_AGENTE_QUALIFICADOR, LUNA_AGENTE_VALIDACAO } from './prompts-luna';
import { renderPrompt } from './contexto';
import { comGanchoDoLote, cursoDaConversa } from './ganchoLote';
import { MARCADOR_CURSO, MARCADOR_NOME, notaDosMarcadores, trocarMarcadores, varsComMarcadores } from './prefixoFixo';

function instrucoes(base: string, nome: string, curso: string, fixo: boolean) {
  const vars = { nome, curso_interesse_original: curso, curso_com_artigo: cursoDaConversa(curso), pergunta_formacao: '' };
  const v = fixo ? varsComMarcadores(vars) : vars;
  return comGanchoDoLote(renderPrompt(base, v), { nome: v.nome, curso: fixo ? MARCADOR_CURSO : curso }).prompt;
}

describe('instruções iguais para todos os leads (cache)', () => {
  it('sem a chave, dois leads diferem logo no começo (a causa do cache baixo)', () => {
    const a = instrucoes(LUNA_AGENTE_VALIDACAO, 'Maria', 'Clínica Médica de Pequenos Animais', false);
    const b = instrucoes(LUNA_AGENTE_VALIDACAO, 'João', 'Bovinocultura de Leite', false);
    expect(a).not.toBe(b);
  });

  it('com a chave, as instruções de dois leads são idênticas (abertura e fechamento)', () => {
    for (const base of [LUNA_AGENTE_VALIDACAO, LUNA_AGENTE_QUALIFICADOR]) {
      const a = instrucoes(base, 'Maria', 'Clínica Médica de Pequenos Animais', true);
      const b = instrucoes(base, 'João', 'Bovinocultura de Leite', true);
      expect(a).toBe(b);
      expect(a).toContain(MARCADOR_NOME);
      expect(a).not.toContain('Maria');
    }
  });

  it('a nota do fim diz o valor de cada marcador', () => {
    const n = notaDosMarcadores({ nome: 'Maria', curso_com_artigo: 'da pós em Clínica' });
    expect(n).toContain(`${MARCADOR_NOME} = Maria`);
    expect(n).toContain(`${MARCADOR_CURSO} = da pós em Clínica`);
    expect(notaDosMarcadores({ nome: '', curso_com_artigo: '' })).toContain('sem nome');
  });

  it('marcador que escapar na fala vira o valor antes do envio', () => {
    const v = { nome: 'Maria', curso_com_artigo: 'da pós em Clínica' };
    expect(trocarMarcadores(`${MARCADOR_NOME}, vamos marcar? é o lote ${MARCADOR_CURSO}.`, v))
      .toBe('Maria, vamos marcar? é o lote da pós em Clínica.');
    expect(trocarMarcadores(`${MARCADOR_NOME}, vamos marcar?`, { nome: '', curso_com_artigo: '' })).toBe('vamos marcar?');
    expect(trocarMarcadores('texto normal', v)).toBe('texto normal');
    expect(trocarMarcadores(`${MARCADOR_NOME}`, null)).toBe(MARCADOR_NOME);
  });
});
