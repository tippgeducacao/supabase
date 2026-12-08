import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { avaliarFicha, montarBlocoFicha, type Jornada } from './fichaAtendimento';
import type { CtxConversa } from './tools';

const mocks = vi.hoisted(() => ({ modelo: vi.fn(), ficha: vi.fn(), registrar: vi.fn() }));
vi.mock('./agente.ts', () => ({ chamarAnthropic: mocks.modelo }));
vi.mock('./fichaAtendimento.ts', async (original) => ({
  ...await original<typeof import('./fichaAtendimento')>(), carregarFicha: mocks.ficha, registrarNaJornada: mocks.registrar,
}));
let executar: typeof import('./tools').executarTool;
const contexto = (): CtxConversa => ({ telefone: '5511999990001', remotejid: '5511999990001@s.whatsapp.net',
  waAccountId: null, leadId: null, oportunidadeId: null, ficha: { inicioRodada: '2026-09-22T18:11:00Z' } });
const pedido = (id: string) => ({ id, name: 'verificar_compatibilidade_curso', input: {
  formacao_academica: 'Medicina Veterinária', curso_interesse: 'Sanidade Avícola',
  conclusao_graduacao_bruta: 'Médico Veterinário (a)',
} });
// A ficha do lead no banco de mentira: a ferramenta grava nela o que o lead respondeu e decide por ela.
function carregar(coleta: Jornada['coleta'] = { area_atuacao: 'formulação de dietas', atua_na_area: 'sim' }, cadastro = 'Médico Veterinário (a)') {
  const lead = { cadastro, jornada: { coleta } as Jornada };
  const ler = () => {
    const entrada = { cadastro: lead.cadastro, jornada: lead.jornada };
    const avaliacao = avaliarFicha(entrada);
    return { entrada, avaliacao, texto: montarBlocoFicha(entrada, avaliacao) };
  };
  mocks.ficha.mockImplementation(async () => ler());
  mocks.registrar.mockImplementation(async (_banco: unknown, _telefone: string, mutar: (j: Jornada) => Jornada) => {
    lead.jornada = mutar(lead.jornada);
    return lead.jornada;
  });
  return ler().avaliacao;
}
function banco() {
  return {
    rpc: vi.fn(async (nome: string, p: Record<string, unknown>) => {
      if (nome === 'crm_agente_elegibilidade_iniciar') return { data: { success: true,
        avaliacao_id: '10000000-0000-4000-8000-000000000001', curso_id: '20000000-0000-4000-8000-000000000001' }, error: null };
      if (nome === 'crm_agente_elegibilidade_finalizar') return { data: { success: true, decisao: p.p_decisao }, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    }),
    from: vi.fn((tabela: string) => {
      if (tabela !== 'cursos_pos_graduacao') throw new Error(`Tabela inesperada: ${tabela}`);
      return { select: () => ({ eq: () => ({ order: async () => ({ data: [{ pos_graduacao: 'Sanidade Avícola',
        pode_fazer: 'Medicina Veterinária', parcialmente_aceitas: '', status: 'ativo' }], error: null }) }) }) };
    }),
  };
}
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Rede externa não permitida neste teste'); }));
  ({ executarTool: executar } = await import('./tools'));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => { vi.resetAllMocks(); carregar(); });

