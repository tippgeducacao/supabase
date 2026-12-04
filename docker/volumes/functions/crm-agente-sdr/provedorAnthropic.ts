// Tradutor do pedido para a API da Anthropic, por modelo (04/12/2026).
//
// Por dentro o agente fala UM contrato, o corpo da Messages API como o Sonnet 5 aceita. Dois pontos desse contrato
// mudam de forma de um modelo para outro:
//  - "sem raciocínio" é `thinking: { type: 'disabled' }`;
//  - "responda só por esta ferramenta" é `tool_choice: { type: 'tool', name }`.
// Quem monta o pedido (roteador, fatos da etapa, correção do canal, follow-up) escreve nesse contrato e não sabe
// qual modelo vai atender. A forma que cada modelo aceita é resolvida AQUI, na fronteira, como provedorOpenai.ts
// faz para a Luna. Modelo novo = uma linha em FORMATOS, tirada da documentação dele; nenhum `if` espalhado.
//
// O que havia: o Sonnet 5.5 recusa (HTTP 400) os dois pontos acima. Com o lead no 5.5, o roteador falhava em toda
// mensagem (o agente não trocava de etapa), os fatos da etapa não vinham, a correção do canal era recusada (o lead
// ficava sem resposta) e o follow-up não saía. O erro é engolido de propósito em três desses lugares, então parecia
// comportamento do modelo. Medido em 04/12/2026 na mesma conversa: Sonnet 5, roteador 3 de 3; Sonnet 5.5, 0 de 3.
//
// Fonte: guia de migração da Anthropic, "Migrating to Claude Sonnet 5.5" e "Migrating to Claude Haiku 5.5".
//
// "Sem raciocínio" no Sonnet 5.5 (04/12/2026, à tarde). A 1ª versão mandava `between_tools`, o mais perto de desligado:
// o modelo não pensa antes de responder. Na correção do canal isso tirava do modelo o lugar de pensar justo quando ele
// tinha de escrever a fala num campo de JSON, e numa de 22 correções medidas o raciocínio saiu DENTRO da mensagem ao
// lead ("Ela declarou que não tem faculdade, mas a pergunta anterior era sobre pós. A resposta"). O guia manda tentar
// antes o raciocínio adaptativo em esforço baixo: o modelo pensa pouco, e pensa no bloco próprio. É o que vale agora
// para todo pedido "sem raciocínio" do 5.5 (roteador, fatos da etapa, correção do canal e follow-up).
//
// A fala final no Sonnet 5.5 (04/12/2026, à noite). O contrato manda a fala ao lead sair por responder_ao_cliente, e
// o 5.5 não aceita ferramenta forçada: com a escolha livre (auto), em perto de 1 a cada 4 respostas finais ele devolvia a fala como
// texto solto (o jeito nativo de o Claude falar com o usuário). Medido em 24 rodadas da mesma situação: 6 vieram em
// texto solto, e nas 6 o texto JÁ era a fala certa. Texto solto não é publicado, então cada uma virava uma 2ª chamada
// (a correção do canal), e foi nessa 2ª chamada que o raciocínio saiu dentro da mensagem. A documentação da Anthropic
// dá a troca para a ferramenta forçada: saída estruturada (output_config.format). Então o pedido principal do 5.5
// leva o formato de responder_ao_cliente: toda resposta final é o JSON dela, que volta ao contrato como o tool_use
// de sempre. As ferramentas de negócio seguem livres (a gramática vale só para o texto) e o raciocínio fica no bloco
// próprio. A correção do canal continua existindo como rede, para o que a conferência do canal recusar.

import { NOME_TOOL_RESPOSTA } from './canalResposta.ts';

