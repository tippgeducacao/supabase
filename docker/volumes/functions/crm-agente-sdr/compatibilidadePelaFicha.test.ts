// Trava da correção de 07/12/2026: a verificação de compatibilidade decide pelo que o lead respondeu e
// está na ficha, nunca pelo que a IA declara na chamada nem pelo formulário.
//
// O defeito: a conclusão da graduação chegava num parâmetro da IA (contexto_qualificacao) e, sem ele, o
// código assumia "formado". Um lead que escreveu "não concluí nada" foi aprovado e teve reunião marcada.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FALTA_CONCLUSAO, FALTA_GRADUACAO, PERGUNTA_GRADUACAO, PERGUNTA_GRADUACAO_E_CONCLUSAO, PERGUNTA_TER_GRADUACAO, nomeDeGraduacao, oQueFalta,
  prepararAvaliacao,
  retornoFaltaDado,
} from './avaliacaoPelaFicha';
import { avaliarEvidenciaSemGraduacao } from './evidenciaFormacao';
import { despedidaDe, encerramentoDeclarado } from './encerramento';
import { avaliarFicha, montarBlocoFicha, type FichaCarregada, type Jornada } from './fichaAtendimento';
import type { Msg } from './historico';
import { PERGUNTA_ESTUDANTE_DO_CADASTRO } from './perguntaDeConclusao';
import type { CtxConversa } from './tools';

const mocks = vi.hoisted(() => ({ modelo: vi.fn(), ficha: vi.fn(), registrar: vi.fn() }));
vi.mock('./agente.ts', () => ({ chamarAnthropic: mocks.modelo }));
vi.mock('./fichaAtendimento.ts', async (original) => ({
  ...await original<typeof import('./fichaAtendimento')>(), carregarFicha: mocks.ficha, registrarNaJornada: mocks.registrar,
}));
let executar: typeof import('./tools').executarTool;
let MOTIVO_NA_AREA: string;

/** O lead no banco de mentira: o cadastro do formulário e a jornada, que a ferramenta lê e grava. */
let lead: { cadastro: string | null; jornada: Jornada };
function fichaDe(l: typeof lead): FichaCarregada {
  const entrada = { cadastro: l.cadastro, jornada: l.jornada };
  const avaliacao = avaliarFicha(entrada);
  return { entrada, avaliacao, texto: montarBlocoFicha(entrada, avaliacao) };
}
function comLead(cadastro: string | null, coleta: Jornada['coleta'] = {}) {
  lead = { cadastro, jornada: { coleta } };
}
const contexto = (historico: Msg[] = [], extra: Partial<CtxConversa> = {}): CtxConversa => ({
  telefone: '5511999990001', remotejid: '5511999990001@s.whatsapp.net', waAccountId: null, leadId: null, oportunidadeId: null,
  ficha: { inicioRodada: '2026-12-07T14:00:00Z' }, historicoConversa: historico, ...extra,
});
const pedido = (input: Record<string, unknown>, id = 'verif') => ({ id, name: 'verificar_compatibilidade_curso',
  input: { curso_interesse: 'Nutrição de Bovinos', ...input } });
