import { describe, expect, it, vi } from 'vitest';
vi.mock('./agente.ts', () => ({
  provedorOpenai: vi.fn(() => ({ nome: 'openai', formato: 'openai', modelo: 'gpt-5.6-luna', esforco: 'high' })),
  provedorAnthropicModelo: (modelo: string, esforco?: string | null) => ({ nome: 'anthropic', formato: 'anthropic', modelo, ...(esforco ? { esforco } : {}) }),
}));
import { selecionarProvedorDoLead } from './pilotoOpenai';

// Modelo por nota do lead (04/12/2026): A1, A2, A3, B1 e C1 no Sonnet 5.5; os demais seguem na Luna.
const NOTAS = ['A1', 'A2', 'A3', 'B1', 'C1'];
const banco = (config: Record<string, unknown>, nota: string | null, erroDaNota: unknown = null) => {
  const rpc = vi.fn(async () => ({ data: nota, error: erroDaNota }));
  return { rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: config, error: null }) }) }) }) };
};
const LUNA_PARA_TODOS = { luna_percentual: 100, luna_telefones: [] };

describe('modelo por nota do lead', () => {
  it.each(NOTAS)('nota %s sai pelo Sonnet 5.5, com o esforço padrão do modelo', async (nota) => {
    const p = await selecionarProvedorDoLead(banco({ ...LUNA_PARA_TODOS, claude_notas: NOTAS }, nota), '5511912345678');
    expect(p).toMatchObject({ formato: 'anthropic', modelo: 'claude-sonnet-5-5', origem: 'nota', nota });
    expect(p).not.toHaveProperty('esforco');
  });

  it.each(['B2', 'B3', 'C2', 'C3'])('nota %s segue na Luna', async (nota) => {
    const p = await selecionarProvedorDoLead(banco({ ...LUNA_PARA_TODOS, claude_notas: NOTAS }, nota), '5511912345678');
    expect(p).toMatchObject({ formato: 'openai', origem: 'percentual' });
  });

  it('telefone de teste em luna_forcada_telefones sai pela Luna mesmo com nota do Claude', async () => {
    const config = { luna_percentual: 100, luna_telefones: ['5546988166051'], luna_forcada_telefones: ['5546988166051'], claude_notas: NOTAS };
    const db = banco(config, 'A1');
    expect(await selecionarProvedorDoLead(db, '5546988166051')).toMatchObject({ formato: 'openai', origem: 'lista' });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('luna_forcada_telefones não vale para quem não está na lista de teste', async () => {
    const config = { luna_percentual: 100, luna_telefones: [], luna_forcada_telefones: ['5511912345678'], claude_notas: NOTAS };
    expect(await selecionarProvedorDoLead(banco(config, 'A1'), '5511912345678')).toMatchObject({ formato: 'anthropic', origem: 'nota' });
  });

  it('lista vazia não lê a nota e não muda ninguém', async () => {
    const db = banco({ ...LUNA_PARA_TODOS, claude_notas: [] }, 'A1');
    expect(await selecionarProvedorDoLead(db, '5511912345678')).toMatchObject({ formato: 'openai' });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('lead sem nota ou erro na leitura segue na Luna: a nota nunca deixa o lead sem resposta', async () => {
    expect(await selecionarProvedorDoLead(banco({ ...LUNA_PARA_TODOS, claude_notas: NOTAS }, null), '5511912345678')).toMatchObject({ formato: 'openai' });
    expect(await selecionarProvedorDoLead(banco({ ...LUNA_PARA_TODOS, claude_notas: NOTAS }, 'A1', { message: 'fora do ar' }), '5511912345678'))
      .toMatchObject({ formato: 'openai' });
  });

  it('modelo fora da lista permitida cai no Sonnet 5.5; esforço só quando configurado', async () => {
    const p = await selecionarProvedorDoLead(
      banco({ ...LUNA_PARA_TODOS, claude_notas: ['a1'], claude_notas_modelo: 'outro-modelo', claude_notas_esforco: 'high' }, 'A1'), '5511912345678');
    expect(p).toMatchObject({ modelo: 'claude-sonnet-5-5', esforco: 'high', nota: 'A1' });
  });
});
