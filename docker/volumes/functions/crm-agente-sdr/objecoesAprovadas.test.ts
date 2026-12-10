import { describe, expect, it } from 'vitest';
import { RESPOSTA_ROTINA_ESTUDO, RESPOSTA_SEM_DINHEIRO, RESPOSTA_VIU_VALOR, respostaAprovada } from './objecoesAprovadas';

// Frases reais dos leads (consulta_objecoes, 30 dias até 01/12/2026).
describe('respostas de objeção aprovadas em 01/12', () => {
  it('achou caro depois de ver o valor: valor integral × condição com o valor de 2026', () => {
    for (const m of ['boa noite, está fora do meu orçamento de momento.', 'pior que achei o preço alto', 'É meu amigo, o valor vai ficar muito salgado pra mim no momento',
      'me parece muito boa mesmo! mas esse valor integral esta fora do meu orçamento atual']) {
      expect(respostaAprovada(m, 'objecao_financeira', false)).toBe(RESPOSTA_VIU_VALOR);
    }
  });

  it('sem dinheiro agora (sem falar do valor): condição com o valor de 2026 sem citar o valor visto', () => {
    for (const m of ['Restrição financeira', 'entao eu estou desempregado agora parei de trabalhar com alimentos', 'Eu estou sem condições no momento']) {
      expect(respostaAprovada(m, 'objecao_financeira', true)).toBe(RESPOSTA_SEM_DINHEIRO);
    }
  });

  it('já faz outra pós / medo de não dar conta: rotina de estudo', () => {
    for (const m of ['Eu já estou fazendo uma pós fica muito puxado outra', 'Eu estou sem tempo livre para fazer pós neste momento',
      'nesse doutorado, vai ficar complicado tirar tempo', 'oi, conversei com meu marido e ele apoiou, mas tenho medo de não dar conta']) {
      expect(respostaAprovada(m, 'objecao_tempo', false)).toBe(RESPOSTA_ROTINA_ESTUDO);
    }
  });

  it('o resto segue a base como antes', () => {
    expect(respostaAprovada('não tenho tempo essa semana', 'objecao_tempo', false)).toBeNull();
    expect(respostaAprovada('tô na correria', 'objecao_tempo', false)).toBeNull();
    expect(respostaAprovada('esse valor teria algum desconto ?', 'pergunta_condicao', false)).toBeNull();
    expect(respostaAprovada('prefiro por aqui', 'objecao_canal', false)).toBeNull();
  });

  it('nenhuma resposta diz o valor da condição', () => {
    for (const r of [RESPOSTA_VIU_VALOR, RESPOSTA_SEM_DINHEIRO, RESPOSTA_ROTINA_ESTUDO]) expect(r.replace('valor de 2026', '')).not.toMatch(/R\$|\d{3,}/);
  });
});
