// Chamadas à API Anthropic do agente SDR — port dos nodes "Claude - Agente Router"
// e "Anthropic Claude Sonnet 4.5" do n8n (mesmos modelos, parâmetros e retries).

// deno-lint-ignore-file no-explicit-any
import { jsonBemFormado } from './textoSeguro.ts';
import { PROMPT_ROUTER } from './prompts.ts';
import { INSTRUCAO_CATTLE_CLINIC, mencionaCattleClinic } from './cattleClinic.ts';
import { INSTRUCAO_CURSOS_LIVRES_VENDA } from './cursosLivresVenda.ts';
import { INSTRUCAO_ALUNO_PPG } from './evidenciaAlunoPpg.ts';
import type { SituacoesDoPrompt } from './corteDoPrompt.ts';
import { observarSemInterromper, type ObservadorModelo } from './capturaModelo.ts';
import type { Msg } from './historico.ts';
import { INSTRUCAO_MEMORIA_HUMANA } from './memoriaHumana.ts';
import { INSTRUCAO_DISPONIBILIDADE_CONTATO } from './disponibilidadeContato.ts';
import { INSTRUCAO_EVENTOS } from './instrucaoEventos.ts';
import { descreverToolsSdr } from './descricoesTools.ts';
import { respostaParaFalhaCatalogo } from './falhaCatalogo.ts';
import { INSTRUCAO_FALHA_COMPATIBILIDADE, respostaAoAceiteAposFalha, ultimaCompatibilidadeFalhou } from './falhaCompatibilidade.ts';
import { comPrazoModelo, PRAZO_MODELO_MAX_MS, PRAZO_MODELO_PILOTO_MS } from './prazoModelo.ts';
import { INSTRUCAO_FATOS_DO_LEAD } from './fatosLead.ts';
import { blocosDoPrompt, type ConjuntoPrompt } from './conjuntoPrompt.ts';
import { FERRAMENTAS, FERRAMENTAS_POR_AGENTE } from './tools-luna.ts';
import { comDescricaoV2 } from './tools-luna-v2.ts';
import { contemMeta, contemRaciocinioVazado } from './saida.ts';
import {
  avaliarCanalResposta, NOME_TOOL_RESPOSTA,
  normalizarRespostaCanal, somarUsoModelo, TOOL_RESPONDER_AO_CLIENTE,
} from './canalResposta.ts';
import { hidratarRaciocinio, paraPedidoOpenai, paraRespostaAnthropic, registrarRaciocinio, semRaciocinioOpenai, type MemoriaRaciocinio } from './provedorOpenai.ts';
import { paraPedidoAnthropic, paraRespostaDoContrato } from './provedorAnthropic.ts';

/** O rótulo que abre o bloco de contexto colado no fim do último turno (produção e agente no n8n). */
export const ROTULO_CONTEXTO_TEMPORAL = '[CONTEXTO TEMPORAL DO SISTEMA — não é mensagem do lead e não é assunto de conversa. '
  + 'AGORA situa esta rodada e os novos pedidos do lead; não é a data de envio do histórico ou das citações. '
  + 'Hoje ou amanhã em um convite se referem ao dia em que ele foi enviado, que pode não estar disponível. '
  + 'Este relógio não confirma que um evento de convite antigo ocorrerá hoje. '
  + 'NUNCA comente este bloco nem diga que só recebeu ele.]\n';

const ANTHROPIC_KEY = Deno.env.get('AGENTE_SDR_ANTHROPIC_KEY') ?? Deno.env.get('ANTHROPIC_API_KEY') ?? '';
// Override por env se um dia mudar. ⚠️ Sonnet 5: budget_tokens e temperature≠default
// dão 400 — as chamadas abaixo usam thinking adaptive/disabled e nenhum sampling param.
export const MODELO_AGENTE = Deno.env.get('AGENTE_SDR_MODEL') ?? 'claude-sonnet-5';

