import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { limparCacheContas } from './conta';
import { FALA_AGORA_NAO, FALA_AGORA_NAO_COM_LINK, LINK_DA_ESCOLA, MODELO_DO_LINK, PERGUNTA_DA_ESCOLA } from './fluxoDaEscola';

const fronteiras = vi.hoisted(() => ({
  from: vi.fn(), rpc: vi.fn(), buscarLead: vi.fn(), criarLead: vi.fn(), atualizarLead: vi.fn(),
  prepararMensagem: vi.fn(), chamarPrincipal: vi.fn(), chamarRouter: vi.fn(), enviar: vi.fn(),
  registrar: vi.fn(), bufferInserir: vi.fn(), buffer: [] as { id: number; payload: Record<string, unknown> }[],
  pausaNoDebounce: false,
  raciocinioEncadeado: false,
  executar: vi.fn(), tools: vi.fn(), gravar: vi.fn(), historico: vi.fn(),
  humanizar: vi.fn(), horarios: vi.fn(), conversa: vi.fn(), fatos: vi.fn(),
  sincronizarAudio: vi.fn(), provedorOpenai: vi.fn(), lunaTelefones: [] as string[], claudeTelefones: [] as string[], lunaDelay: 0 as number | null,
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.50.3', () => ({
  createClient: () => ({ from: fronteiras.from, rpc: fronteiras.rpc }),
}));
vi.mock('./historico.ts', async (original) => ({
  ...await original<typeof import('./historico')>(),
  buscarLead: fronteiras.buscarLead, criarLead: fronteiras.criarLead, atualizarLead: fronteiras.atualizarLead,
  carregarHistorico: fronteiras.historico, gravarMensagem: fronteiras.gravar,
}));
vi.mock('./agente.ts', () => ({
  carregarTools: fronteiras.tools, chamarAgentePrincipal: fronteiras.chamarPrincipal, chamarRouter: fronteiras.chamarRouter,
  provedorOpenai: fronteiras.provedorOpenai,
  provedorAnthropicModelo: (modelo: string, esforco?: string) => ({ nome: 'anthropic', formato: 'anthropic', base: 'https://api.anthropic.com', chave: 'k', modelo, ...(esforco ? { esforco } : {}) }),
}));
vi.mock('./tools.ts', () => ({ executarTool: fronteiras.executar, montarToolResults: (outputs: { id: string }[]) => outputs.map((o) => ({
  type: 'tool_result', tool_use_id: o.id, content: JSON.stringify(o),
})) }));
vi.mock('./midia.ts', () => ({ prepararMensagem: fronteiras.prepararMensagem }));
vi.mock('./sincronizacaoAudio.ts', () => ({
  aguardarAudiosDoHistorico: fronteiras.sincronizarAudio, contarAudiosPendentes: vi.fn(),
}));
vi.mock('./saida.ts', () => ({
  enviarResposta: fronteiras.enviar, conversaTexto: fronteiras.conversa, horariosInventados: fronteiras.horarios,
  humanizarTexto: fronteiras.humanizar, removerRaciocinioVazado: (t: string) => t,
}));
vi.mock('./roteadorDeEtapa.ts', async (original) => ({ ...await original<object>(), chamarFatosDaEtapa: fronteiras.fatos }));
vi.mock('./followup.ts', () => ({ rodarEsteiraFollowup: vi.fn() }));
const silencio = vi.hoisted(() => ({ ate: null as Date | null }));
vi.mock('../_shared/silencioNoturno.ts', () => ({ silencioAte: async () => silencio.ate }));
vi.mock('./followup-template.ts', () => ({ rodarEsteiraFollowupTemplate: vi.fn() }));
vi.mock('./eventos.ts', () => ({
  criarTelemetria: () => ({ rodadaId: 'rodada-sintetica', registrar: fronteiras.registrar }),
  resumir: (valor: unknown) => valor,
}));

let handler: (req: Request) => Promise<Response>;
const leadAtivo = { remotejid: '5511999990001@s.whatsapp.net', iniciar_atendimento: true, pausa_ia: false };
const payload = {
  direcao: 'inbound', from_me: false, telefone: '5511999990001', remotejid: leadAtivo.remotejid,
  id: 'wamid.SINTETICO.PAUSA', conteudo: 'Sou veterinária formada.', tipo: 'text',
};

async function chamar(extra: Record<string, unknown> = {}) {
  return await handler(new Request('https://edge.invalid/crm-agente-sdr', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer chave-servico-teste' }, body: JSON.stringify({ ...payload, ...extra }),
  }));
}
function semResposta() {
  expect(fronteiras.chamarPrincipal).not.toHaveBeenCalled();
  expect(fronteiras.chamarRouter).not.toHaveBeenCalled();
  expect(fronteiras.enviar).not.toHaveBeenCalled();
  expect(fronteiras.atualizarLead).not.toHaveBeenCalled();
}

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (chave: string) => {
      if (chave === 'SUPABASE_URL') return 'https://supabase.invalid';
      if (chave === 'SUPABASE_SERVICE_ROLE_KEY') return 'chave-servico-teste';
      return '';
    } },
    serve: (fn: typeof handler) => { handler = fn; },
  });
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Rede não autorizada neste teste'); }));
  await import('./index');
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.resetAllMocks();
  silencio.ate = null;
  fronteiras.buffer = [];
  fronteiras.pausaNoDebounce = false;
  fronteiras.raciocinioEncadeado = false;
  fronteiras.lunaTelefones = [];
  fronteiras.claudeTelefones = [];
  fronteiras.lunaDelay = 0;
  fronteiras.sincronizarAudio.mockResolvedValue({ estado: 'pronto', esperouMs: 0, pendentes: 0 });
  fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo });
  fronteiras.prepararMensagem.mockResolvedValue({ mensagem: payload.conteudo });
  fronteiras.rpc.mockImplementation(async (nome: string) => {
    if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: false }, error: null };
    if (nome === 'crm_e_aluno_telefone') return { data: false, error: null };
    if (nome === 'crm_agente_sdr_lock_claim') return { data: false, error: null };
    throw new Error(`RPC inesperada: ${nome}`);
  });
  fronteiras.from.mockImplementation((tabela: string) => {
    if (tabela === 'crm_agente_sdr_config') return {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { teste_telefones: [], luna_telefones: fronteiras.lunaTelefones, claude_telefones: fronteiras.claudeTelefones, luna_delay_segundos: fronteiras.lunaDelay, openai_raciocinio_encadeado: fronteiras.raciocinioEncadeado }, error: null }) }) }),
    };
    if (tabela === 'crm_pipeline_settings') return {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { agente_sdr_delay_segundos: 0 }, error: null }) }) }),
    };
    if (tabela === 'cliente_ppg_leads_sdr') return {
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { pausa_ia: fronteiras.pausaNoDebounce }, error: null }) }) }),
      update: () => ({ in: async () => ({ error: null }) }),
    };
    if (tabela === 'crm_agente_sdr_buffer') return {
      insert: fronteiras.bufferInserir.mockImplementation(async (linha: { payload: Record<string, unknown> }) => {
        fronteiras.buffer.push({ id: 1, payload: linha.payload });
        return { error: null };
      }),
      select: () => ({ eq: () => ({ order: async () => ({ data: [...fronteiras.buffer], error: null }) }) }),
      delete: () => ({ in: async () => { fronteiras.buffer = []; return { error: null }; } }),
    };
    if (tabela === 'crm_agente_sdr_lock') return { delete: () => ({ eq: async () => ({ error: null }) }) };
    throw new Error(`Tabela inesperada: ${tabela}`);
  });
});

describe('entrada HTTP: memória da pausa antes de mídia, buffer e LLM', () => {
  it.each([true, false])('barra mensagem recebida em pausa, mesmo após despausar: pausa atual=%s', async (pausaAtual) => {
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, pausa_ia: pausaAtual });
    fronteiras.rpc.mockResolvedValue({ data: { estado: 'pausa', gravada: true }, error: null });
    const resposta = await chamar();
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ ok: true, skip: 'mensagem_recebida_em_pausa' });
    expect(fronteiras.rpc).toHaveBeenCalledExactlyOnceWith('crm_sdr_registrar_entrada', {
      p_wa_message_id: payload.id, p_remotejid: payload.remotejid, p_mensagem: null, p_pausa_observada: pausaAtual,
    });
    expect(fronteiras.prepararMensagem).not.toHaveBeenCalled();
    expect(fronteiras.bufferInserir).not.toHaveBeenCalled();
    semResposta();
  });

  it('sem a chave de serviço nem o segredo de follow-up, a entrada recusa (29/10/2026)', async () => {
    const semChave = await handler(new Request('https://edge.invalid/crm-agente-sdr', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }));
    expect(semChave.status).toBe(401);
    const chaveErrada = await handler(new Request('https://edge.invalid/crm-agente-sdr', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer outra-coisa' }, body: JSON.stringify(payload),
    }));
    expect(chaveErrada.status).toBe(401);
  });

  it('cria lead novo da campanha antes de exigir identidade SDR da primeira mensagem', async () => {
    fronteiras.buscarLead.mockResolvedValueOnce(null).mockResolvedValue({ ...leadAtivo });
    const resposta = await chamar({ agente_ia_persona: 'campanha_direta' });
    expect(resposta.status).toBe(200);
    expect(fronteiras.criarLead).toHaveBeenCalledExactlyOnceWith(expect.anything(), payload.remotejid);
    expect(fronteiras.rpc.mock.calls.some(([nome]) => nome === 'crm_sdr_registrar_entrada')).toBe(false);
    expect(fronteiras.prepararMensagem).toHaveBeenCalledOnce();
    expect(fronteiras.bufferInserir).toHaveBeenCalledOnce();
    semResposta(); // outro worker segura o lock: o teste para antes da rodada.
  });

  it('preserva o lote drenado quando a pausa é aplicada durante o debounce', async () => {
    fronteiras.pausaNoDebounce = true;
    fronteiras.rpc.mockImplementation(async (nome: string, parametros: Record<string, unknown>) => {
      if (nome === 'crm_sdr_registrar_entrada') return {
        data: { estado: parametros.p_pausa_observada ? 'pausa' : 'ativa', gravada: Boolean(parametros.p_mensagem) }, error: null,
      };
      if (nome === 'crm_e_aluno_telefone') return { data: false, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
    expect((await chamar()).status).toBe(200);
    expect(fronteiras.rpc).toHaveBeenCalledWith('crm_sdr_registrar_entrada', {
      p_wa_message_id: payload.id, p_remotejid: payload.remotejid,
      p_mensagem: { role: 'user', content: payload.conteudo }, p_pausa_observada: true,
    });
    expect(fronteiras.registrar).toHaveBeenCalledWith('envio_abortado_pausa', { onde: 'pos_debounce', mensagens_preservadas: 1 });
    expect(fronteiras.buffer).toEqual([]);
    semResposta();
  });

  it('persona do assistente pedagógico (aluno) nunca vira João, nem como qualificador', async () => {
    const resposta = await chamar({ agente_ia_persona: 'aluno', wa_account_id: 'conta-do-suporte-ao-aluno' });
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual({ ok: true, skip: 'persona_de_outro_agente' });
    expect(fronteiras.rpc).not.toHaveBeenCalled();
    expect(fronteiras.buscarLead).not.toHaveBeenCalled();
    expect(fronteiras.bufferInserir).not.toHaveBeenCalled();
    semResposta();
  });

  it('reinjeção SEM persona pela conta do aluno ou do RH também não vira João (a persona vem da conta)', async () => {
    // O reconciliador manda só o wa_account_id: a persona do payload não existe nesse caminho.
    const base = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => tabela === 'crm_whatsapp_accounts'
      ? { select: async () => ({ data: [
        { id: 'conta-3250', agente_ia_persona: 'aluno' },
        { id: 'conta-rh', agente_ia_persona: 'rh' },
        { id: 'conta-joao', agente_ia_persona: 'qualificador' },
      ], error: null }) }
      : base(tabela));
    for (const conta of ['conta-3250', 'conta-rh']) {
      const resposta = await chamar({ wa_account_id: conta, reconciliado: true });
      expect(await resposta.json()).toEqual({ ok: true, skip: 'persona_de_outro_agente' });
    }
    expect(fronteiras.rpc).not.toHaveBeenCalled();
    expect(fronteiras.buscarLead).not.toHaveBeenCalled();
    expect(fronteiras.bufferInserir).not.toHaveBeenCalled();
    semResposta();
    // A conta comercial segue o caminho normal (chega na memória de entrada).
    await chamar({ wa_account_id: 'conta-joao', reconciliado: true });
    expect(fronteiras.buscarLead).toHaveBeenCalled();
  });

  it('falha fechada antes da mídia se a memória não puder confirmar a origem', async () => {
    fronteiras.rpc.mockResolvedValue({ data: null, error: { message: 'RPC sintética indisponível' } });
    const resposta = await chamar();
    expect(resposta.status).toBe(503);
    expect(await resposta.json()).toEqual({ error: 'historico_entrada_indisponivel' });
    expect(fronteiras.prepararMensagem).not.toHaveBeenCalled();
    semResposta();
  });
});

