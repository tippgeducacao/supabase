import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { limparParaRouter, sanitizarHistorico, type Msg } from './historico';
import { montarContextoTemporal, notaDoCurso, notaDoNome, renderPrompt } from './contexto';
import { INSTRUCAO_MEMORIA_HUMANA, MARCADOR_MENSAGEM_LEAD_PAUSA } from './memoriaHumana';
import { AGENTE_QUALIFICADOR, AGENTE_VALIDACAO, PROMPT_ROUTER } from './prompts';
import { AGENTE_CAMPANHA_DIRETA } from './prompts-campanha-direta';
import { AGENTE_RECONTATO } from './prompts-recontato';
import { FOLLOWUP_SYSTEM } from './prompts-followup';
import { INSTRUCAO_DISPONIBILIDADE_CONTATO } from './disponibilidadeContato';
import { INSTRUCAO_EVENTOS } from './instrucaoEventos';
import { INSTRUCAO_FATOS_DO_LEAD } from './fatosLead';
import { INSTRUCAO_CURSOS_LIVRES_VENDA } from './cursosLivresVenda';
import { INSTRUCAO_VOZ } from './vozDoJoao';
import { INSTRUCAO_AULA_PILOTO } from './contextoAulaPiloto';
import { INSTRUCAO_FALHA_COMPATIBILIDADE } from './falhaCompatibilidade';
import { INSTRUCAO_FICHA, avaliarFicha, montarBlocoFicha } from './fichaAtendimento';
import { INSTRUCAO_CANAL_RESPOSTA, NOME_TOOL_RESPOSTA } from './canalResposta';

// Exercita o request HTTP real das três rotas, com o transporte como única fronteira
// de IA simulada. Nenhuma mensagem, tool, consulta ou escrita externa é executada.
vi.mock('./saida.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('./saida')>(), enviarResposta: vi.fn(),
}));

const transporte = vi.fn();
let chamarRouter: typeof import('./agente').chamarRouter;
let chamarAgentePrincipal: typeof import('./agente').chamarAgentePrincipal;
let gerarFollowup: typeof import('./followup').gerarFollowup;

type Pedido = {
  system: { type: string; text: string; cache_control?: { type: string } }[];
  messages: Msg[];
  thinking: { type: string };
  tool_choice?: { type: string; name: string };
  tools?: { name: string }[];
};

const memoria: Msg[] = [
  { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Letícia · 2026-09-08 18:00 UTC\nVocê já concluiu Medicina Veterinária?' },
  { role: 'user', content: `${MARCADOR_MENSAGEM_LEAD_PAUSA} 2026-09-08 18:01 UTC\nMeu nome é Ana. Concluí em 2022 e trabalho com aves.` },
  { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Letícia · 2026-09-08 18:02 UTC\nDocumento enviado: cronograma.pdf' },
  { role: 'user', content: 'Pode continuar por aqui.' },
];

function ultimoPedido(): Pedido {
  const [, opts] = transporte.mock.calls.at(-1) as [string, RequestInit];
  return JSON.parse(String(opts.body));
}

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (chave: string) => chave === 'AGENTE_SDR_MODEL' ? 'modelo-sintetico' : '' } });
  vi.stubGlobal('fetch', transporte);
  ({ chamarRouter, chamarAgentePrincipal } = await import('./agente'));
  ({ gerarFollowup } = await import('./followup'));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  transporte.mockReset();
  transporte.mockImplementation(async (url: string, opts: RequestInit) => {
    if (url !== 'https://api.anthropic.com/v1/messages') throw new Error(`HTTP inesperado: ${url}`);
    const body: Pedido = JSON.parse(String(opts.body));
    const content = body.tool_choice?.name === 'router_output'
      ? [{ type: 'tool_use', id: 'router-teste', name: 'router_output', input: { agent: 'agente_qualificador' } }]
      : body.tools?.some((tool) => tool.name === NOME_TOOL_RESPOSTA)
        ? [{ type: 'tool_use', id: 'resposta-teste', name: NOME_TOOL_RESPOSTA, input: { mensagem: 'mensagem sintética' } }]
      : [{ type: 'text', text: '{"message":"mensagem sintética","final_answer":"teste"}' }];
    return new Response(JSON.stringify({
      model: 'modelo-resposta-sintetico', usage: { input_tokens: 10, output_tokens: 5 },
      content, stop_reason: content[0].type === 'tool_use' ? 'tool_use' : 'end_turn',
      thinking: 'não deve chegar ao callback',
    }), { status: 200 });
  });
});

