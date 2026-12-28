import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('./agente.ts', () => ({ chamarAnthropic: vi.fn(), MODELO_AGENTE: 'modelo-teste' }));
vi.mock('./saida.ts', () => ({ enviarResposta: vi.fn() }));
import { selecionarCandidatos } from './followup';

// 28/12/2026: com 378 contatos parados, a busca trazia os 300 mais antigos e quem parou há pouco não recebia o toque
// de 15 minutos na hora. O corte de cada toque vai para o banco, que filtra antes do limite.
describe('a varredura do follow-up busca só quem está na hora', () => {
  afterEach(() => vi.useRealTimers());

  it('manda ao banco o corte de cada um dos sete toques, na ordem', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-28T21:00:00.000Z') });
    const rpc = vi.fn(async () => ({ data: [{ remotejid: 'x' }], error: null }));
    expect(await selecionarCandidatos({ rpc })).toEqual([{ remotejid: 'x' }]);
    const [nome, args] = rpc.mock.calls[0] as unknown as [string, { p_mais_novo_que: string; p_cortes: string[]; p_limite: number }];
    expect(nome).toBe('crm_sdr_followup_candidatos');
    expect(args.p_mais_novo_que).toBe('2026-12-27T21:00:00.000Z');
    expect(args.p_cortes).toHaveLength(7);
    expect(args.p_cortes[0]).toBe('2026-12-28T20:45:00.000Z');
    expect(args.p_cortes[1]).toBe('2026-12-28T20:00:00.000Z');
  });

  it('o banco compara com o corte do próximo toque antes de limitar', () => {
    const sql = readFileSync(join(__dirname, '../../migrations/20261229160000_sdr_followup_candidatos_na_hora.sql'), 'utf8');
    const filtro = sql.indexOf('l.timestamp_mensagem <= p_cortes[');
    expect(filtro).toBeGreaterThan(0);
    expect(sql.indexOf('limit greatest')).toBeGreaterThan(filtro);
  });
});