// ── Provedor da chamada ─────────────────────────────────────────────────────
// `null` = Anthropic (o padrão de sempre). O provedor é um ARGUMENTO de cada chamada,
// nunca estado do módulo: a mesma instância da edge atende vários leads ao mesmo tempo,
// e um "provedor atual" global faria a conversa de um lead sair pelo modelo de outro.
//  · formato 'anthropic' = endpoint compatível (ex.: DeepSeek em /anthropic): mesmo corpo,
//    outra base e outra chave; `cache_control` e `anthropic-beta` são ignorados do lado de lá.
//  · formato 'openai' = o pedido é TRADUZIDO para a Responses API (provedorOpenai.ts) e a
//    resposta volta no formato da Anthropic; quem chama não percebe a diferença.
export type ProvedorIA =
  | { nome: string; formato: 'anthropic'; base: string; chave: string;
    /** Outro modelo da Anthropic (simulador e piloto `claude_telefones`): troca o `model` e põe `output_config.effort`. */
    modelo?: string; esforco?: string;
    /** Piloto do Claude por telefone, modelo por nota do lead ou recontato (pilotoOpenai.ts): só para a telemetria. */
    origem?: 'lista' | 'nota' | 'ab'; nota?: string;
    /** Chamadas de apoio (roteador, leitura de etapa, leitor de horário) saem por este provedor (pilotoOpenai.ts, `apoio_na_luna`). */
    apoio?: ProvedorIA }
  | { nome: string; formato: 'openai'; base: string; chave: string; modelo: string; esforco: string;
    /** Modelo exclusivo do loop principal; router, follow-up e elegibilidade conservam o modelo de apoio. */
    conversa?: { modelo: string; esforco: string };
    /** Devolve o raciocínio cifrado junto com o resultado das tools (provedorOpenai.ts). */
    raciocinio?: boolean;
    /** Parte fixa das instruções como mensagem developer com ponto de cache (provedorOpenai.ts). */
    cacheDeveloper?: boolean;
    /** Ponto de cache também no histórico, só na conversa principal (provedorOpenai.ts, chave cache_conversa). */
    cacheConversa?: boolean;
    /** Privada da rodada: nunca vai para histórico, telemetria ou outro provedor. */
    memoriaRaciocinio?: MemoriaRaciocinio;
    /** Por que o lead caiu no canário (pilotoOpenai.ts): só para a telemetria. */
    origem?: 'lista' | 'percentual' | 'ab';
    /** Cabeçalhos extras da chamada: o agente no n8n (rotasN8n.ts) manda o segredo do desvio. */
    cabecalhos?: Record<string, string> };
export function provedorDeepseek(): ProvedorIA | null {
  const chave = Deno.env.get('AGENTE_SDR_DEEPSEEK_KEY') ?? '';
  return chave ? { nome: 'deepseek', formato: 'anthropic', base: 'https://api.deepseek.com/anthropic', chave } : null;
}
// Outro modelo da própria Anthropic (09/10/2026, duelo Haiku 5.5 × Luna × Sonnet). Desde 14/10/2026
// o texto e as ferramentas são os mesmos da Luna para qualquer modelo (conjuntoPrompt.ts); só o
// modelo e o esforço mudam. Na produção, só para os telefones de `claude_telefones` (pilotoOpenai.ts).
export function provedorAnthropicModelo(modelo: string, esforco?: string | null): ProvedorIA {
  return { nome: 'anthropic', formato: 'anthropic', base: 'https://api.anthropic.com', chave: ANTHROPIC_KEY, modelo,
    ...(esforco ? { esforco } : {}) };
}
// Esforço 'high' por padrão: é o nível em que a Luna empata com o Sonnet 5 (high) no
// índice da Artificial Analysis; o padrão da OpenAI ('medium') fica abaixo.
export function provedorOpenai(): ProvedorIA | null {
  const chave = Deno.env.get('AGENTE_SDR_OPENAI_KEY') ?? '';
  if (!chave) return null;
  return {
    nome: 'openai', formato: 'openai', base: 'https://api.openai.com', chave,
    modelo: Deno.env.get('AGENTE_SDR_OPENAI_MODEL') || 'gpt-5.6-luna',
    esforco: Deno.env.get('AGENTE_SDR_OPENAI_EFFORT') || 'high',
  };
}

// 12/11/2026: Terra medium só na conversa. Resolver aqui mantém também a correção do canal
// no mesmo modelo, sem misturar preços e raciocínio entre Terra e Luna dentro da volta.
export function provedorDaConversa(provedor: ProvedorIA | null): ProvedorIA | null {
  return provedor?.formato === 'openai' && provedor.conversa
    ? { ...provedor, modelo: provedor.conversa.modelo, esforco: provedor.conversa.esforco }
    : provedor;
}