export type FormatoAnthropic = {
  /** Como o modelo recebe "sem raciocínio". No Sonnet 5.5, `disabled` é 400: vai o adaptativo em esforço baixo. */
  semRaciocinio: 'disabled' | 'adaptativo_baixo';
  /** Aceita `tool_choice` forçado (`tool` / `any`). Onde não aceita, o equivalente é a saída em JSON no mesmo formato. */
  toolForcada: boolean;
  /**
   * O modelo confere se o histórico mudou depois de um bloco de raciocínio (preserved thinking). O nosso pedido
   * muda de uma volta para a outra (o contexto da rodada acompanha a última mensagem), então a conferência falha:
   * sem dizer o que fazer, a API pode devolver 400. Aqui o pedido diz, em toda chamada: descarte o bloco e siga.
   */
  confereHistorico: boolean;
  /**
   * Como o pedido principal garante que a fala final vem pelo canal. 'ferramenta' = só a ferramenta de resposta
   * (o modelo aceita ser forçado, ou obedece ao prompt). 'json' = o pedido leva o formato da ferramenta de resposta,
   * e a resposta final em JSON volta ao contrato como o tool_use dela.
   */
  falaFinal: 'ferramenta' | 'json';
};

const SONNET_5: FormatoAnthropic = { semRaciocinio: 'disabled', toolForcada: true, confereHistorico: false, falaFinal: 'ferramenta' };

/** Um modelo por linha. Fora da lista vale o formato do Sonnet 5 (o corpo segue como veio). */
export const FORMATOS: Record<string, FormatoAnthropic> = {
  'claude-sonnet-5': SONNET_5,
  'claude-haiku-5-5': { semRaciocinio: 'disabled', toolForcada: true, confereHistorico: true, falaFinal: 'ferramenta' },
  'claude-sonnet-5-5': { semRaciocinio: 'adaptativo_baixo', toolForcada: false, confereHistorico: true, falaFinal: 'json' },
};

export const formatoDoModelo = (modelo: string): FormatoAnthropic => FORMATOS[modelo] ?? SONNET_5;

/** Cabeçalho que libera `thinking.block_binding`. */
export const BETA_CONTROLE_DO_RACIOCINIO = 'thinking-binding-controls-2026-08-01';

export type PedidoAnthropic = {
  corpo: Record<string, unknown>;
  cabecalhos: Record<string, string>;
  /** Ferramenta que o pedido forçava e que foi pedida como JSON: a resposta volta a ser `tool_use` dela. */
  toolComoJson: string | null;
};

const ehRaciocinio = (bloco: any) => bloco?.type === 'thinking' || bloco?.type === 'redacted_thinking';

/** O histórico sem blocos de raciocínio (tirar todos mantém o pedido válido; tirar do meio, não). */
function semBlocosDeRaciocinio(messages: unknown): unknown {
  if (!Array.isArray(messages)) return messages;
  return messages
    .map((m: any) => m?.role === 'assistant' && Array.isArray(m.content) && m.content.some(ehRaciocinio)
      ? { ...m, content: m.content.filter((b: any) => !ehRaciocinio(b)) } : m)
    .filter((m: any) => !(Array.isArray(m?.content) && m.content.length === 0));
}

const comBeta = (cabecalhos: Record<string, string>, beta: string): Record<string, string> => {
  const atuais = String(cabecalhos['anthropic-beta'] ?? '').split(',').map((b) => b.trim()).filter(Boolean);
  return atuais.includes(beta) ? cabecalhos : { ...cabecalhos, 'anthropic-beta': [...atuais, beta].join(',') };
};