function banco(opcoes: { respostaCurta?: boolean } = {}) {
  return {
    rpc: vi.fn(async (nome: string, p: Record<string, unknown>) => {
      if (nome === 'crm_agente_elegibilidade_iniciar') return { data: { success: true,
        avaliacao_id: '10000000-0000-4000-8000-000000000001', curso_id: '20000000-0000-4000-8000-000000000001' }, error: null };
      if (nome === 'crm_agente_elegibilidade_finalizar') return { data: { success: true, decisao: p.p_decisao }, error: null };
      if (nome === 'crm_set_pausa_ia') return { data: null, error: null };
      if (nome === 'crm_agente_arquivar_desinteresse') return { data: { arquivados: 1, nao_perturbe_marcados: 1 }, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    }),
    from: vi.fn((tabela: string) => {
      // A chave da resposta curta (crm_agente_sdr_config), ligada em produção desde 14/10/2026.
      if (tabela === 'crm_agente_sdr_config' && opcoes.respostaCurta) return { select: () => ({ eq: () => ({ maybeSingle: async () => ({
        data: { sem_graduacao_resposta_curta: true, sem_graduacao_resposta_curta_telefones: [] }, error: null }) }) }) };
      if (tabela !== 'cursos_pos_graduacao') throw new Error(`Tabela inesperada: ${tabela}`);
      return { select: () => ({ eq: () => ({ order: async () => ({ data: [{ pos_graduacao: 'Nutrição de Bovinos',
        pode_fazer: 'Medicina Veterinária, Zootecnia, Agronomia', parcialmente_aceitas: '', status: 'ativo' }], error: null }) }) }) };
    }),
  };
}
const chamadas = (b: ReturnType<typeof banco>, nome: string) => b.rpc.mock.calls.filter(([n]) => n === nome);
const matrizAprova = (formacao: string) => ({ content: [{ type: 'text', text: JSON.stringify({
  formacao_identificada: formacao, e_medico_veterinario: false, curso_solicitado: 'Nutrição de Bovinos', pode_cursar: true,
  compativel: true, curso_exclusivo_veterinario: false, curso_alternativo_recomendado: false, curso_alternativo: null,
  mensagem_para_lead: 'Formação compatível.', output: 'APROVADO' }) }] });
const disse = (content: string): Msg => ({ role: 'user', content });
const joao = (content: string): Msg => ({ role: 'assistant', content });

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Rede externa não permitida neste teste'); }));
  const tools = await import('./tools');
  executar = tools.executarTool;
  MOTIVO_NA_AREA = tools.MOTIVO_SEM_GRADUACAO_NA_AREA;
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  comLead(null);
  mocks.ficha.mockImplementation(async () => fichaDe(lead));
  mocks.registrar.mockImplementation(async (_banco: unknown, _telefone: string, mutar: (j: Jornada) => Jornada) => {
    lead.jornada = mutar(lead.jornada);
    return lead.jornada;
  });
  mocks.modelo.mockResolvedValue(matrizAprova('Zootecnia'));
});