describe('loop HTTP do SDR: recuperação de material', () => {
  it('pausa bloqueada mantém atendimento, suprime despedida falsa e passa histórico real ao executor', async () => {
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, modo_recontato: true, nome: 'Visitante' });
    const historico = [{ role: 'assistant', content: 'Em qual área você atua hoje?' }, { role: 'user', content: 'Nenhuma. Pretendo atuar em Qualidade.' }];
    fronteiras.historico.mockResolvedValue(historico);
    fronteiras.tools.mockResolvedValue([]);
    fronteiras.humanizar.mockImplementation((t: string) => t);
    fronteiras.horarios.mockReturnValue([]);
    fronteiras.conversa.mockReturnValue('');
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: true }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (['crm_e_aluno_telefone', 'crm_esta_na_escola', 'crm_agente_sdr_lock_renovar'].includes(nome)) return { data: false, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
    const anterior = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      if (tabela !== 'crm_whatsapp_messages') return anterior(tabela);
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: async () => ({ data: [], error: null }) };
      return q;
    });
    fronteiras.executar.mockResolvedValue({ id: 'pausa-1', status: 'bloqueado', codigo: 'SEM_EVIDENCIA_SEM_GRADUACAO' });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ content: [
      { type: 'text', text: 'Sem graduação você não pode entrar na pós.' },
      { type: 'tool_use', id: 'pausa-1', name: 'pausa_ia', input: { tipo: 'sem_graduacao' } },
    ] }).mockResolvedValueOnce({ content: [{ type: 'text', text: 'O que te interessou na aula?' }] });
    expect((await chamar({ wa_account_id: 'conta-sintetica', agente_ia_persona: 'recontato' })).status).toBe(200);
    expect(fronteiras.executar.mock.calls[0][2].historicoConversa).toEqual(historico);
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls[0][1]).toBe('O que te interessou na aula?');
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
    expect(fronteiras.enviar.mock.calls[0][4]).toBeTypeOf('function');
  });

  it('relê a falha assíncrona e envia a pergunta para continuar, sem pausar', async () => {
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, modo_recontato: true, nome: 'Ana', curso_interesse_original: 'Curso de teste' });
    fronteiras.historico.mockResolvedValue([{ role: 'user', content: 'Não recebi o cronograma. Pode reenviar?' }]);
    fronteiras.tools.mockResolvedValue([]);
    fronteiras.humanizar.mockImplementation((t: string) => t);
    fronteiras.horarios.mockReturnValue([]);
    fronteiras.conversa.mockReturnValue('');
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: true }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (['crm_e_aluno_telefone', 'crm_esta_na_escola', 'crm_agente_sdr_lock_renovar'].includes(nome)) return { data: false, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
    let status = 'sent';
    const anterior = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      if (tabela !== 'crm_whatsapp_messages') return anterior(tabela);
      const query = {
        select: () => query, eq: () => query, in: () => query, order: () => query,
        limit: async () => ({ data: [{ wa_message_id: 'wamid.material', tipo: 'document', status_entrega: status,
          anexos: [{ filename: 'cronograma.pdf' }], erro: status === 'failed' ? { errors: [{ code: 131053 }] } : null }], error: null }),
      };
      return query;
    });
    fronteiras.chamarPrincipal
      .mockResolvedValueOnce({ content: [{ type: 'tool_use', id: 'envio-1', name: 'envia_informacoes', input: { curso_escolhido: 'Curso de teste', conteudo: 'cronograma' } }] })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: 'não estou conseguindo enviar o cronograma pelo WhatsApp agora. enquanto isso, podemos continuar com o agendamento?' }] });
    fronteiras.executar.mockImplementation(async (_banco, tool, ctx) => {
      if (tool.name === 'envia_informacoes') {
        status = 'failed';
        const retorno = { id: tool.id, cronograma_status: 'falhou', cronograma_enviado: false, resultado: 'Falha do arquivo' };
        ctx.enviosMateriais = new Map([['curso', retorno]]);
        return retorno;
      }
      return { id: tool.id, status: 'pausado' };
    });
    const resp = await chamar({ wa_account_id: 'conta-sintetica', agente_ia_persona: 'recontato' });
    expect(resp.status).toBe(200);
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].contextoEntregaMateriais).toContain('"status":"aceito"');
    expect(fronteiras.chamarPrincipal.mock.calls[1][0].contextoEntregaMateriais).toContain('"status":"falhou"');
    expect(fronteiras.executar).toHaveBeenCalledTimes(1);
    expect(fronteiras.chamarPrincipal.mock.calls[1][0].promptAgente).toContain('FALHA NO MATERIAL NÃO ENCERRA O ATENDIMENTO');
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls[0][1]).toBe('não estou conseguindo enviar o cronograma pelo WhatsApp agora. enquanto isso, podemos continuar com o agendamento?');
  });
});

// 23/12/2026, pedido do Gustavo: das 22:00 às 06:30 a IA não responde; a mensagem espera na fila até de manhã.
describe('SDR: silêncio da noite', () => {
  beforeEach(() => {
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: false }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (['crm_e_aluno_telefone', 'crm_agente_sdr_lock_renovar'].includes(nome)) return { data: false, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
  });
  it('a mensagem entra na fila e fica nela: sem modelo, sem envio e sem rodada', async () => {
    silencio.ate = new Date('2026-12-24T09:30:00Z');
    expect((await chamar()).status).toBe(200);
    semResposta();
    expect(fronteiras.buffer).toHaveLength(1);
    expect(fronteiras.buffer[0].payload).toMatchObject({ mensagem: payload.conteudo, msg_id: payload.id });
    expect(fronteiras.registrar).toHaveBeenCalledWith('silencio_noturno', { responde_em: '2026-12-24T09:30:00.000Z' });
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'rodada_fim' || tipo === 'erro')).toBe(false);
  });
});

