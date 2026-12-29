import { describe, expect, it, vi } from 'vitest';
import { executarComIdentidade, identidadeDaConversa } from './identidade';

const INICIO = '2026-12-29T12:00:00Z';
const ANTES = '2026-06-14T12:00:00Z';
const DEPOIS = '2026-12-29T12:05:00Z';

/** Banco de mentira: a data do cadastro, as reuniões de pé e as RPCs chamadas. */
function banco(cadastro: string | null, reunioes: string[] = [], erro = false) {
  const linha = (dado: unknown) => ({ eq: () => ({ maybeSingle: async () => ({ data: dado, error: erro ? { message: 'x' } : null }) }) });
  const rpc = vi.fn(async (nome: string) => ({ data: { chamada: nome }, error: null }));
  return {
    rpc,
    from: (tabela: string) => ({
      select: () => tabela === 'webchat_sessoes' ? linha({ criado_em: INICIO })
        : tabela === 'leads' ? linha(cadastro ? { created_at: cadastro } : null)
        : { eq: () => ({ neq: () => ({ is: async () => ({ data: reunioes.map((r, i) => ({ id: String(i), created_at: r })), error: null }) }) }) },
    }),
  };
}
const REVELADORA = 'Erro ao agendar: Este lead JÁ TEM uma reunião ativa agendada para 08/01/2027 às 15:00 — curso: X (link: https://meet.google.com/abc)';
const rodar = async (db: ReturnType<typeof banco>, name: string, input: Record<string, unknown> = {}, saida: Record<string, unknown> = { resultado: 'ok' }) => {
  const executar = vi.fn(async (b: any, _tu: any) => { if (name !== 'remarcar_agendamento') await b.rpc('crm_set_pausa_ia', {}); return saida; });
  const identidade = await identidadeDaConversa(db, 'lead', 'sessao');
  return { executar, saida: await executarComIdentidade(db, { id: 't', name, input }, identidade, executar) };
};

describe('identidade no chat do site', () => {
  it('cadastro de antes: não remarca nem conta que existe reunião', async () => {
    const r = await rodar(banco(ANTES, [ANTES]), 'remarcar_agendamento', { data_escolhida: '2027-01-08' });
    expect(r.executar).not.toHaveBeenCalled();
    expect(r.saida.status).toBe('bloqueado');
    expect(String(r.saida.resultado)).not.toMatch(/meet\.google|\d{2}\/\d{2}/);
  });

  it('a recusa por reunião já marcada não leva data, curso nem link', async () => {
    const r = await rodar(banco(ANTES, [ANTES]), 'confirmar_agendamento', {}, { resultado: REVELADORA, agendamento_id: null });
    expect(String(r.saida.resultado)).not.toMatch(/meet\.google|08\/01|curso/);
  });

  it('reunião marcada nesta conversa pode ser remarcada', async () => {
    expect((await rodar(banco(ANTES, [DEPOIS]), 'remarcar_agendamento')).executar).toHaveBeenCalledOnce();
    // Uma daqui e outra de antes: a ferramenta escolheria a mais próxima, que pode ser a de antes.
    expect((await rodar(banco(ANTES, [DEPOIS, ANTES]), 'remarcar_agendamento')).executar).not.toHaveBeenCalled();
  });

  it('troca de nome sai; o resto do que a pessoa contou segue', async () => {
    const r = await rodar(banco(ANTES), 'atualizar_dados_lead', { nome: 'Outra Pessoa', formacao: 'Zootecnia' });
    expect(r.executar.mock.calls[0][1].input).toEqual({ formacao: 'Zootecnia' });
    expect((await rodar(banco(ANTES), 'atualizar_dados_lead', { nome: 'Outra' })).executar).not.toHaveBeenCalled();
  });

  it('"sem graduação" encerra a conversa sem arquivar o cadastro', async () => {
    for (const [nome, input] of [['pausa_ia', { tipo: 'sem_graduacao' }], ['verificar_compatibilidade_curso', {}]] as const) {
      const db = banco(ANTES);
      expect((await rodar(db, nome, input)).executar).toHaveBeenCalledOnce();
      expect(db.rpc).not.toHaveBeenCalled();
    }
  });

  it('parar de receber mensagem e pedir uma pessoa valem de qualquer um', async () => {
    for (const tipo of ['nao_perturbe', 'pausa']) {
      const db = banco(ANTES);
      await rodar(db, 'pausa_ia', { tipo });
      expect(db.rpc).toHaveBeenCalledWith('crm_set_pausa_ia', {});
    }
  });

  it('cadastro nascido na conversa: tudo como sempre', async () => {
    const r = await rodar(banco(DEPOIS), 'confirmar_agendamento', {}, { resultado: REVELADORA, agendamento_id: null });
    expect(r.saida.resultado).toBe(REVELADORA);
    expect((await rodar(banco(DEPOIS), 'atualizar_dados_lead', { nome: 'Ana' })).executar).toHaveBeenCalledOnce();
  });

  it('sem conseguir ler, fecha', async () => {
    for (const db of [banco(null), banco(DEPOIS, [], true)]) {
      expect((await rodar(db, 'remarcar_agendamento')).executar).not.toHaveBeenCalled();
    }
    expect((await identidadeDaConversa(banco(DEPOIS), null, 'sessao')).naoConfirmada).toBe(true);
  });
});
