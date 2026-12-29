// Tradutor Anthropic Messages ⇄ OpenAI Responses. O agente inteiro (router, loop
// principal, correção do canal) continua montando o pedido no formato da Anthropic; aqui
// ele é convertido na ida e a resposta é convertida na volta, para que NADA acima de
// `chamarAnthropic` precise saber qual provedor respondeu. Quem decide o provedor é quem
// chama (harness: campo "provedor"; produção: canário por telefone em crm_agente_sdr_config).
//
// Decisões que não são óbvias:
// - Responses API, não Chat Completions: a doc da OpenAI trata a segunda como
//   compatibilidade e o GPT-6 já exige a primeira para tool calling.
// - `function_call` vai SEM `id`: é o `id` que amarra o item ao raciocínio que o gerou
//   (e o João relê o histórico do banco a cada volta, sem raciocínio). Só `call_id`.
//   EXCEÇÃO — `raciocinio` ligado (24/09/2026, canário com chave desligada): a doc da OpenAI
//   manda devolver os itens `reasoning` junto com o resultado das tools ("must also be
//   passed back with tool call outputs"). O item cifrado fica na memória da rodada e
//   hidrata uma cópia do pedido com `raciocinio_openai`; o function_call leva o `id`
//   dele — os dois juntos ou nenhum. O histórico persistido continua sem esses campos.
// - `strict` vem da PRÓPRIA tool e é sempre explícito (a referência não documenta o padrão):
//   as ferramentas de `tools-luna.ts` (antes, lista_tools_openai) nascem com false (têm campo opcional, e o modo estrito
//   exige todos em required); `responder_ao_cliente` é true e cumpre as exigências — é o que
//   garante que a fala ao lead chega como {mensagem: string}.
// - `store: false`: a conversa do lead não fica guardada no provedor.
// - `cache_control` é descartado: o cache deles é automático (TTL 30 min).

// deno-lint-ignore-file no-explicit-any

export type ItemReasoning = {
  type: 'reasoning';
  id: string;
  summary: unknown[];
  encrypted_content: string;
};

/** Cada provedor recebe seu Map por rodada; nunca compartilhar entre leads/turnos. */
export type MemoriaRaciocinio = Map<string, {
  openaiId: string;
  item?: ItemReasoning;
  /** Identifica o grupo mesmo se o canal descartou sua primeira tool. Só existe na memória. */
  ancoraCallId?: string;
}>;

export type ConfigOpenai = {
  modelo: string;
  esforco: string;
  raciocinio?: boolean;
  memoriaRaciocinio?: MemoriaRaciocinio;
  /**
   * Parte fixa das instruções numa mensagem `developer` no começo do input, com ponto de cache
   * explícito, no lugar de `instructions` (30/11/2026, chave cache_followup_developer). Doc oficial
   * (developers.openai.com/api/docs/guides/prompt-caching): `instructions` de topo ficam fora do
   * cache nos modelos novos; o follow-up (gpt-6-luna) gravava ~6.500 tokens por chamada e lia 0.
   * Fixo = blocos do system até o último com cache_control; o resto (relógio) vai depois.
   */
  cacheDeveloper?: boolean;
  /**
   * Cache da conversa inteira (30/12/2026, chave cache_conversa): além do `cacheDeveloper`, ponto de cache no fim do
   * que é igual entre uma chamada e outra (as últimas falas, antes do relógio e da ficha). Sem isso o histórico era
   * regravado em toda chamada: 88% do custo da IA. `mode: explicit` = o que vem depois do último ponto não paga gravação.
   */
  cacheConversa?: boolean;
};

/** Bloco transitório do tradutor; na produção nunca atravessa para o histórico do lead. */
export const BLOCO_RACIOCINIO_OPENAI = 'raciocinio_openai';

function itemReasoning(item: any): ItemReasoning | undefined {
  if (item?.type !== 'reasoning' || typeof item.id !== 'string' || typeof item.encrypted_content !== 'string') return undefined;
  return {
    type: 'reasoning', id: item.id,
    summary: Array.isArray(item.summary) ? structuredClone(item.summary) : [],
    encrypted_content: item.encrypted_content,
  };
}