describe('SDR: texto de ferramenta nunca vira despedida', () => {
  beforeEach(() => {
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, modo_recontato: true, nome: 'Visitante' });
    fronteiras.historico.mockResolvedValue([{ role: 'user', content: 'Pode retirar' }]);
    fronteiras.tools.mockResolvedValue([{ name: 'pausa_ia' }]);
    fronteiras.humanizar.mockImplementation((t: string) => t);
    fronteiras.horarios.mockReturnValue([]);
    fronteiras.conversa.mockReturnValue('Pode retirar');
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: true }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (['crm_e_aluno_telefone', 'crm_esta_na_escola', 'crm_agente_sdr_lock_renovar'].includes(nome)) return { data: false, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
    const anterior = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      if (tabela !== 'crm_whatsapp_messages') return anterior(tabela);
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: async () => ({ data: [], error: null }) };
      return q;
    });
  });

  it.each([
    'Já foi feita a pergunta de retenção antes ("tem interesse? posso retirar?"). Isso conta como retenção explícita.',
    'FORMULAÇÃO INTERNA INÉDITA SEM PALAVRAS DO DETECTOR',
    '',
  ])('despedida independe do texto junto de pausa_ia: %s', async (texto) => {
    fronteiras.executar.mockResolvedValue({ id: 'pausa', status: 'pausado' });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      ...(texto ? [{ type: 'text', text: texto }] : []),
      { type: 'tool_use', id: 'pausa', name: 'pausa_ia', input: { tipo: 'nao_perturbe' } },
    ] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    const enviada = fronteiras.enviar.mock.calls[0][1];
    expect(enviada).toMatch(/^tranquilo, agradeço/);
    // 14/10/2026: a despedida não leva mais o convite da Escola de Especialização.
    expect(enviada).not.toContain('escoladeespecializacao');
    expect(enviada).not.toMatch(/retenção|FORMULAÇÃO|Isso conta/);
    expect(fronteiras.enviar.mock.calls[0][4]).toBeUndefined();
    expect(fronteiras.gravar).toHaveBeenCalledWith(expect.anything(), payload.remotejid, { role: 'assistant', content: enviada });
  });

  // 07/12/2026: a saída de quem não tem graduação é da verificação, em código. O motor lê o encerramento que
  // ela declarou: a despedida é a fixa e o texto que o modelo escreveu junto não chega ao lead.
  it.each([
    ['sem_graduacao_na_area', /alguém do time/],
    ['sem_graduacao', /graduação completa/],
  ] as const)('verificação que constata sem graduação encerra a rodada em código: %s', async (tipo, trecho) => {
    fronteiras.tools.mockResolvedValue([{ name: 'verificar_compatibilidade_curso' }]);
    fronteiras.executar.mockResolvedValue({ id: 'verif', output: 'SEM_GRADUACAO', pode_cursar: false, status: 'pausado',
      encerramento: { tool: 'pausa_ia', input: { tipo } } });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      { type: 'text', text: 'entendi, mas temos um curso de extensão que pode servir' },
      { type: 'tool_use', id: 'verif', name: 'verificar_compatibilidade_curso', input: { curso_interesse: 'Nutrição de Bovinos', graduacao_concluida: 'nao' } },
    ] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    const enviada = fronteiras.enviar.mock.calls[0][1];
    expect(enviada).toMatch(trecho);
    expect(enviada).not.toMatch(/extensão/);
  });

  it.each(['compatibilidadeIndisponivel', 'perguntaFormacaoPendente'] as const)(
    '%s faz o piloto redigir a resposta sem repetir ferramentas na rodada', async (campo) => {
      fronteiras.lunaTelefones = [payload.telefone];
      fronteiras.provedorOpenai.mockReturnValue({ nome: 'openai', formato: 'openai', modelo: 'modelo-sintetico' });
      fronteiras.tools.mockResolvedValue([{ name: 'verificar_compatibilidade_curso' }]);
      fronteiras.executar.mockImplementation(async (_banco, tool, ctx) => {
        ctx[campo] = campo === 'compatibilidadeIndisponivel' ? true : 'vc já se formou em Medicina Veterinária?';
        return { id: tool.id, output: campo === 'compatibilidadeIndisponivel' ? 'FALHA_TECNICA' : 'CONFIRMAR_CONCLUSAO' };
      });
      fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
        { type: 'tool_use', id: 'matriz', name: 'verificar_compatibilidade_curso', input: {} },
      ] }).mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'vc já se formou em Medicina Veterinária?' }] });
      await chamar({ wa_account_id: 'conta-sintetica' });
      expect(fronteiras.executar).toHaveBeenCalledOnce();
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
      expect(fronteiras.chamarPrincipal.mock.calls[1][0].tools).toEqual([]);
      expect(fronteiras.enviar).toHaveBeenCalledOnce();
    });

  // 08/12/2026 (caso de 07/12): a verificação devolveu a pergunta e a IA escreveu o convite para a conversa com
  // o monitor. O que sai, e o que fica no histórico, é a pergunta da função (avaliacaoPelaFicha.ts).
  it.each([
    ['o convite no lugar da pergunta', [{ type: 'text', text: 'é uma conversa rápida no meet com um monitor. procuro um encaixe pra ainda hoje?' }]],
    ['nada', []],
  ])('pergunta da função sai em código quando a IA escreve %s', async (_caso, conteudo) => {
    fronteiras.lunaTelefones = [payload.telefone];
    fronteiras.provedorOpenai.mockReturnValue({ nome: 'openai', formato: 'openai', modelo: 'modelo-sintetico' });
    fronteiras.tools.mockResolvedValue([{ name: 'verificar_compatibilidade_curso' }]);
    const pergunta = 'vc já se formou em Engenharia Civil e Ambiental?';
    fronteiras.executar.mockImplementation(async (_banco, tool, ctx) => {
      ctx.perguntaFormacaoPendente = pergunta;
      return { id: tool.id, output: 'CONFIRMAR_CONCLUSAO', compativel: null, pergunta };
    });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 'matriz', name: 'verificar_compatibilidade_curso', input: {} },
    ] }).mockResolvedValueOnce({ stop_reason: 'end_turn', content: conteudo });
    await chamar({ wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls[0][1]).toContain(pergunta);
    expect(fronteiras.enviar.mock.calls[0][1]).not.toMatch(/encaixe/);
    const falas = JSON.stringify(fronteiras.gravar.mock.calls.map((c) => c[2]).filter((m) => m.role === 'assistant'));
    expect(falas).toContain(pergunta);
    expect(falas).not.toMatch(/encaixe/);
  });

  describe('confirmação da reunião nasce da ferramenta', () => {
    const confirmacao = { data: 'sexta-feira, 25/09/2026 às 16:30', monitor: 'Ana', link: 'https://meet.google.com/abc-defg-hij' };
    const agendar = (saida: Record<string, unknown> = { resultado: 'Agendamento confirmado.', agendamento_id: 'ag-1', confirmacao },
      ferramenta = 'confirmar_agendamento') => {
      fronteiras.tools.mockResolvedValue([{ name: ferramenta }]);
      fronteiras.executar.mockResolvedValue({ id: 'ag', ...saida });
      fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
        { type: 'tool_use', id: 'ag', name: ferramenta, input: {} },
      ] });
      fronteiras.enviar.mockResolvedValue({ aceitos: 1, canal: 'texto', estado: 'aceito' });
    };
    const eventos = () => fronteiras.registrar.mock.calls.map(([tipo, dados]) => ({ tipo, dados }));
    const rodar = () => chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    const confirmacoesEnviadas = () => fronteiras.enviar.mock.calls.map((c) => String(c[1])).filter((t) => t.startsWith('Horário reservado pra você:'));
    const gravadas = () => fronteiras.gravar.mock.calls.map((c) => c[2]);
    const AVISO = 'O sistema já enviou ao lead a mensagem de confirmação com esta data, este monitor e este link.';
    // 17/12/2026: logo abaixo da confirmação sai, em mensagem separada, o aviso do horário travado.
    const TRAVADO = /sse horário está travado na minha agenda para você\.$/;
    const nadaPendente = () => fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [] });

    it('reunião criada e nada pendente: sai só a confirmação, e o silêncio do modelo depois dela fecha a rodada', async () => {
      agendar();
      nadaPendente();
      await rodar();
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
      expect(fronteiras.enviar).toHaveBeenCalledTimes(2);
      const enviada = fronteiras.enviar.mock.calls[0][1];
      const travado = String(fronteiras.enviar.mock.calls[1][1]);
      expect(travado).toMatch(TRAVADO);
      expect(enviada).toMatch(/^Horário reservado pra você:/);
      expect(enviada).toContain('🔗 Link do meet: https://meet.google.com/abc-defg-hij');
      expect(eventos()).toContainEqual({ tipo: 'confirmacao_agendamento_em_codigo', dados: { motivo: 'reuniao_criada', com_link: true, entregue: true } });
      expect(eventos().some((e) => e.tipo === 'silencio_indevido_reinstruido')).toBe(false);
      expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_fim', expect.objectContaining({ respondeu: true }), expect.any(Number));
      // O modelo lê, no retorno da ferramenta, que a confirmação já foi.
      const retorno = gravadas().find((m) => m.role === 'user' && Array.isArray(m.content) && m.content[0]?.type === 'tool_result');
      expect(String(retorno.content[0].content)).toContain(AVISO);
      // Histórico: retorno da ferramenta e, depois, a confirmação como fala da IA. Ela só entra depois da
      // chamada seguinte ao modelo: o pedido tem de terminar no retorno da ferramenta, nunca numa fala da IA.
      expect(gravadas().at(-2)).toMatchObject({ role: 'user', content: [expect.objectContaining({ type: 'tool_result' })] });
      expect(gravadas().at(-1)).toEqual({ role: 'assistant', content: `${enviada}\n\n${travado}` });
      expect(fronteiras.gravar.mock.invocationCallOrder.at(-1)).toBeGreaterThan(fronteiras.chamarPrincipal.mock.invocationCallOrder[1]);
    });

    // Decisão de 07/12/2026: na conversa normal o modelo manda o resto (cumprimento, aviso do material, resposta).
    it('conversa normal: depois da confirmação o modelo tem a vez dele e a segunda mensagem sai', async () => {
      agendar();
      fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'o cronograma já está aqui em cima também' }] });
      await rodar();
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
      const enviadas = fronteiras.enviar.mock.calls.map((c) => String(c[1]));
      expect(enviadas).toHaveLength(3);
      expect(enviadas[0]).toMatch(/^Horário reservado pra você:/);
      expect(enviadas[1]).toMatch(TRAVADO);
      expect(enviadas[2]).toContain('o cronograma já está aqui em cima também');
      expect(eventos().some((e) => ['confirmacao_repetida_pelo_modelo', 'so_a_confirmacao_da_reuniao'].includes(e.tipo))).toBe(false);
      // Histórico na ordem em que o lead recebeu: confirmação antes da fala do modelo.
      const textos = gravadas().filter((m) => m.role === 'assistant').map((m) => JSON.stringify(m.content));
      const iConfirmacao = textos.findIndex((t) => t.includes('Horário reservado pra você'));
      const iFala = textos.findIndex((t) => t.includes('o cronograma já está aqui em cima'));
      expect(iConfirmacao).toBeGreaterThan(-1);
      expect(iFala).toBeGreaterThan(iConfirmacao);
      expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_fim', expect.objectContaining({ respondeu: true }), expect.any(Number));
    });

    it('modelo fora do ar na vez seguinte: a confirmação que o lead recebeu fica no histórico', async () => {
      agendar();
      fronteiras.chamarPrincipal.mockRejectedValueOnce(new Error('OpenAI: HTTP 429'));
      await rodar();
      expect(confirmacoesEnviadas()).toHaveLength(1);
      expect(gravadas().at(-1)).toEqual({ role: 'assistant', content: `${fronteiras.enviar.mock.calls[0][1]}\n\n${fronteiras.enviar.mock.calls[1][1]}` });
    });

    it('o modelo repetiu a confirmação por conta própria: fica medido', async () => {
      agendar();
      fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'fechado, o link é https://meet.google.com/abc-defg-hij' }] });
      await rodar();
      expect(eventos().some((e) => e.tipo === 'confirmacao_repetida_pelo_modelo')).toBe(true);
    });

    it('reunião remarcada: mesma confirmação, com o motivo próprio', async () => {
      agendar({ resultado: 'Reunião remarcada. Novo horário: sexta-feira, 25/09/2026 às 16:30.', agendamento_id: 'ag-1', confirmacao }, 'remarcar_agendamento');
      nadaPendente();
      await rodar();
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
      expect(confirmacoesEnviadas()).toHaveLength(1);
      expect(fronteiras.enviar).toHaveBeenCalledTimes(2);
      expect(String(fronteiras.enviar.mock.calls[1][1])).toMatch(TRAVADO);
      expect(eventos()).toContainEqual({ tipo: 'confirmacao_agendamento_em_codigo', dados: { motivo: 'reuniao_remarcada', com_link: true, entregue: true } });
    });

    // TRAVA (07/12/2026): reunião na agenda ⇒ confirmação enviada. Antes, estes dois casos deixavam o lead
    // com reunião marcada e sem data, monitor nem link. No cenário de pausa sai SÓ a confirmação: o modelo
    // não é chamado de novo.
    it('trava: atendente pausou a IA enquanto a reunião era criada, e sai só a confirmação com o horário travado', async () => {
      agendar();
      fronteiras.executar.mockImplementation(async () => {
        fronteiras.pausaNoDebounce = true; // a pausa entra durante a ferramenta
        return { id: 'ag', resultado: 'Agendamento confirmado.', agendamento_id: 'ag-1', confirmacao };
      });
      await rodar();
      expect(confirmacoesEnviadas()).toHaveLength(1);
      expect(fronteiras.enviar).toHaveBeenCalledTimes(2);
      expect(String(fronteiras.enviar.mock.calls[1][1])).toMatch(TRAVADO);
      expect(fronteiras.enviar.mock.calls[0][4]).toBeUndefined(); // sem conferência de pausa entre os balões
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
      expect(eventos().some((e) => e.tipo === 'envio_abortado_pausa')).toBe(false);
      expect(eventos()).toContainEqual({ tipo: 'so_a_confirmacao_da_reuniao', dados: { por: 'ia_pausada' } });
      expect(gravadas().at(-1)).toEqual({ role: 'assistant', content: `${fronteiras.enviar.mock.calls[0][1]}\n\n${fronteiras.enviar.mock.calls[1][1]}` });
      expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_fim', expect.objectContaining({ respondeu: true }), expect.any(Number));
    });

    it('trava: a equipe falou com o lead enquanto a IA agendava, e sai só a confirmação com o horário travado', async () => {
      agendar();
      let equipeFalou = false;
      fronteiras.executar.mockImplementation(async () => {
        equipeFalou = true;
        return { id: 'ag', resultado: 'Agendamento confirmado.', agendamento_id: 'ag-1', confirmacao };
      });
      const anterior = fronteiras.from.getMockImplementation()!;
      fronteiras.from.mockImplementation((tabela: string) => {
        if (tabela !== 'crm_whatsapp_messages') return anterior(tabela);
        const linhas = () => (equipeFalou ? [
          { direcao: 'outbound', metadata: { origem: 'humano' }, status_entrega: 'sent', created_at: new Date(Date.now() + 1000).toISOString() },
        ] : []);
        const q = { select: () => q, eq: () => q, in: () => q, gte: () => q, order: () => q, limit: async () => ({ data: linhas(), error: null }) };
        return q;
      });
      await rodar();
      expect(confirmacoesEnviadas()).toHaveLength(1);
      expect(fronteiras.enviar).toHaveBeenCalledTimes(2);
      expect(String(fronteiras.enviar.mock.calls[1][1])).toMatch(TRAVADO);
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
      expect(eventos().some((e) => e.tipo === 'vendedor_respondeu_o_lead')).toBe(false);
      expect(eventos()).toContainEqual({ tipo: 'so_a_confirmacao_da_reuniao', dados: { por: 'equipe_falou' } });
    });

    it('envio recusado: a falha fica visível como erro e a rodada fecha sem resposta', async () => {
      agendar();
      fronteiras.enviar.mockResolvedValue({ aceitos: 0, canal: 'texto', estado: 'falhou' });
      await rodar();
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
      expect(eventos()).toContainEqual({ tipo: 'confirmacao_agendamento_em_codigo', dados: { motivo: 'reuniao_criada', com_link: true, entregue: false } });
      expect(eventos()).toContainEqual({ tipo: 'erro', dados: { onde: 'confirmacao_da_reuniao', motivo: 'reuniao_criada', estado: 'falhou' } });
      expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_fim', expect.objectContaining({ respondeu: false, motivo: 'confirmacao_nao_entregue' }), expect.any(Number));
      expect(fronteiras.gravar.mock.calls.map((c) => c[2]).some((m) => m.role === 'assistant' && typeof m.content === 'string')).toBe(false);
    });

    it('sem reunião criada (modo teste / erro) nada sai em código: o modelo segue a rodada', async () => {
      agendar({ resultado: 'Erro ao agendar: HTTP 422', agendamento_id: null, confirmacao });
      fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [] })
        .mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'vou confirmar e já te aviso' }] });
      await rodar();
      expect(eventos().some((e) => e.tipo === 'silencio_indevido_reinstruido')).toBe(true);
      expect(eventos().some((e) => e.tipo === 'confirmacao_agendamento_em_codigo')).toBe(false);
      expect(fronteiras.enviar.mock.calls.map((c) => c[1])).toEqual(['vou confirmar e já te aviso']);
    });
  });

  it('encerramento desconhecido exige nova resposta e desliga tools de negócio', async () => {
    fronteiras.executar.mockResolvedValue({ id: 'pausa', status: 'pausado' });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      { type: 'text', text: 'PREÂMBULO QUE NUNCA DEVE SAIR' },
      { type: 'tool_use', id: 'pausa', name: 'pausa_ia', input: { tipo: 'pausa', motivo: 'motivo não classificado' } },
    ] }).mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo, vou respeitar seu pedido.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledTimes(2);
    expect(fronteiras.chamarPrincipal.mock.calls[1][0].tools).toEqual([]);
    expect(fronteiras.enviar.mock.calls[0][1]).not.toContain('PREÂMBULO');
  });

  it('erro legado da tool não autoriza afirmar que a pausa concluiu', async () => {
    fronteiras.executar.mockResolvedValue({ id: 'pausa', resultado: 'Erro ao executar pausa_ia: indisponível.' });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ content: [
      { type: 'text', text: 'ENCERRAMENTO NÃO CONFIRMADO' },
      { type: 'tool_use', id: 'pausa', name: 'pausa_ia', input: { tipo: 'nao_perturbe' } },
    ] }).mockResolvedValueOnce({ content: [] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.enviar).not.toHaveBeenCalled();
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'despedida_deterministica')).toBe(false);
  });

  // 18/09/2026: 54 rodadas em 7 dias morreram com "This model does not support assistant
  // message prefill" — o histórico chegava à API terminando num turno do assistant.
  it('vendedor respondeu dentro da espera do João: a IA se cala, sem chamar o modelo nem dar erro', async () => {
    fronteiras.historico.mockResolvedValue([
      { role: 'user', content: 'Está muito fora do meu orçamento!' },
      { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Suéli · 2026-09-18 11:33:46 UTC Ah, beleza então.' },
    ]);
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).not.toHaveBeenCalled();
    expect(fronteiras.enviar).not.toHaveBeenCalled();
    expect(fronteiras.registrar).toHaveBeenCalledWith('humano_respondeu_antes', expect.anything());
    expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_fim', expect.objectContaining({ respondeu: false, motivo: 'humano_respondeu_antes' }), expect.any(Number));
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'erro')).toBe(false);
  });

  // 10/12/2026, 11h15: a vendedora respondeu por áudio enquanto a IA consultava a agenda. A transcrição entrou
  // no histórico depois da chamada da ferramenta e a 2ª volta foi recusada pela API ("assistant message prefill").
  it('vendedor respondeu no meio da rodada, depois da ferramenta: a IA encerra calada, sem 2ª chamada nem erro', async () => {
    const antes = [{ role: 'user', content: 'Quinta, às 14h30.' }];
    const depois = [
      ...antes,
      { role: 'assistant', content: [{ type: 'tool_use', id: 'agenda', name: 'consulta_disponibilidade', input: { data_desejada: '2026-12-10' } }] },
      { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Monitora · 2026-12-10 14:15:08 UTC Perfeito, já deixei reservado.' },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'agenda', content: '{"resultado":"Horários disponíveis"}' }] },
    ];
    fronteiras.historico.mockImplementation(async () => (fronteiras.executar.mock.calls.length ? depois : antes));
    fronteiras.executar.mockResolvedValue({ id: 'agenda', resultado: 'Horários disponíveis' });
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 'agenda', name: 'consulta_disponibilidade', input: { data_desejada: '2026-12-10' } },
    ] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.enviar).not.toHaveBeenCalled();
    expect(fronteiras.registrar).toHaveBeenCalledWith('humano_respondeu_durante', expect.anything());
    expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_fim', expect.objectContaining({ respondeu: false, motivo: 'humano_respondeu_durante' }), expect.any(Number));
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'erro' || tipo === 'modelo_indisponivel')).toBe(false);
  });

  it('lead escreveu enquanto a fala anterior da IA era gravada: a mensagem é reapresentada como último turno', async () => {
    fronteiras.historico.mockResolvedValue([
      { role: 'user', content: 'Sou veterinária formada.' },
      { role: 'assistant', content: [{ type: 'text', text: 'show, qual pós te interessa?' }] },
    ]);
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'perfeito, já vejo isso.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    const enviadas = fronteiras.chamarPrincipal.mock.calls[0][0].messages;
    expect(enviadas.at(-1).role).toBe('user');
    expect(enviadas.at(-1).content).toContain('[MENSAGEM DO LEAD AINDA SEM RESPOSTA]');
    expect(enviadas.at(-1).content).toContain(payload.conteudo);
    expect(fronteiras.registrar).toHaveBeenCalledWith('entrada_reapresentada', expect.anything());
    // nada disso vai para o banco: o histórico não ganha a fala do lead em dobro
    expect(fronteiras.gravar.mock.calls.some(([, , m]) => String(m.content).includes('AINDA SEM RESPOSTA'))).toBe(false);
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
  });

  it('histórico que termina na fala do lead segue igual: nenhum turno extra, nenhum evento novo', async () => {
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].messages).toEqual([{ role: 'user', content: 'Pode retirar' }]);
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => ['entrada_reapresentada', 'humano_respondeu_antes'].includes(tipo))).toBe(false);
  });

  // Canário da GPT-5.6 Luna: só o telefone listado em crm_agente_sdr_config.luna_telefones.
  const luna = { nome: 'openai', formato: 'openai', base: 'https://api.openai.com', chave: 'k', modelo: 'gpt-5.6-luna', esforco: 'high' };

  it('lead fora do canário segue no Claude de reserva: provedor nulo, mas o texto e as tools da Luna', async () => {
    fronteiras.lunaTelefones = ['5546000000000'];
    fronteiras.provedorOpenai.mockReturnValue(luna);
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].provedor).toBeNull();
    expect(fronteiras.tools).toHaveBeenCalledWith(expect.anything(), 'agente_recontato', null, 'luna');
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'provedor_ia')).toBe(false);
  });

  it('piloto do Claude (claude_telefones) vence a Luna: Haiku com o texto e as tools da Luna', async () => {
    fronteiras.lunaTelefones = ['5511999990001'];
    fronteiras.claudeTelefones = ['5511999990001'];
    fronteiras.provedorOpenai.mockReturnValue(luna);
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    const provedor = fronteiras.chamarPrincipal.mock.calls[0][0].provedor;
    expect(provedor).toMatchObject({ formato: 'anthropic', modelo: 'claude-haiku-5-5', esforco: 'high', origem: 'lista' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].conjunto).toBe('luna');
    expect(fronteiras.tools).toHaveBeenCalledWith(expect.anything(), 'agente_recontato', provedor, 'luna');
    expect(fronteiras.registrar).toHaveBeenCalledWith('provedor_ia', expect.objectContaining({ modelo: 'claude-haiku-5-5', motivo: 'piloto_claude_telefones' }));
  });

  it('lead do canário (casado pelos 8 últimos dígitos) sai pela Luna: tools da Luna e telemetria com o provedor', async () => {
    fronteiras.lunaTelefones = ['+55 (11) 9999-0001'];
    fronteiras.provedorOpenai.mockReturnValue(luna);
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', model: 'gpt-5.6-luna', content: [{ type: 'text', text: 'certo.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].provedor).toEqual({ ...luna, origem: 'lista' });
    expect(fronteiras.tools).toHaveBeenCalledWith(expect.anything(), 'agente_recontato', { ...luna, origem: 'lista' }, 'luna');
    expect(fronteiras.registrar).toHaveBeenCalledWith('provedor_ia', expect.objectContaining({ provedor: 'openai', modelo: 'gpt-5.6-luna' }));
    expect(fronteiras.registrar).toHaveBeenCalledWith('llm_chamada', expect.objectContaining({ provedor: 'openai' }), expect.any(Number));
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
  });

  it('com a chave ligada a rodada recebe memória privada e publica só contagens na telemetria', async () => {
    fronteiras.lunaTelefones = [payload.telefone];
    fronteiras.raciocinioEncadeado = true;
    fronteiras.provedorOpenai.mockReturnValue(luna);
    fronteiras.chamarPrincipal.mockImplementationOnce(async ({ provedor }) => {
      expect(provedor).toMatchObject({ modelo: 'gpt-5.6-luna', esforco: 'high', raciocinio: true });
      expect(provedor.memoriaRaciocinio).toBeInstanceOf(Map);
      provedor.memoriaRaciocinio.set('call_teste', { openaiId: 'fc_teste', item: { encrypted_content: 'CIFRADO_NAO_PERSISTIR' } });
      return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }],
        raciocinio_encadeado: true, raciocinios_reenviados: 2 };
    });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.registrar).toHaveBeenCalledWith('llm_chamada', expect.objectContaining({ raciocinio_encadeado: true, raciocinios_reenviados: 2 }), expect.any(Number));
    expect(JSON.stringify(fronteiras.gravar.mock.calls)).not.toMatch(/CIFRADO_NAO_PERSISTIR|openai_id|raciocinio_openai/);
    expect(JSON.stringify(fronteiras.registrar.mock.calls)).not.toContain('CIFRADO_NAO_PERSISTIR');
  });

  it('Luna fora do ar: sem Claude de reserva e sem mensagem ao lead (09/11/2026)', async () => {
    fronteiras.lunaTelefones = [payload.telefone];
    fronteiras.provedorOpenai.mockReturnValue(luna);
    fronteiras.chamarPrincipal.mockRejectedValueOnce(new Error('OpenAI: HTTP 429'));
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'provedor_ia_fallback')).toBe(false);
    expect(fronteiras.executar).not.toHaveBeenCalled();
    expect(fronteiras.enviar).not.toHaveBeenCalled();
    expect(fronteiras.registrar).toHaveBeenCalledWith('modelo_indisponivel', expect.objectContaining({ provedor: 'openai', motivo: 'OpenAI: HTTP 429' }));
  });

  it('canário da Luna usa o debounce DELE, não o zero do telefone de teste nem os 45 s da produção', async () => {
    fronteiras.lunaTelefones = ['5511999990001'];
    fronteiras.lunaDelay = 5;
    fronteiras.provedorOpenai.mockReturnValue(luna);
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }] });
    // Com debounce > 0 o agente mede o silêncio do buffer (consulta com .limit). A última
    // mensagem aqui "chegou" há 1 minuto: o silêncio já passou, então o teste não dorme.
    const base = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      const t = base(tabela);
      if (tabela !== 'crm_agente_sdr_buffer') return t;
      return { ...t, select: (colunas: string) => colunas === 'criado_em'
        ? { eq: () => ({ order: () => ({ limit: () => ({ maybeSingle: async () => ({ data: { criado_em: new Date(Date.now() - 60_000).toISOString() }, error: null }) }) }) }) }
        : t.select(colunas) };
    });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    // O que o teste trava é QUAL debounce foi escolhido — é ele que vai para a telemetria.
    expect(fronteiras.registrar).toHaveBeenCalledWith('debounce', expect.objectContaining({ config_s: 5 }), expect.any(Number));
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
  });

  it('quem NÃO está no canário segue a regra de sempre (aqui: config da produção = 0, sem evento de debounce)', async () => {
    fronteiras.lunaTelefones = ['5546000000000'];
    fronteiras.lunaDelay = 5;
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'debounce')).toBe(false);
  });

  it('canário listado mas sem chave da OpenAI no ambiente: fica no Claude', async () => {
    fronteiras.lunaTelefones = ['5511999990001'];
    fronteiras.provedorOpenai.mockReturnValue(null);
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'certo.' }] });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].provedor).toBeNull();
  });

  it('canal bloqueado não envia nem persiste assistant vazio', async () => {
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ content: [], stop_reason: 'end_turn', canal_resposta: { motivo: 'bastidor_no_canal' } });
    await chamar({ agente_ia_persona: 'recontato', wa_account_id: 'conta-sintetica' });
    expect(fronteiras.enviar).not.toHaveBeenCalled();
    expect(fronteiras.gravar.mock.calls.some(([, , mensagem]) => mensagem.role === 'assistant')).toBe(false);
    expect(fronteiras.registrar).toHaveBeenCalledWith('llm_chamada', expect.objectContaining({ canal_resposta: { motivo: 'bastidor_no_canal' } }), expect.any(Number));
  });
});

