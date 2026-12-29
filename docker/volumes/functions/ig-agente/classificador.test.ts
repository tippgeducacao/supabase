import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A chamada ao modelo passa pelo tradutor do João (chamarAnthropic + provedorOpenai);
// aqui os dois são simulados — nenhuma requisição sai para a OpenAI ou a Anthropic.
const m = vi.hoisted(() => ({ chamar: vi.fn(), provedor: vi.fn() }));
vi.mock('../crm-agente-sdr/agente.ts', () => ({ chamarAnthropic: m.chamar, provedorOpenai: m.provedor }));

let mod: typeof import('./classificador');
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (k: string) => ({ AGENTE_SDR_MODEL: 'claude-sonnet-5' } as Record<string, string>)[k] } });
  mod = await import('./classificador');
});

const LUNA = { nome: 'openai', formato: 'openai', base: 'https://api.openai.com', chave: 'sk-sintetica', modelo: 'gpt-5.6-luna', esforco: 'high' };
const formulario = (input: Record<string, unknown>, model = 'gpt-5.6-luna') =>
  ({ model, content: [{ type: 'tool_use', name: 'classificar', id: 't1', input }] });
const ACEITA = { intencao: 'aceita', situacao: 'nao_informou', area: null, telefone: null, resposta_pergunta: null };

beforeEach(() => {
  vi.resetAllMocks();
  m.provedor.mockReturnValue(LUNA);
});

describe('normalizarClassificacao: só passa o que o formulário permite', () => {
  it('valores válidos passam', () => {
    expect(mod.normalizarClassificacao({
      intencao: 'aceita', situacao: 'formado', area: ' medicina veterinária ', telefone: '46 99988-2268', conclusao: '07/2027', resposta_pergunta: null,
    })).toEqual({ intencao: 'aceita', situacao: 'formado', area: 'medicina veterinária', telefone: '46 99988-2268', conclusao: '07/2027', resposta_pergunta: null, confirmar_conclusao: null });
  });

  it('confirmação da data: só UMA pergunta curta, sem link (28/09/2026)', () => {
    const conf = (v: unknown) => mod.normalizarClassificacao({ intencao: 'outro', confirmar_conclusao: v }).confirmar_conclusao;
    expect(conf('Seria no 2º semestre de 2028? 😊')).toBe('Seria no 2º semestre de 2028? 😊');
    expect(conf('Em dezembro de 2028, então?')).toBe('Em dezembro de 2028, então?');
    expect(conf('Anotado: 2028.')).toBeNull();
    expect(conf('Seria 2028? Ou 2029?')).toBeNull();
    expect(conf('Seria 2028? veja https://x.com')).toBeNull();
    expect(conf('x'.repeat(130) + '?')).toBeNull();
    expect(conf(null)).toBeNull();
  });

  it('valor fora da lista vira o neutro', () => {
    expect(mod.normalizarClassificacao({ intencao: 'talvez', situacao: 'doutor' }))
      .toMatchObject({ intencao: 'outro', situacao: 'nao_informou' });
    expect(mod.normalizarClassificacao(null)).toEqual(mod.CLASSIFICACAO_NEUTRA);
  });

  it('resposta a pergunta só existe quando a intenção é pergunta', () => {
    expect(mod.normalizarClassificacao({ intencao: 'aceita', resposta_pergunta: 'texto solto' }).resposta_pergunta).toBeNull();
    expect(mod.normalizarClassificacao({ intencao: 'pergunta', resposta_pergunta: 'É gratuita!' }).resposta_pergunta).toBe('É gratuita!');
  });
});