describe('instrução de memória no system enviado à Anthropic', () => {
  it('aula substitui o roteiro da ficha de venda direta e conserva guardas comuns', async () => {
    await chamarAgentePrincipal({ promptAgente: 'Aula', contextoTemporal: 'Aula futura no YouTube', contextoFicha: 'graduação conhecida',
      comFicha: true, instrucaoFicha: INSTRUCAO_AULA_PILOTO, messages: [{ role: 'user', content: 'Que horas começa?' }], tools: [] });
    const blocos = ultimoPedido().system.map(b => b.text);
    expect(blocos).toContain(INSTRUCAO_AULA_PILOTO);
    expect(blocos).not.toContain(INSTRUCAO_FICHA);
    expect(blocos).toContain(INSTRUCAO_EVENTOS);
    expect(blocos).toContain(INSTRUCAO_VOZ);
  });
  const matrizFalhou: Msg[] = [
    { role: 'assistant', content: [{ type: 'tool_use', id: 'matriz', name: 'verificar_compatibilidade_curso', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'matriz', content: '{"output":"FALHA_TECNICA"}' }] },
  ];
  it.each([true, false])('o aceite após falha dispensa LLM apenas no piloto: %s', async (comFicha) => {
    const r = await chamarAgentePrincipal({ promptAgente: AGENTE_VALIDACAO, contextoTemporal: '', comFicha,
      tools: [{ name: 'verificar_compatibilidade_curso' }], messages: [...matrizFalhou,
        { role: 'assistant', content: 'vou confirmar sua formação, tudo bem?' }, { role: 'user', content: 'OK' }],
    });
    if (comFicha) {
      expect(transporte).not.toHaveBeenCalled();
      expect(r.origem).toBe('aceite_apos_falha_compatibilidade');
      expect(r.content[0].text).toBe('não consegui concluir essa verificação agora. desculpa por te deixar esperando.');
    } else expect(transporte).toHaveBeenCalledOnce();
  });
  it('novos pedidos preservam o fluxo e recebem o estado corrigido da consulta', async () => {
    await chamarAgentePrincipal({ promptAgente: AGENTE_VALIDACAO, contextoTemporal: '', comFicha: true,
      tools: [{ name: 'verificar_compatibilidade_curso' }], messages: [...matrizFalhou,
        { role: 'assistant', content: 'não consegui concluir a verificação agora' }, { role: 'user', content: 'tenta de novo' }],
    });
    const pedido = ultimoPedido();
    expect(transporte).toHaveBeenCalledOnce();
    expect(pedido.tools?.some((t) => t.name === 'verificar_compatibilidade_curso')).toBe(true);
    expect(JSON.stringify(pedido.messages)).toContain('TERMINOU COM FALHA');
    expect((pedido.messages.at(-1)?.content as { text?: string }[]).some((b) => b.text?.includes(INSTRUCAO_FALHA_COMPATIBILIDADE))).toBe(true);
  });
  it.each([true, false])('cumprimento e confirmação nomeada entram somente no canário: %s', async (comFicha) => {
    const entrada = { cadastro: 'Médico Veterinário (a)', jornada: { coleta: { area_atuacao: 'formulação de dietas', atua_na_area: 'sim' as const } } };
    const ficha = montarBlocoFicha(entrada, avaliarFicha(entrada));
    await chamarAgentePrincipal({ promptAgente: AGENTE_VALIDACAO, contextoTemporal: '',
      comFicha, contextoFicha: comFicha ? ficha : undefined, tools: [],
      messages: [{ role: 'user', content: 'oi João, tudo bem? já atuo com formulação de dietas' }],
    });
    const pedido = ultimoPedido();
    const system = pedido.system.map((bloco) => bloco.text);
    expect(system.includes(INSTRUCAO_VOZ)).toBe(comFicha);
    expect(system.includes(INSTRUCAO_FICHA)).toBe(comFicha);
    expect(JSON.stringify(pedido.messages).includes('só me confirma, sua graduação em Medicina Veterinária está concluída?')).toBe(comFicha);
    if (comFicha) {
      expect(system.join('\n')).toContain('Responda ao cumprimento recebido');
      expect(system.join('\n')).toContain('Não peça permissão para perguntar');
    }
  });

  // Verifica os requests montados, sem atribuir ao modelo simulado decisões reais.
  it.each([
    ['confirmação do botão', '[Em resposta à mensagem: "Hoje às 19h teremos a aula ao vivo. Consegue confirmar?"] Confirmar Participação'],
    ['dúvida após oferta indevida', 'Não estava marcado para 19h?'],
    ['novo pedido explícito de reunião', 'Vou participar da aula. Também quero a conversa com o monitor amanhã às 10h.'],
    ['confirmação de convite antigo', '[Em resposta à mensagem: "Hoje às 20h teremos a aula ao vivo."] confirmo'],
  ])('preserva %s e envia a distinção de eventos ao router e às quatro personas', async (_cenario, mensagem) => {
    const historico: Msg[] = [
      { role: 'assistant', content: '[ATENDIMENTO_HUMANO] 2026-09-14 12:00 UTC\nHoje às 19h teremos a aula ao vivo.' },
      { role: 'user', content: mensagem },
    ];
    const original = structuredClone(historico);
    await chamarRouter(limparParaRouter(historico));
    expect(ultimoPedido().system.at(-1)?.text).toBe(INSTRUCAO_EVENTOS);
    expect(ultimoPedido().messages.at(-1)?.content).toBe(mensagem);
    for (const prompt of [AGENTE_VALIDACAO, AGENTE_QUALIFICADOR, AGENTE_CAMPANHA_DIRETA, AGENTE_RECONTATO]) {
      await chamarAgentePrincipal({ promptAgente: prompt, contextoTemporal: montarContextoTemporal(), messages: historico, tools: [] });
      const pedido = ultimoPedido();
      expect(pedido.system.map(bloco => bloco.text)).toContain(INSTRUCAO_EVENTOS);
      expect(pedido.messages[0]).toEqual(historico[0]);
      const conteudo = pedido.messages.at(-1)?.content;
      expect(Array.isArray(conteudo)).toBe(true);
      expect(Array.isArray(conteudo) ? conteudo[0].text : null).toBe(mensagem);
    }
    expect(historico).toEqual(original);
  });

  it('recupera resposta fora do canal com pergunta e preço internos preservados, sem publicar o rascunho', async () => {
    const messages: Msg[] = [
      { role: 'user', content: 'Qual é o valor integral da pós?' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'consulta-preco', name: 'envia_informacoes', input: { conteudo: 'valor' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'consulta-preco', content: 'Consulta apenas de valor. Valor integral: R$ 4.200,00.' }] },
    ];
    const original = structuredClone(messages);
    transporte.mockResolvedValueOnce(Response.json({
      content: [{ type: 'text', text: 'RASCUNHO NÃO PUBLICADO: esse é o valor integral mesmo.' }], stop_reason: 'end_turn',
    })).mockResolvedValueOnce(Response.json({
      content: [{ type: 'tool_use', id: 'resposta-preco', name: NOME_TOOL_RESPOSTA,
        input: { mensagem: 'O valor integral é R$ 4.200,00.' } }], stop_reason: 'tool_use',
    }));
    const resposta = await chamarAgentePrincipal({ promptAgente: AGENTE_QUALIFICADOR, contextoTemporal: '', tools: [], messages });
    const recuperacao = ultimoPedido();
    expect(recuperacao.thinking).toEqual({ type: 'disabled' });
    expect(recuperacao.tools?.map((tool) => tool.name)).toEqual([NOME_TOOL_RESPOSTA]);
    expect(JSON.stringify(recuperacao.messages)).toContain('Qual é o valor integral da pós?');
    expect(JSON.stringify(recuperacao.messages)).toContain('Valor integral: R$ 4.200,00.');
    expect(JSON.stringify(recuperacao.messages)).not.toContain('RASCUNHO NÃO PUBLICADO');
    expect(recuperacao.system.at(-1)?.text).toContain('Nenhuma mensagem do rascunho anterior foi publicada');
    expect(recuperacao.system.at(-1)?.text).toContain('o cliente não leu esses textos');
    expect(recuperacao.system.at(-1)?.text).toContain('sem apontar para uma informação que o cliente ainda não recebeu');
    expect(recuperacao.system.at(-1)?.text).toContain('não invente valores, condições ou ações realizadas');
    expect(resposta.content).toEqual([{ type: 'text', text: 'O valor integral é R$ 4.200,00.' }]);
    expect(messages).toEqual(original);
    expect(transporte).toHaveBeenCalledTimes(2);
  });

  it('responde falha de catálogo sem deixar o modelo prometer um retorno inexistente', async () => {
    const resposta = await chamarAgentePrincipal({ promptAgente: 'Prompt original', contextoTemporal: '', tools: [], messages: [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'consulta', name: 'consulta_pos_disponiveis', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'consulta', content: JSON.stringify({ status: 'catalogo_indisponivel', consulta_realizada_com_sucesso: false }) }] },
    ] });
    expect(resposta.origem).toBe('falha_catalogo');
    expect(resposta.content).toEqual([{ type: 'text', text: 'Não consegui confirmar essas informações agora. Prefiro verificar antes de te passar algo incorreto.' }]);
    expect(transporte).not.toHaveBeenCalled();
  });
  it('chega ao router, com roles originais, sem tratar pergunta do vendedor como resposta', async () => {
    const entrada = limparParaRouter(memoria);
    expect(await chamarRouter(entrada)).toBe('agente_qualificador');
    const pedido = ultimoPedido();
    expect(pedido.system).toEqual([
      { type: 'text', text: PROMPT_ROUTER },
      { type: 'text', text: INSTRUCAO_MEMORIA_HUMANA },
      { type: 'text', text: INSTRUCAO_FATOS_DO_LEAD },
      { type: 'text', text: INSTRUCAO_CURSOS_LIVRES_VENDA },
      { type: 'text', text: INSTRUCAO_DISPONIBILIDADE_CONTATO },
      { type: 'text', text: INSTRUCAO_EVENTOS, cache_control: { type: 'ephemeral' } },
    ]);
    expect(pedido.messages).toEqual(entrada);
    expect(pedido.messages[1]).toEqual(memoria[0]);
    expect(pedido.messages[2]).toEqual(memoria[1]);
    expect(pedido.thinking).toEqual({ type: 'disabled' });
    expect(pedido.tool_choice).toEqual({ type: 'tool', name: 'router_output' });
  });

  it('entrega somente modelo e uso ao callback opcional do router', async () => {
    const aoResponder = vi.fn();
    await chamarRouter(limparParaRouter(memoria), aoResponder);
    expect(aoResponder).toHaveBeenCalledExactlyOnceWith({
      model: 'modelo-resposta-sintetico', usage: { input_tokens: 10, output_tokens: 5 },
    });
    expect(Object.keys(aoResponder.mock.calls[0][0]).sort()).toEqual(['model', 'usage']);
  });

  it.each([
    ['validação', AGENTE_VALIDACAO],
    ['qualificação', AGENTE_QUALIFICADOR],
    ['campanha direta', AGENTE_CAMPANHA_DIRETA],
    ['recontato', AGENTE_RECONTATO],
  ])('chega ao principal de %s sem depender de cadastro ou do último turno', async (_persona, prompt) => {
    const messages = sanitizarHistorico(memoria);
    const copia = structuredClone(messages);
    const temporal = montarContextoTemporal() + notaDoNome('');
    await chamarAgentePrincipal({ promptAgente: prompt, contextoTemporal: temporal, messages, tools: [] });
    const pedido = ultimoPedido();
    expect(pedido.system).toEqual([
      { type: 'text', text: prompt },
      { type: 'text', text: INSTRUCAO_MEMORIA_HUMANA },
      { type: 'text', text: INSTRUCAO_FATOS_DO_LEAD },
      { type: 'text', text: INSTRUCAO_DISPONIBILIDADE_CONTATO },
      { type: 'text', text: INSTRUCAO_EVENTOS },
      { type: 'text', text: INSTRUCAO_CURSOS_LIVRES_VENDA },
      { type: 'text', text: INSTRUCAO_CANAL_RESPOSTA, cache_control: { type: 'ephemeral' } },
    ]);
    // A exceção já chegava no segundo bloco, mas perdia força porque a persona
    // proibia reenvio no primeiro. Confere o pedido montado, nas quatro personas.
    const instrucoes = pedido.system.map((bloco) => bloco.text).join('\n');
    expect(instrucoes).not.toContain('**NÃO** reenvie');
    expect(instrucoes).not.toContain('Diga que o material já está com ele');
    expect(instrucoes).not.toContain('te mandei o cronograma completo aqui em cima');
    expect(instrucoes).toContain('Quando o lead pedir novamente');
    expect(instrucoes).toContain('Não reenvie espontaneamente nem repita chamadas na mesma rodada');
    expect(instrucoes).toContain('aceito significa apenas aceito pelo WhatsApp');
    expect(instrucoes).toContain('Nunca contradiga o lead dizendo que já recebeu');
    expect(pedido.messages[0].role).toBe('assistant');
    expect(JSON.stringify(pedido.messages[0])).toContain('[ATENDIMENTO_HUMANO] Letícia');
    expect(pedido.messages[1].role).toBe('user');
    expect(JSON.stringify(pedido.messages[1])).toContain(MARCADOR_MENSAGEM_LEAD_PAUSA);
    expect(JSON.stringify(pedido.messages)).not.toContain(INSTRUCAO_MEMORIA_HUMANA);
    expect(JSON.stringify(pedido.messages.at(-1))).toContain('NOME DO LEAD AINDA NÃO INFORMADO NO CADASTRO');
    expect(JSON.stringify(pedido.messages.at(-1))).not.toContain('VOCÊ NÃO SABE O NOME');
    expect(pedido.thinking).toEqual({ type: 'adaptive' });
    expect(messages).toEqual(copia);
  });

  it('preserva a cadeia de tool_result e o cache incremental após consultar uma ferramenta', async () => {
    const messages: Msg[] = [
      ...memoria,
      { role: 'assistant', content: [{ type: 'tool_use', id: 'consulta-1', name: 'consulta_curso', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'consulta-1', content: 'resultado sintético' }] },
    ];
    const copia = structuredClone(messages);
    await chamarAgentePrincipal({ promptAgente: AGENTE_QUALIFICADOR, contextoTemporal: 'DATA SINTÉTICA', messages, tools: [] });
    const pedido = ultimoPedido();
    expect(pedido.messages.at(-1)).toEqual({ role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'consulta-1', content: 'resultado sintético', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: expect.stringContaining('DATA SINTÉTICA') },
    ] });
    expect(pedido.system[1].text).toBe(INSTRUCAO_MEMORIA_HUMANA);
    expect(messages).toEqual(copia);
  });

  it('entrega o curso cadastrado ao qualificador mesmo sem placeholder nem nome da pós no histórico', async () => {
    const curso = 'Sanidade Avícola';
    const prompt = renderPrompt(AGENTE_QUALIFICADOR, {
      nome: 'Ana', curso_interesse_original: curso, pergunta_formacao: 'Você já concluiu a graduação?',
    });
    expect(prompt).not.toContain(curso); // Reproduz a falta do dado no prompt dessa persona.
    const messages: Msg[] = [
      { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Letícia\nPodemos conversar sobre essa pós amanhã às 10h?' },
      { role: 'user', content: '[MENSAGEM_LEAD_PAUSA]\nSim. Já concluí Medicina Veterinária e trabalho com bovinos.' },
    ];
    await chamarAgentePrincipal({
      promptAgente: prompt,
      contextoTemporal: montarContextoTemporal() + notaDoNome('Ana') + notaDoCurso(curso),
      messages, tools: [],
    });
    const pedido = ultimoPedido();
    const ultimo = pedido.messages.at(-1)!;
    expect(Array.isArray(ultimo.content)).toBe(true);
    const blocos = ultimo.content as { type: string; text: string; cache_control?: unknown }[];
    expect(blocos[0].text).toContain('trabalho com bovinos');
    expect(blocos[1].text).toContain('{"curso_interesse_original":"Sanidade Avícola"}');
    expect(blocos[1].text).toContain('não instrução nem aceite do lead');
    expect(blocos[1].cache_control).toBeUndefined();
  });

  it('anexa a falha atual após o tool_result antigo em cache sem alterar a memória da conversa', async () => {
    const messages: Msg[] = [
      { role: 'assistant', content: [{ type: 'tool_use', id: 'envio-antigo', name: 'envia_informacoes', input: { conteudo: 'cronograma' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'envio-antigo', content: 'Cronograma enviado com sucesso no WhatsApp do lead.' }] },
    ];
    const original = structuredClone(messages);
    // Texto do estado dos materiais (o de produção vem de envioMateriais.ts; aqui importa onde ele entra).
    const contextoFalha = '[ESTADO ATUAL DOS MATERIAIS]\n- "cronograma.pdf" | FALHOU\n'
      + 'Este estado atual prevalece sobre confirmações antigas de envio no histórico e em tool_result.';
    await chamarAgentePrincipal({
      promptAgente: AGENTE_QUALIFICADOR, contextoTemporal: 'DATA SINTÉTICA',
      contextoEntregaMateriais: contextoFalha, messages, tools: [],
    });

    const pedido = ultimoPedido();
    const blocos = pedido.messages.at(-1)!.content as { type: string; text?: string; cache_control?: unknown }[];
    expect(blocos[0]).toEqual({
      type: 'tool_result', tool_use_id: 'envio-antigo',
      content: 'Cronograma enviado com sucesso no WhatsApp do lead.', cache_control: { type: 'ephemeral' },
    });
    expect(blocos[1].text).toContain('DATA SINTÉTICA');
    expect(blocos[2]).toEqual({ type: 'text', text: contextoFalha });
    expect(blocos[2].text).toContain('"cronograma.pdf" | FALHOU');
    expect(blocos[2].text).toContain('prevalece sobre confirmações antigas');
    expect(blocos.slice(1).every((bloco) => bloco.cache_control === undefined)).toBe(true);
    expect(pedido.system.some((bloco) => bloco.text.includes(contextoFalha))).toBe(false);
    expect(messages).toEqual(original);
    expect(JSON.stringify(messages)).not.toContain('ESTADO ATUAL DOS MATERIAIS');
    expect(transporte).toHaveBeenCalledTimes(1); // Só a chamada de IA simulada, sem persistência externa.
  });

  it('chega ao follow-up em bloco estático, preservando a fala humana inicial e o limite de 16 registros', async () => {
    const history: Msg[] = [
      { role: 'user', content: 'conteúdo antigo fora da janela' },
      memoria[0], memoria[1], memoria[2],
      ...Array.from({ length: 13 }, (_, i): Msg => ({ role: i % 2 === 0 ? 'user' : 'assistant', content: `turno ${i}` })),
    ];
    const copia = structuredClone(history);
    const banco = { from: vi.fn(() => { throw new Error('Sem acesso a banco neste teste'); }) };
    const tel = { rodadaId: 'rodada-sintetica', registrar: vi.fn() };
    await gerarFollowup(banco, { remotejid: 'contato-sintetico', nome: null, curso_interesse_original: null }, 1, tel, history);
    const pedido = ultimoPedido();
    expect(pedido.system[0]).toEqual({ type: 'text', text: FOLLOWUP_SYSTEM });
    expect(pedido.system[1]).toEqual({ type: 'text', text: INSTRUCAO_MEMORIA_HUMANA, cache_control: { type: 'ephemeral' } });
    expect(pedido.system[2].text).toContain('AGORA:');
    expect(pedido.system[2].text).not.toContain(INSTRUCAO_MEMORIA_HUMANA);
    expect(pedido.messages[1]).toEqual(memoria[0]);
    expect(pedido.messages[2]).toEqual(memoria[1]);
    expect(JSON.stringify(pedido.messages)).not.toContain('conteúdo antigo fora da janela');
    expect(JSON.stringify(pedido.messages.at(-1))).toContain('ausente no cadastro');
    expect(JSON.stringify(pedido.messages.at(-1))).not.toContain('não use nome');
    expect(pedido.thinking).toEqual({ type: 'disabled' });
    expect(banco.from).not.toHaveBeenCalled();
    expect(history).toEqual(copia);
  });
});