describe('sincronização de áudio na entrada HTTP', () => {
  function adquirirLock() {
    const anterior = fronteiras.rpc.getMockImplementation()!;
    fronteiras.rpc.mockImplementation(async (nome: string, ...args: unknown[]) =>
      nome === 'crm_agente_sdr_lock_claim' ? { data: true, error: null } : anterior(nome, ...args));
  }
  it('só lê a conversa para router e principal depois de a transcrição ficar pronta', async () => {
    let transcrito = false;
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, agente_atual: 'agente_validacao' });
    fronteiras.sincronizarAudio.mockImplementation(async () => {
      transcrito = true;
      return { estado: 'pronto', esperouMs: 6000, pendentes: 0 };
    });
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: true }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (nome === 'crm_agente_sdr_lock_renovar') return { data: null, error: null };
      if (['crm_e_aluno_telefone', 'crm_esta_na_escola'].includes(nome)) return { data: false, error: null };
      throw new Error('RPC inesperada no caso de áudio: ' + nome);
    });
    const mensagemAudio = { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Atendente\n[Transcrição do áudio enviado pelo atendente]\nSobre seu interesse em Sanidade Avícola, qual sua graduação?' };
    fronteiras.historico.mockImplementation(async () => {
      expect(transcrito).toBe(true);
      return [mensagemAudio, { role: 'user', content: 'A última vez que atuei na área técnica foi em 2016.' }];
    });
    fronteiras.chamarRouter.mockResolvedValue('agente_validacao');
    fronteiras.tools.mockResolvedValue([]);
    fronteiras.humanizar.mockImplementation((t: string) => t);
    fronteiras.horarios.mockReturnValue([]);
    fronteiras.conversa.mockReturnValue('');
    const anterior = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      if (tabela !== 'crm_whatsapp_messages') return anterior(tabela);
      const q = { select: () => q, eq: () => q, in: () => q, order: () => q, limit: async () => ({ data: [], error: null }) };
      return q;
    });
    fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: 'E qual é sua graduação?' }] });
    expect((await chamar({ wa_account_id: 'conta-sintetica' })).status).toBe(200);
    expect(fronteiras.chamarRouter).toHaveBeenCalledOnce();
    expect(JSON.stringify(fronteiras.chamarRouter.mock.calls[0][0])).toContain('Sanidade Avícola');
    expect(JSON.stringify(fronteiras.chamarPrincipal.mock.calls[0][0].messages)).toContain('Sanidade Avícola');
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
  });
  it('prazo excedido preserva o buffer para o reconciliador e não chama o modelo', async () => {
    adquirirLock();
    fronteiras.sincronizarAudio.mockResolvedValue({ estado: 'aguardando', esperouMs: 30000, pendentes: 1 });
    expect((await chamar()).status).toBe(200);
    expect(fronteiras.buffer).toHaveLength(1);
    expect(fronteiras.buffer[0].payload.mensagem).toBe(payload.conteudo);
    expect(fronteiras.from).toHaveBeenCalledWith('crm_agente_sdr_lock');
    semResposta();
  });
  it('erro de leitura preserva a entrada sem gerar resposta', async () => {
    adquirirLock();
    fronteiras.sincronizarAudio.mockRejectedValue(new Error('fila indisponível'));
    expect((await chamar()).status).toBe(200);
    expect(fronteiras.buffer).toHaveLength(1);
    semResposta();
  });
  it('pausa durante a espera preserva a fala no histórico e esvazia o lote sem responder', async () => {
    adquirirLock();
    fronteiras.sincronizarAudio.mockResolvedValue({ estado: 'pausado', esperouMs: 2000, pendentes: 1 });
    expect((await chamar()).status).toBe(200);
    expect(fronteiras.buffer).toEqual([]);
    expect(fronteiras.rpc).toHaveBeenCalledWith('crm_sdr_registrar_entrada', expect.objectContaining({ p_pausa_observada: true }));
    semResposta();
  });
});