/** Registra só o necessário para reconstruir a cadeia, sem alterar a resposta original. */
export function registrarRaciocinio(memoria: MemoriaRaciocinio, respostaOpenai: any): void {
  const saida: any[] = Array.isArray(respostaOpenai?.output) ? respostaOpenai.output : [];
  let ancoraCallId: string | undefined;
  for (const [i, item] of saida.entries()) {
    if (item?.type !== 'function_call' || typeof item.call_id !== 'string' || typeof item.id !== 'string') {
      ancoraCallId = undefined;
      continue;
    }
    // Uma resposta pode ter tools paralelas: só a primeira recebe o raciocínio. O
    // tradutor mantém os ids das seguintes enquanto a cadeia contígua estiver válida.
    const raciocinio = itemReasoning(saida[i - 1]);
    if (raciocinio) ancoraCallId = item.call_id;
    memoria.set(item.call_id, {
      openaiId: item.id,
      ...(raciocinio ? { item: raciocinio } : {}),
      ...(ancoraCallId ? { ancoraCallId } : {}),
    });
  }
}

/** Enriquece somente a cópia enviada à OpenAI; `messages` segue limpo para gravarMensagem. */
export function hidratarRaciocinio(messages: readonly any[], memoria: MemoriaRaciocinio): any[] {
  return messages.map((mensagem) => {
    if (!Array.isArray(mensagem?.content)) return { ...mensagem };
    let ancoraAtiva: string | undefined;
    const content = mensagem.content.flatMap((bloco: any) => {
      const copia = bloco && typeof bloco === 'object' ? { ...bloco } : bloco;
      if (copia?.type === 'tool_use') delete copia.openai_id;
      const registro = mensagem.role === 'assistant' && bloco?.type === 'tool_use' ? memoria.get(bloco.id) : undefined;
      if (registro?.item && (!registro.ancoraCallId || registro.ancoraCallId === bloco.id)) {
        ancoraAtiva = bloco.id;
        return [
          { type: BLOCO_RACIOCINIO_OPENAI, item: structuredClone(registro.item), segue: registro.openaiId },
          { ...copia, openai_id: registro.openaiId },
        ];
      }
      // Se B1 foi descartada, B2 não pode herdar a cadeia de A que ficou logo antes
      // no histórico. A âncora explícita distingue grupos sem depender da ordem do Map.
      if (registro?.ancoraCallId && registro.ancoraCallId === ancoraAtiva) {
        return [{ ...copia, openai_id: registro.openaiId }];
      }
      ancoraAtiva = undefined;
      return [copia];
    });
    return { ...mensagem, content };
  });
}

// Anthropic (e o endpoint compatível da DeepSeek) recusa bloco e campo desconhecidos:
// se a volta cair na reserva no meio de uma cadeia da Luna, o raciocínio dela fica para trás.
export function semRaciocinioOpenai(body: Record<string, any>): Record<string, any> {
  if (!Array.isArray(body.messages)) return body;
  let mudou = false;
  const messages = body.messages.map((m: any) => {
    if (!Array.isArray(m?.content)) return m;
    const temOpenai = m.content.some((b: any) => b?.type === BLOCO_RACIOCINIO_OPENAI || (b?.type === 'tool_use' && 'openai_id' in b));
    if (!temOpenai) return m;
    mudou = true;
    const content = m.content
      .filter((b: any) => b?.type !== BLOCO_RACIOCINIO_OPENAI)
      .map((b: any) => {
        if (b?.type !== 'tool_use' || !('openai_id' in b)) return b;
        const { openai_id: _id, ...resto } = b;
        return resto;
      });
    return content.length ? { ...m, content } : null;
  }).filter(Boolean);
  return mudou ? { ...body, messages } : body;
}