describe('classificar: Luna 5.6 primeiro', () => {
  it('manda para a Luna com a tool forçada, sem raciocínio e com prazo de 15 s', async () => {
    m.chamar.mockResolvedValue(formulario(ACEITA));
    const r = await mod.classificar('boas_vindas', [{ role: 'assistant', text: 'Quer receber o acesso?' }], ['quero!']);
    expect(r).toEqual({ classificacao: expect.objectContaining({ intencao: 'aceita' }), erro: null, modelo: 'gpt-5.6-luna' });

    expect(m.chamar).toHaveBeenCalledTimes(1);
    const [pedido, , provedor, prazo] = m.chamar.mock.calls[0];
    expect(provedor).toBe(LUNA);
    expect(prazo).toBe(15_000);
    expect(pedido.tool_choice).toEqual({ type: 'tool', name: 'classificar', disable_parallel_tool_use: true });
    expect(pedido.thinking).toEqual({ type: 'disabled' });
    expect(pedido.system).toContain('mais de 10 cursos');
    expect(pedido.messages[0].content).toContain('PPGVET: Quer receber o acesso?');
    expect(pedido.messages[0].content).toContain('- quero!');
  });

  it('Luna fora do ar → o Claude classifica, e o erro da Luna fica registrado', async () => {
    m.chamar
      .mockRejectedValueOnce(new Error('OpenAI: HTTP 503'))
      .mockResolvedValueOnce(formulario(ACEITA, 'claude-sonnet-5'));
    const r = await mod.classificar('boas_vindas', [], ['quero']);
    expect(r.modelo).toBe('claude-sonnet-5');
    expect(r.classificacao.intencao).toBe('aceita');
    expect(r.erro).toContain('Luna: OpenAI: HTTP 503');
    expect(m.chamar.mock.calls[1][2]).toBeNull(); // provedor null = Anthropic
    expect(m.chamar.mock.calls[1][3]).toBe(12_000);
  });

  it('Luna respondeu sem preencher o formulário → Claude', async () => {
    m.chamar
      .mockResolvedValueOnce({ model: 'gpt-5.6-luna', content: [{ type: 'text', text: 'oi' }] })
      .mockResolvedValueOnce(formulario(ACEITA, 'claude-sonnet-5'));
    const r = await mod.classificar('boas_vindas', [], ['quero']);
    expect(r.modelo).toBe('claude-sonnet-5');
    expect(r.erro).toContain('Luna: não preencheu o formulário');
  });

  it('sem chave da OpenAI → vai direto no Claude e avisa', async () => {
    m.provedor.mockReturnValue(null);
    m.chamar.mockResolvedValue(formulario(ACEITA, 'claude-sonnet-5'));
    const r = await mod.classificar('boas_vindas', [], ['quero']);
    expect(m.chamar).toHaveBeenCalledTimes(1);
    expect(m.chamar.mock.calls[0][2]).toBeNull();
    expect(r).toMatchObject({ modelo: 'claude-sonnet-5', erro: 'Luna: sem AGENTE_SDR_OPENAI_KEY' });
  });

  it('os dois falharam → classificação neutra, sem lançar', async () => {
    m.chamar.mockRejectedValue(new Error('MODELO_TEMPO_ESGOTADO'));
    const r = await mod.classificar('pergunta_formacao', [], ['sou vet']);
    expect(r.classificacao).toEqual(mod.CLASSIFICACAO_NEUTRA);
    expect(r.modelo).toBeNull();
    expect(r.erro).toContain('Luna: MODELO_TEMPO_ESGOTADO');
    expect(r.erro).toContain('Claude: MODELO_TEMPO_ESGOTADO');
  });
});

describe('pergunta da área (chave pergunta_area)', () => {
  it('desligada: o pedido ao modelo não fala da área', async () => {
    m.chamar.mockResolvedValue(formulario(ACEITA));
    await mod.classificar('pergunta_interesse', [], ['quero']);
    const pedido = m.chamar.mock.calls[0][0];
    expect(pedido.tools).toEqual([mod.TOOL_CLASSIFICAR]);
    expect(JSON.stringify(pedido)).not.toContain('area_pos');
  });

  it('ligada: formulário e pergunta da área, e a resposta volta normalizada', async () => {
    m.chamar.mockResolvedValue(formulario({ ...ACEITA, area_pos: 'producao_animal', interesse_pos: ' reprodução de bovinos ' }));
    const r = await mod.classificar('pergunta_interesse', [], ['bovinos'], true);
    const pedido = m.chamar.mock.calls[0][0];
    expect(pedido.tools).toEqual([mod.TOOL_CLASSIFICAR_COM_AREA]);
    expect(pedido.messages[0].content).toContain('perguntou qual área de PÓS');
    expect(r.classificacao).toMatchObject({ intencao: 'aceita', area: null, area_pos: 'producao_animal', interesse_pos: 'reprodução de bovinos' });
  });

  it('área fora da lista não passa', () => {
    expect(mod.normalizarClassificacao({ ...ACEITA, area_pos: 'equinos' })).not.toHaveProperty('area_pos');
    expect(mod.normalizarClassificacao({ ...ACEITA, area_pos: 'toString' })).not.toHaveProperty('area_pos');
  });
});