describe('troca de número: nota ao router e ao principal, ratchet e telemetria', () => {
  const A = 'conta-a-ia-sdr';
  const B = 'conta-b-amanda';
  const agora = Date.now();
  const iso = (minAtras: number) => new Date(agora - minAtras * 60_000).toISOString();
  // Conversa em A até o lead escolher horário; template de B; a resposta do lead em B é a do lote.
  const mensagensCrm = [
    { wa_account_id: A, direcao: 'outbound', tipo: 'text', conteudo: 'tenho 15h30, funciona?', created_at: iso(300), wa_message_id: 'wamid.a1', status_entrega: 'read' },
    { wa_account_id: A, direcao: 'inbound', tipo: 'text', conteudo: '15h30 pode ser', created_at: iso(290), wa_message_id: 'wamid.a2', status_entrega: 'delivered' },
    { wa_account_id: B, direcao: 'outbound', tipo: 'template', template_name: 'escola_prorrogacao', conteudo: 'Foi prorrogado o acesso da Escola', created_at: iso(120), wa_message_id: 'wamid.b1', status_entrega: 'read' },
    { wa_account_id: B, direcao: 'inbound', tipo: 'text', conteudo: 'Oi, quero saber mais', created_at: iso(1), wa_message_id: payload.id, status_entrega: 'delivered' },
  ];
  const historicoCompartilhado = [
    { role: 'assistant', content: 'tenho 15h30, funciona?' }, { role: 'user', content: '15h30 pode ser' },
    { role: 'assistant', content: 'Foi prorrogado o acesso da Escola' }, { role: 'user', content: 'Oi, quero saber mais' },
  ];
  let updatesDoLead: Record<string, unknown>[] = [];
  let consultasCrm: string[] = [];

  function prepararRodada(modo: string, lead: Record<string, unknown>) {
    limparCacheContas();
    updatesDoLead = [];
    consultasCrm = [];
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, nome: 'Marta', ...lead });
    fronteiras.historico.mockResolvedValue(historicoCompartilhado.map((m) => ({ ...m })));
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: true }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (['crm_e_aluno_telefone', 'crm_esta_na_escola', 'crm_agente_sdr_lock_renovar'].includes(nome)) return { data: false, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
    fronteiras.tools.mockResolvedValue([]);
    fronteiras.humanizar.mockImplementation((t: string) => t);
    fronteiras.horarios.mockReturnValue([]);
    fronteiras.conversa.mockReturnValue('');
    fronteiras.chamarRouter.mockResolvedValue('agente_validacao');
    fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: 'oi Marta! vi que a gente já se falou por outro número da PPG. sobre a Escola, me conta o que vc quer saber?' }] });
    const base = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      if (tabela === 'crm_agente_sdr_config') return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { teste_telefones: [], troca_numero_modo: modo, luna_telefones: fronteiras.lunaTelefones, luna_delay_segundos: 0 }, error: null }) }) }),
      };
      if (tabela === 'crm_whatsapp_accounts') return { select: async () => ({ data: [
        { id: A, agente_ia_persona: 'qualificador', nome: 'IA SDR', numero_display: '+55 46 9970-8477' },
        { id: B, agente_ia_persona: 'qualificador', nome: 'Amanda PPGVET', numero_display: '46 9 9901-3539' },
      ], error: null }) };
      if (tabela === 'cliente_ppg_leads_sdr') return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { pausa_ia: false }, error: null }) }) }),
        // atualizarAgenteComRatchet grava pelo atualizarLead REAL do módulo (não pelo mock).
        update: (campos: Record<string, unknown>) => { updatesDoLead.push(campos); return { in: async () => ({ error: null }) }; },
      };
      if (tabela === 'crm_whatsapp_messages') {
        let selecao = '';
        const q: Record<string, unknown> = {};
        q.select = (campos: string) => { selecao = campos; consultasCrm.push(campos); return q; };
        for (const m of ['eq', 'in', 'not', 'order']) q[m] = () => q;
        // Só a consulta da troca (wa_account_id, direcao, …) enxerga as linhas; a do status de
        // materiais (envioMateriais.ts, também com template_name) recebe vazio.
        q.limit = async () => ({ data: selecao.includes('wa_account_id, direcao') ? mensagensCrm : [], error: null });
        return q;
      }
      return base(tabela);
    });
  }
  const ultimoTurnoDoRouter = () => {
    const historico = fronteiras.chamarRouter.mock.calls[0][0] as { role: string; content: string }[];
    return historico[historico.length - 1];
  };

  it("modo 'ativo': router recebe a nota fundida à fala do lead, o ratchet não segura o qualificador e o principal recebe a nota no contexto", async () => {
    prepararRodada('ativo', { agente_atual: 'agente_qualificador', agendado: false });
    expect((await chamar({ wa_account_id: B, agente_ia_persona: 'qualificador' })).status).toBe(200);
    expect(consultasCrm.some((c) => c.includes('wa_account_id, direcao'))).toBe(true);
    const ultimo = ultimoTurnoDoRouter();
    expect(ultimo.role).toBe('user');
    expect(ultimo.content).toContain('[NOTA INTERNA');
    expect(ultimo.content).toContain('TROCA DE NÚMERO');
    expect(ultimo.content).toContain('Oi, quero saber mais');
    // Nota nunca vai para o histórico persistido.
    for (const [, , msg] of fronteiras.gravar.mock.calls) expect(JSON.stringify(msg)).not.toContain('NOTA INTERNA');
    expect(updatesDoLead).toContainEqual({ agente_atual: 'agente_validacao' });
    const chamada = fronteiras.chamarPrincipal.mock.calls[0][0];
    expect(chamada.contextoTemporal).toContain('TROCA DE NÚMERO');
    expect(chamada.contextoTemporal).toContain('«Amanda PPGVET» (final 3539)');
    expect(chamada.contextoTemporal).toContain('«IA SDR» (final 8477)');
    expect(chamada.contextoTemporal).toContain('Foi prorrogado o acesso da Escola');
    expect(chamada.promptAgente).not.toContain('NOTA INTERNA');
    expect(fronteiras.registrar).toHaveBeenCalledWith('troca_de_numero', expect.objectContaining({
      trocou: true, modo: 'ativo', aplicado: true, ratchet_ignorado: true, conta_anterior: A, conta_atual: B,
      template_na_troca: 'escola_prorrogacao', agente_atual_antes: 'agente_qualificador', agendado: false,
    }));
    expect(fronteiras.registrar).toHaveBeenCalledWith('router_decisao', expect.objectContaining({
      decidiu: 'agente_validacao', efetivo: 'agente_validacao', anterior: 'agente_qualificador', troca_numero: true, ratchet_ignorado: true,
    }), expect.anything());
    expect(fronteiras.registrar).toHaveBeenCalledWith('rodada_inicio', expect.objectContaining({ wa_account_id: B }));
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
  });

  it("modo 'sombra': só registra a troca; router sem nota, ratchet valendo, contexto sem nota", async () => {
    prepararRodada('sombra', { agente_atual: 'agente_qualificador', agendado: false });
    expect((await chamar({ wa_account_id: B, agente_ia_persona: 'qualificador' })).status).toBe(200);
    expect(ultimoTurnoDoRouter().content).not.toContain('NOTA INTERNA');
    expect(updatesDoLead).toContainEqual({ agente_atual: 'agente_qualificador' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].contextoTemporal).not.toContain('TROCA DE NÚMERO');
    expect(fronteiras.registrar).toHaveBeenCalledWith('troca_de_numero', expect.objectContaining({ trocou: true, modo: 'sombra', aplicado: false, ratchet_ignorado: false }));
    expect(fronteiras.registrar).toHaveBeenCalledWith('router_decisao', expect.objectContaining({ efetivo: 'agente_qualificador', troca_numero: true, ratchet_ignorado: false }), expect.anything());
  });

  it("modo 'ativo' com reunião confirmada: a nota entra, mas o ratchet segura o qualificador", async () => {
    prepararRodada('ativo', { agente_atual: 'agente_qualificador', agendado: true });
    expect((await chamar({ wa_account_id: B, agente_ia_persona: 'qualificador' })).status).toBe(200);
    expect(ultimoTurnoDoRouter().content).toContain('reunião CONFIRMADA');
    expect(updatesDoLead).toContainEqual({ agente_atual: 'agente_qualificador' });
    expect(fronteiras.chamarPrincipal.mock.calls[0][0].contextoTemporal).toContain('reunião CONFIRMADA');
    expect(fronteiras.registrar).toHaveBeenCalledWith('troca_de_numero', expect.objectContaining({ aplicado: true, ratchet_ignorado: false, agendado: true }));
  });

  it("modo 'ativo' sem troca (conversa já vive neste número): comportamento antigo, sem nota e sem evento", async () => {
    prepararRodada('ativo', { agente_atual: 'agente_qualificador', agendado: false });
    // O João já respondeu em B depois da conversa em A → não é troca.
    mensagensCrm.splice(3, 0, { wa_account_id: B, direcao: 'outbound', tipo: 'text', conteudo: 'oi Marta!', created_at: iso(60), wa_message_id: 'wamid.b2', status_entrega: 'read' });
    try {
      expect((await chamar({ wa_account_id: B, agente_ia_persona: 'qualificador' })).status).toBe(200);
      expect(ultimoTurnoDoRouter().content).not.toContain('NOTA INTERNA');
      expect(updatesDoLead).toContainEqual({ agente_atual: 'agente_qualificador' });
      expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'troca_de_numero')).toBe(false);
    } finally {
      mensagensCrm.splice(3, 1);
    }
  });

  it("modo 'off' (ou coluna ausente): não consulta o CRM pela troca nem registra evento", async () => {
    prepararRodada('off', { agente_atual: 'agente_qualificador', agendado: false });
    expect((await chamar({ wa_account_id: B, agente_ia_persona: 'qualificador' })).status).toBe(200);
    expect(consultasCrm.some((c) => c.includes('wa_account_id, direcao'))).toBe(false);
    expect(ultimoTurnoDoRouter().content).not.toContain('NOTA INTERNA');
    expect(updatesDoLead).toContainEqual({ agente_atual: 'agente_qualificador' });
    expect(fronteiras.registrar.mock.calls.some(([tipo]) => tipo === 'troca_de_numero')).toBe(false);
  });
});

