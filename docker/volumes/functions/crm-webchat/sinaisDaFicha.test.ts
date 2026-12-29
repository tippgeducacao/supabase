import { describe, expect, it, vi } from 'vitest';
import { CHAVE_SINAIS, sinaisDaFicha } from './sinaisDaFicha';

const banco = (ligada: boolean, telefones: string[] = []) => ({
  from: vi.fn((_tabela: string) => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { [CHAVE_SINAIS]: ligada, [`${CHAVE_SINAIS}_telefones`]: telefones }, error: null }) }) }) })),
});

describe('sinais da ficha no chat do site', () => {
  it('desligada: texto vazio; ligada só para o telefone de teste', async () => {
    expect(await sinaisDaFicha(banco(false), '5546999990000')).toBe('');
    expect(await sinaisDaFicha(banco(false, ['5546999990000']), '5546999990000')).not.toBe('');
    expect(await sinaisDaFicha(banco(false, ['5546999990000']), '5546888880000')).toBe('');
  });

  it('o texto é o mesmo para qualquer número e nada do lead é lido: não há diferença que conte o fato', async () => {
    const db = banco(true);
    const [a, b] = [await sinaisDaFicha(db, '5546999990000'), await sinaisDaFicha(db, '5511888887777')];
    expect(a).toBe(b);
    expect(new Set(db.from.mock.calls.map(([tabela]) => tabela))).toEqual(new Set(['crm_agente_sdr_config']));
    expect(a).toContain('não confirme, não negue');
    expect(a).not.toMatch(/forma[çc][ãa]o|gradua[çc][ãa]o/i);
  });
});