const textoDe = (conteudo: unknown): string => {
  if (typeof conteudo === 'string') return conteudo;
  if (!Array.isArray(conteudo)) return conteudo == null ? '' : JSON.stringify(conteudo);
  return conteudo
    .map((b: any) => (b?.type === 'text' ? String(b.text ?? '') : typeof b === 'string' ? b : JSON.stringify(b)))
    .join('\n');
};

const PONTO_DE_CACHE = { prompt_cache_breakpoint: { mode: 'explicit' } };
/** Quantas mensagens do lead (ou resultados de ferramenta) levam ponto: a de agora grava, as de antes são lidas. */
const PONTOS_NA_CONVERSA = 4;

/**
 * Marca o último bloco igual das mensagens `user` mais recentes. Na última, é o que o agente.ts já marcou com
 * `cache_control` (antes do relógio e da ficha); nas anteriores, o último bloco, que é onde a chamada passada gravou.
 */
function comPontosNaConversa(messages: any[]): any[] {
  let faltam = PONTOS_NA_CONVERSA;
  const saida = [...messages];
  for (let i = saida.length - 1; i >= 0 && faltam > 0; i--) {
    const m = saida[i];
    if (m?.role !== 'user') continue;
    const blocos: any[] = (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : [...(m.content ?? [])])
      .filter((b) => b?.type !== 'text' || String(b.text ?? '') !== '');
    const marcado = blocos.findLastIndex((b) => b?.cache_control);
    const onde = marcado >= 0 ? marcado : blocos.length - 1;
    if (onde < 0) continue;
    saida[i] = { ...m, content: blocos.map((b, j) => {
      const { cache_control: _c, ...limpo } = b;
      return j === onde ? { ...limpo, ponto_de_cache: true } : limpo;
    }) };
    faltam--;
  }
  return saida;
}

/** Com `cacheConversa`, texto e resultado vão sempre como lista: a mesma fala tem de sair igual em toda chamada. */
function itensDaMensagem(m: any, raciocinio = false, emLista = false): any[] {
  const blocos: any[] = Array.isArray(m.content) ? m.content : [];
  // `phase` (GPT-5.4+): a doc da OpenAI avisa que, ao reenviar o histórico à mão, mensagem
  // do assistant SEM fase degrada a conversa — o modelo passa a tratar preâmbulo como
  // resposta final. O histórico do João não guarda esse campo, mas ele se deduz por
  // construção: fala que o lead RECEBEU é mensagem só de texto (final_answer); texto
  // que acompanha chamada de tool é preâmbulo (commentary). Nunca vai em mensagem do user.
  const fase = m.role !== 'assistant' ? {}
    : { phase: blocos.some((b) => b?.type === 'tool_use') ? 'commentary' : 'final_answer' };
  if (typeof m.content === 'string') return [{ role: m.role,
    content: emLista && m.role === 'user' ? [{ type: 'input_text', text: m.content }] : m.content, ...fase }];
  const itens: any[] = [];
  // Resultado de tool vem ANTES de qualquer texto do mesmo turno: na Anthropic o
  // contexto temporal é anexado depois do tool_result, e a ordem precisa ser mantida.
  const partes: any[] = [];
  // Mensagem do assistant vai com `content` em STRING: na referência de `responses.create`
  // as partes tipadas de uma mensagem de entrada são só input_* — `output_text` pertence ao
  // item de SAÍDA (que exige id/status do provedor, e o histórico do João não tem).
  const descarregar = () => {
    if (!partes.length) return;
    const lote = partes.splice(0);
    itens.push({ role: m.role, content: m.role === 'assistant' ? lote.map((p) => p.text).join('\n') : lote, ...fase });
  };
  // O raciocínio só volta colado ao function_call que ele gerou (`segue` = id desse item):
  // raciocínio sem o item seguinte, ou function_call com id sem o raciocínio, dão 400.
  // `cadeia` = o item anterior foi um raciocínio emitido ou um function_call dele
  // (chamadas paralelas da mesma resposta vêm em sequência, depois de um raciocínio só).
  let cadeia = false;
  for (const [i, b] of blocos.entries()) {
    if (b?.type === BLOCO_RACIOCINIO_OPENAI) {
      const seguinte = blocos[i + 1];
      cadeia = raciocinio && m.role === 'assistant' && Boolean(b.item) && seguinte?.type === 'tool_use'
        && typeof seguinte.openai_id === 'string' && seguinte.openai_id === b.segue;
      if (cadeia) {
        descarregar();
        itens.push(b.item);
      }
      continue;
    }
    if (b?.type === 'tool_use') {
      descarregar();
      cadeia &&= typeof b.openai_id === 'string';
      itens.push({ type: 'function_call', ...(cadeia ? { id: b.openai_id } : {}), call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) });
      continue;
    }
    cadeia = false;
    if (b?.type === 'text') {
      if (String(b.text ?? '') === '') continue;
      partes.push({ type: 'input_text', text: String(b.text), ...(b.ponto_de_cache ? PONTO_DE_CACHE : {}) });
    } else if (b?.type === 'image' && m.role === 'user') {
      const url = b.source?.type === 'base64' ? `data:${b.source.media_type};base64,${b.source.data}` : b.source?.url;
      if (url) partes.push({ type: 'input_image', image_url: url });
    } else if (b?.type === 'tool_result') {
      descarregar();
      itens.push({ type: 'function_call_output', call_id: b.tool_use_id,
        output: emLista ? [{ type: 'input_text', text: textoDe(b.content), ...(b.ponto_de_cache ? PONTO_DE_CACHE : {}) }] : textoDe(b.content) });
    }
    // thinking / redacted_thinking: raciocínio de outro provedor não atravessa.
  }
  descarregar();
  return itens;
}