describe('confirmação antes da matriz no piloto', () => {
  it('cadastro nomeado e atuação genérica devolvem pergunta direta, sem avaliar nem salvar aprovação', async () => {
    const b = banco(); const ctx = contexto();
    const r = await executar(b, pedido('confirmar'), ctx);
    expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', pergunta: 'só me confirma, sua graduação em Medicina Veterinária está concluída?', compativel: null });
    expect(ctx.perguntaFormacaoPendente).toBe('só me confirma, sua graduação em Medicina Veterinária está concluída?');
    expect(b.rpc).not.toHaveBeenCalled();
    expect(mocks.modelo).not.toHaveBeenCalled();
  });

  it('conclusão registrada permite a matriz Anthropic e mantém a validação da aprovação', async () => {
    carregar({ graduacao_concluida: 'sim' });
    mocks.modelo.mockResolvedValue({ content: [{ type: 'text', text: JSON.stringify({
      formacao_identificada: 'Medicina Veterinária', e_medico_veterinario: true,
      curso_solicitado: 'Sanidade Avícola', pode_cursar: true, compativel: true,
      curso_exclusivo_veterinario: true, curso_alternativo_recomendado: false,
      curso_alternativo: null, mensagem_para_lead: 'Formação compatível.', output: 'APROVADO',
    }) }] });
    const b = banco(); const ctx = contexto();
    expect(await executar(b, pedido('avaliar'), ctx)).toMatchObject({ output: 'APROVADO', elegibilidade_status: 'aprovado' });
    expect(mocks.modelo).toHaveBeenCalledOnce();
    expect(ctx.perguntaFormacaoPendente).toBeUndefined();
    expect(b.rpc).toHaveBeenCalledWith('crm_agente_elegibilidade_finalizar', expect.objectContaining({ p_decisao: 'aprovado' }));
  });

  it('falha encerra a tentativa, preserva a graduação e permite nova tentativa concreta', async () => {
    carregar({ graduacao_concluida: 'sim' });
    mocks.modelo.mockRejectedValue(new Error('Anthropic: saldo insuficiente no teste'));
    const b = banco(); const ctx = contexto();
    const primeira = await executar(b, pedido('primeira'), ctx);
    const repetida = await executar(b, pedido('repetida'), ctx);
    expect(primeira.output).toBe('FALHA_TECNICA');
    expect(primeira).toMatchObject({ checagem_em_andamento: false, nova_tentativa_agendada: false });
    expect(primeira.instrucao).toContain('TERMINOU COM FALHA');
    expect(primeira.instrucao).not.toContain('tente esta função de novo na próxima rodada');
    expect(JSON.stringify(primeira)).not.toContain('saldo insuficiente no teste');
    expect(repetida).toMatchObject({ id: 'repetida', output: 'FALHA_TECNICA', reutilizado_nesta_rodada: true });
    expect(ctx.compatibilidadeIndisponivel).toBe(true);
    expect(mocks.modelo).toHaveBeenCalledOnce();
    expect(b.rpc.mock.calls.filter(([nome]) => nome === 'crm_agente_elegibilidade_iniciar')).toHaveLength(1);
    await executar(b, pedido('nova-entrada'), contexto());
    expect(mocks.modelo).toHaveBeenCalledTimes(2);
  });

  it('guardas adicionais não alteram a checagem fora do piloto', async () => {
    const ctx = contexto(); delete ctx.ficha;
    mocks.modelo.mockRejectedValue(new Error('Indisponível no teste'));
    const r = await executar(banco(), pedido('legado'), ctx);
    expect(r.output).toBe('FALHA_TECNICA');
    expect(mocks.ficha).not.toHaveBeenCalled();
    expect(mocks.modelo).toHaveBeenCalledOnce();
    expect(ctx.compatibilidadeIndisponivel).toBeUndefined();
  });
});

// Caso Leandro (13/10/2026): engenheiro agrônomo em Cannabis Medicinal Veterinária. A conferência parou
// em "já se formou em Agronomia?", a matriz nunca rodou e o lead seguiu em follow-up e com vendedor atrás.
describe('pós exclusiva de veterinário e formação de outra área: a conclusão não precisa ser confirmada', () => {
  const agronomo = () => carregar({ graduacao: 'Agronomia' }, 'Engenheiro Agrônomo');
  const pedidoAgronomo = (id: string) => ({ id, name: 'verificar_compatibilidade_curso', input: {
    formacao_academica: 'Agronomia', curso_interesse: 'SANIDADE AVÍCOLA', conclusao_graduacao_bruta: 'Concluído',
  } });
  const matriz = (extra: Record<string, unknown>) => ({ content: [{ type: 'text', text: JSON.stringify({
    formacao_identificada: 'Engenharia Agronômica', e_medico_veterinario: false, curso_solicitado: 'Sanidade Avícola',
    pode_cursar: false, compativel: false, curso_exclusivo_veterinario: true, curso_alternativo_recomendado: false,
    curso_alternativo: null, mensagem_para_lead: 'Curso exclusivo.', output: 'REPROVADO', ...extra }) }] });

  it('a ficha ainda pediria a conclusão, mas a matriz roda e reprova', async () => {
    expect(agronomo().perguntaConfirmacaoFormacao).toBe('só me confirma, sua graduação em Agronomia está concluída?');
    mocks.modelo.mockResolvedValue(matriz({}));
    const b = banco(); const ctx = contexto();
    const r = await executar(b, pedidoAgronomo('exclusiva'), ctx);
    expect(r.output).not.toBe('CONFIRMAR_CONCLUSAO');
    expect(r).toMatchObject({ pode_cursar: false, curso_exclusivo_veterinario: true });
    expect(ctx.perguntaFormacaoPendente).toBeUndefined();
    expect(mocks.modelo).toHaveBeenCalledOnce();
    expect(b.rpc).toHaveBeenCalledWith('crm_agente_elegibilidade_finalizar', expect.objectContaining({ p_decisao: 'reprovado' }));
  });

  it('se a matriz aprovar mesmo assim, o veto da tabela reprova (25/11/2026)', async () => {
    agronomo();
    mocks.modelo.mockResolvedValue(matriz({ e_medico_veterinario: true, pode_cursar: true, compativel: true, output: 'APROVADO' }));
    const b = banco();
    const r = await executar(b, pedidoAgronomo('nao-aprova'), contexto());
    expect(r).toMatchObject({ pode_cursar: false, veto_so_veterinario: true, elegibilidade_status: 'reprovado' });
    expect(b.rpc).not.toHaveBeenCalledWith('crm_agente_elegibilidade_finalizar', expect.objectContaining({ p_decisao: 'aprovado' }));
  });

  it('veterinário no cadastro, ou pós aberta, seguem pedindo a confirmação', async () => {
    carregar();
    const r = await executar(banco(), pedido('vet'), contexto());
    expect(r.output).toBe('CONFIRMAR_CONCLUSAO');
    expect(mocks.modelo).not.toHaveBeenCalled();
  });
});
