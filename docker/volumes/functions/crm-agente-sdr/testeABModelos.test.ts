// Trava do teste A/B dos modelos e das chamadas de apoio na Luna (14/12/2026).
import { describe, expect, it, vi } from 'vitest';
vi.mock('./agente.ts', () => ({
  provedorOpenai: vi.fn(() => ({ nome: 'openai', formato: 'openai', base: 'b', chave: 'k', modelo: 'gpt-6-luna', esforco: 'high' })),
  provedorAnthropicModelo: (modelo: string, esforco?: string | null) => ({ nome: 'anthropic', formato: 'anthropic', base: 'b', chave: 'k', modelo, ...(esforco ? { esforco } : {}) }),
}));
import { apoioDe } from './provedorDeApoio';
import { ladoDoTesteAB, selecionarProvedorDoLead } from './pilotoOpenai';

const banco = (config: Record<string, unknown>, nota: string | null = null, recontato = false) => ({
  rpc: vi.fn(async () => ({ data: nota, error: null })),
  from: (tabela: string) => tabela === 'crm_agente_sdr_config'
    ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: config, error: null }) }) }) }
    : { select: () => ({ in: () => ({ eq: () => ({ limit: async () => ({ data: recontato ? [{ modo_recontato: true }] : [], error: null }) }) }) }) },
}) as any;
const BASE = { luna_percentual: 100, luna_telefones: ['5546988166051'], claude_notas: ['A1'], openai_modelo_piloto: 'gpt-6-luna', openai_modelo_conversa: 'gpt-6.1-terra' };
const telefones = Array.from({ length: 4000 }, (_, i) => `55119${String(10000000 + i * 7919).slice(-8)}`);

describe('teste A/B dos modelos', () => {
  it('desligado (0, nulo ou fora de 1 a 99): ninguém entra', () => {
    for (const pct of [0, null, undefined, 100, 'x']) expect(ladoDoTesteAB('5511912345678', pct)).toBeNull();
  });

  it('o mesmo lead cai sempre no mesmo lado, com ou sem o 55 e o nono dígito', () => {
    const lado = ladoDoTesteAB('5511912345678', 50);
    expect(ladoDoTesteAB('11912345678', 50)).toBe(lado);
    expect(ladoDoTesteAB('551112345678', 50)).toBe(lado);
  });

  it('50 divide perto de meio a meio', () => {
    const sonnet = telefones.filter((t) => ladoDoTesteAB(t, 50) === 'sonnet').length;
    expect(sonnet / telefones.length).toBeGreaterThan(0.46);
    expect(sonnet / telefones.length).toBeLessThan(0.54);
  });

  it('com o teste ligado, a nota não escolhe o modelo: lead A1 pode cair na OpenAI e lead sem nota no Sonnet', async () => {
    const config = { ...BASE, ab_modelos_percentual_sonnet: 50 };
    const noSonnet = telefones.find((t) => ladoDoTesteAB(t, 50) === 'sonnet')!;
    const naOpenai = telefones.find((t) => ladoDoTesteAB(t, 50) === 'openai')!;
    expect(await selecionarProvedorDoLead(banco(config, null), noSonnet)).toMatchObject({ formato: 'anthropic', modelo: 'claude-sonnet-5-5', origem: 'ab' });
    expect(await selecionarProvedorDoLead(banco(config, 'A1'), naOpenai)).toMatchObject({ formato: 'openai', origem: 'ab', conversa: { modelo: 'gpt-6.1-terra' } });
  });

  it('recontato segue a mesma escolha de todo lead: no teste, o lado sorteado; com o teste desligado, nota e depois a OpenAI (18/12)', async () => {
    const naOpenai = telefones.find((t) => ladoDoTesteAB(t, 50) === 'openai')!;
    const noSonnet = telefones.find((t) => ladoDoTesteAB(t, 50) === 'sonnet')!;
    const config = { ...BASE, ab_modelos_percentual_sonnet: 50 };
    expect(await selecionarProvedorDoLead(banco(config, null, true), naOpenai)).toMatchObject({ formato: 'openai', origem: 'ab' });
    expect(await selecionarProvedorDoLead(banco(config, null, true), noSonnet)).toMatchObject({ formato: 'anthropic', origem: 'ab' });
    expect(await selecionarProvedorDoLead(banco(BASE, 'B2', true), naOpenai)).toMatchObject({ formato: 'openai', origem: 'percentual' });
    expect(await selecionarProvedorDoLead(banco({ ...BASE, claude_notas: [] }, 'A1', true), naOpenai)).toMatchObject({ formato: 'openai', origem: 'percentual', conversa: { modelo: 'gpt-6.1-terra' } });
  });

  it('teste desligado: vale a nota, como antes', async () => {
    expect(await selecionarProvedorDoLead(banco(BASE, 'A1'), '5511912345678')).toMatchObject({ formato: 'anthropic', origem: 'nota' });
    expect(await selecionarProvedorDoLead(banco(BASE, 'B2'), '5511912345678')).toMatchObject({ formato: 'openai', origem: 'percentual' });
  });
});

describe('chamadas de apoio na Luna', () => {
  it('com a chave, o lead do Sonnet leva a Luna como apoio; a conversa segue no Sonnet', async () => {
    const p = await selecionarProvedorDoLead(banco({ ...BASE, apoio_na_luna: true }, 'A1'), '5511912345678');
    expect(p).toMatchObject({ formato: 'anthropic', modelo: 'claude-sonnet-5-5' });
    expect(apoioDe(p)).toMatchObject({ formato: 'openai', modelo: 'gpt-6-luna' });
  });

  it('sem a chave, o apoio é o próprio Sonnet', async () => {
    const p = await selecionarProvedorDoLead(banco(BASE, 'A1'), '5511912345678');
    expect(apoioDe(p)).toBe(p);
  });

  it('a lista de telefones liga só para o telefone de teste', async () => {
    const config = { ...BASE, luna_telefones: [], apoio_na_luna_telefones: ['5511912345678'] };
    expect(apoioDe(await selecionarProvedorDoLead(banco(config, 'A1'), '5511912345678'))).toMatchObject({ formato: 'openai' });
    const outro = await selecionarProvedorDoLead(banco(config, 'A1'), '5511987654321');
    expect(apoioDe(outro)).toBe(outro);
  });

  it('lead da OpenAI não muda: o apoio é ele mesmo', async () => {
    const p = await selecionarProvedorDoLead(banco({ ...BASE, apoio_na_luna: true }, 'B2'), '5511912345678');
    expect(p).toMatchObject({ formato: 'openai' });
    expect(apoioDe(p)).toBe(p);
  });
});
