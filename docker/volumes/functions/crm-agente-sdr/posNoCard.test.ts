import { afterEach, describe, expect, it, vi } from 'vitest';
import { marcarPosNoCard, posDaFerramenta } from './posNoCard';

describe('posDaFerramenta: só o que mostra escolha do lead', () => {
  it.each([
    ['consulta_pos_disponiveis', {}, { status: 'interesse_atualizado', curso: { nome: 'PÓS | SUÍNOS' } }, 'PÓS | SUÍNOS'],
    ['consulta_pos_disponiveis', {}, { status: 'curso_confirmado', curso: { nome: 'PÓS | SUÍNOS' } }, null],
    ['verificar_compatibilidade_curso', { curso_interesse: 'Cannabis' }, { compativel: true }, 'Cannabis'],
    ['verificar_compatibilidade_curso', { curso_interesse: 'Cannabis' }, { output: 'FALHA_TECNICA' }, null],
    ['envia_informacoes', { curso_escolhido: 'Cannabis' }, { cronograma_enviado: true }, 'Cannabis'],
    ['envia_informacoes', { curso_escolhido: 'Cannabis' }, { status: 'bloqueado', cronograma_enviado: false }, null],
    ['confirmar_agendamento', { curso_escolhido: 'Cannabis' }, { agendamento_id: 'ag-1' }, 'Cannabis'],
    ['confirmar_agendamento', { curso_escolhido: 'Cannabis' }, { agendamento_id: null }, null],
    ['pausa_ia', {}, {}, null],
  ])('%s %j %j → %s', (nome, input, saida, esperado) => {
    expect(posDaFerramenta(nome, input, saida)).toBe(esperado);
  });
});

describe('marcarPosNoCard', () => {
  const banco = (config: Record<string, unknown> | null) => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: config, error: config ? null : { message: 'coluna não existe' } }) }) }) }),
    rpc: vi.fn(async (): Promise<{ data: unknown; error: { message: string } | null }> => ({ data: { cards: 1 }, error: null })),
  });
  const ctx = { leadId: 'lead-1', telefone: '5546988166051' };
  const marcar = (b: ReturnType<typeof banco>, c: Parameters<typeof marcarPosNoCard>[1] = ctx) =>
    marcarPosNoCard(b, c, 'envia_informacoes', { curso_escolhido: 'Cannabis' }, { cronograma_enviado: true });
  afterEach(() => vi.restoreAllMocks());

  it('desligada, ou banco sem a coluna: não chama nada', async () => {
    for (const cfg of [{ pos_no_card: false, pos_no_card_telefones: [] }, null]) {
      const b = banco(cfg); await marcar(b); expect(b.rpc).not.toHaveBeenCalled();
    }
  });

  it('ligada para o telefone de teste: marca pela função do banco', async () => {
    const b = banco({ pos_no_card: false, pos_no_card_telefones: ['46988166051'] });
    await marcar(b);
    expect(b.rpc).toHaveBeenCalledWith('crm_agente_marcar_pos_no_card', { p_lead_id: 'lead-1', p_pos: 'Cannabis' });
  });

  it('ensaio e conversa sem lead: nunca grava', async () => {
    const b = banco({ pos_no_card: true });
    await marcar(b, { ...ctx, modoTeste: true });
    await marcar(b, { ...ctx, leadId: null });
    expect(b.rpc).not.toHaveBeenCalled();
  });

  it('erro na marca não derruba a resposta', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    const b = banco({ pos_no_card: true });
    b.rpc.mockRejectedValueOnce(new Error('banco fora'));
    await expect(marcar(b)).resolves.toBeUndefined();
    expect(erro).toHaveBeenCalled();
  });
});