/** O corpo do contrato interno no formato que o modelo aceita. Formato do Sonnet 5 = o mesmo objeto, intocado. */
export function paraPedidoAnthropic(body: Record<string, any>, modelo: string, cabecalhos: Record<string, string> = {}): PedidoAnthropic {
  const formato = formatoDoModelo(modelo);
  if (formato === SONNET_5) return { corpo: body, cabecalhos, toolComoJson: null };

  const corpo: Record<string, any> = { ...body };
  let saida = cabecalhos;
  let toolComoJson: string | null = null;
  const semRaciocinio = body.thinking?.type === 'disabled';

  if (semRaciocinio && formato.semRaciocinio === 'adaptativo_baixo') {
    // O mínimo de raciocínio do modelo, com lugar próprio para ele. O esforço pode mudar de um pedido para o outro
    // no adaptativo; os blocos antigos seguem no histórico e a API descarta os que não conferem.
    corpo.thinking = { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } };
    corpo.output_config = { ...(body.output_config ?? {}), effort: 'low' };
    saida = comBeta(saida, BETA_CONTROLE_DO_RACIOCINIO);
  } else if (semRaciocinio) {
    // Sem raciocínio não há `block_binding`: os blocos antigos saem do pedido.
    if (formato.confereHistorico) corpo.messages = semBlocosDeRaciocinio(body.messages);
  } else if (formato.confereHistorico) {
    corpo.thinking = { type: 'adaptive', ...(body.thinking ?? {}), block_binding: { prefix_mismatch_behavior: 'drop_block' } };
    saida = comBeta(saida, BETA_CONTROLE_DO_RACIOCINIO);
  }

  const escolha = body.tool_choice;
  if (!formato.toolForcada && (escolha?.type === 'tool' || escolha?.type === 'any')) {
    const tool = escolha.type === 'tool' ? (body.tools ?? []).find((t: any) => t?.name === escolha.name) : null;
    if (tool?.input_schema) {
      corpo.tool_choice = { type: 'none' };
      corpo.output_config = { ...(corpo.output_config ?? {}), format: { type: 'json_schema', schema: tool.input_schema } };
      toolComoJson = tool.name;
    } else {
      // Sem um formato para pedir, o que a documentação deixa é `auto`: quem chama confere se a ferramenta veio.
      corpo.tool_choice = { type: 'auto', ...(escolha.disable_parallel_tool_use === true ? { disable_parallel_tool_use: true } : {}) };
    }
  }

  // Pedido livre (sem ferramenta forçada) que oferece a ferramenta de resposta = pedido que termina em fala ao lead.
  const livre = !escolha || escolha.type === 'auto';
  if (formato.falaFinal === 'json' && livre && !corpo.output_config?.format) {
    const resposta = (body.tools ?? []).find((t: any) => t?.name === NOME_TOOL_RESPOSTA);
    if (resposta?.input_schema) {
      corpo.output_config = { ...(corpo.output_config ?? {}), format: { type: 'json_schema', schema: resposta.input_schema } };
      toolComoJson = resposta.name;
    }
  }
  return { corpo, cabecalhos: saida, toolComoJson };
}

/**
 * A resposta de volta ao contrato interno: o JSON pedido no lugar da ferramenta forçada vira o `tool_use` dela.
 * Recusa, corte por limite ou texto que não é JSON seguem como vieram: quem chama já trata resposta fora do contrato.
 */
export function paraRespostaDoContrato(resposta: any, toolComoJson: string | null): any {
  if (!toolComoJson || !Array.isArray(resposta?.content)) return resposta;
  if (resposta.stop_reason === 'refusal' || resposta.stop_reason === 'max_tokens') return resposta;
  const texto = resposta.content.filter((b: any) => b?.type === 'text').map((b: any) => b.text ?? '').join('').trim();
  let entrada: unknown;
  try { entrada = JSON.parse(texto); } catch { return resposta; }
  if (entrada === null || typeof entrada !== 'object' || Array.isArray(entrada)) return resposta;
  return {
    ...resposta,
    stop_reason: 'tool_use',
    content: [
      ...resposta.content.filter((b: any) => b?.type !== 'text'),
      { type: 'tool_use', id: `toolu_json_${String(resposta.id ?? '').replace(/^msg_/, '') || 'sem_id'}`, name: toolComoJson, input: entrada },
    ],
  };
}