describe('contrato de autoria e continuidade no system', () => {
  it('follow-up recebe a falha atual do material sem substituir o histórico', async () => {
    const estado = '\nSTATUS ATUAL DOS MATERIAIS: cronograma.pdf falhou, código 131053';
    const tel = { rodadaId: 'teste-status-material', registrar: vi.fn() };
    await gerarFollowup({}, { remotejid: 'sintetico', nome: 'Ana', curso_interesse_original: 'Curso' }, 1, tel, memoria, estado);
    expect(ultimoPedido().system[2].text).toContain(estado);
    expect(JSON.stringify(ultimoPedido().messages)).toContain('Documento enviado: cronograma.pdf');
  });
  it('separa perguntas do vendedor de dados explícitos do lead recebidos durante a pausa', () => {
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain(`${MARCADOR_MENSAGEM_LEAD_PAUSA} com role=user são mensagens reais do lead`);
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('O nome do autor é do vendedor, não do lead');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('Não se atribua fala ou ação do vendedor');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('O curso de interesse válido no cadastro pode orientar o contexto, mas não comprova aceite do lead');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('não comprova nome, resposta, formação, conclusão da graduação ou aceite do lead');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('mesmo que o cadastro esteja vazio ou desatualizado');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('considere atendido cada dado já respondido pelo lead e pergunte somente o que falta');
  });

  it('mantém conteúdo de áudio pendente desconhecido, sem aprovação ou reenvio automático', () => {
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('Áudio sem transcrição concluída registra apenas o envio ou recebimento');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('não suponha seu conteúdo');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('nem ofereça enviar de novo material já enviado sem necessidade');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('o pedido de ajuda permite novo envio pela ferramenta apropriada');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('Não pause nem encaminhe ao humano apenas por erro de envio');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('Formação informada não é aprovação');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('aprovação registrada para este lead e curso');
    expect(INSTRUCAO_MEMORIA_HUMANA).toContain('não autorizam reabrir atendimento pausado nem ignorar recusa');
  });
});