/** System em blocos → mensagens developer: fixo (com ponto de cache) + variável. null = sem divisão possível. */
export function instrucoesNoInput(system: unknown): unknown[] | null {
  if (!Array.isArray(system)) return null;
  const ultimoFixo = system.map((b: any) => Boolean(b?.cache_control)).lastIndexOf(true);
  if (ultimoFixo < 0) return null;
  const juntar = (blocos: any[]) => blocos.map((b) => String(b?.text ?? '')).join('\n');
  const fixo = juntar(system.slice(0, ultimoFixo + 1));
  const variavel = juntar(system.slice(ultimoFixo + 1));
  if (!fixo) return null;
  return [
    { role: 'developer', content: [{ type: 'input_text', text: fixo, prompt_cache_breakpoint: { mode: 'explicit' } }] },
    ...(variavel ? [{ role: 'developer', content: [{ type: 'input_text', text: variavel }] }] : []),
  ];
}

export function paraPedidoOpenai(body: Record<string, any>, cfg: ConfigOpenai): Record<string, unknown> {
  const esforco = body.thinking?.type === 'disabled' ? 'none' : cfg.esforco;
  const conversa = cfg.cacheConversa === true;
  const mensagens: any[] = conversa ? comPontosNaConversa(body.messages ?? []) : body.messages ?? [];
  const pedido: Record<string, unknown> = {
    model: cfg.modelo,
    store: false,
    input: mensagens.flatMap((m: any) => itensDaMensagem(m, cfg.raciocinio === true, conversa)),
    ...(conversa ? { prompt_cache_options: { mode: 'explicit' } } : {}),
    // Max também consome tokens internos. O teto antigo de 8K podia encerrar o
    // raciocínio antes da fala; a reserva de 32K vale só para Terra max (12/11/2026).
    max_output_tokens: cfg.modelo === 'gpt-6.1-terra' && esforco === 'max'
      ? Math.max(Number(body.max_tokens) || 0, 32768) : body.max_tokens,
    // thinking desligado na origem (router, correção) = sem raciocínio aqui também.
    reasoning: { effort: esforco },
  };
  // Com store:false o item já vem cifrado; o include é o pedido explícito, aceito pela API.
  if (cfg.raciocinio === true) pedido.include = ['reasoning.encrypted_content'];
  const fixoNoInput = cfg.cacheDeveloper === true || conversa ? instrucoesNoInput(body.system) : null;
  if (fixoNoInput) {
    pedido.input = [...fixoNoInput, ...(pedido.input as unknown[])];
  } else {
    const instrucoes = textoDe(body.system);
    if (instrucoes) pedido.instructions = instrucoes;
  }
  if (Array.isArray(body.tools) && body.tools.length) {
    pedido.tools = body.tools.map((t: any) => ({
      type: 'function', name: t.name, description: t.description ?? '',
      parameters: t.input_schema ?? { type: 'object', properties: {} }, strict: t.strict === true,
    }));
  }
  const escolha = body.tool_choice;
  if (escolha?.type === 'tool') pedido.tool_choice = { type: 'function', name: escolha.name };
  else if (escolha?.type === 'any') pedido.tool_choice = 'required';
  else if (escolha?.type === 'none') pedido.tool_choice = 'none';
  if (escolha?.disable_parallel_tool_use === true) pedido.parallel_tool_calls = false;
  return pedido;
}