// 08/12/2026 (pedidoDeValor.ts): o lead pergunta o valor. O motor chama a ferramenta em código, a ferramenta
// decide pela ficha, e a fala que ela devolve pronta sai sem passar pelo modelo. Antes o modelo mandava o
// cronograma (com o valor integral) na primeira pergunta.
describe('pedido de valor: a ferramenta decide e a fala sai em código', () => {
  const curso = 'Sanidade Avícola';
  const QUEBRA = 'o valor integral não é o que vc veria no meet hoje.\n\ntenho hoje às 15h30 ou 16h30. qual fica melhor pra vc?';
  const retornoDaQuebra = { status: 'bloqueado', output: 'QUEBRA_DO_VALOR', cronograma_enviado: false, fala_pronta: QUEBRA,
    slots_raw: [{ data: '2026-12-08', horario: '15:30', vendedor_id: 'v1' }] };
  let chaveLigada = true;
  let jornada: Record<string, unknown> = {};
  let agendado = false;
  let chaves: Record<string, unknown> = {};
  let boasVindas: Record<string, unknown>[] = [];

  function preparar(mensagem: string, lead: Record<string, unknown> = {}) {
    limparCacheContas();
    fronteiras.buscarLead.mockResolvedValue({ ...leadAtivo, nome: 'Visitante', curso_interesse_original: curso, ...lead });
    fronteiras.prepararMensagem.mockResolvedValue({ mensagem });
    fronteiras.historico.mockResolvedValue([{ role: 'user', content: mensagem }]);
    fronteiras.rpc.mockImplementation(async (nome: string) => {
      if (nome === 'crm_sdr_registrar_entrada') return { data: { estado: 'ativa', gravada: true }, error: null };
      if (nome === 'crm_agente_sdr_lock_claim') return { data: true, error: null };
      if (['crm_e_aluno_telefone', 'crm_esta_na_escola', 'crm_agente_sdr_lock_renovar'].includes(nome)) return { data: false, error: null };
      throw new Error(`RPC inesperada: ${nome}`);
    });
    fronteiras.tools.mockResolvedValue([{ name: 'envia_informacoes' }]);
    fronteiras.humanizar.mockImplementation((t: string) => t);
    fronteiras.horarios.mockReturnValue([]);
    fronteiras.conversa.mockReturnValue('');
    fronteiras.chamarRouter.mockResolvedValue('agente_validacao');
    const base = fronteiras.from.getMockImplementation()!;
    fronteiras.from.mockImplementation((tabela: string) => {
      if (tabela === 'crm_agente_sdr_config') return {
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { teste_telefones: [], luna_telefones: [], luna_delay_segundos: 0,
          quebra_do_valor: chaveLigada, quebra_do_valor_telefones: [], ...chaves }, error: null }) }) }),
      };
      if (tabela === 'crm_whatsapp_accounts') return { select: async () => ({ data: [{ id: 'conta-sintetica', agente_ia_persona: 'qualificador' }], error: null }) };
      if (tabela === 'cliente_ppg_leads_sdr') {
        const leitura: Record<string, unknown> = {};
        for (const m of ['eq', 'in', 'order', 'limit']) leitura[m] = () => leitura;
        leitura.maybeSingle = async () => ({ data: { id: 7, pausa_ia: false, jornada, formacao_academica: 'Médico Veterinário (a)', agendado, curso_interesse_original: curso }, error: null });
        return { select: () => leitura, update: () => ({ in: async () => ({ error: null }), eq: async () => ({ error: null }) }) };
      }
      if (tabela === 'crm_whatsapp_messages') {
        const q: Record<string, unknown> = {};
        let daEscola = false;
        for (const m of ['select', 'eq', 'neq', 'in', 'not', 'order']) q[m] = () => q;
        q.or = (regra: string) => { daEscola = regra.includes(MODELO_DO_LINK); return q; };
        q.limit = async () => ({ data: daEscola ? boasVindas : [], error: null });
        return q;
      }
      return base(tabela);
    });
  }
  const rodar = () => chamar({ wa_account_id: 'conta-sintetica', agente_ia_persona: 'qualificador' });
  const eventos = (tipo: string) => fronteiras.registrar.mock.calls.filter(([t]) => t === tipo).map(([, dados]) => dados);
  const gravadas = () => fronteiras.gravar.mock.calls.map((c) => c[2]);

  beforeEach(() => {
    chaveLigada = true;
    jornada = {};
    agendado = false;
    chaves = {};
    boasVindas = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('1º pedido: o modelo não é chamado, a ferramenta roda em código e o lead recebe a fala que ela devolveu', async () => {
    preparar('Qual o valor ?');
    fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, ...retornoDaQuebra }));
    expect((await rodar()).status).toBe(200);
    expect(fronteiras.chamarPrincipal).not.toHaveBeenCalled();
    expect(fronteiras.executar).toHaveBeenCalledOnce();
    const [, chamada, ctx] = fronteiras.executar.mock.calls[0];
    expect(chamada).toMatchObject({ name: 'envia_informacoes', input: { conteudo: 'valor', curso_escolhido: curso } });
    expect(ctx.fluxoDoValor).toEqual({ pedido: 'valor', semHoje: false, falaFixa: true });
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls[0][1]).toBe(QUEBRA);
    // O histórico guarda a chamada, o retorno e a fala que o lead recebeu, nesta ordem.
    const [uso, resultado, fala] = gravadas();
    expect(uso).toMatchObject({ role: 'assistant', content: [{ type: 'tool_use', name: 'envia_informacoes' }] });
    expect(resultado.role).toBe('user');
    expect(resultado.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: uso.content[0].id });
    expect(fala).toEqual({ role: 'assistant', content: [{ type: 'text', text: QUEBRA }] });
    expect(eventos('pedido_de_valor')[0]).toMatchObject({ pedido: 'valor', estado: 'quebra', motivo: 'primeiro_pedido', em_codigo: true });
    expect(eventos('fala_em_codigo')).toHaveLength(1);
    expect(eventos('cronograma_pedido')).toHaveLength(0);
  });

  // 08/12/2026, conversa real: "Qual valor?" e a pergunta sobre o conteúdo da pós na mesma leva. A fala fixa
  // sairia sozinha e a pergunta ficaria no ar. A ferramenta roda em código do mesmo jeito; quem escreve é a IA.
  it('1º pedido com outra pergunta na leva: a ferramenta roda em código e a fala é do modelo, não a fixa', async () => {
    const leva = 'Qual valor?\nÉ voltada para grandes ou pequenos animais?';
    preparar(leva);
    // Como em produção: a volta do modelo lê o histórico já com a chamada e o retorno da ferramenta (os horários).
    fronteiras.historico.mockImplementation(async () => [{ role: 'user', content: leva }, ...gravadas()]);
    const { fala_pronta: _fixa, ...semFalaPronta } = retornoDaQuebra;
    fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, ...semFalaPronta, resultado: 'Texto aprovado, use inteiro.' }));
    const DO_MODELO = 'ela engloba os dois. o valor integral não é o que vc veria no meet hoje.\n\ntenho hoje às 15h30. esse horário fica bom pra vc?';
    fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: DO_MODELO }] });
    await rodar();
    expect(fronteiras.executar).toHaveBeenCalledOnce();
    const [, chamada, ctx] = fronteiras.executar.mock.calls[0];
    expect(chamada).toMatchObject({ name: 'envia_informacoes', input: { conteudo: 'valor', curso_escolhido: curso } });
    expect(ctx.fluxoDoValor).toEqual({ pedido: 'valor', semHoje: false, falaFixa: false });
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls.map((c) => c[1]).join('\n')).toContain('ela engloba os dois');
    expect(eventos('pedido_de_valor')[0]).toMatchObject({ pedido: 'valor', estado: 'quebra', em_codigo: true, fala_fixa: false });
    expect(eventos('fala_em_codigo')).toHaveLength(0);
  });

  it('2º pedido, depois da quebra: a ferramenta é chamada de novo em código, também quando o pedido é do cronograma', async () => {
    jornada = { valor: { pedidos: 1, pedido_em: '2026-12-01T12:00:00.000Z', quebra_em: '2026-12-01T12:00:00.000Z' } };
    const FALA = 'te enviei o cronograma da pós por aqui, com os professores, os módulos e o valor integral.\n\npra eu ver um horário com o monitor, só me confirma: vc já se formou em Medicina Veterinária?';
    preparar('pode me mandar o cronograma então?');
    fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, cronograma_enviado: true, fala_pronta: FALA }));
    await rodar();
    expect(fronteiras.chamarPrincipal).not.toHaveBeenCalled();
    expect(fronteiras.executar.mock.calls[0][2].fluxoDoValor.pedido).toBe('material');
    expect(fronteiras.enviar.mock.calls[0][1]).toBe(FALA);
    expect(eventos('pedido_de_valor')[0]).toMatchObject({ estado: 'liberado', motivo: 'segundo_pedido' });
  });

  it('retorno sem fala pronta (formação já confirmada): o modelo escreve a fala do envio, como antes', async () => {
    jornada = { valor: { pedidos: 1, quebra_em: '2026-12-01T12:00:00.000Z' }, coleta: { graduacao_concluida: 'sim' } };
    preparar('Mas qual o valor');
    fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, cronograma_enviado: true, resultado: 'Cronograma enviado.' }));
    fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: 'te enviei o cronograma da pós por aqui. chegou certinho pra vc?' }] });
    await rodar();
    expect(fronteiras.executar).toHaveBeenCalledOnce();
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls[0][1]).toContain('chegou certinho pra vc?');
    expect(eventos('fala_em_codigo')).toHaveLength(0);
  });

  // Fluxo do link da Escola (fluxoDaEscola.ts, 23/12/2026): a IA lê a resposta escrita; o cronograma é do código.
  describe('lead da Escola respondeu à pergunta depois do link', () => {
    const daEscola = (fala: string, extra: object = {}) => {
      jornada = { escola: { modelo_id: 'm', modelo_em: '2026-12-23T12:00:00Z', link_em: '2026-12-23T12:30:00Z', aberta_em: '2026-12-23T12:31:00Z' } };
      preparar(fala, { contexto_campanha: { persona: 'escola' }, jornada, ...extra });
    };
    const verifica = (output: string) => fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: `v_${output}`, name: 'verificar_compatibilidade_curso', input: { curso_interesse: curso, graduacao_concluida: 'sim' } }] });
    const FALA = 'te enviei o cronograma. tenho amanhã às 9h ou 15h. qual fica melhor pra vc?';
    it('formação aprovada pela IA: o código envia o cronograma e a fala pronta sai, sem outra volta do modelo', async () => {
      daEscola('sim, sou formado');
      verifica('APROVADO');
      fronteiras.executar.mockImplementation(async (_banco, tool) => tool.name === 'verificar_compatibilidade_curso'
        ? { id: tool.id, output: 'APROVADO', curso_solicitado: curso } : { id: tool.id, cronograma_enviado: true, fala_pronta: FALA });
      await rodar();
      expect(fronteiras.executar.mock.calls.map((c) => c[1].name)).toEqual(['verificar_compatibilidade_curso', 'envia_informacoes']);
      expect(fronteiras.executar.mock.calls[1][1].input).toEqual({ conteudo: 'cronograma', curso_escolhido: curso });
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
      expect(fronteiras.enviar.mock.calls.map((c) => c[1])).toEqual([FALA]);
      expect(eventos('fala_em_codigo')[0]).toMatchObject({ motivo: 'fluxo_da_escola' });
      expect(eventos('audio_da_escola')).toHaveLength(0);
    });
    it('formação não aprovada: sem cronograma, e a IA responde', async () => {
      daEscola('ainda estudo, me formo em julho de 2028');
      verifica('REPROVADO_PRAZO');
      fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, output: 'REPROVADO_PRAZO' }));
      fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: 'para esta turma precisa estar formado até março.' }] });
      await rodar();
      expect(fronteiras.executar.mock.calls.map((c) => c[1].name)).not.toContain('envia_informacoes');
      expect(fronteiras.enviar).toHaveBeenCalledOnce();
    });
    it('"agora não": a despedida aprovada desliga o follow-up; com o cronograma, ele volta', async () => {
      daEscola('agora não');
      fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: FALA_AGORA_NAO }] });
      await rodar();
      expect(eventos('esteiras_suspensas')[0]).toMatchObject({ motivo: 'escola_agora_nao' });
      const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
      expect(fonte).toContain('if (lead?.followup_desligado_motivo === MOTIVO_AGORA_NAO) await atualizarLead(supabase, remotejid, { followup_ativado: true });');
    });
  });

  // Conversa contínua (24/12/2026, chave escola_fluxo_continuo): quem escreve é lido antes, e cadastro novo não recomeça nada.
  describe('lead da Escola com a conversa contínua', () => {
    const HOJE = '2026-12-24T12:00:00Z';
    /** `lido` = o que a leitura da mensagem diz do convite; `saiu` = tudo que o lead recebeu, na ordem. */
    const daEscola = (fala: string, o: { escola?: object; conta?: string; lido?: boolean; curso?: string } = {}) => {
      const saiu: string[] = [];
      jornada = o.escola ? { escola: o.escola } : {};
      chaves = { escola_fluxo_continuo: true, roteador_de_etapa: true };
      boasVindas = [{ wa_message_id: 'novo', template_name: MODELO_DO_LINK, created_at: HOJE, wa_account_id: o.conta ?? 'conta-sintetica' }];
      preparar(fala);
      const rpc = fronteiras.rpc.getMockImplementation()!;
      fronteiras.rpc.mockImplementation(async (nome: string, p: unknown) => nome === 'fn_sdr_api_resolver_pos_graduacao'
        ? { data: o.curso ? null : { id: 'pos', nome: curso, via: 'exato' }, error: null } : rpc(nome, p));
      fronteiras.buscarLead.mockImplementation(async () => ({ ...leadAtivo, nome: 'Visitante', curso_interesse_original: o.curso ?? curso, contexto_campanha: { persona: 'escola' }, jornada }));
      const banco = fronteiras.from.getMockImplementation()!;
      fronteiras.from.mockImplementation((tabela: string) => tabela !== 'cliente_ppg_leads_sdr' ? banco(tabela)
        : { ...banco(tabela), update: (campos: { jornada?: typeof jornada }) => { if (campos.jornada) jornada = campos.jornada; return { in: async () => ({ error: null }), eq: async () => ({ error: null }) }; } });
      fronteiras.fatos.mockResolvedValue({ convite_feito: false, lead_quer_horario: false, cabe_convite_agora: o.lido ?? true });
      vi.mocked(fetch).mockImplementation(async (_url, init) => {
        const corpo = JSON.parse(String(init?.body));
        saiu.push(corpo.tipo === 'text' ? corpo.conteudo : corpo.interactive_url ? `${corpo.conteudo} ${corpo.interactive_url}` : `(${corpo.tipo})`);
        return new Response(JSON.stringify({ success: true }));
      });
      fronteiras.enviar.mockImplementation(async (_ctx, fala: string) => { saiu.push(fala); return { aceitos: 1, estado: 'aceito', canal: 'texto' }; });
      return saiu;
    };
    const diz = (text: string) => fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text }] });
    const contexto = () => String(fronteiras.chamarPrincipal.mock.calls[0][0].contextoTemporal);
    const link = expect.stringMatching(/^Visitante, seu acesso .*escola#entrar$/);
    const EM_ANDAMENTO = { modelo_id: 'velho', modelo_em: '2026-12-23T12:00:00Z', link_em: '2026-12-23T12:01:00Z', aberta_em: '2026-12-23T12:02:00Z' };

    // Casos 1404 e 6898: antes, link, áudio e "você já é formado(a)?" por cima do que a pessoa disse.
    it('escreveu "agora não" em vez de tocar: a resposta é uma só, com o link, e o follow-up para', async () => {
      const saiu = daEscola('Não, só depois do recesso', { lido: false });
      diz(FALA_AGORA_NAO_COM_LINK);
      await rodar();
      expect(saiu).toEqual([FALA_AGORA_NAO_COM_LINK]);
      expect(contexto()).toContain('[LINK DA ESCOLA');
      expect(eventos('esteiras_suspensas')[0]).toMatchObject({ motivo: 'escola_agora_nao' });
      expect(eventos('escola_link')).toEqual([{ enviado: true, clique: false, na_fala: true }]);
      expect(jornada.escola).toMatchObject({ modelo_id: 'novo', link_em: expect.any(String), aberta_em: expect.any(String) });
    });
    it('a resposta da IA veio sem o link: ele sai logo depois', async () => {
      const saiu = daEscola('Vou dar uma olhada na pós e depois entro em contato', { lido: false });
      diz('combinado, qualquer coisa me chama aqui.');
      await rodar();
      expect(saiu).toEqual(['combinado, qualquer coisa me chama aqui.', link]);
    });
    it('escreveu "oi": o link e a pergunta, sem chamar a IA', async () => {
      const saiu = daEscola('oi');
      await rodar();
      expect(saiu.filter((s) => s !== '(audio)')).toEqual([link, PERGUNTA_DA_ESCOLA]);
      expect(fronteiras.chamarPrincipal).not.toHaveBeenCalled();
    });
    it('já disse que é formado: o link, o cronograma e os horários, sem a pergunta e sem pedir o link de novo', async () => {
      const FALA = 'te enviei o cronograma. tenho amanhã às 9h ou 15h. qual fica melhor pra vc?';
      const saiu = daEscola('Sou formada em medicina veterinária');
      fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
        { type: 'tool_use', id: 'v', name: 'verificar_compatibilidade_curso', input: { curso_interesse: curso, graduacao_concluida: 'sim' } }] });
      fronteiras.executar.mockImplementation(async (_banco, tool) => {
        if (tool.name === 'verificar_compatibilidade_curso') return { id: tool.id, output: 'APROVADO', curso_solicitado: curso };
        saiu.push('(cronograma)');
        return { id: tool.id, cronograma_enviado: true, fala_pronta: FALA };
      });
      await rodar();
      expect(saiu).toEqual([link, '(cronograma)', FALA]);
      expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    });
    // O toque mandou o link na porta e ficou esperando; a resposta chegou antes de a rodada começar.
    it('tocou no botão e já disse que é formada: uma resposta só, sem o áudio nem a pergunta que ela respondeu', async () => {
      const saiu = daEscola('sou formada já', { escola: { modelo_id: 'novo', modelo_em: HOJE, link_em: '2026-12-24T12:01:00Z', link_msg: 'toque' } });
      fronteiras.buffer = [{ id: 0, payload: { mensagem: 'Receber meu link', msg_id: 'toque' } }];
      diz('e a sua graduação é em medicina veterinária?');
      await rodar();
      expect(saiu).toEqual(['e a sua graduação é em medicina veterinária?']);
      expect(contexto()).toContain('não o repita');
      expect(eventos('escola_passo')).toEqual([{ passo: 'conversa', pergunta_no_texto: false, continuo: true, falta_o_link: false }]);
      expect(jornada.escola).toMatchObject({ link_msg: 'toque', aberta_em: expect.any(String) });
    });
    // Caso 0346: cadastro repetido no meio da conversa.
    it('cadastrou de novo e tocou no botão: recebe o link, e a IA segue de onde parou', async () => {
      const saiu = daEscola('Receber meu link', { escola: EM_ANDAMENTO });
      fronteiras.historico.mockResolvedValue([{ role: 'assistant', content: PERGUNTA_DA_ESCOLA }, { role: 'user', content: 'sim, sou formada' }, { role: 'user', content: 'Receber meu link' }]);
      diz('e a sua graduação é em medicina veterinária?');
      await chamar({ wa_account_id: 'conta-sintetica', agente_ia_persona: 'qualificador', conteudo: 'Receber meu link' });
      expect(saiu).toEqual([link, 'e a sua graduação é em medicina veterinária?']);
      expect(contexto()).toContain('Siga a conversa de onde ela está');
      expect(eventos('escola_passo')[0]).toMatchObject({ passo: 'conversa', falta_o_link: false });
    });
    // Caso 4764: a conversa da pós estava no número da Ana, e a IA mandou por cima o áudio e o portfólio da Escola.
    it('escreveu em outro número nosso: a conversa de lá segue, sem nada da Escola', async () => {
      const saiu = daEscola('quero saber mais da pós', { conta: 'conta-da-flavia' });
      diz('claro! me conta, vc já é formado?');
      await rodar();
      expect(saiu).toEqual(['claro! me conta, vc já é formado?']);
      expect(contexto()).not.toContain('CADASTRO NA ESCOLA');
      expect(eventos('escola_passo')).toHaveLength(0);
      expect(jornada.escola).toBeUndefined();
    });
    it('sem pós no cadastro, "agora não": a leitura roda e a IA responde, sem áudio nem portfólio', async () => {
      const saiu = daEscola('agora não', { lido: false, curso: 'Atendimento ao Cliente' });
      diz(FALA_AGORA_NAO_COM_LINK);
      await rodar();
      expect(fronteiras.fatos).toHaveBeenCalledOnce();
      expect(saiu).toEqual([FALA_AGORA_NAO_COM_LINK]);
      expect(fronteiras.executar).not.toHaveBeenCalled();
    });
    it('pediu para parar: nem o link', async () => {
      const saiu = daEscola('não quero mais receber mensagem', { lido: false });
      diz('combinado, não te mando mais mensagem.');
      await rodar();
      expect(saiu.join(' ')).not.toContain(LINK_DA_ESCOLA);
    });
  });

  it('a IA chamou a ferramenta por conta dela e o retorno trouxe a fala pronta: sai a fala, sem outra volta do modelo', async () => {
    preparar('Vê se está dentro do meu orçamento');
    fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, ...retornoDaQuebra }));
    fronteiras.chamarPrincipal.mockResolvedValueOnce({ stop_reason: 'tool_use', content: [
      { type: 'text', text: 'vou te mandar o cronograma com o valor.' },
      { type: 'tool_use', id: 'envio', name: 'envia_informacoes', input: { conteudo: 'valor', curso_escolhido: curso } },
    ] });
    await rodar();
    expect(fronteiras.chamarPrincipal).toHaveBeenCalledOnce();
    expect(fronteiras.enviar).toHaveBeenCalledOnce();
    expect(fronteiras.enviar.mock.calls[0][1]).toBe(QUEBRA);
    expect(eventos('pedido_de_valor')).toHaveLength(0);
  });

  it('fica como era: reunião marcada, lead em recontato e chave desligada não chamam a ferramenta em código', async () => {
    const comoAntes = async () => {
      fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: 'resposta do modelo' }] });
      await rodar();
      expect(fronteiras.executar).not.toHaveBeenCalled();
      expect(fronteiras.chamarPrincipal).toHaveBeenCalled();
      expect(fronteiras.enviar.mock.calls.at(-1)?.[1]).toBe('resposta do modelo');
    };
    chaveLigada = false;
    preparar('Qual o valor ?');
    await comoAntes();
    expect(eventos('pedido_de_valor')).toHaveLength(0);

    vi.clearAllMocks();
    chaveLigada = true;
    agendado = true;
    preparar('Qual o valor ?');
    await comoAntes();
    expect(eventos('pedido_de_valor')[0]).toMatchObject({ estado: 'fora', motivo: 'reuniao_marcada', em_codigo: false });

    vi.clearAllMocks();
    agendado = false;
    preparar('Qual o valor ?', { modo_recontato: true });
    await comoAntes();
    expect(eventos('pedido_de_valor')).toHaveLength(0);
  });

  it('pedido de valor não vira pedido de cronograma na ficha; com a chave desligada continua como era', async () => {
    preparar('me manda os valores por aqui');
    fronteiras.executar.mockImplementation(async (_banco, tool) => ({ id: tool.id, ...retornoDaQuebra }));
    await rodar();
    expect(eventos('cronograma_pedido')).toHaveLength(0);
    vi.clearAllMocks();
    chaveLigada = false;
    preparar('me manda os valores por aqui');
    fronteiras.chamarPrincipal.mockResolvedValue({ content: [{ type: 'text', text: 'resposta do modelo' }] });
    await rodar();
    expect(eventos('cronograma_pedido')).toEqual([{ por: 'texto' }]);
  });
});
