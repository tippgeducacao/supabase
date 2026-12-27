import { describe, expect, it } from 'vitest';
import { comparar, pct, porContexto, porMensagem, taxas, total, veredito, type LinhaIdeia } from './ideiasContexto';

const linha = (p: Partial<LinhaIdeia>): LinhaIdeia => ({
  template_name: 't', wa_account_id: 'a', numero_nome: 'BM 02', disparo_dia: '2026-12-21',
  leads: 0, respostas: 0, reunioes: 0, compareceram: 0, vendas: 0,
  envios: 10, amostra: 'Oi {nome}', amostra_hash: 'h', contexto: 'qualificacao', chamada: null,
  gancho: null, tem_oferta: null, quem_assina: null, resumo: null, fonte: 'regra', ...p,
});

describe('porContexto / porMensagem', () => {
  const linhas = [
    linha({ template_name: 'a', amostra_hash: 'h1', leads: '100', reunioes: '10', vendas: 2, fonte: 'ia' }),
    linha({ template_name: 'b', amostra_hash: 'h1', leads: 50, reunioes: 5, numero_nome: 'BM 03' }),
    linha({ template_name: 'c', amostra_hash: 'h2', contexto: 'oferta', leads: 3000, reunioes: 6 }),
    linha({ template_name: 'd', amostra_hash: null, amostra: null, contexto: null, leads: 40, reunioes: 0 }),
  ];

  it('soma por contexto (bigint como texto vira número) e ordena por reuniões', () => {
    const g = porContexto(linhas);
    expect(g.map((x) => x.contexto)).toEqual(['qualificacao', 'oferta', null]);
    expect(g[0]).toMatchObject({ leads: 150, reunioes: 15, vendas: 2, disparos: 2, pelaIa: 1, rotulo: 'Pergunta sobre a atuação' });
    expect(g[2].rotulo).toBe('Sem amostra ainda');
  });

  it('a mesma mensagem por dois templates e dois números vira uma linha só', () => {
    const m = porMensagem(linhas.slice(0, 2));
    expect(m).toHaveLength(1);
    expect(m[0].templates).toEqual(['a', 'b']);
    expect(m[0].numeros).toEqual(['BM 02', 'BM 03']);
  });

  it('disparo sem amostra fica agrupado pelo template', () => {
    expect(porMensagem([linhas[3]])[0].chave).toBe('tpl:d');
  });
});

describe('taxas e veredito', () => {
  it('reuniões por 1.000 leads e % com 2 casas', () => {
    const t = taxas({ disparos: 1, leads: 890, respostas: 300, reunioes: 123, compareceram: 60, vendas: 13 });
    expect(pct(t.reuniao)).toBe('13,82%');
    expect(t.reuniaoPorMil).toBeCloseTo(138.2, 1);
    expect(taxas({ disparos: 0, leads: 0, respostas: 0, reunioes: 0, compareceram: 0, vendas: 0 }).resposta).toBeNull();
  });

  it('deu certo, abaixo da média, sem reunião e pouco dado', () => {
    const media = 10; // por 1.000
    const s = (leads: number, reunioes: number) => ({ disparos: 1, leads, respostas: 0, reunioes, compareceram: 0, vendas: 0 });
    expect(veredito(s(1000, 20), media)).toBe('deu_certo');
    expect(veredito(s(1000, 4), media)).toBe('nao_deu');
    expect(veredito(s(1000, 0), media)).toBe('sem_resultado');
    expect(veredito(s(1000, 10), media)).toBe('pouco_dado');
    expect(veredito(s(40, 0), media)).toBe('pouco_dado');
    expect(veredito(s(40, 3), media)).toBe('deu_certo');
  });
});

describe('comparar', () => {
  it('traz o contexto que só existia no período anterior e a variação por 1.000', () => {
    const atual = [linha({ contexto: 'qualificacao', leads: 1000, reunioes: 20 })];
    const antes = [linha({ contexto: 'qualificacao', leads: 1000, reunioes: 10 }), linha({ contexto: 'oferta', leads: 500, reunioes: 1 })];
    const c = comparar(atual, antes);
    expect(c.find((x) => x.contexto === 'qualificacao')?.deltaPorMil).toBeCloseTo(10, 5);
    expect(c.find((x) => x.contexto === 'oferta')).toMatchObject({ deltaPorMil: null, atual: { leads: 0 } });
    expect(total(atual).leads).toBe(1000);
  });
});

describe('tempo do lead (27/12/2026)', () => {
  it('faixas: 7, 28, 59, 90 e 180 dias fecham a fase; sem cadastro tem fase própria', async () => {
    const { faixaDosDias } = await import('./ideiasContexto');
    expect([0, 7, 8, 28, 29, 56, 59, 60, 90, 91, 180, 181].map(faixaDosDias)).toEqual([
      'ate_7d', 'ate_7d', 's2_s4', 's2_s4', 's4_s8', 's4_s8', 's4_s8', 'd60_90', 'd60_90', 'd90_180', 'd90_180', 'mais_180',
    ]);
    expect(faixaDosDias(null)).toBe('sem_cadastro');
  });

  it('porFaixa soma por fase na ordem, ordena o argumento pela taxa com piso de volume e conta os motivos', async () => {
    const { porFaixa, matrizFaixaAngulo } = await import('./ideiasContexto');
    const f = (p: Record<string, unknown>) => ({
      template_name: 't', wa_account_id: 'a', disparo_dia: '2026-12-21', faixa: 'ate_7d', leads: 0, respostas: 0, reunioes: 0,
      compareceram: 0, vendas: 0, amostra: 'x', amostra_hash: 'h', contexto: 'oferta', angulo: 'preco_condicao', fonte: 'regra' as const, ...p,
    });
    const linhas = [
      f({ faixa: 'mais_180', leads: 1000, reunioes: 2 }),
      f({ leads: 1362, reunioes: 9 }),
      f({ amostra_hash: 'q', angulo: 'area_atuacao', contexto: 'qualificacao', leads: 703, reunioes: 93 }),
      f({ amostra_hash: 'c', angulo: 'carreira', leads: 20, reunioes: 5 }),
    ];
    const g = porFaixa(linhas, [
      { faixa: 'ate_7d', gatilho: 'horario', template_name: 't', disparo_dia: '2026-12-20', resumo: 'a', comprou: false },
      { faixa: 'ate_7d', gatilho: 'horario', template_name: 't', disparo_dia: '2026-12-20', resumo: 'b', comprou: true },
    ]);
    expect(g.map((x) => x.faixa)).toEqual(['ate_7d', 'mais_180']);
    expect(g[0].leads).toBe(2085);
    expect(g[0].angulos.map((a) => a.angulo)).toEqual(['area_atuacao', 'preco_condicao', 'carreira']);
    expect(g[0].gatilhosLidos).toBe(2);
    expect(g[0].gatilhos[0]).toMatchObject({ gatilho: 'horario', reunioes: 2, vendas: 1, exemplos: ['a', 'b'] });
    expect(g[1].gatilhosLidos).toBe(0);
    const m = matrizFaixaAngulo(linhas);
    expect(m.get('ate_7d')?.get('area_atuacao')?.reunioes).toBe(93);
    expect(m.get('mais_180')?.get('preco_condicao')?.leads).toBe(1000);
  });
});
