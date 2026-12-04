import { describe, expect, it, vi } from 'vitest';
vi.stubGlobal('Deno', { env: { get: () => undefined } });
import { BETA_CONTROLE_DO_RACIOCINIO, FORMATOS, formatoDoModelo, paraPedidoAnthropic, paraRespostaDoContrato } from './provedorAnthropic';

const TOOL = { name: 'router_output', description: 'd', input_schema: { type: 'object', properties: { agent: { type: 'string' } }, required: ['agent'], additionalProperties: false } };
const pedidoForcado = () => ({
  model: 'x', max_tokens: 512, thinking: { type: 'disabled' }, system: [{ type: 'text', text: 's' }],
  messages: [{ role: 'user', content: 'oi' }], tools: [TOOL], tool_choice: { type: 'tool', name: 'router_output' },
});

describe('pedido no formato de cada modelo da Anthropic', () => {
  it('Sonnet 5 e modelo fora da lista recebem o corpo intocado', () => {
    const corpo = pedidoForcado();
    for (const modelo of ['claude-sonnet-5', 'modelo-desconhecido']) {
      const t = paraPedidoAnthropic(corpo, modelo, { a: 'b' });
      expect(t.corpo).toBe(corpo);
      expect(t).toMatchObject({ cabecalhos: { a: 'b' }, toolComoJson: null });
    }
  });

  it('Sonnet 5.5: "sem raciocínio" vira adaptativo em esforço baixo e a ferramenta forçada vira saída em JSON no mesmo formato', () => {
    const t = paraPedidoAnthropic(pedidoForcado(), 'claude-sonnet-5-5');
    expect(t.corpo.thinking).toEqual({ type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
    expect((t.corpo.output_config as any).effort).toBe('low');
    expect(t.cabecalhos['anthropic-beta']).toContain(BETA_CONTROLE_DO_RACIOCINIO);
    expect(t.corpo.tool_choice).toEqual({ type: 'none' });
    expect(t.corpo.output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: TOOL.input_schema } });
    expect(t.toolComoJson).toBe('router_output');
    // As ferramentas seguem no pedido: são a posição 0 do prefixo em cache.
    expect(t.corpo.tools).toEqual([TOOL]);
  });

  // between_tools (o modelo não pensa antes de responder) fez o raciocínio sair dentro da mensagem ao lead numa
  // correção do canal. O pedido "sem raciocínio" do 5.5 não usa mais esse modo, em nenhum esforço.
  it('Sonnet 5.5: o pedido sem raciocínio nunca vai como between_tools, e o esforço é sempre o baixo', () => {
    for (const effort of ['low', 'high', 'max']) {
      const t = paraPedidoAnthropic({ ...pedidoForcado(), output_config: { effort } }, 'claude-sonnet-5-5');
      expect((t.corpo.thinking as any).type).toBe('adaptive');
      expect(t.corpo.output_config).toEqual({ effort: 'low', format: { type: 'json_schema', schema: TOOL.input_schema } });
    }
  });

  it('sem raciocínio: o Haiku 5.5 recebe o histórico sem os blocos; o Sonnet 5.5 recebe inteiro e a API descarta o que não confere', () => {
    const messages = [
      { role: 'user', content: 'oi' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'tool_use', id: 't1', name: 'a', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] },
      { role: 'assistant', content: [{ type: 'redacted_thinking', data: 'y' }] },
    ];
    const haiku = paraPedidoAnthropic({ ...pedidoForcado(), messages }, 'claude-haiku-5-5');
    expect(haiku.corpo.messages).toEqual([messages[0], { role: 'assistant', content: [messages[1].content[1]] }, messages[2]]);
    const sonnet = paraPedidoAnthropic({ ...pedidoForcado(), messages }, 'claude-sonnet-5-5');
    expect(sonnet.corpo.messages).toBe(messages);
    expect((sonnet.corpo.thinking as any).block_binding).toEqual({ prefix_mismatch_behavior: 'drop_block' });
    expect(messages[1].content).toHaveLength(2);
  });

  it('com raciocínio, o pedido diz o que fazer quando o histórico mudou: descartar o bloco, nunca 400', () => {
    const corpo = { model: 'x', max_tokens: 8192, thinking: { type: 'adaptive' }, messages: [{ role: 'user', content: 'oi' }] };
    for (const modelo of ['claude-sonnet-5-5', 'claude-haiku-5-5']) {
      const t = paraPedidoAnthropic(corpo, modelo, { 'anthropic-beta': 'structured-outputs-2025-11-13' });
      expect(t.corpo.thinking).toEqual({ type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
      expect(t.cabecalhos['anthropic-beta']).toBe(`structured-outputs-2025-11-13,${BETA_CONTROLE_DO_RACIOCINIO}`);
      expect(t.corpo.messages).toBe(corpo.messages);
    }
    expect(corpo.thinking).toEqual({ type: 'adaptive' });
  });

  it('Haiku 5.5 mantém disabled e a ferramenta forçada', () => {
    const t = paraPedidoAnthropic(pedidoForcado(), 'claude-haiku-5-5');
    expect(t.corpo.thinking).toEqual({ type: 'disabled' });
    expect(t.corpo.tool_choice).toEqual({ type: 'tool', name: 'router_output' });
    expect(t.toolComoJson).toBeNull();
  });

  it('"qualquer ferramenta" no Sonnet 5.5 vira auto, que é o que a documentação deixa', () => {
    const t = paraPedidoAnthropic({ ...pedidoForcado(), tool_choice: { type: 'any', disable_parallel_tool_use: true } }, 'claude-sonnet-5-5');
    expect(t.corpo.tool_choice).toEqual({ type: 'auto', disable_parallel_tool_use: true });
    expect(t.toolComoJson).toBeNull();
  });
});

describe('resposta de volta ao contrato interno', () => {
  it('o JSON pedido no lugar da ferramenta forçada volta como tool_use dela', () => {
    const r = paraRespostaDoContrato({ id: 'msg_1', stop_reason: 'end_turn', usage: { input_tokens: 1 },
      content: [{ type: 'thinking', thinking: 'nota' }, { type: 'text', text: '{"agent":"agente_validacao"}' }] }, 'router_output');
    expect(r.stop_reason).toBe('tool_use');
    expect(r.content).toEqual([{ type: 'thinking', thinking: 'nota' },
      { type: 'tool_use', id: 'toolu_json_1', name: 'router_output', input: { agent: 'agente_validacao' } }]);
    expect(r.usage).toEqual({ input_tokens: 1 });
  });

  it('sem ferramenta traduzida, recusa, corte ou texto que não é JSON seguem como vieram', () => {
    const texto = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'oi' }] };
    expect(paraRespostaDoContrato(texto, null)).toBe(texto);
    expect(paraRespostaDoContrato(texto, 'router_output')).toBe(texto);
    const recusa = { stop_reason: 'refusal', content: [{ type: 'text', text: '{"agent":"x"}' }] };
    expect(paraRespostaDoContrato(recusa, 'router_output')).toBe(recusa);
    const lista = { stop_reason: 'end_turn', content: [{ type: 'text', text: '[1]' }] };
    expect(paraRespostaDoContrato(lista, 'router_output')).toBe(lista);
  });
});