describe('sem a conclusão respondida não existe aprovação', () => {
  it('caso de 07/12: graduação informada e "não concluí nada" devolvem o que falta, sem avaliar', async () => {
    const b = banco(); const ctx = contexto();
    const r = await executar(b, pedido({ formacao_academica: 'Zootecnia', conclusao_graduacao_bruta: 'Não concluí nada' }), ctx);
    expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', compativel: null, pode_cursar: null,
      falta: [FALTA_CONCLUSAO], pergunta: 'só me confirma, sua graduação em Zootecnia está concluída?' });
    expect(ctx.perguntaFormacaoPendente).toBe('só me confirma, sua graduação em Zootecnia está concluída?');
    expect(b.rpc).not.toHaveBeenCalled();
    expect(mocks.modelo).not.toHaveBeenCalled();
    // O que ele disse fica gravado: a próxima chamada parte daqui.
    expect(lead.jornada.coleta).toMatchObject({ graduacao: 'Zootecnia', tempo_formacao: 'Não concluí nada' });
    expect(lead.jornada.coleta?.graduacao_concluida).toBeUndefined();
  });

  it('o rótulo antigo da IA ("normal") não aprova mais ninguém', async () => {
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: 'Zootecnia', contexto_qualificacao: 'normal' }), contexto());
    expect(r.output).toBe('CONFIRMAR_CONCLUSAO');
    expect(chamadas(b, 'crm_agente_elegibilidade_iniciar')).toHaveLength(0);
  });

  it('o formulário não vale como resposta: "Médico Veterinário" no cadastro ainda pede a confirmação', async () => {
    comLead('Médico Veterinário (a)');
    const r = await executar(banco(), pedido({ formacao_academica: 'Medicina Veterinária' }), contexto());
    expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', pergunta: 'só me confirma, sua graduação em Medicina Veterinária está concluída?' });
    expect(mocks.modelo).not.toHaveBeenCalled();
  });

  it('"estudante" e "formado" não são nome de curso: com a ficha vazia, faltam as duas coisas', async () => {
    const r = await executar(banco(), pedido({ formacao_academica: 'estudante' }), contexto());
    expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', falta: [FALTA_GRADUACAO, FALTA_CONCLUSAO], pergunta: PERGUNTA_GRADUACAO_E_CONCLUSAO });
    expect(lead.jornada.coleta?.graduacao).toBeUndefined();
  });

  describe('faltam a graduação e a conclusão: uma pergunta só (decisão de 07/12)', () => {
    const primeira = async (b: ReturnType<typeof banco>, ctx: CtxConversa) => {
      const r = await executar(b, pedido({ formacao_academica: '' }, 'a'), ctx);
      expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', falta: [FALTA_GRADUACAO, FALTA_CONCLUSAO],
        pergunta: PERGUNTA_GRADUACAO_E_CONCLUSAO });
      expect(ctx.perguntaFormacaoPendente).toBe(PERGUNTA_GRADUACAO_E_CONCLUSAO);
      expect(String(r.instrucao)).toContain(PERGUNTA_GRADUACAO_E_CONCLUSAO);
      expect(b.rpc).not.toHaveBeenCalled();
    };

    it('ele responde as duas: a segunda chamada já avalia', async () => {
      const b = banco(); const ctx = contexto();
      await primeira(b, ctx);
      const r = await executar(b, pedido({ formacao_academica: 'Agronomia', graduacao_concluida: 'sim' }, 'b'), ctx);
      expect(r.output).toBe('APROVADO');
    });

    it('ele responde só a graduação: a função pede só a conclusão', async () => {
      const b = banco(); const ctx = contexto();
      await primeira(b, ctx);
      const r = await executar(b, pedido({ formacao_academica: 'Agronomia' }, 'b'), ctx);
      expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', falta: [FALTA_CONCLUSAO], pergunta: 'só me confirma, sua graduação em Agronomia está concluída?' });
    });

    it('ele responde só a conclusão: a função pede só a graduação', async () => {
      const b = banco(); const ctx = contexto();
      await primeira(b, ctx);
      const r = await executar(b, pedido({ formacao_academica: '', graduacao_concluida: 'sim' }, 'b'), ctx);
      expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', falta: [FALTA_GRADUACAO], pergunta: PERGUNTA_GRADUACAO });
      expect(mocks.modelo).not.toHaveBeenCalled();
    });

    it('o formulário diz "Estudante": pergunta o curso e quando se forma, sem perguntar se já se formou', async () => {
      comLead('Estudante');
      const r = await executar(banco(), pedido({ formacao_academica: 'Estudante' }), contexto());
      expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', falta: [FALTA_GRADUACAO, FALTA_CONCLUSAO], pergunta: PERGUNTA_ESTUDANTE_DO_CADASTRO });
    });
  });

  it('ficha indisponível é falha fechada: nada aprovado', async () => {
    mocks.ficha.mockResolvedValue(null);
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: 'Zootecnia', graduacao_concluida: 'sim' }), contexto());
    expect(r.output).toBe('FALHA_TECNICA');
    expect(chamadas(b, 'crm_agente_elegibilidade_finalizar')).toHaveLength(0);
  });
});

