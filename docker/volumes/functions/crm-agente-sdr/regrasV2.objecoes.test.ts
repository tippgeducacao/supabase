import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CtxConversa } from './tools';
import { INSTRUCAO_RESPOSTA_APROVADA_V2, RESPOSTA_ROTINA_ESTUDO, RESPOSTA_SEM_DINHEIRO, RESPOSTA_VIU_VALOR_V2 } from './objecoesAprovadas';
import { INSTRUCAO_BASE_FORA_V2, INSTRUCAO_CONDICAO_V2, INSTRUCAO_TEMPO_V2 } from './regrasV2';

// Regras v2 (P3): a tool real consulta_objecoes devolve a resposta aprovada SEM as chaves objecoes_novas e
// objecoes_novas_ensaio, e não a troca por "acolha e pergunte". Banco, Voyage e modelo são fronteiras simuladas.
const fronteiras = vi.hoisted(() => ({ fetch: vi.fn(), modelo: vi.fn() }));
vi.mock('./agente.ts', () => ({ chamarAnthropic: fronteiras.modelo }));

const V2: CtxConversa = {
  telefone: '5500000000000', remotejid: '5500000000000@s.whatsapp.net', waAccountId: null, leadId: null, oportunidadeId: null,
  nome: 'Gustavo Silva', regrasV2: true,
};
let executarTool: typeof import('./tools').executarTool;
let consultasDaChave = 0;
const banco = (tipoDaBase: string) => ({
  rpc: vi.fn(async () => ({ data: [{ metadata: { tipo_objecao: tipoDaBase, resposta: 'Resposta da base.' }, similarity: 0.9 }], error: null })),
  // Chaves de objeção DESLIGADAS: a v2 não depende delas.
  from: vi.fn(() => {
    consultasDaChave++;
    return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { objecoes_novas: false, objecoes_novas_ensaio: false }, error: null }) }) }) };
  }),
});
const objecao = (mensagem: string, tipo: string, ctx: CtxConversa = V2, base = tipo) =>
  executarTool(banco(base), { id: 't', name: 'consulta_objecoes', input: { mensagem_lead: mensagem, tipo_objecao: tipo } }, ctx);

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (k: string) => ({ SUPABASE_URL: 'https://supabase.invalid', AGENTE_SDR_VOYAGE_KEY: 'sintetica' } as Record<string, string>)[k] } });
  vi.stubGlobal('fetch', fronteiras.fetch);
  ({ executarTool } = await import('./tools'));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  consultasDaChave = 0;
  fronteiras.fetch.mockImplementation(async () => new Response(JSON.stringify({ data: [{ embedding: [1] }] }), { status: 200 }));
});

describe('consulta_objecoes na v2', () => {
  it('achou caro, sem dinheiro e outra pós: a resposta aprovada, sem chave, sem base e sem troca', async () => {
    for (const [mensagem, tipo, esperada] of [
      ['achei o valor muito salgado', 'objecao_financeira', RESPOSTA_VIU_VALOR_V2],
      ['tô desempregado, sem condições agora', 'objecao_financeira', RESPOSTA_SEM_DINHEIRO],
      ['já estou fazendo outra pós, fica puxado', 'objecao_duvida', RESPOSTA_ROTINA_ESTUDO],
    ] as const) {
      const r = await objecao(mensagem, tipo);
      expect(r.resposta_objecao, mensagem).toBe(esperada.replace('{{nome}}', 'Gustavo'));
      expect(r.instrucao).toBe(INSTRUCAO_RESPOSTA_APROVADA_V2);
    }
    expect(consultasDaChave).toBe(0);
    expect(fronteiras.fetch).not.toHaveBeenCalled();
  });

  it('sem resposta aprovada, tempo e condição trazem rebate + horários (não "acolha e pergunte")', async () => {
    expect((await objecao('não tenho tempo essa semana', 'objecao_tempo')).resposta_objecao).toBe(INSTRUCAO_TEMPO_V2);
    expect((await objecao('tem algum desconto?', 'pergunta_condicao')).resposta_objecao).toBe(INSTRUCAO_CONDICAO_V2);
    expect(INSTRUCAO_CONDICAO_V2).not.toMatch(/acolha|condição especial/i);
  });

  it('base fora do ar: sem "condição especial"', async () => {
    fronteiras.fetch.mockResolvedValue(new Response('x', { status: 400 }));
    const r = await objecao('prefiro por aqui', 'objecao_canal');
    expect(r.resposta_objecao).toBe('INDISPONIVEL');
    expect(r.instrucao).toBe(INSTRUCAO_BASE_FORA_V2);
    expect(String(r.instrucao)).not.toMatch(/condição especial/);
  });

  it('v1 (sem regrasV2) segue igual: chave desligada, dor de dinheiro vira a orientação de antes', async () => {
    const r = await objecao('tô sem condições agora', 'objecao_financeira', { ...V2, regrasV2: undefined }, 'pergunta_condicao');
    expect(r.resposta_objecao).toContain('As condições comerciais são apresentadas');
    expect(consultasDaChave).toBe(1);
  });
});