export function paraRespostaAnthropic(resp: any, cfg?: Pick<ConfigOpenai, 'raciocinio' | 'memoriaRaciocinio'>): Record<string, unknown> {
  const content: any[] = [];
  // Sem memória, preserva o protocolo legado do simulador. Com memória, o resto
  // do agente nunca vê o conteúdo cifrado nem o id nativo da Responses.
  const blocosNoHistorico = cfg?.raciocinio === true && !cfg.memoriaRaciocinio;
  let recusou = false;
  const saida: any[] = Array.isArray(resp?.output) ? resp.output : [];
  for (const [i, item] of saida.entries()) {
    if (item?.type === 'reasoning') {
      if (blocosNoHistorico && typeof item.encrypted_content === 'string' && typeof item.id === 'string') {
        content.push({
          type: BLOCO_RACIOCINIO_OPENAI,
          item: { type: 'reasoning', id: item.id, summary: Array.isArray(item.summary) ? item.summary : [], encrypted_content: item.encrypted_content },
          segue: typeof saida[i + 1]?.id === 'string' ? saida[i + 1].id : null,
        });
      }
    } else if (item?.type === 'message') {
      for (const parte of item.content ?? []) {
        if (parte?.type === 'output_text' && parte.text) content.push({ type: 'text', text: parte.text });
        if (parte?.type === 'refusal') recusou = true;
      }
    } else if (item?.type === 'function_call') {
      // Argumento que não é JSON segue CRU: a validação do canal já trata "JSON em
      // string" como resposta a corrigir — engolir o erro aqui esconderia a falha.
      let input: unknown = item.arguments;
      try { input = JSON.parse(item.arguments); } catch { /* segue cru */ }
      content.push({
        type: 'tool_use', id: item.call_id, name: item.name, input,
        ...(blocosNoHistorico && typeof item.id === 'string' ? { openai_id: item.id } : {}),
      });
    }
  }
  const motivoIncompleto = resp?.incomplete_details?.reason;
  const stop_reason = recusou || motivoIncompleto === 'content_filter' ? 'refusal'
    : resp?.status === 'incomplete' ? 'max_tokens'
    : content.some((b) => b.type === 'tool_use') ? 'tool_use'
    : 'end_turn';

  // Na OpenAI `input_tokens` é o TOTAL (cache incluído); na Anthropic é só o que não
  // veio do cache. O painel de custo soma os três campos, então separa-se aqui.
  const u = resp?.usage ?? {};
  const lido = Number(u.input_tokens_details?.cached_tokens ?? 0);
  const escrito = Number(u.input_tokens_details?.cache_write_tokens ?? 0);
  return {
    id: resp?.id, model: resp?.model, role: 'assistant', type: 'message', content, stop_reason,
    usage: {
      input_tokens: Math.max(0, Number(u.input_tokens ?? 0) - lido - escrito),
      cache_read_input_tokens: lido,
      cache_creation_input_tokens: escrito,
      output_tokens: Number(u.output_tokens ?? 0),
      output_tokens_details: { thinking_tokens: Number(u.output_tokens_details?.reasoning_tokens ?? 0) },
    },
  };
}