describe('a ferramenta grava a resposta do lead e decide pela ficha', () => {
  it('na resposta dele, a nova chamada grava a conclusão e a avaliação roda', async () => {
    const b = banco(); const ctx = contexto();
    await executar(b, pedido({ formacao_academica: 'Zootecnia' }, 'primeira'), ctx);
    const r = await executar(b, pedido({ formacao_academica: 'Zootecnia', graduacao_concluida: 'sim' }, 'segunda'), contexto());
    expect(lead.jornada.coleta).toMatchObject({ graduacao: 'Zootecnia', graduacao_concluida: 'sim' });
    expect(r).toMatchObject({ output: 'APROVADO', elegibilidade_status: 'aprovado' });
    expect(mocks.modelo).toHaveBeenCalledOnce();
    // A decisão registrada usa o que está na ficha, com o rótulo que o código escolheu.
    expect(chamadas(b, 'crm_agente_elegibilidade_iniciar')[0][1]).toMatchObject({ p_dados: expect.objectContaining({
      formacao_academica: 'Zootecnia', contexto_qualificacao: 'normal' }) });
  });

  it('conclusão já registrada antes (atualizar_dados_lead) dispensa repetir na chamada', async () => {
    comLead(null, { graduacao: 'Zootecnia', graduacao_concluida: 'sim' });
    const r = await executar(banco(), pedido({ formacao_academica: 'Zootecnia' }), contexto());
    expect(r.output).toBe('APROVADO');
  });

  it('quem ainda cursa segue a régua da data, lida pelo código', async () => {
    const b = banco();
    const fora = await executar(b, pedido({ formacao_academica: 'Zootecnia', graduacao_concluida: 'cursando',
      conclusao_graduacao_bruta: 'me formo em janeiro de 2031', conclusao_graduacao: '01/2031' }, 'fora'), contexto());
    expect(fora.output).toBe('REPROVADO_PRAZO');
    comLead(null);
    const posicao = await executar(b, pedido({ formacao_academica: 'Zootecnia', graduacao_concluida: 'cursando',
      conclusao_graduacao_bruta: '5º período' }, 'posicao'), contexto());
    expect(posicao.output).toBe('PRECISA_DATA_CONCLUSAO');
    expect(mocks.modelo).not.toHaveBeenCalled();
    expect(chamadas(b, 'crm_agente_elegibilidade_finalizar').map(([, p]) => p.p_decisao)).not.toContain('aprovado');
  });

  it('área e objetivo seguem para a decisão registrada sem mudar o veredito', async () => {
    comLead(null, { graduacao: 'Zootecnia', graduacao_concluida: 'sim' });
    const r = await executar(banco(), pedido({ formacao_academica: 'Zootecnia', area_trabalho: 'confinamento',
      objetivos_profissionais: 'crescer na fazenda' }), contexto());
    expect(r.output).toBe('APROVADO');
  });
});

describe('lead sem graduação: a saída é da ferramenta, em código', () => {
  const HISTORICO = [joao(PERGUNTA_TER_GRADUACAO), disse('Nunca cursei faculdade.')];

  it('sem a declaração dele no histórico, "nao" não encerra nada: devolve a pergunta', async () => {
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: 'nenhuma', graduacao_concluida: 'nao' }), contexto([disse('Trabalho com gado.')]));
    expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', pergunta: PERGUNTA_TER_GRADUACAO });
    expect(lead.jornada.coleta?.graduacao_concluida).toBeUndefined();
    expect(b.rpc).not.toHaveBeenCalled();
  });

  it('o "não" curto à pergunta da própria função encerra: a função não repete a pergunta', async () => {
    const b = banco({ respostaCurta: true });
    const r = await executar(b, pedido({ formacao_academica: '', graduacao_concluida: 'nao' }),
      contexto([disse('Trabalho com gado.'), joao(PERGUNTA_TER_GRADUACAO), disse('não')]));
    expect(r).toMatchObject({ output: 'SEM_GRADUACAO', status: 'pausado', arquivado: true });
    expect(encerramentoDeclarado(r)).toMatchObject({ tool: 'pausa_ia', input: { tipo: 'sem_graduacao' } });
  });

  it('trabalha na área: a IA para, o lead NÃO é arquivado e fica com quem atende', async () => {
    comLead(null, { atua_na_area: 'sim' });
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: 'nenhuma', graduacao_concluida: 'nao' }), contexto(HISTORICO));
    expect(r).toMatchObject({ output: 'SEM_GRADUACAO', pode_cursar: false, status: 'pausado', arquivado: false,
      motivo_saida: 'sem_graduacao_na_area' });
    expect(chamadas(b, 'crm_set_pausa_ia')[0][1]).toMatchObject({ p_pausa: true, p_motivo: MOTIVO_NA_AREA });
    expect(chamadas(b, 'crm_agente_arquivar_desinteresse')).toHaveLength(0);
    expect(mocks.modelo).not.toHaveBeenCalled();
    // A despedida é fixa e não oferece outro curso.
    const fala = despedidaDe(encerramentoDeclarado(r));
    expect(fala).toMatch(/alguém do time/);
    expect(fala).not.toMatch(/extens|curso livre|aula/i);
    // "nenhuma" não vira nome de graduação na ficha.
    expect(lead.jornada.coleta?.graduacao).toBeUndefined();
  });

  it('não trabalha na área: arquivado como antes', async () => {
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: 'nenhuma', graduacao_concluida: 'nao' }), contexto(HISTORICO));
    expect(r).toMatchObject({ output: 'SEM_GRADUACAO', status: 'pausado', arquivado: true, motivo_saida: 'sem_graduacao' });
    expect(chamadas(b, 'crm_agente_arquivar_desinteresse')).toHaveLength(1);
    expect(encerramentoDeclarado(r)).toMatchObject({ tool: 'pausa_ia', input: { tipo: 'sem_graduacao' } });
    expect(chamadas(b, 'crm_agente_elegibilidade_finalizar').map(([, p]) => p.p_decisao)).not.toContain('aprovado');
  });

  it('"sem graduação" que já estava na ficha passa pela mesma conferência do histórico', async () => {
    comLead(null, { graduacao_concluida: 'nao' });
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: '' }), contexto([disse('Sou técnico agrícola.')]));
    expect(r.output).toBe('CONFIRMAR_CONCLUSAO');
    expect(chamadas(b, 'crm_set_pausa_ia')).toHaveLength(0);
  });

  it('IA de aula (só informa): devolve o fato e não encerra o atendimento', async () => {
    const b = banco();
    const r = await executar(b, pedido({ formacao_academica: 'nenhuma', graduacao_concluida: 'nao' }), contexto(HISTORICO, { soInformar: true }));
    expect(r.output).toBe('SEM_GRADUACAO');
    expect(encerramentoDeclarado(r)).toBeNull();
    expect(chamadas(b, 'crm_set_pausa_ia')).toHaveLength(0);
  });
});

