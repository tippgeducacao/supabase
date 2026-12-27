import { describe, expect, it } from 'vitest';
import { lerTexto, montarDados, montarPedido, semanaAnterior, semanaFechadaAntes, semanaQueComeca } from './relatorio';
import type { LinhaIdeia } from '../_shared/ideiasContexto';

const linha = (p: Partial<LinhaIdeia>): LinhaIdeia => ({
  template_name: 't', wa_account_id: 'a', numero_nome: 'BM 02', disparo_dia: '2026-12-21',
  leads: 0, respostas: 0, reunioes: 0, compareceram: 0, vendas: 0,
  envios: 10, amostra: 'Oi {nome}', amostra_hash: 'h', contexto: 'qualificacao', chamada: null,
  gancho: null, tem_oferta: null, quem_assina: null, resumo: null, fonte: 'regra', ...p,
});

describe('semana do relatório', () => {
  it('na segunda 28/12/2026 fecha 21 a 27/12; no domingo 27/12 fecha 14 a 20/12', () => {
    expect(semanaFechadaAntes('2026-12-28')).toEqual({ inicio: '2026-12-21', fim: '2026-12-27' });
    expect(semanaFechadaAntes('2026-12-27')).toEqual({ inicio: '2026-12-14', fim: '2026-12-20' });
    expect(semanaAnterior({ inicio: '2026-12-21' })).toEqual({ inicio: '2026-12-14', fim: '2026-12-20' });
  });

  it('semana pedida à mão precisa começar na segunda', () => {
    expect(semanaQueComeca('2026-12-21')).toEqual({ inicio: '2026-12-21', fim: '2026-12-27' });
    expect(semanaQueComeca('2026-12-22')).toBeNull();
    expect(semanaQueComeca('21/12/2026')).toBeNull();
  });
});

describe('números e pedido', () => {
  const atual = [
    linha({ amostra_hash: 'q', contexto: 'qualificacao', leads: 890, respostas: 300, reunioes: 123, vendas: 13, gancho: 'Monitor pergunta onde atua' }),
    linha({ amostra_hash: 'o', contexto: 'oferta', leads: 29720, respostas: 900, reunioes: 68, vendas: 19 }),
    linha({ amostra_hash: 'z', contexto: 'aula_evento', leads: 420, respostas: 10, reunioes: 0 }),
    linha({ amostra_hash: 'c', contexto: 'aluno_cobranca', leads: 3527, reunioes: 0 }),
  ];

  it('melhores mensagens sem cobrança de aluno; sem resultado só com volume', () => {
    const d = montarDados({ inicio: '2026-12-14', fim: '2026-12-20' }, atual, []);
    expect(d.melhores_mensagens.map((m) => m.contexto)).toEqual(['Pergunta sobre a atuação', 'Oferta, bolsa ou condição']);
    expect(d.sem_resultado.map((m) => m.contexto)).toEqual(['Aula ao vivo, escola, evento']);
    expect(d.contextos.find((c) => c.contexto === 'qualificacao')?.veredito).toBe('deu_certo');
  });

  it('o pedido leva os números com 2 casas e vírgula', () => {
    const p = montarPedido(montarDados({ inicio: '2026-12-14', fim: '2026-12-20' }, atual, []));
    expect(p).toContain('138,20 por 1.000 leads');
    expect(p).toContain('29.720 leads');
  });

  it('texto da IA: corta, tira travessão e limita listas', () => {
    const t = lerTexto({ titulo: 'Semana — boa', resumo: 'ok', deu_certo: Array.from({ length: 9 }, (_, i) => ({ titulo: `t${i}`, porque: 'p' })), repetir: [{ titulo: '', porque: 'x' }] });
    expect(t.titulo).toBe('Semana, boa');
    expect(t.deu_certo).toHaveLength(6);
    expect(t.repetir).toHaveLength(0);
    expect(t.nao_deu).toEqual([]);
  });
});

describe('tempo do lead no relatório (27/12/2026)', () => {
  const faixa = (p: Record<string, unknown>) => ({
    template_name: 't', wa_account_id: 'a', disparo_dia: '2026-12-21', faixa: 'ate_7d',
    leads: 0, respostas: 0, reunioes: 0, compareceram: 0, vendas: 0,
    amostra: 'Oii {nome}, onde você atua?', amostra_hash: 'q', contexto: 'qualificacao', angulo: 'area_atuacao', fonte: 'regra' as const, ...p,
  });

  it('o pedido traz cada fase com o ângulo, a mensagem e o motivo lido na conversa', () => {
    const d = montarDados({ inicio: '2026-12-15', fim: '2026-12-21' }, [linha({ leads: 703, reunioes: 93 })], [], {
      faixas: [
        faixa({ leads: 703, respostas: 300, reunioes: 93, vendas: 7 }),
        faixa({ faixa: 'mais_180', angulo: 'preco_condicao', contexto: 'oferta', amostra: 'Bolsa liberada', amostra_hash: 'p', leads: 13394, reunioes: 20, vendas: 8 }),
      ],
      gatilhos: [{ faixa: 'ate_7d', gatilho: 'area_atuacao', template_name: 't', disparo_dia: '2026-12-20', resumo: 'Atende bovinos', comprou: true }],
      textoAnterior: { titulo: 't', resumo: 'r', deu_certo: [], nao_deu: [], sem_resultado: [], repetir: [{ titulo: 'Pergunta da atuação', porque: 'agenda mais' }], testar: [] },
    });
    expect(d.faixas?.map((f) => f.faixa)).toEqual(['ate_7d', 'mais_180']);
    const p = montarPedido(d);
    expect(p).toContain('POR TEMPO DO LEAD');
    expect(p).toContain('- Até 1 semana: 703 leads');
    expect(p).toContain('132,29 por 1.000 leads');
    expect(p).toContain('Por que agendaram (1 conversas lidas): A pós serve para a área dele 1 (1 vendas), ex.: "Atende bovinos"');
    expect(p).toContain('- Mais de 180 dias: 13.394 leads');
    expect(p).toContain('O QUE O RELATÓRIO DA SEMANA ANTERIOR RECOMENDOU');
    expect(p).toContain('- Repetir: Pergunta da atuação. agenda mais');
  });

  it('sem faixas nem relatório anterior, o pedido não ganha as seções', () => {
    const p = montarPedido(montarDados({ inicio: '2026-12-15', fim: '2026-12-21' }, [linha({ leads: 10 })], []));
    expect(p).not.toContain('POR TEMPO DO LEAD');
    expect(p).not.toContain('SEMANA ANTERIOR RECOMENDOU');
  });

  it('lê por_tempo na ordem das fases, descarta fase inventada e tira o travessão', () => {
    const t = lerTexto({
      titulo: 'x', resumo: 'y',
      por_tempo: [
        { faixa: 'mais_180', titulo: 'Antigo — testar a pergunta', porque: 'p' },
        { faixa: 'ate_7d', titulo: 'Novo', porque: 'p' },
        { faixa: 'ontem', titulo: 'Inventada', porque: 'p' },
      ],
      aprendizado: [{ titulo: 'Se confirmou', porque: 'p' }],
    });
    expect(t.por_tempo?.map((x) => x.faixa)).toEqual(['ate_7d', 'mais_180']);
    expect(t.por_tempo?.[1].titulo).toBe('Antigo, testar a pergunta');
    expect(t.aprendizado).toHaveLength(1);
  });
});