export async function chamarAnthropic(
  body: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
  provedor: ProvedorIA | null = null,
  prazoMs?: number,
  observarModelo?: ObservadorModelo,
): Promise<any> {
  const alternativo = provedor;
  const base = alternativo?.base ?? 'https://api.anthropic.com';
  const chave = alternativo?.chave ?? ANTHROPIC_KEY;
  const openai = alternativo?.formato === 'openai' ? alternativo : null;
  const thinkingDesligado = (body.thinking as { type?: unknown } | null | undefined)?.type === 'disabled';
  const memoria = openai?.raciocinio === true ? openai.memoriaRaciocinio : undefined;
  // Hidrata uma cópia somente na fronteira da API. O histórico relido do banco
  // permanece limpo; desligado conserva exatamente o corpo anterior.
  const pedidoOpenai = openai ? paraPedidoOpenai(memoria
    ? { ...body, messages: hidratarRaciocinio((body.messages ?? []) as Msg[], memoria) }
    : body, openai) : null;
  const raciociniosReenviados = memoria && Array.isArray(pedidoOpenai?.input)
    ? pedidoOpenai.input.filter((item: any) => item?.type === 'reasoning').length : 0;
  const outroModelo = alternativo?.formato === 'anthropic' && alternativo.modelo ? alternativo : null;
  const corpoAnthropic = outroModelo ? {
    ...body, model: outroModelo.modelo,
    ...(outroModelo.esforco ? { output_config: { ...(body.output_config as object ?? {}), effort: outroModelo.esforco } } : {}),
  } : body;
  // Cada modelo da Anthropic recebe o pedido no formato da própria documentação (provedorAnthropic.ts). Só na API
  // da Anthropic: o DeepSeek fala o formato antigo.
  const naAnthropic = !openai && (alternativo?.nome ?? 'anthropic') === 'anthropic';
  const traduzido = naAnthropic
    ? paraPedidoAnthropic(semRaciocinioOpenai(corpoAnthropic) as Record<string, any>, String(corpoAnthropic.model ?? ''), extraHeaders)
    : { corpo: semRaciocinioOpenai(corpoAnthropic) as Record<string, unknown>, cabecalhos: extraHeaders, toolComoJson: null };
  const executar = async (sinal?: AbortSignal) => {
  // retryOnFail do n8n: até 5 tentativas, dentro do mesmo prazo no piloto.
  let ultimoErro = '';
  for (let tentativa = 1; tentativa <= 5; tentativa++) {
    sinal?.throwIfAborted();
    const res = openai
      ? await fetch(`${base}/v1/responses`, {
        method: 'POST', ...(sinal ? { signal: sinal } : {}),
        headers: { authorization: `Bearer ${chave}`, 'content-type': 'application/json', ...(openai.cabecalhos ?? {}) },
        body: jsonBemFormado(pedidoOpenai),
      })
      : await fetch(`${base}/v1/messages`, {
        method: 'POST', ...(sinal ? { signal: sinal } : {}),
        headers: {
          'x-api-key': chave,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
          ...traduzido.cabecalhos,
        },
        body: jsonBemFormado(traduzido.corpo),
      });
    sinal?.throwIfAborted();
    if (res.ok) {
      const dados = await res.json();
      sinal?.throwIfAborted();
      if (!openai) return paraRespostaDoContrato(dados, traduzido.toolComoJson);
      if (memoria) registrarRaciocinio(memoria, dados);
      const resposta = { ...paraRespostaAnthropic(dados, openai),
        esforco: thinkingDesligado ? 'none' : openai.esforco };
      return memoria ? { ...resposta, raciocinio_encadeado: true, raciocinios_reenviados: raciociniosReenviados } : resposta;
    }
    // Um erro de validação pode ecoar o input. Na cadeia cifrada não levar esse
    // corpo ao erro/fallback/Debug; o status basta para diagnosticar uma recusa.
    // Fora da memória nova, conserva o contrato de erros existente.
    ultimoErro = memoria ? `HTTP ${res.status}: {"error":{}}` : `HTTP ${res.status}: ${await res.text()}`;
    if (memoria) await res.body?.cancel().catch(() => {});
    sinal?.throwIfAborted();
    // 4xx (exceto 429) não melhora com retry.
    if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    if (tentativa < 5) await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error(`${alternativo?.nome === 'openai' ? 'OpenAI' : alternativo?.nome ?? 'Anthropic'}: ${ultimoErro}`);
  };
  // 22/09/2026: o piloto parou após tools, com fetch sem limite e sem resposta.
  // O legado conserva seu contrato; OpenAI e fallback explícito têm prazo finito.
  const terraMax = openai?.modelo === 'gpt-6.1-terra' && openai.esforco === 'max' && !thinkingDesligado;
  const limite = prazoMs ?? (openai ? terraMax ? PRAZO_MODELO_MAX_MS : PRAZO_MODELO_PILOTO_MS : undefined);
  try {
    const resposta = await (limite === undefined ? executar() : comPrazoModelo(executar, limite));
    await observarSemInterromper(observarModelo, { pedido: body, enviado: pedidoOpenai ?? traduzido.corpo, resposta, provedor: alternativo?.nome ?? 'anthropic' });
    return resposta;
  } catch (e) {
    // O texto de erro do provedor pode ecoar dados; só o status é guardado na captura.
    const status = /HTTP (\d{3})/.exec(String((e as Error)?.message ?? ''))?.[1];
    await observarSemInterromper(observarModelo, { pedido: body, enviado: pedidoOpenai ?? traduzido.corpo, provedor: alternativo?.nome ?? 'anthropic', erro: status ? `HTTP ${status}` : 'falha de comunicação com o modelo' });
    throw e;
  }
}

// ── Router: decide validação × qualificador (tool forçada, sem thinking) ─────
// thinking disabled EXPLÍCITO: no Sonnet 5, omitir liga o adaptativo — o router quer
// resposta imediata com tool forçada, não raciocínio.
export type MetadadosRespostaRouter = { model?: string; usage?: Record<string, unknown>; raciocinio_encadeado?: boolean; raciocinios_reenviados?: number };

/** O corpo do router (formato Anthropic). O agente no n8n recebe este corpo traduzido para a Responses API. */
export function pedidoRouter(historicoLimpo: Msg[]): Record<string, unknown> {
  return {
    model: MODELO_AGENTE,
    max_tokens: 512,
    thinking: { type: 'disabled' },
    // PROMPT_ROUTER é estático → prefixo (tool do router + system) COMPARTILHADO entre
    // TODOS os leads: todo inbound roteado paga 0,1x nessa parte.
    system: [
      { type: 'text', text: PROMPT_ROUTER },
      { type: 'text', text: INSTRUCAO_MEMORIA_HUMANA },
      { type: 'text', text: INSTRUCAO_FATOS_DO_LEAD },
      { type: 'text', text: INSTRUCAO_CURSOS_LIVRES_VENDA },
      { type: 'text', text: INSTRUCAO_DISPONIBILIDADE_CONTATO },
      { type: 'text', text: INSTRUCAO_EVENTOS, cache_control: { type: 'ephemeral' } },
    ],
    messages: historicoLimpo,
    tools: [{
      name: 'router_output',
      description: 'Seleciona o agente correto para responder a mensagem.',
      input_schema: {
        type: 'object',
        properties: { agent: { type: 'string', enum: ['agente_validacao', 'agente_qualificador'] } },
        required: ['agent'],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: 'tool', name: 'router_output' },
  };
}

/** A resposta do router (formato Anthropic) → o agente escolhido. Fora do contrato = erro. */
export function agenteDaRespostaRouter(resp: any): 'agente_validacao' | 'agente_qualificador' {
  const bloco = (resp?.content ?? []).find((b: any) => b.type === 'tool_use');
  const agente = bloco?.input?.agent;
  if (agente !== 'agente_validacao' && agente !== 'agente_qualificador') {
    throw new Error(`Router retornou agente inválido: ${JSON.stringify(agente)}`);
  }
  return agente;
}

export async function chamarRouter(
  historicoLimpo: Msg[],
  aoResponder?: (metadados: MetadadosRespostaRouter) => void,
  provedor: ProvedorIA | null = null,
  observarModelo?: ObservadorModelo,
): Promise<'agente_validacao' | 'agente_qualificador'> {
  const resp = await chamarAnthropic(pedidoRouter(historicoLimpo), { 'anthropic-beta': 'structured-outputs-2025-11-13' }, provedor, undefined, observarModelo);

  // O harness observa modelo/uso sem receber conteúdo ou pensamento do router.
  aoResponder?.({ model: resp.model, usage: resp.usage,
    ...(resp.raciocinio_encadeado === true ? { raciocinio_encadeado: true, raciocinios_reenviados: resp.raciocinios_reenviados ?? 0 } : {}) });

  return agenteDaRespostaRouter(resp);
}

// ── Loop principal: cache em 3 camadas + contexto temporal FORA do prefixo ──
// Breakpoints (máx. 4 na API):
//   (1) última TOOL   → prefixo só-tools COMPARTILHADO entre todos os leads da persona;
//   (2) prompt        → por lead (cobre voltas e respostas rápidas);
//   (3) último bloco REAL da última mensagem → o HISTÓRICO vira cache incremental.
// Antes só existia o (2): o histórico inteiro (~19k tokens) era re-enviado como input
// CHEIO em toda volta — era o grosso do gasto do agente.
// ⚠️ O contexto temporal muda a cada MINUTO: ele entra como bloco de texto no FIM da
// última mensagem, DEPOIS do breakpoint (3) — fresco em toda chamada, sem invalidar o
// cache do histórico. NUNCA voltar com ele pro system (entre o prompt e as messages
// ele estourava qualquer cache de mensagem a cada minuto).
export type OpcoesPedidoPrincipal = {
  observarModelo?: ObservadorModelo;
  promptAgente: string;
  contextoTemporal: string;
  contextoEntregaMateriais?: string;
  /** Ficha do atendimento (canário): bloco no fim da última mensagem + instrução estática no system. */
  contextoFicha?: string;
  comFicha?: boolean;
  /** Substitui o roteiro da ficha comercial quando a missão do piloto é aula. */
  instrucaoFicha?: string;
  messages: Msg[];
  tools: any[];
  /** null/ausente = Anthropic. */
  provedor?: ProvedorIA | null;
  prazoModeloMs?: number;
  /** 'luna' = os blocos de prompts-luna.ts (só o canário); ausente/'producao' = os de sempre. */
  conjunto?: ConjuntoPrompt;
  /**
   * Agente no n8n (30/09/2026): monta o pedido SEM os blocos de contexto no fim da última mensagem;
   * eles voltam à parte em `contexto`, para o n8n mostrar e juntar (pecasDoPedido).
   */
  semBlocosDeContexto?: boolean;
  /**
   * Ensaio de prompt (01/10/2026, framework das IAs SDR): no lugar dos blocos fixos (memória humana,
   * fatos, disponibilidade, eventos, ficha, voz, canal), o pedido leva SÓ este texto depois da persona.
   * Usado pelo simulador para testar uma versão nova inteira; a produção nunca passa este campo.
   */
  regrasSubstitutas?: string;
  /**
   * Corte do prompt (corteDoPrompt.ts, chave prompt_enxuto): com este campo, os blocos de aula/evento,
   * cursos livres e vínculo com a PPG só entram no system quando a conversa tem o assunto. Ausente = tudo
   * entra, como sempre.
   */
  corte?: SituacoesDoPrompt;
  /**
   * Prompt por etapa (promptPorEtapa.ts, chave prompt_por_etapa): `promptAgente` é o prompt fixo e este é o
   * bloco da etapa da conversa. No lugar dos blocos comuns entram só o canal de resposta e as notas de
   * assunto que a conversa tem (as mesmas do corte).
   */
  porEtapa?: { bloco: string };
};

/**
 * Resposta que sai SEM chamar o modelo (falha de catálogo / aceite depois de falha da matriz),
 * ou null. Separada do pedido (29/09/2026) para o agente no n8n aplicar a mesma regra.
 */
export function respostaSemModelo(opts: Pick<OpcoesPedidoPrincipal, 'messages' | 'comFicha'>): Record<string, unknown> | null {
  const falhaCatalogo = respostaParaFalhaCatalogo(opts.messages);
  if (falhaCatalogo) return {
    content: [{ type: 'text', text: falhaCatalogo }], stop_reason: 'end_turn',
    origem: 'falha_catalogo', usage: { input_tokens: 0, output_tokens: 0 },
  };
  const aceiteAposFalha = opts.comFicha ? respostaAoAceiteAposFalha(opts.messages) : null;
  if (aceiteAposFalha) return {
    content: [{ type: 'text', text: aceiteAposFalha }], stop_reason: 'end_turn',
    origem: 'aceite_apos_falha_compatibilidade', usage: { input_tokens: 0, output_tokens: 0 },
  };
  return null;
}

/**
 * O PEDIDO da volta, no formato da Anthropic, sem chamar ninguém (29/09/2026: o agente no n8n
 * recebe este pedido traduzido para a Responses API e faz a chamada ele mesmo). Ordem e
 * breakpoints de cache descritos acima — a montagem é uma só para os dois caminhos.
 */
export function montarPedidoPrincipal(opts: OpcoesPedidoPrincipal): { pedido: Record<string, any>; ferramentasDisponiveis: Set<string>; contexto: string[]; origens: { system: string[]; ferramentas: string } } {
  const falhaCompatibilidade = opts.comFicha && !opts.regrasSubstitutas && ultimaCompatibilidadeFalhou(opts.messages);
  // O MESMO pedido, na MESMA ordem; só muda de onde vem o texto (29/09/2026: a Luna tem a sua cópia,
  // prompts-luna.ts, para ser cortada sem mexer no João dos outros leads).
  const b = blocosDoPrompt(opts.conjunto ?? 'producao');
  // Corte do prompt (corteDoPrompt.ts): bloco de assunto que a conversa não tem fica de fora. O texto de
  // quem entra é o mesmo de sempre, no mesmo lugar.
  const corte = opts.corte;
  const fatosDoLead = corte && !corte.alunoPpg ? b.fatosDoLead.replace(`${INSTRUCAO_ALUNO_PPG}\n\n`, '') : b.fatosDoLead;
  // Prompt por etapa: o que não muda vem primeiro (fixo e canal), depois as notas de assunto e, por último, o
  // bloco da etapa, que é o que troca.
  const notasDeAssunto: [string, string][] = opts.porEtapa ? [
    ...(corte && !corte.eventos ? [] : [[b.eventos, 'Eventos'] as [string, string]]),
    ...(corte && !corte.cursosLivres ? [] : [[INSTRUCAO_CURSOS_LIVRES_VENDA, 'Cursos livres à venda'] as [string, string]]),
    ...(corte && !corte.alunoPpg ? [] : [[INSTRUCAO_ALUNO_PPG, 'Vínculo com a PPG'] as [string, string]]),
  ] : [];
  const system: any[] = opts.regrasSubstitutas ? [
    { type: 'text', text: opts.promptAgente },
    { type: 'text', text: opts.regrasSubstitutas, cache_control: { type: 'ephemeral' } },
  ] : opts.porEtapa ? [
    { type: 'text', text: opts.promptAgente },
    { type: 'text', text: b.canalResposta },
    ...notasDeAssunto.map(([text]) => ({ type: 'text', text })),
    { type: 'text', text: opts.porEtapa.bloco, cache_control: { type: 'ephemeral' } },
  ] : [
    { type: 'text', text: opts.promptAgente },
    { type: 'text', text: b.memoriaHumana },
    { type: 'text', text: fatosDoLead },
    { type: 'text', text: b.disponibilidade },
    ...(corte && !corte.eventos ? [] : [{ type: 'text', text: b.eventos }]),
    // Ficha do atendimento (canário): bloco ESTÁTICO, só para quem tem a ficha — o prefixo
    // desse lead é outro, mas continua idêntico entre as voltas e as rodadas dele.
    // Canário: a ficha (estado) e a VOZ DO JOÃO (persona, 21/09/2026) entram juntas.
    ...(opts.comFicha ? [{ type: 'text', text: opts.instrucaoFicha ?? b.ficha }, { type: 'text', text: b.voz }] : []),
    ...(corte && !corte.cursosLivres ? [] : [{ type: 'text', text: INSTRUCAO_CURSOS_LIVRES_VENDA }]),
    { type: 'text', text: b.canalResposta, cache_control: { type: 'ephemeral' } },
  ];

  // O canal é local e tem definição controlada em código, mesmo que o catálogo
  // traga uma homônima. Um único breakpoint nas tools mantém o total em três.
  // Aula v2 (regras substitutas): o canal vai com a descrição enxuta que veio nas tools, como no v9.
  const canal = (opts.regrasSubstitutas && opts.tools.find((tool) => tool.name === NOME_TOOL_RESPOSTA)) || TOOL_RESPONDER_AO_CLIENTE;
  const { cache_control: _c, ...canalSemCache } = canal as any;
  const tools = [
    ...opts.tools.filter((tool) => tool.name !== NOME_TOOL_RESPOSTA).map(({ cache_control: _cache, ...tool }) => tool),
    { ...canalSemCache, cache_control: { type: 'ephemeral' } },
  ];
  const ferramentasDisponiveis = new Set<string>(tools.map((tool) => tool.name));

  // Clona (não muta o array do chamador — o webchat mantém o dele entre voltas).
  const messages = opts.messages.map((m) => ({
    ...m,
    content: Array.isArray(m.content)
      ? m.content.map(({ cache_control: _cache, ...bloco }: any) => bloco)
      : m.content,
  }));
  const ult: any = messages[messages.length - 1];
  // Os blocos de contexto anexados à última mensagem, na ordem (o n8n os recebe à parte).
  const contexto: string[] = [];
  if (ult) {
    const blocos: any[] = Array.isArray(ult.content)
      ? ult.content.map((b: any) => ({ ...b }))
      : [{ type: 'text', text: String(ult.content) }];
    if (blocos.length) {
      blocos[blocos.length - 1] = { ...blocos[blocos.length - 1], cache_control: { type: 'ephemeral' } };
    }
    // ⚠️ O bloco temporal é ANEXADO ao último turno — que numa volta pós-tool é o
    // `user` com o tool_result. Sem rótulo, o modelo lê "turno do usuário contendo
    // só metadado" e RELATA isso ao lead: em 25/07 ele enviou, literalmente, "Não há
    // uma nova mensagem do lead aqui, apenas o contexto temporal." (o surto de
    // relatórios começou depois que o prompt cache de 3 camadas tirou este bloco do
    // system e o trouxe pra cá). O rótulo diz o que o bloco É; a posição não muda,
    // então o cache segue intacto.
    if (opts.contextoTemporal && opts.contextoTemporal.trim() !== '') {
      contexto.push(ROTULO_CONTEXTO_TEMPORAL + opts.contextoTemporal);
    }
    // O webhook pode atualizar o status entre duas voltas. Mantém o estado de
    // entrega fora do prefixo em cache e da memória persistida da conversa.
    if (opts.contextoEntregaMateriais) contexto.push(opts.contextoEntregaMateriais);
    // Ficha do atendimento: estado determinístico, relido a cada volta, fora do cache.
    if (opts.contextoFicha) contexto.push(opts.contextoFicha);
    if (falhaCompatibilidade) contexto.push('[ESTADO INTERNO DA CONSULTA — não é fala do lead]\n' + INSTRUCAO_FALHA_COMPATIBILIDADE);
    if (!opts.semBlocosDeContexto) for (const text of contexto) blocos.push({ type: 'text', text });
    ult.content = blocos;
  }

  // thinking adaptativo (o formato budget_tokens dá 400 no Sonnet 5); max_tokens com
  // folga porque o thinking conta DENTRO dele e o tokenizer do Sonnet 5 gasta ~30% mais.
  const pedido = {
    model: MODELO_AGENTE,
    max_tokens: 8192,
    thinking: { type: 'adaptive' },
    system,
    messages,
    tools,
  };
  const base = opts.conjunto === 'luna-v2' ? 'prompts-luna-v2.ts' : opts.conjunto === 'luna' ? 'prompts-luna.ts' : 'instruções do agente SDR';
  const origens = { system: opts.regrasSubstitutas ? ['Persona do agente', 'Regras substitutas deste ensaio']
    : opts.porEtapa ? ['Prompt fixo · promptPorEtapa.ts', `Canal de resposta · ${base}`, ...notasDeAssunto.map(([, nome]) => `${nome} · só com o assunto`), 'Bloco da etapa · promptPorEtapa.ts'] : [
    'Persona renderizada pelo fluxo (inclui nome, curso e notas)', `Memória humana · ${base}`, `Fatos do lead · ${base}`,
    `Disponibilidade de contato · ${base}`, ...(corte && !corte.eventos ? [] : [`Eventos · ${base}`]),
    ...(opts.comFicha ? [`Ficha do atendimento · ${base}`, `Voz do João · ${base}`] : []),
    ...(corte && !corte.cursosLivres ? [] : ['Cursos livres à venda · cursosLivresVenda.ts · gestão 16/11/2026']),
    `Canal de resposta · ${base}`,
  ], ferramentas: opts.conjunto === 'luna-v2' ? 'tools-luna.ts + descrições de tools-luna-v2.ts' : opts.conjunto === 'luna' || opts.provedor?.formato === 'openai' ? 'tools-luna.ts · catálogo por persona' : 'lista_tools_claude + descricoesTools.ts' };
  // Só acrescenta a referência quando o produto/link aparece no contexto desta conversa.
  // Regras substitutas são ensaios editáveis: preservar o conteúdo escolhido pelo usuário.
  if (!opts.regrasSubstitutas && mencionaCattleClinic(JSON.stringify([opts.promptAgente, opts.messages, opts.contextoFicha]))) {
    system.push({ type: 'text', text: INSTRUCAO_CATTLE_CLINIC });
    origens.system.push('Produto Cattle Clinic · cattleClinic.ts · gestão 09/11/2026');
  }
  return { pedido, ferramentasDisponiveis, contexto, origens };
}

// ── Canal da resposta: a fala ao lead só sai por responder_ao_cliente ─────────
// Separado da chamada (30/09/2026) para o agente no n8n aplicar a MESMA conferência: o n8n chama a
// Luna, o sistema decide se a resposta serve, pede a correção (outro pedido) ou bloqueia.
const contemBastidor = (texto: string) => contemRaciocinioVazado(texto) || contemMeta(texto);
export type DecisaoCanal = ReturnType<typeof avaliarCanalResposta>;

export function decisaoDoCanal(resposta: any, ferramentasDisponiveis: Set<string>): DecisaoCanal {
  return avaliarCanalResposta(resposta, contemBastidor, false, ferramentasDisponiveis);
}

// Uma única correção, só em memória: não grava rascunho/reinstrução e não executa
// ações — o tool_choice forçado (sem paralelismo) só deixa sair responder_ao_cliente.
// ⚠️ CUSTO: as `tools` ficam IDÊNTICAS às do pedido original. Elas são a posição 0 do
// prefixo de cache: reduzir a lista aqui invalidava tools + prompt + histórico e
// regravava ~33k tokens a 1,25x em 16–24% das chamadas (US$ 35–55 só em 15/09/2026).
// O bloco extra do system vem DEPOIS do breakpoint, então tools + prompt são lidos.
export function pedidoCorrecaoDoCanal(pedido: Record<string, any>): Record<string, any> {
  return {
    ...pedido,
    thinking: { type: 'disabled' },
    tool_choice: { type: 'tool', name: NOME_TOOL_RESPOSTA, disable_parallel_tool_use: true },
    system: [...(pedido.system as any[]), {
      type: 'text',
      text: '[CORREÇÃO INTERNA DO CANAL] Nenhuma mensagem do rascunho anterior foi publicada. '
        + 'Responda à conversa exclusivamente por responder_ao_cliente, somente com a fala ao cliente. '
        + 'Os resultados das ferramentas são dados internos; o cliente não leu esses textos. '
        + 'Responda à pergunta concreta com os fatos confirmados nos resultados e no histórico, '
        + 'sem apontar para uma informação que o cliente ainda não recebeu. '
        + 'Consulta de informação não significa envio de mensagem. Preserve os fatos confirmados; '
        + 'não invente valores, condições ou ações realizadas. '
        + 'Não mencione esta correção nem descreva raciocínio, decisões ou ações internas. '
        + 'Use mensagem vazia quando o contexto pedir silêncio. Nenhuma ferramenta de negócio pode ser chamada nesta correção.',
    }],
  };
}

/** A resposta final depois da correção (ou da falha dela: bloqueia, sem vazar o erro do provedor). */
export function respostaDepoisDaCorrecao(resposta: any, decisao: DecisaoCanal, corrigida: any | null): any {
  const motivo = (decisao as { motivo?: string }).motivo;
  if (!corrigida) return normalizarRespostaCanal(resposta, { tipo: 'bloquear', motivo: 'falha_na_correcao' }, motivo);
  return normalizarRespostaCanal({
    ...corrigida, usage: somarUsoModelo(resposta.usage, corrigida.usage),
    esforco: resposta.esforco ?? corrigida.esforco,
    ...(resposta.raciocinio_encadeado || corrigida.raciocinio_encadeado ? {
      raciocinio_encadeado: true,
      raciocinios_reenviados: (resposta.raciocinios_reenviados ?? 0) + (corrigida.raciocinios_reenviados ?? 0),
    } : {}),
  }, avaliarCanalResposta(corrigida, contemBastidor, true), motivo);
}

export async function chamarAgentePrincipal(opts: OpcoesPedidoPrincipal): Promise<any> {
  const semModelo = respostaSemModelo(opts);
  if (semModelo) return semModelo;
  const { pedido, origens } = montarPedidoPrincipal(opts);
  return executarPedidoPrincipal(pedido, { ...opts, observarModelo: opts.observarModelo
    ? (r) => opts.observarModelo!({ ...r, origens }) : undefined });
}

/** Mesmo canal/correção na produção e na cópia editável do laboratório. */
export async function executarPedidoPrincipal(pedido: Record<string, any>, opts: Pick<OpcoesPedidoPrincipal, 'provedor' | 'prazoModeloMs' | 'observarModelo'> = {}): Promise<any> {
  const ferramentasDisponiveis = new Set<string>((pedido.tools ?? []).map((t: any) => t.name));
  const provedor = provedorDaConversa(opts.provedor ?? null);
  const resposta = await chamarAnthropic(pedido, {}, provedor, opts.prazoModeloMs, opts.observarModelo);
  const decisao = decisaoDoCanal(resposta, ferramentasDisponiveis);
  if (decisao.tipo !== 'corrigir') return normalizarRespostaCanal(resposta, decisao);
  let corrigida: any = null;
  try {
    corrigida = await chamarAnthropic(pedidoCorrecaoDoCanal(pedido), {}, provedor, opts.prazoModeloMs, opts.observarModelo);
  } catch {
    // Erro do provedor pode carregar prompt/credencial. Registra-se só o motivo.
  }
  return respostaDepoisDaCorrecao(resposta, decisao, corrigida);
}

// ── Tools do agente ──────────────────────────────────────────────────────────
// `conjunto` = o texto que o agente lê (conjuntoPrompt.ts). 'luna' = tools-luna.ts para QUALQUER
// modelo: o agente SDR passa 'luna' sempre desde 14/10/2026. Sem ele (webchat), a tabela
// lista_tools_claude de sempre, a não ser que o provedor seja a OpenAI.
export async function carregarTools(
  supabase: any, agente: string, provedor: ProvedorIA | null = null, conjunto?: ConjuntoPrompt,
): Promise<any[]> {
  // As ferramentas vêm de tools-luna.ts (29/09/2026), no formato nativo da Responses API. Até
  // 29/09 vinham da tabela lista_tools_openai, que a Luna deixou de ler: agora têm histórico
  // no git, teste antes de valer e edição pelo Markdown, como o prompts-luna.ts. O modelo recebe
  // exatamente o texto do arquivo (`descreverToolsSdr` NÃO roda aqui, de propósito). Por dentro o
  // agente fala um contrato só (name/description/input_schema): convertido aqui; na OpenAI,
  // desfeito no tradutor; no Claude, vai como está.
  if (provedor?.formato === 'openai' || conjunto === 'luna' || conjunto === 'luna-v2') {
    const apelidos = FERRAMENTAS_POR_AGENTE[agente] ?? [];
    // Persona sem ferramentas NÃO vira "agente sem ferramentas" em silêncio.
    if (!apelidos.length) throw new Error(`carregarTools (luna): nenhuma tool para ${agente} em tools-luna.ts`);
    // Cópia: quem chama pode mexer no objeto (cache_control etc.) sem sujar a fonte compartilhada.
    // Regras v2 (01/12/2026): mesma forma, descrições de tools-luna-v2.ts.
    const copia = (apelido: string) => conjunto === 'luna-v2'
      ? comDescricaoV2(FERRAMENTAS[apelido], agente) : structuredClone(FERRAMENTAS[apelido]);
    return apelidos.map(copia).map((t: any) => ({
      name: t.name, description: t.description ?? '', input_schema: t.parameters, ...(t.strict === true ? { strict: true } : {}),
    }));
  }
  // ORDER BY estável: a ordem das tools entra no prefixo de cache — ordem variável
  // entre chamadas = prefixo diferente = cache miss silencioso.
  const { data, error } = await supabase
    .from('lista_tools_claude')
    .select('tool')
    .eq('type', 'ppg')
    .eq('agente', agente)
    .order('id');
  if (error) throw new Error(`carregarTools: ${error.message}`);
  return descreverToolsSdr((data ?? []).map((r: any) => r.tool).filter(Boolean));
}