// O laboratório e o simulador com ferramentas reais rodam o executor de verdade com um telefone que não
// existe no banco. Sem a ficha em memória a resposta do lead não teria onde ficar e a função perguntaria
// a graduação para sempre.
describe('ensaio (modoTeste): a ficha é a do simulador, em memória', () => {
  const ensaio = (historico: Msg[] = []) => {
    const fichaDeTeste = { cadastro: null as string | null, jornada: {} as Jornada };
    return { fichaDeTeste, ctx: contexto(historico, { modoTeste: true, fichaDeTeste }) };
  };

  it('grava a resposta na memória, aprova pela ficha e não lê nem grava o lead no banco', async () => {
    const b = banco(); const { ctx, fichaDeTeste } = ensaio();
    const falta = await executar(b, pedido({ formacao_academica: 'Zootecnia' }, 'a'), ctx);
    expect(falta).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', pergunta: 'só me confirma, sua graduação em Zootecnia está concluída?' });
    const r = await executar(b, pedido({ formacao_academica: 'Zootecnia', graduacao_concluida: 'sim' }, 'b'), ctx);
    expect(r).toMatchObject({ output: 'APROVADO', elegibilidade_simulada: true });
    expect(fichaDeTeste.jornada.coleta).toMatchObject({ graduacao: 'Zootecnia', graduacao_concluida: 'sim' });
    expect(mocks.registrar).not.toHaveBeenCalled();
    expect(mocks.ficha).not.toHaveBeenCalled();
    expect(b.rpc).not.toHaveBeenCalled();
  });

  it('sem graduação no ensaio: declara a saída e não pausa nem arquiva ninguém', async () => {
    const b = banco(); const { ctx, fichaDeTeste } = ensaio([joao(PERGUNTA_TER_GRADUACAO), disse('Nunca cursei faculdade.')]);
    fichaDeTeste.jornada = { coleta: { atua_na_area: 'sim' } };
    const r = await executar(b, pedido({ formacao_academica: '', graduacao_concluida: 'nao' }), ctx);
    expect(r).toMatchObject({ output: 'SEM_GRADUACAO', simulado: true });
    expect(encerramentoDeclarado(r)).toMatchObject({ tool: 'pausa_ia', input: { tipo: 'sem_graduacao_na_area' } });
    expect(b.rpc).not.toHaveBeenCalled();
  });
});

