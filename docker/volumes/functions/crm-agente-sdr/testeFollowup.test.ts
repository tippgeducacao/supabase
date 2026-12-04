// Trava do ensaio sem envio (04/12/2026): ele roda com o provedor que a produção escolheria para o lead.
// Exigia a Luna e recusava o telefone de teste quando a nota dele passou a cair no Claude.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ provedor: null as unknown, chamadas: [] as Record<string, unknown>[], historico: [] as unknown[], vistos: [] as number[] }));

vi.mock('./historico.ts', () => ({
  MARCADOR_FOLLOWUP: '[MARCADOR]',
  buscarLead: vi.fn(async () => ({ jornada: { coleta: {} } })),
}));
vi.mock('./pilotoOpenai.ts', () => ({ selecionarProvedorDoLead: vi.fn(async () => estado.provedor) }));
vi.mock('./eventos.ts', () => ({ criarTelemetria: () => ({ registrar: () => {} }) }));
vi.mock('./followup.ts', () => ({
  historicoDoFollowup: vi.fn(async () => [...estado.historico]),
  gerarFollowup: vi.fn(async (_s: unknown, _l: unknown, passo: number, _t: unknown, h: unknown[], _c: unknown, opcoes: Record<string, unknown>) => {
    estado.chamadas.push(opcoes);
    estado.vistos.push(h.length);
    return { message: `toque ${passo}`, final_answer: 'toque_horario', provedorResposta: 'anthropic' };
  }),
}));

import { ensaiarFollowupSemEnvio, historicoAte, validarPedidoEnsaioFollowup } from './testeFollowup.ts';

const PEDIDO = { telefone: '5546988166051', toques: true, passos: 2 };
const texto = (t: string) => ({ role: 'assistant', content: [{ type: 'text', text: t }] });
// Conversa que terminou com reunião marcada: convite, aceite, consulta de agenda, oferta, "sim", agendamento.
const CONVERSA = [
  { role: 'user', content: 'quero saber da pós' },
  texto('consegue conversar ainda hoje com o monitor?'),
  { role: 'user', content: 'consigo' },
  { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'consulta_disponibilidade', input: {} }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{}' }] },
  texto('tenho hoje às 18h30. pode ser?'),
  { role: 'user', content: 'sim' },
  { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'confirmar_agendamento', input: {} }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't2', content: '{}' }] },
  texto('Horário reservado pra você'),
];

describe('ensaio do follow-up sem envio', () => {
  beforeEach(() => { estado.provedor = null; estado.chamadas = []; estado.vistos = []; estado.historico = CONVERSA; });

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

  it('ensaia a conversa parada num ponto anterior, sem mexer no histórico de verdade', async () => {
    estado.provedor = { nome: 'openai', formato: 'openai' };
    const r = await ensaiarFollowupSemEnvio({}, { ...PEDIDO, passos: 1, ignorar_ultimas: 4 });
    expect(r.parou_em).toBe('tenho hoje às 18h30. pode ser?');
    expect(r.mensagens_no_ensaio).toBe(6);
    expect(estado.vistos).toEqual([6]);
    expect(CONVERSA).toHaveLength(10);
  });

  it('o corte recua até uma fala do agente: nunca termina em pedido de ferramenta nem em fala do lead', () => {
    expect(historicoAte(CONVERSA, 1)).toHaveLength(6);   // tirou o "reservado"; recua o agendamento e o "sim"
    expect(historicoAte(CONVERSA, 5)).toHaveLength(2);   // sobraria a consulta sem resposta: recua até o convite
    expect(historicoAte(CONVERSA, 10)).toHaveLength(0);
  });

  it('corte fora do limite é pedido inválido', () => {
    expect(() => validarPedidoEnsaioFollowup({ telefone: '5546988166051', ignorar_ultimas: -1 })).toThrow('pedido_invalido');
    expect(() => validarPedidoEnsaioFollowup({ telefone: '5546988166051', ignorar_ultimas: 1.5 })).toThrow('pedido_invalido');
  });

  it('só aceita o telefone de teste', () => {
    expect(() => validarPedidoEnsaioFollowup({ telefone: '5511999990000' })).toThrow('fora_do_telefone_de_teste');
  });
});
