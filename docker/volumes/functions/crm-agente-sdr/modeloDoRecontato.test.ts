import { describe, expect, it, vi } from 'vitest';
vi.mock('./agente.ts', () => ({
  provedorOpenai: vi.fn(() => ({ nome: 'openai', formato: 'openai', modelo: 'gpt-5.6-luna', esforco: 'high' })),
  provedorAnthropicModelo: (modelo: string, esforco?: string | null) => ({ nome: 'anthropic', formato: 'anthropic', modelo, ...(esforco ? { esforco } : {}) }),
}));
import { selecionarProvedorDoLead } from './pilotoOpenai';

// Recontato (quem não compareceu à reunião) sempre no Sonnet 5.5 (10/12/2026), seja qual for a nota do lead.
const banco = (emRecontato: boolean | 'erro', nota: string | null = null, config: Record<string, unknown> = {}) => {
  const rpc = vi.fn(async () => ({ data: nota, error: null }));
  const consultas: string[][] = [];
  const from = (tabela: string) => tabela === 'cliente_ppg_leads_sdr'
    ? { select: () => ({ in: (_c: string, jids: string[]) => { consultas.push(jids); return { eq: () => ({ limit: async () => emRecontato === 'erro'
        ? { data: null, error: { message: 'fora do ar' } } : { data: emRecontato ? [{ modo_recontato: true }] : [], error: null } }) }; } }) }
    : { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { luna_percentual: 100, luna_telefones: [], claude_notas: ['A1'], ...config }, error: null }) }) }) };
  return { rpc, from, consultas };
};

describe('modelo do recontato', () => {
  it.each(['A1', 'B2', 'C3', null])('lead em recontato com nota %s sai pelo Sonnet 5.5, sem ler a nota', async (nota) => {
    const db = banco(true, nota);
    const p = await selecionarProvedorDoLead(db, '5511912345678');
    expect(p).toMatchObject({ formato: 'anthropic', modelo: 'claude-sonnet-5-5', origem: 'recontato' });
    expect(p).not.toHaveProperty('esforco');
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('procura o lead pelas variantes do telefone (com e sem o 9º dígito)', async () => {
    const db = banco(true);
    await selecionarProvedorDoLead(db, '5511912345678');
    expect(db.consultas[0]).toEqual(expect.arrayContaining(['5511912345678@s.whatsapp.net', '551112345678@s.whatsapp.net']));
  });

  it('lead fora do recontato segue a escolha de sempre (nota, depois a Luna)', async () => {
    expect(await selecionarProvedorDoLead(banco(false, 'A1'), '5511912345678')).toMatchObject({ origem: 'nota', nota: 'A1' });
    expect(await selecionarProvedorDoLead(banco(false, 'B2'), '5511912345678')).toMatchObject({ formato: 'openai', origem: 'percentual' });
  });

  it('erro na leitura do recontato não deixa o lead sem resposta: segue a escolha de sempre', async () => {
    expect(await selecionarProvedorDoLead(banco('erro', 'B2'), '5511912345678')).toMatchObject({ formato: 'openai' });
  });

  it('o piloto por telefone continua vindo antes', async () => {
    const p = await selecionarProvedorDoLead(banco(true, null, { claude_telefones: ['5511912345678'], claude_modelo_piloto: 'claude-haiku-5-5' }), '5511912345678');
    expect(p).toMatchObject({ modelo: 'claude-haiku-5-5', origem: 'lista' });
  });
});