describe('peças puras (as mesmas do executor e do simulador)', () => {
  it.each(['estudante', 'Formada', 'graduação', 'cursando', 'superior completo', 'Sem formação superior', 'nenhuma', 'não', ''])(
    'não é nome de graduação: "%s"', (v) => expect(nomeDeGraduacao(v)).toBe(''));
  it.each(['Zootecnia', 'Medicina Veterinária', 'Engenharia Agronômica'])('é nome de graduação: %s', (v) => expect(nomeDeGraduacao(v)).toBe(v));

  it('o que falta: as duas coisas numa pergunta só; uma só, a pergunta dela; com tudo respondido, nada', () => {
    comLead(null);
    expect(oQueFalta(prepararAvaliacao(fichaDe(lead), null, 'X'), '')).toEqual({
      falta: [FALTA_GRADUACAO, FALTA_CONCLUSAO], pergunta: 'qual é a sua graduação, e vc já se formou?' });
    comLead(null, { graduacao_concluida: 'sim' });
    expect(oQueFalta(prepararAvaliacao(fichaDe(lead), null, 'X'), '')).toEqual({ falta: [FALTA_GRADUACAO], pergunta: 'qual é a sua graduação?' });
    comLead(null, { graduacao: 'Agronomia' });
    expect(oQueFalta(prepararAvaliacao(fichaDe(lead), null, 'X'), 'Agronomia')).toEqual({ falta: [FALTA_CONCLUSAO], pergunta: 'só me confirma, sua graduação em Agronomia está concluída?' });
    comLead(null, { graduacao: 'Agronomia', graduacao_concluida: 'sim' });
    expect(oQueFalta(prepararAvaliacao(fichaDe(lead), null, 'X'), 'Agronomia')).toBeNull();
  });

  it('a pergunta de "tem graduação" é uma que a leitura da resposta curta reconhece', () => {
    for (const resposta of ['não', 'nunca', 'não fiz', 'nenhuma', 'só ensino médio', 'não tenho graduação']) {
      const historico = [disse('Trabalho com gado.'), joao(PERGUNTA_TER_GRADUACAO), disse(resposta)];
      expect(avaliarEvidenciaSemGraduacao(historico, { respostaCurta: true }).autorizada, resposta).toBe(true);
    }
    // Quem ainda cursa não vira "sem graduação".
    for (const resposta of ['ainda não', 'tô cursando', 'sim, veterinária']) {
      const historico = [joao(PERGUNTA_TER_GRADUACAO), disse(resposta)];
      expect(avaliarEvidenciaSemGraduacao(historico, { respostaCurta: true }).autorizada, resposta).toBe(false);
    }
  });

  it('a orientação de rechamada aponta o parâmetro do dado que falta', () => {
    expect(String(retornoFaltaDado(FALTA_GRADUACAO, PERGUNTA_GRADUACAO).instrucao)).toContain('em formacao_academica');
    const asDuas = retornoFaltaDado([FALTA_GRADUACAO, FALTA_CONCLUSAO], PERGUNTA_GRADUACAO_E_CONCLUSAO);
    expect(asDuas.falta).toEqual([FALTA_GRADUACAO, FALTA_CONCLUSAO]);
    expect(String(asDuas.resultado)).toContain(`${FALTA_GRADUACAO} e ${FALTA_CONCLUSAO}`);
    expect(String(asDuas.instrucao)).toMatch(/em formacao_academica.*em graduacao_concluida/);
    const conclusao = String(retornoFaltaDado(FALTA_CONCLUSAO, 'só me confirma, sua graduação em Agronomia está concluída?').instrucao);
    expect(conclusao).toContain('em graduacao_concluida');
    expect(conclusao).not.toContain('formacao_academica');
  });

  it('o retorno de "falta um dado" não aprova nem recusa, e na IA de aula vai sem a ordem', () => {
    const r = retornoFaltaDado(FALTA_CONCLUSAO, 'só me confirma, sua graduação em Agronomia está concluída?');
    expect(r).toMatchObject({ output: 'CONFIRMAR_CONCLUSAO', compativel: null, pode_cursar: null, falta: [FALTA_CONCLUSAO] });
    expect(String(r.instrucao)).toContain('graduacao_concluida');
    const soFato = retornoFaltaDado(FALTA_CONCLUSAO, 'só me confirma, sua graduação em Agronomia está concluída?', true);
    expect(soFato.instrucao).toBeUndefined();
    expect(soFato.pergunta).toBeUndefined();
  });
});