// Trava: os pedidos reais do agente que desligam o raciocínio ou forçam ferramenta, em todo modelo que a produção
// pode escolher, saem num formato que o modelo aceita, e a resposta volta ao que quem chamou sabe ler.
describe('os pedidos do agente em cada modelo que a produção pode escolher', async () => {
  const { pedidoRouter, pedidoCorrecaoDoCanal, agenteDaRespostaRouter, decisaoDoCanal } = await import('./agente');
  const { pedidoFatosDaEtapa, fatosDaResposta } = await import('./roteadorDeEtapa');
  const { MODELOS_CLAUDE_PILOTO } = await import('./pilotoOpenai');
  const { NOME_TOOL_RESPOSTA, TOOL_RESPONDER_AO_CLIENTE } = await import('./canalResposta');
  const historico = [{ role: 'user', content: 'quero saber da pós' }] as any;
  const principal = { model: 'x', max_tokens: 8192, thinking: { type: 'adaptive' }, system: [{ type: 'text', text: 's' }],
    messages: historico, tools: [{ name: 'consulta_disponibilidade', description: 'd', input_schema: { type: 'object', properties: {} } }, TOOL_RESPONDER_AO_CLIENTE] };
  const pedidos: Array<[string, Record<string, any>]> = [
    ['roteador', pedidoRouter(historico)], ['fatos da etapa', pedidoFatosDaEtapa(historico)], ['correção do canal', pedidoCorrecaoDoCanal(principal)],
  ];

  // 04/12/2026: com `auto`, 6 de 24 respostas finais do 5.5 vieram como texto solto (já com a fala certa) e viravam
  // uma 2ª chamada, a correção do canal, onde o raciocínio saiu dentro da mensagem. O pedido principal leva o formato.
  describe('fala final do Sonnet 5.5 pelo formato da ferramenta de resposta', () => {
    const responder = (principal.tools as any[]).find((t) => t.name === NOME_TOOL_RESPOSTA);

    it('o pedido principal leva o formato de responder_ao_cliente e mantém as ferramentas e a escolha livre', () => {
      const t = paraPedidoAnthropic(principal, 'claude-sonnet-5-5');
      expect((t.corpo.output_config as any).format).toEqual({ type: 'json_schema', schema: responder.input_schema });
      expect(t.toolComoJson).toBe(NOME_TOOL_RESPOSTA);
      expect(t.corpo.tools).toBe(principal.tools);
      expect(['tool', 'any', 'none']).not.toContain((t.corpo.tool_choice as any)?.type);
      expect((t.corpo.thinking as any).type).toBe('adaptive');
    });

    it('Sonnet 5 e Haiku 5.5 seguem só com a ferramenta', () => {
      for (const modelo of ['claude-sonnet-5', 'claude-haiku-5-5']) {
        const t = paraPedidoAnthropic(principal, modelo);
        expect((t.corpo.output_config as any)?.format, modelo).toBeUndefined();
        expect(t.toolComoJson, modelo).toBeNull();
      }
    });

    it('pedido sem a ferramenta de resposta não ganha formato', () => {
      const t = paraPedidoAnthropic({ ...principal, tools: (principal.tools as any[]).filter((x) => x.name !== NOME_TOOL_RESPOSTA) }, 'claude-sonnet-5-5');
      expect((t.corpo.output_config as any)?.format).toBeUndefined();
      expect(t.toolComoJson).toBeNull();
    });

    const volta = (content: unknown[], stop_reason: string) => {
      const t = paraPedidoAnthropic(principal, 'claude-sonnet-5-5');
      const resposta = paraRespostaDoContrato({ id: 'msg_b', model: 'claude-sonnet-5-5', stop_reason, content }, t.toolComoJson);
      return decisaoDoCanal(resposta, new Set((principal.tools as any[]).map((x) => x.name)));
    };

    it('a fala em JSON é publicada sem correção, com o raciocínio fora dela', () => {
      const d = volta([{ type: 'thinking', thinking: 'ela não tem graduação', signature: 's' }, { type: 'text', text: '{"mensagem":"certo, e vc tá cursando agora?"}' }], 'end_turn');
      expect(d).toMatchObject({ tipo: 'resposta', mensagem: 'certo, e vc tá cursando agora?', motivo: 'resposta_validada' });
    });

    it('a fala pela ferramenta segue valendo, e o silêncio em JSON é silêncio', () => {
      expect(volta([{ type: 'tool_use', id: 'toolu_1', name: NOME_TOOL_RESPOSTA, input: { mensagem: 'oi' } }], 'tool_use'))
        .toMatchObject({ tipo: 'resposta', mensagem: 'oi' });
      expect(volta([{ type: 'text', text: '{"mensagem":""}' }], 'end_turn')).toMatchObject({ tipo: 'resposta', motivo: 'silencio_explicito' });
    });

    it('ferramenta de negócio na mesma resposta: a ferramenta roda e a fala concorrente é descartada', () => {
      const negocio = (principal.tools as any[]).find((x) => x.name !== NOME_TOOL_RESPOSTA).name;
      const d = volta([{ type: 'text', text: '{"mensagem":"vou ver a agenda"}' }, { type: 'tool_use', id: 'toolu_2', name: negocio, input: {} }], 'tool_use');
      expect(d).toMatchObject({ tipo: 'tools', motivo: 'resposta_concorrente_descartada' });
      expect(JSON.stringify((d as any).content)).not.toContain('vou ver a agenda');
    });

    it('resposta cortada ou recusada não vira fala', () => {
      expect(volta([{ type: 'text', text: '{"mensagem":"certo, e vc' }], 'max_tokens')).toMatchObject({ tipo: 'bloquear' });
      expect(volta([{ type: 'text', text: 'não posso ajudar com isso' }], 'refusal')).toMatchObject({ tipo: 'bloquear' });
    });
  });

  it('todo modelo da lista da produção tem o formato declarado', () => {
    for (const modelo of MODELOS_CLAUDE_PILOTO) expect(FORMATOS[modelo], modelo).toBeDefined();
  });

  it.each(MODELOS_CLAUDE_PILOTO.flatMap((modelo) => pedidos.map(([nome, pedido]) => ({ modelo, nome, pedido }))))(
    '$nome em $modelo', ({ modelo, pedido }) => {
      const formato = formatoDoModelo(modelo);
      const { corpo } = paraPedidoAnthropic(pedido, modelo);
      if (formato.semRaciocinio !== 'disabled') expect((corpo.thinking as any)?.type).not.toBe('disabled');
      if (!formato.toolForcada) expect(['tool', 'any']).not.toContain((corpo.tool_choice as any)?.type);
    });

  it('no Sonnet 5.5 o roteador, os fatos e a correção voltam legíveis para quem chamou', () => {
    const volta = (pedido: Record<string, any>, json: unknown) => {
      const t = paraPedidoAnthropic(pedido, 'claude-sonnet-5-5');
      return paraRespostaDoContrato({ id: 'msg_a', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(json) }] }, t.toolComoJson);
    };
    expect(agenteDaRespostaRouter(volta(pedidoRouter(historico), { agent: 'agente_qualificador' }))).toBe('agente_qualificador');
    expect(fatosDaResposta(volta(pedidoFatosDaEtapa(historico), { convite_feito: true, lead_quer_horario: false })))
      .toEqual({ convite_feito: true, lead_quer_horario: false });
    const correcao = volta(pedidoCorrecaoDoCanal(principal), { mensagem: 'oi, tudo bem?' });
    expect(correcao.content.at(-1)).toMatchObject({ type: 'tool_use', name: NOME_TOOL_RESPOSTA, input: { mensagem: 'oi, tudo bem?' } });
  });
});