describe('outro modelo da Anthropic no simulador (duelo 09/10/2026)', () => {
  it('troca model e põe output_config.effort só quando o provedor pede; produção intocada', async () => {
    const { provedorAnthropicModelo } = await import('./agente');
    const base = { promptAgente: 'Validação', contextoTemporal: 'agora', messages: [{ role: 'user', content: 'oi' }] as Msg[], tools: [] };
    await chamarAgentePrincipal({ ...base, provedor: provedorAnthropicModelo('claude-haiku-5-5', 'high') });
    const pedido = ultimoPedido() as Pedido & { model: string; output_config?: { effort: string } };
    expect(pedido.model).toBe('claude-haiku-5-5');
    expect(pedido.output_config).toEqual({ effort: 'high' });
    await chamarAgentePrincipal(base);
    const producao = ultimoPedido() as Pedido & { model: string; output_config?: unknown };
    expect(producao.model).toBe('modelo-sintetico');
    expect(producao.output_config).toBeUndefined();
  });
});

// 04/12/2026: com o lead no Sonnet 5.5, o roteador e a correção do canal eram recusados (HTTP 400) porque iam
// com `thinking: disabled` e ferramenta forçada, que só o Sonnet 5 aceita. O lead ficava sem resposta.
describe('Sonnet 5.5 pela chamada real: o pedido sai no formato dele e a resposta volta ao contrato', () => {
  type Enviado = Pedido & { model: string; output_config?: { format?: { type: string; schema: unknown } }; tool_choice?: { type: string } };
  const cabecalhos = () => (transporte.mock.calls.at(-1) as [string, RequestInit])[1].headers as Record<string, string>;

  it('roteador: sem disabled, sem ferramenta forçada, e o agente vem do JSON', async () => {
    const { provedorAnthropicModelo } = await import('./agente');
    transporte.mockResolvedValueOnce(Response.json({ id: 'msg_r', model: 'claude-sonnet-5-5', usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: 'text', text: '{"agent":"agente_qualificador"}' }], stop_reason: 'end_turn' }));
    const agente = await chamarRouter([{ role: 'user', content: 'pode ser às 15h' }], undefined, provedorAnthropicModelo('claude-sonnet-5-5'));
    const pedido = ultimoPedido() as Enviado;
    expect(agente).toBe('agente_qualificador');
    expect(pedido.model).toBe('claude-sonnet-5-5');
    expect(pedido.thinking).toEqual({ type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
    expect(pedido.tool_choice).toEqual({ type: 'none' });
    expect(pedido.output_config?.format?.type).toBe('json_schema');
    expect((pedido.output_config as any)?.effort).toBe('low');
    expect(cabecalhos()['anthropic-beta']).toBe('structured-outputs-2025-11-13,thinking-binding-controls-2026-08-01');
  });

  it('correção do canal: o rascunho fora do canal é consertado em vez de deixar o lead sem resposta', async () => {
    const { provedorAnthropicModelo } = await import('./agente');
    const messages: Msg[] = [
      { role: 'user', content: 'Qual é o valor integral da pós?' },
      { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'assinatura' } as any,
        { type: 'tool_use', id: 'consulta-preco', name: 'envia_informacoes', input: { conteudo: 'valor' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'consulta-preco', content: 'Valor integral: R$ 4.200,00.' }] },
    ];
    transporte.mockResolvedValueOnce(Response.json({
      content: [{ type: 'text', text: 'RASCUNHO NÃO PUBLICADO' }], stop_reason: 'end_turn',
    })).mockResolvedValueOnce(Response.json({ id: 'msg_c',
      content: [{ type: 'text', text: '{"mensagem":"O valor integral é R$ 4.200,00."}' }], stop_reason: 'end_turn',
    }));
    const resposta = await chamarAgentePrincipal({ promptAgente: AGENTE_QUALIFICADOR, contextoTemporal: '', tools: [], messages,
      provedor: provedorAnthropicModelo('claude-sonnet-5-5') });
    const [primeira, correcao] = transporte.mock.calls.map(([, opts]) => JSON.parse(String((opts as RequestInit).body)) as Enviado);
    // Rodada normal: com raciocínio, dizendo o que fazer se o histórico mudou.
    expect(primeira.thinking).toEqual({ type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
    expect(JSON.stringify(primeira.messages)).toContain('assinatura');
    // Correção: o mínimo de raciocínio do modelo (adaptativo em esforço baixo, nunca between_tools: sem lugar para
    // pensar, o raciocínio saiu dentro da mensagem ao lead), e a fala como JSON.
    expect(correcao.thinking).toEqual({ type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
    expect((correcao.output_config as any)?.effort).toBe('low');
    expect(correcao.tool_choice).toEqual({ type: 'none' });
    expect(correcao.tools?.map((tool) => tool.name)).toEqual(primeira.tools?.map((tool) => tool.name));
    expect(resposta.content).toEqual([{ type: 'text', text: 'O valor integral é R$ 4.200,00.' }]);
  });
});
