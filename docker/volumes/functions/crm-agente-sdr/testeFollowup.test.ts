// Trava do ensaio sem envio (04/12/2026): ele roda com o provedor que a produção escolheria para o lead.
// Exigia a Luna e recusava o telefone de teste quando a nota dele passou a cair no Claude.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ provedor: null as unknown, chamadas: [] as Record<string, unknown>[] }));

vi.mock('./historico.ts', () => ({
  MARCADOR_FOLLOWUP: '[MARCADOR]',
  buscarLead: vi.fn(async () => ({ jornada: { coleta: {} } })),
}));
vi.mock('./pilotoOpenai.ts', () => ({ selecionarProvedorDoLead: vi.fn(async () => estado.provedor) }));
vi.mock('./eventos.ts', () => ({ criarTelemetria: () => ({ registrar: () => {} }) }));
vi.mock('./followup.ts', () => ({
  historicoDoFollowup: vi.fn(async () => []),
  gerarFollowup: vi.fn(async (_s: unknown, _l: unknown, passo: number, _t: unknown, _h: unknown, _c: unknown, opcoes: Record<string, unknown>) => {
    estado.chamadas.push(opcoes);
    return { message: `toque ${passo}`, final_answer: 'toque_horario', provedorResposta: 'anthropic' };
  }),
}));

import { ensaiarFollowupSemEnvio, validarPedidoEnsaioFollowup } from './testeFollowup.ts';

const PEDIDO = { telefone: '5546988166051', toques: true, passos: 2 };

describe('ensaio do follow-up sem envio', () => {
  beforeEach(() => { estado.provedor = null; estado.chamadas = []; });

  it('roda com o provedor do lead quando a nota dele cai no Claude', async () => {
    estado.provedor = { nome: 'anthropic', modelo: 'claude-sonnet-5-5', origem: 'nota' };
    const r = await ensaiarFollowupSemEnvio({}, PEDIDO);
    expect(r.sem_envio).toBe(true);
    expect(r.resultados).toHaveLength(2);
    expect(estado.chamadas[0].provedor).toBe(estado.provedor);
    expect(estado.chamadas[0].toques).toBe(true);
  });

  it('roda com a Luna', async () => {
    estado.provedor = { nome: 'openai', formato: 'openai' };
    expect((await ensaiarFollowupSemEnvio({}, PEDIDO)).resultados).toHaveLength(2);
  });

  it('sem provedor nenhum, para: a produção também não usaria o gerador novo', async () => {
    await expect(ensaiarFollowupSemEnvio({}, PEDIDO)).rejects.toThrow('provedor_indisponivel');
  });

  it('só aceita o telefone de teste', () => {
    expect(() => validarPedidoEnsaioFollowup({ telefone: '5511999990000' })).toThrow('fora_do_telefone_de_teste');
  });
});
