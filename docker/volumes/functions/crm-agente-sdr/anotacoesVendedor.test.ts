import { describe, expect, it } from 'vitest';
import { notaDasAnotacoes, reuniaoComAnotacao, semValores } from './anotacoesVendedor';
import type { ReuniaoDoLead } from './reunioesDoLead';

const AGORA = new Date('2026-12-01T15:00:00Z');
const r = (id: string, resultado: string | null, data: string): ReuniaoDoLead => ({
  id, status: 'realizado', resultado_reuniao: resultado, data_agendamento: data, monitor: 'Amanda', origem: 'API SDR', mudou_em: null, mudou_por: null,
});

describe('anotações do vendedor para a IA', () => {
  it('escolhe a reunião mais recente em que o lead compareceu sem comprar, nos últimos 60 dias', () => {
    const lista = [
      r('velha', 'compareceu_nao_comprou', '2026-09-01T15:00:00Z'),
      r('falta', 'nao_compareceu', '2026-11-29T15:00:00Z'),
      r('boa', 'compareceu_nao_comprou', '2026-11-20T15:00:00Z'),
      r('anterior', 'compareceu_nao_comprou', '2026-11-10T15:00:00Z'),
    ];
    expect(reuniaoComAnotacao(lista, AGORA)?.id).toBe('boa');
    expect(reuniaoComAnotacao([r('velha', 'compareceu_nao_comprou', '2026-09-01T15:00:00Z')], AGORA)).toBeNull();
    expect(reuniaoComAnotacao([r('comprou', 'comprou', '2026-11-20T15:00:00Z')], AGORA)).toBeNull();
    expect(reuniaoComAnotacao(null, AGORA)).toBeNull();
  });

  it('tira valores: preço e condição são do vendedor', () => {
    expect(semValores('ofereci R$ 1.290,00 em 12x de 107,50, achou caro')).toBe('ofereci [valor] em 12x de [valor], achou caro');
    expect(semValores('vai conversar com o marido\n\nsem pressa')).toBe('vai conversar com o marido sem pressa');
  });

  it('monta a nota com resumo, objeções, data e vendedor; vazia sem anotação', () => {
    const n = notaDasAnotacoes({ data_agendamento: '2026-11-20T15:00:00Z', resumo_reuniao: 'gostou da grade, vai falar com o marido', objecoes_apresentadas: 'preço e tempo' }, 'Amanda');
    expect(n).toContain('ANOTAÇÕES DO VENDEDOR NA REUNIÃO DE 20/11 COM Amanda');
    expect(n).toContain('- Resumo: gostou da grade, vai falar com o marido');
    expect(n).toContain('- Objeções: preço e tempo');
    expect(n).toContain('não fale de valor nem de condição');
    expect(notaDasAnotacoes({ data_agendamento: null, resumo_reuniao: ' ', objecoes_apresentadas: null }, null)).toBe('');
    expect(notaDasAnotacoes(null, 'Amanda')).toBe('');
  });
});
