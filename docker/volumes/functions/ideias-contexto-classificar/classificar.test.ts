import { describe, expect, it } from 'vitest';
import { lerResposta, montarPedido, type Pendente } from './classificar';

const lote: Pendente[] = [
  { amostra_hash: 'h1', amostra: 'Oii {nome}, hoje você atende fazendas?', templates: ['prova_07'], envios: 10, contexto_regra: 'qualificacao' },
  { amostra_hash: 'h2', amostra: 'Bolsa liberada hoje', templates: null, envios: 5, contexto_regra: 'oferta' },
];

describe('classificação de contexto', () => {
  it('o pedido usa etiquetas, nunca o hash', () => {
    const p = montarPedido(lote);
    expect(p).toContain('M1 (template prova_07)');
    expect(p).toContain('M2 (template ?)');
    expect(p).not.toContain('h1');
  });

  it('casa pela etiqueta, descarta contexto fora da lista, repetido e etiqueta inexistente; tira travessão', () => {
    const r = lerResposta(lote, {
      itens: [
        { etiqueta: 'M1', contexto: 'qualificacao', gancho: 'Monitor pergunta — onde atua', chamada: 'pergunta_aberta', tem_oferta: false, quem_assina: 'monitor', resumo: 'x' },
        { etiqueta: 'M1', contexto: 'oferta', gancho: 'dup', chamada: 'link', tem_oferta: true, quem_assina: 'diretor', resumo: '' },
        { etiqueta: 'M2', contexto: 'inventado', gancho: '', chamada: 'x', tem_oferta: true, quem_assina: 'x', resumo: '' },
        { etiqueta: 'M9', contexto: 'oferta', gancho: '', chamada: 'link', tem_oferta: true, quem_assina: 'equipe', resumo: '' },
      ],
    });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ amostra_hash: 'h1', contexto: 'qualificacao', gancho: 'Monitor pergunta, onde atua', quem_assina: 'monitor' });
  });
});

describe('argumento da mensagem e motivo da reunião (tempo do lead, 27/12/2026)', () => {
  it('o argumento vem junto do contexto; fora da lista vira nulo', async () => {
    const { lerResposta: ler } = await import('./classificar');
    const base = { contexto: 'qualificacao', gancho: null, chamada: 'pergunta_aberta', tem_oferta: false, quem_assina: 'monitor', resumo: 'x' };
    const r = ler(lote, { itens: [{ etiqueta: 'M1', angulo: 'area_atuacao', ...base }, { etiqueta: 'M2', angulo: 'inventado', ...base }] });
    expect(r.find((x) => x.amostra_hash === 'h1')?.angulo).toBe('area_atuacao');
    expect(r.find((x) => x.amostra_hash === 'h2')?.angulo ?? null).toBeNull();
  });

  it('conversa sem fala do lead não vai para a IA; o pedido usa C1, C2 e nunca o id do agendamento', async () => {
    const { temFalaDoLead, montarPedidoGatilho } = await import('./classificar');
    expect(temFalaDoLead('PPG: Oi\nPPG: Tudo bem?')).toBe(false);
    expect(temFalaDoLead('PPG: Oi\nLead: Atendo gado de leite')).toBe(true);
    expect(temFalaDoLead(null)).toBe(false);
    const p = montarPedidoGatilho([
      { agendamento_id: 'ag-1', template_name: 't', disparo_dia: '2026-12-20', faixa: 'ate_7d', conversa: 'PPG: Oi\nLead: sim' },
      { agendamento_id: 'ag-2', template_name: 't', disparo_dia: '2026-12-20', faixa: 'mais_180', conversa: 'Lead: quanto custa?' },
    ]);
    expect(p).toContain('C1:');
    expect(p).toContain('C2:');
    expect(p).not.toContain('ag-1');
  });

  it('lê o motivo pela etiqueta, descarta motivo fora da lista e repetido, corta o resumo em 140', async () => {
    const { lerRespostaGatilho } = await import('./classificar');
    const lote2 = [
      { agendamento_id: 'ag-1', template_name: 't1', disparo_dia: '2026-12-20', faixa: 'ate_7d', conversa: 'Lead: a' },
      { agendamento_id: 'ag-2', template_name: 't2', disparo_dia: '2026-12-21', faixa: 'mais_180', conversa: 'Lead: b' },
    ];
    const r = lerRespostaGatilho(lote2, {
      itens: [
        { etiqueta: 'C1', gatilho: 'area_atuacao', resumo: 'x'.repeat(300) },
        { etiqueta: 'C1', gatilho: 'horario', resumo: 'repetido' },
        { etiqueta: 'C2', gatilho: 'vontade', resumo: 'fora da lista' },
        { etiqueta: 'C9', gatilho: 'dor', resumo: 'não existe' },
      ],
    });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ agendamento_id: 'ag-1', faixa: 'ate_7d', gatilho: 'area_atuacao', template_name: 't1' });
    expect(r[0].resumo?.length).toBeLessThanOrEqual(140);
  });
});
