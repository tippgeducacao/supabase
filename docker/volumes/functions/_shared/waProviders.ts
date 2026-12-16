// _shared/waProviders.ts
// ----------------------------------------------------------------------------
// Camada provider-AGNÓSTICA de WhatsApp. O resto do sistema (edge functions,
// banco, front) NÃO conhece "Uazapi": conhece a interface WaProvider. Trocar de
// API ("WhatsApp-Web-like") = escrever outro objeto que implementa WaProvider e
// registrá-lo em PROVIDERS. Zero mudança de schema, zero mudança de UI.
//
// Hoje só existe o adapter 'uazapi' (uazapiGO V2). Endpoints derivados da doc:
//   POST  /instance/create      header admintoken   body {name}            -> {token, instance:{...}}
//   POST  /instance/connect     header token        body {}                -> {instance:{qrcode,paircode,status}}
//   GET   /instance/status      header token                               -> {instance:{status,...}}
//   POST  /instance/disconnect  header token
//   DELETE /instance            header token
//   POST  /webhook              header token        body {url,events,...}  (modo simples)
//   POST  /send/text            header token        body {number,text}   (number = dígitos ou "…@g.us")
//   GET   /group/list           header token                               -> {groups:[{JID,Name,...}]}
//   POST  /send/media           header token        body {number,type,file,text?,docName?}
//
// ⚠️ O SHAPE do webhook de mensagem da Uazapi é confirmado via LOG-FIRST
// (wa_webhook_log). parseInboundMessage é tolerante a vários nomes de campo e
// pode ser refinado sobre dados reais sem tocar no resto.
// ----------------------------------------------------------------------------

export type WaStatus = "conectado" | "conectando" | "desconectado";

export interface WaInstanceInfo {
  instanceId: string | null;
  token: string | null;
  status: WaStatus;
  qrcode?: string | null;
  paircode?: string | null;
  numero?: string | null;
}

/**
 * CLIQUE-PARA-WHATSAPP: o anúncio que abriu esta conversa.
 *
 * ⚠️ É a ÚNICA marca de origem que uma campanha de WhatsApp deixa. Não há UTM,
 * não há landing page, não há formulário: a pessoa clica no anúncio e cai na
 * conversa. Se este bloco não for guardado, a campanha inteira fica invisível —
 * foi o que aconteceu até 28/08/2026: 4 campanhas ativas desde 24/07, R$ 3.347,00
 * gastos, 1.650 cliques, 993 pessoas atendidas e ZERO leads com campanha.
 *
 * `sourceId` é o **ID do anúncio** e casa direto com `meta_ads.id` → campanha →
 * formato → verba.
 *
 * ⚠️ Só vem na PRIMEIRA mensagem da conversa. Perdeu, perdeu: a Meta não
 * reenvia, e não há como recuperar depois.
 */
export interface WaAdReferral {
  /** ID do anúncio (Meta). Casa com meta_ads.id. */
  sourceId: string | null;
  /** 'ad' | 'post' — post orgânico compartilhado NÃO é anúncio. */
  sourceType: string | null;
  sourceUrl: string | null;
  /** Click-to-WhatsApp click id, para conciliação com a Meta. */
  ctwaClid: string | null;
  headline: string | null;
  body: string | null;
}

export interface WaInboundMessage {
  externalId: string | null;
  fromDigits: string; // remetente só com dígitos (sem @s.whatsapp.net)
  fromMe: boolean;
  isGroup: boolean;
  tipo: string; // text|image|audio|video|document|sticker|reaction|location|unknown
  conteudo: string; // texto OU placeholder ([imagem], [áudio]...)
  caption: string;
  mediaUrl?: string | null; // URL da mídia para baixar (se o provider mandar)
  mediaBase64?: string | null; // OU base64 inline (se o provider mandar)
  mediaMime?: string | null;
  mediaFilename?: string | null;
  /** Tamanho do arquivo informado pelo WhatsApp (`content.fileLength`), quando vier. */
  mediaBytes?: number | null;
  senderName?: string | null;
  /** Anúncio que abriu a conversa (clique-para-WhatsApp). Só na 1ª mensagem. */
  referral?: WaAdReferral | null;
  timestamp: number; // epoch seconds
  /** Mensagem encaminhada de outra conversa (`contextInfo.isForwarded`). */
  encaminhada?: boolean;
  /** Texto da mensagem que esta responde (`contextInfo.quotedMessage`), quando houver. */
  citada?: string | null;
}

export interface WaConnectionEvent {
  status: WaStatus;
  numero?: string | null;
  motivo?: string | null;
}

export interface WaParsedWebhook {
  evento: string; // messages | connection | messages_update | desconhecido
  messages: WaInboundMessage[];
  connection: WaConnectionEvent | null;
}

export interface WaSendResult {
  externalId: string | null;
  ok: boolean;
  raw: unknown;
}

export interface WaProvider {
  readonly name: string;
  /** Cria a instância (precisa do admin token do servidor). */
  createInstance(serverUrl: string, adminToken: string, nome: string): Promise<WaInstanceInfo>;
  /** Configura o webhook da instância (modo simples: 1 webhook por instância). */
  setWebhook(serverUrl: string, token: string, url: string, events: string[]): Promise<void>;
  /** Gera o QR / inicia a conexão. */
  connect(serverUrl: string, token: string): Promise<WaInstanceInfo>;
  /** Lê o status atual da instância. */
  status(serverUrl: string, token: string): Promise<WaInstanceInfo>;
  /** Desconecta (logout) sem deletar a instância. */
  disconnect(serverUrl: string, token: string): Promise<void>;
  /** Deleta a instância no servidor. */
  deleteInstance(serverUrl: string, token: string): Promise<void>;
  /** Envia texto. `numberDigits` = só dígitos com DDI (ex.: 5546...) ou o id de um grupo ("…@g.us"). */
  sendText(serverUrl: string, token: string, numberDigits: string, text: string): Promise<WaSendResult>;
  /** Grupos de que a linha participa (o `jid` é o destino do sendText para o grupo). */
  listGroups(serverUrl: string, token: string): Promise<{ jid: string; nome: string }[]>;
  /** Telefones (só dígitos, com DDI) dos participantes de um grupo de que a linha faz parte. */
  listGroupParticipantPhones(serverUrl: string, token: string, groupJid: string): Promise<string[]>;
  /**
   * Envia mídia por URL pública. `timeoutMs` (padrão 20 s): a Uazapi só responde depois de baixar, cifrar e
   * subir o arquivo ao WhatsApp — PDF de 25 MB levou 63 s (15/12/2026, ver crm-whatsapp-send/midiaComJanela.ts).
   */
  sendMedia(
    serverUrl: string,
    token: string,
    numberDigits: string,
    opts: { tipo: string; url: string; caption?: string; filename?: string; mime?: string; timeoutMs?: number },
  ): Promise<WaSendResult>;
  /** Edita o texto de uma mensagem já enviada (prazo do WhatsApp ~15 min). */
  editMessage(serverUrl: string, token: string, externalId: string, text: string): Promise<WaSendResult>;
  /** Apaga uma mensagem PARA TODOS. */
  deleteMessage(serverUrl: string, token: string, externalId: string): Promise<{ ok: boolean; raw: unknown }>;
  /** Reage a uma mensagem (emoji). emoji vazio remove a reação. */
  sendReaction(
    serverUrl: string,
    token: string,
    numberDigits: string,
    targetExternalId: string,
    emoji: string,
  ): Promise<WaSendResult>;
  /** Conversas da linha (inclusive grupos), da mais recente à mais antiga — JSON cru do provedor. */
  listChats(
    serverUrl: string,
    token: string,
    opts: { limit: number; offset: number; busca?: string; somenteNaoLidas?: boolean; somenteGrupos?: boolean; arquivadas?: boolean },
  ): Promise<any>;
  /** Mensagens de UMA conversa, da mais nova à mais antiga — JSON cru do provedor. */
  findMessages(serverUrl: string, token: string, chatId: string, opts: { limit: number; offset: number }): Promise<any>;
  /** Baixa/decripta a mídia de uma mensagem; devolve URL pública (válida ~2 dias) e/ou base64. */
  downloadMedia(
    serverUrl: string,
    token: string,
    externalId: string,
    opts?: { audioMp3?: boolean; timeoutMs?: number },
  ): Promise<{ url: string | null; mime: string | null; base64: string | null }>;
  /** Normaliza um payload de webhook. Sempre tolerante: nunca lança. */
  parseWebhook(payload: any): WaParsedWebhook;
  /** Host(s) de onde é seguro baixar mídia inbound (anti-SSRF). */
  isAllowedMediaHost(url: string, serverUrl: string): boolean;
}

// ── helpers ─────────────────────────────────────────────────────────────────
function trimSlash(u: string): string {
  return (u ?? "").replace(/\/+$/, "");
}

function onlyDigits(raw: unknown): string {
  return String(raw ?? "").replace(/\D/g, "");
}

/** "5546...@s.whatsapp.net" / "...@g.us" -> só os dígitos. */
function jidToDigits(jid: unknown): string {
  const s = String(jid ?? "");
  const at = s.indexOf("@");
  return onlyDigits(at >= 0 ? s.slice(0, at) : s);
}

/**
 * Telefone BR comparável: DDD + 8 últimos dígitos. O mesmo número com ou sem DDI 55 e com ou sem
 * o 9º dígito vira a mesma chave (DDD 46 não leva o 9 no id do WhatsApp). null = não é telefone BR.
 * Mesma régua do `canon` do assistente interno.
 */
export function canonTelBr(raw: unknown): string | null {
  let d = onlyDigits(String(raw ?? "")).replace(/^0+/, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length < 10 || d.length > 11) return null;
  const ddd = d.slice(0, 2);
  if (Number(ddd) < 11) return null;
  return ddd + d.slice(-8);
}

function isGroupJid(jid: unknown): boolean {
  return String(jid ?? "").includes("@g.us") || String(jid ?? "").includes("-");
}

/**
 * Extrai o anúncio de origem de um payload de mensagem, nos dois dialetos.
 *
 * ⚠️ TOLERANTE DE PROPÓSITO. A API oficial manda `referral` já pronto; a Uazapi
 * (Baileys) manda `contextInfo.externalAdReply`, e o nome do campo varia entre
 * versões (`sourceId`/`source_id`, `ctwaClid`/`ctwa_clid`). Uma lista de
 * caminhos custa nada e é o que impede a régua de morrer calada num upgrade do
 * provedor — que é exatamente como esta informação se perderia de novo.
 *
 * ⚠️ Devolve `null` quando não há NADA de anúncio. Não inventa: conversa que
 * começou espontaneamente não tem campanha, e é correto que não tenha.
 */
export function extrairReferral(m: any): WaAdReferral | null {
  if (!m || typeof m !== "object") return null;

  // ⚠️ Normaliza ANTES de decidir. Com o trim depois da guarda, um
  // `source_id: "   "` (que é truthy) passava e produzia um referral com id e
  // clid nulos — "isto é um anúncio" sem dizer qual. Coberto por teste.
  const limpo = (v: unknown): string | null => {
    const s = v == null ? '' : String(v).trim();
    return s || null;
  };

  const sourceId = limpo(pick<string>(m, [
    "referral.source_id", "referral.sourceId",
    "contextInfo.externalAdReply.sourceId", "contextInfo.externalAdReply.source_id",
    "message.contextInfo.externalAdReply.sourceId",
    "externalAdReply.sourceId", "externalAdReply.source_id",
    "adReply.sourceId",
  ]));

  const ctwaClid = limpo(pick<string>(m, [
    "referral.ctwa_clid", "referral.ctwaClid",
    "contextInfo.externalAdReply.ctwaClid", "contextInfo.externalAdReply.ctwa_clid",
    "message.contextInfo.externalAdReply.ctwaClid",
    "externalAdReply.ctwaClid", "externalAdReply.ctwa_clid",
  ]));

  const sourceUrl = pick<string>(m, [
    "referral.source_url", "referral.sourceUrl",
    "contextInfo.externalAdReply.sourceUrl", "contextInfo.externalAdReply.source_url",
    "message.contextInfo.externalAdReply.sourceUrl",
    "externalAdReply.sourceUrl",
  ]) ?? null;

  // Sem ad id e sem clid não há o que atribuir — título e corpo sozinhos são
  // só o card da prévia, que qualquer link compartilhado também tem.
  if (!sourceId && !ctwaClid) return null;

  return {
    sourceId,
    sourceType: (pick<string>(m, [
      "referral.source_type", "referral.sourceType",
      "contextInfo.externalAdReply.sourceType",
      "externalAdReply.sourceType",
    ]) ?? (sourceId || ctwaClid ? "ad" : null)) as string | null,
    sourceUrl: sourceUrl ? String(sourceUrl).slice(0, 2048) : null,
    ctwaClid,
    headline: (pick<string>(m, [
      "referral.headline",
      "contextInfo.externalAdReply.title", "externalAdReply.title",
    ]) ?? null) as string | null,
    body: (pick<string>(m, [
      "referral.body",
      "contextInfo.externalAdReply.body", "externalAdReply.body",
    ]) ?? null) as string | null,
  };
}

function pick<T = any>(obj: any, paths: string[]): T | undefined {
  for (const p of paths) {
    const parts = p.split(".");
    let cur = obj;
    let ok = true;
    for (const k of parts) {
      if (cur == null || typeof cur !== "object" || !(k in cur)) { ok = false; break; }
      cur = cur[k];
    }
    if (ok && cur !== undefined && cur !== null) return cur as T;
  }
  return undefined;
}

function mapUazapiStatus(raw: unknown): WaStatus {
  const s = String(raw ?? "").toLowerCase();
  if (s === "connected" || s === "open" || s === "conectado") return "conectado";
  if (s === "connecting" || s === "conectando" || s === "qr" || s === "pairing") return "conectando";
  return "desconectado";
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function uazFetch(
  serverUrl: string,
  path: string,
  method: string,
  headers: Record<string, string>,
  body?: unknown,
  opts?: { timeoutMs?: number; retries?: number; retryOnAbort?: boolean },
): Promise<{ ok: boolean; status: number; json: any }> {
  const timeoutMs = opts?.timeoutMs ?? 20000;
  const retries = Math.max(0, opts?.retries ?? 0);
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(`${trimSlash(serverUrl)}${path}`, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json", ...headers },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: ctrl.signal,
      });
      // Resposta HTTP recebida (mesmo 4xx/5xx) → retorna. NÃO faz retry aqui: o servidor
      // recebeu a requisição, então reenviar poderia DUPLICAR a mensagem.
      const json = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, json };
    } catch (e) {
      // Cai aqui SEM resposta HTTP. Erro de REDE (conexão recusada, DNS): a requisição nem chegou ao
      // servidor, o retry é seguro. TIMEOUT (AbortError): o servidor PODE ter aceitado — sob carga o
      // uazapi enfileira e só responde depois do limite, e repetir manda a mensagem DUAS vezes (77
      // cobranças saíram em dobro em 29/10/2026). Quem ENVIA mensagem passa retryOnAbort: false.
      // Backoff curto e crescente.
      lastErr = e;
      const abortou = (e as { name?: string } | null)?.name === "AbortError";
      if (attempt < retries && !(abortou && opts?.retryOnAbort === false)) { await sleep(700 * (attempt + 1)); continue; }
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr; // inalcançável, satisfaz o tipo
}

// ── Adapter Uazapi (uazapiGO V2) ──────────────────────────────────────────────
const uazapi: WaProvider = {
  name: "uazapi",

  async createInstance(serverUrl, adminToken, nome) {
    const r = await uazFetch(serverUrl, "/instance/create", "POST", { admintoken: adminToken }, { name: nome });
    if (!r.ok) throw new Error(`uazapi create falhou (${r.status}): ${JSON.stringify(r.json).slice(0, 300)}`);
    const inst = r.json?.instance ?? r.json ?? {};
    return {
      instanceId: pick<string>(r.json, ["instance.id", "id"]) ?? null,
      // a doc devolve token no topo E em instance.token; preferimos o de instance (da instância criada)
      token: pick<string>(r.json, ["instance.token", "token"]) ?? null,
      status: mapUazapiStatus(inst?.status),
      qrcode: inst?.qrcode ?? null,
      paircode: inst?.paircode ?? null,
      numero: pick<string>(inst, ["owner"]) ? onlyDigits(inst.owner) : null,
    };
  },

  async setWebhook(serverUrl, token, url, events) {
    const r = await uazFetch(serverUrl, "/webhook", "POST", { token }, {
      enabled: true,
      url,
      events,
      // wasSentByApi: não receber de volta as próprias mensagens enviadas pela API (loop).
      // isGroupYes: linhas pessoais de SDR atendem 1:1 — grupos só poluiriam o inbox.
      excludeMessages: ["wasSentByApi", "isGroupYes"],
    });
    if (!r.ok) throw new Error(`uazapi webhook falhou (${r.status}): ${JSON.stringify(r.json).slice(0, 300)}`);
  },

  async connect(serverUrl, token) {
    const r = await uazFetch(serverUrl, "/instance/connect", "POST", { token }, {});
    if (!r.ok) throw new Error(`uazapi connect falhou (${r.status}): ${JSON.stringify(r.json).slice(0, 300)}`);
    const inst = r.json?.instance ?? r.json ?? {};
    return {
      instanceId: pick<string>(r.json, ["instance.id", "id"]) ?? null,
      token: pick<string>(r.json, ["instance.token", "token"]) ?? token,
      status: mapUazapiStatus(inst?.status),
      qrcode: inst?.qrcode ?? r.json?.qrcode ?? null,
      paircode: inst?.paircode ?? r.json?.paircode ?? null,
      numero: inst?.owner ? onlyDigits(inst.owner) : null,
    };
  },

  async status(serverUrl, token) {
    const r = await uazFetch(serverUrl, "/instance/status", "GET", { token });
    const inst = r.json?.instance ?? r.json ?? {};
    return {
      instanceId: pick<string>(r.json, ["instance.id", "id"]) ?? null,
      token,
      status: mapUazapiStatus(inst?.status),
      qrcode: inst?.qrcode ?? null,
      paircode: inst?.paircode ?? null,
      numero: inst?.owner ? onlyDigits(inst.owner) : null,
    };
  },

  async disconnect(serverUrl, token) {
    await uazFetch(serverUrl, "/instance/disconnect", "POST", { token }, {});
  },

  async deleteInstance(serverUrl, token) {
    await uazFetch(serverUrl, "/instance", "DELETE", { token });
  },

  async sendText(serverUrl, token, numberDigits, text) {
    const r = await uazFetch(serverUrl, "/send/text", "POST", { token }, { number: numberDigits, text }, { timeoutMs: 12000, retries: 1, retryOnAbort: false });
    return {
      externalId: pick<string>(r.json, ["messageid", "id", "key.id", "message.key.id", "message.id"]) ?? null,
      ok: r.ok,
      raw: r.json,
    };
  },

  async listGroups(serverUrl, token) {
    const r = await uazFetch(serverUrl, "/group/list?noparticipants=true", "GET", { token });
    if (!r.ok) throw new Error(`group/list HTTP ${r.status}`);
    const lista: any[] = Array.isArray(r.json) ? r.json : (r.json?.groups ?? []);
    return lista
      .map((g) => ({
        jid: String(pick<string>(g, ["JID", "jid", "id"]) ?? ""),
        nome: String(pick<string>(g, ["Name", "name", "subject", "Subject"]) ?? ""),
      }))
      .filter((g) => g.jid.endsWith("@g.us"));
  },

  async listGroupParticipantPhones(serverUrl, token, groupJid) {
    const r = await uazFetch(serverUrl, "/group/info", "POST", { token }, { groupjid: groupJid }, { timeoutMs: 10000, retries: 1 });
    if (!r.ok) throw new Error(`group/info HTTP ${r.status}`);
    // Participants[].JID costuma vir como @lid; o telefone real está em PhoneNumber (…@s.whatsapp.net).
    const lista: any[] = Array.isArray(r.json?.Participants) ? r.json.Participants : [];
    return lista
      .map((p) => {
        const pn = String(p?.PhoneNumber ?? "");
        const jid = String(p?.JID ?? "");
        return jidToDigits(pn.includes("@s.whatsapp.net") ? pn : jid.includes("@s.whatsapp.net") ? jid : "");
      })
      .filter((d) => d.length >= 10);
  },

  async listChats(serverUrl, token, opts) {
    const body: Record<string, unknown> = {
      sort: "-wa_lastMsgTimestamp",
      limit: opts.limit,
      offset: opts.offset,
      compact: true,
      wa_archived: opts.arquivadas === true,
    };
    const busca = (opts.busca ?? "").trim();
    // Com busca o operador é OR entre os filtros — filtro de grupo/não lida entraria no OR e
    // traria tudo. Nesse caso quem filtra é o chamador, depois (a edge faz).
    if (!busca && opts.somenteNaoLidas) body.wa_unreadCount = ">0";
    if (!busca && opts.somenteGrupos) body.wa_isGroup = true;
    if (busca) {
      // Nome (contato ou perfil) OU o número/id da conversa; sem operador a Uazapi faz "contém".
      body.operator = "OR";
      body.wa_contactName = busca;
      body.wa_name = busca;
      body.wa_chatid = busca.replace(/\D/g, "").length >= 4 ? busca.replace(/\D/g, "") : busca;
      delete body.wa_archived; // busca varre arquivadas também, como no WhatsApp Web
    }
    const r = await uazFetch(serverUrl, "/chat/find", "POST", { token }, body, { timeoutMs: 20000, retries: 1 });
    if (!r.ok) throw new Error(`chat/find HTTP ${r.status}`);
    return r.json;
  },

  async findMessages(serverUrl, token, chatId, opts) {
    const r = await uazFetch(serverUrl, "/message/find", "POST", { token }, {
      chatid: chatId, limit: opts.limit, offset: opts.offset,
    }, { timeoutMs: 20000, retries: 1 });
    if (!r.ok) throw new Error(`message/find HTTP ${r.status}`);
    return r.json;
  },

  async sendMedia(serverUrl, token, numberDigits, opts) {
    // uazapiGO: type aceita image|video|audio|ptt|document|myfile|sticker (a API valida e
    // recusa desconhecido com "invalid media type: X" — confirmado na nossa instância).
    // ⚠️ STICKER vai como `sticker`, NUNCA como `image`: com `image` a Uazapi TRANSCODIFICA
    // o arquivo pra JPEG → figurinha estática chegava como FOTO comum e figurinha ANIMADA
    // falhava ("failed to convert image to JPEG: failed to decode image: unsupported image
    // format" — 28 de 55 envios entre 14/07 e 27/07). Com `sticker` a API preserva o
    // image/webp e o WhatsApp entrega como figurinha.
    const typeMap: Record<string, string> = {
      image: "image",
      video: "video",
      audio: "audio",
      document: "document",
      sticker: "sticker",
    };
    const r = await uazFetch(serverUrl, "/send/media", "POST", { token }, {
      number: numberDigits,
      type: typeMap[opts.tipo] ?? "document",
      file: opts.url,
      ...(opts.caption ? { text: opts.caption } : {}),
      ...(opts.filename ? { docName: opts.filename } : {}),
    }, { timeoutMs: opts.timeoutMs ?? 20000, retries: 1, retryOnAbort: false });
    return {
      externalId: pick<string>(r.json, ["messageid", "id", "key.id", "message.key.id", "message.id"]) ?? null,
      ok: r.ok,
      raw: r.json,
    };
  },

  async editMessage(serverUrl, token, externalId, text) {
    const r = await uazFetch(serverUrl, "/message/edit", "POST", { token }, { id: externalId, text });
    return { externalId: pick<string>(r.json, ["messageid", "id"]) ?? externalId, ok: r.ok, raw: r.json };
  },

  async deleteMessage(serverUrl, token, externalId) {
    const r = await uazFetch(serverUrl, "/message/delete", "POST", { token }, { id: externalId });
    return { ok: r.ok, raw: r.json };
  },

  async sendReaction(serverUrl, token, numberDigits, targetExternalId, emoji) {
    const r = await uazFetch(serverUrl, "/message/react", "POST", { token }, {
      number: numberDigits,
      text: emoji, // string vazia remove a reação
      id: targetExternalId,
    }, { timeoutMs: 12000, retries: 1, retryOnAbort: false });
    return {
      externalId: pick<string>(r.json, ["messageid", "id", "reaction.id"]) ?? null,
      ok: r.ok,
      raw: r.json,
    };
  },

  async downloadMedia(serverUrl, token, externalId, opts) {
    // /message/download decripta a mídia (Uazapi guarda ~2 dias) e devolve fileURL público.
    const r = await uazFetch(serverUrl, "/message/download", "POST", { token }, {
      id: externalId,
      return_link: true,
      return_base64: false,
      generate_mp3: opts?.audioMp3 ?? true,
      transcribe: false,
    }, { timeoutMs: opts?.timeoutMs });
    return {
      url: pick<string>(r.json, ["fileURL", "url", "link"]) ?? null,
      mime: pick<string>(r.json, ["mimetype", "mime_type"]) ?? null,
      base64: pick<string>(r.json, ["base64Data", "base64"]) ?? null,
    };
  },

  parseWebhook(payload: any): WaParsedWebhook {
    const evento = String(
      pick<string>(payload, ["event", "EventType", "type"]) ?? "desconhecido",
    ).toLowerCase();

    const out: WaParsedWebhook = { evento, messages: [], connection: null };

    // ── connection ──────────────────────────────────────────────────────────
    if (evento.includes("connection")) {
      const st = pick(payload, [
        "status",
        "instance.status",
        "connection",
        "data.status",
        "state",
      ]);
      out.connection = {
        status: mapUazapiStatus(st),
        numero: (() => {
          const owner = pick<string>(payload, ["instance.owner", "owner", "data.owner"]);
          return owner ? onlyDigits(owner) : null;
        })(),
        motivo: pick<string>(payload, ["instance.lastDisconnectReason", "reason", "data.reason"]) ?? null,
      };
      return out;
    }

    // ── messages (1 mensagem por evento, no formato uazapiGO) ──────────────────
    // Tolerante: a mensagem pode vir em `message`, `data`, `messages[0]` ou na raiz.
    const m =
      pick<any>(payload, ["message", "data.message", "data"]) ??
      (Array.isArray(payload?.messages) ? payload.messages[0] : null) ??
      payload;

    if (m && typeof m === "object") {
      const chatJid = pick(m, ["chatid", "chatId", "key.remoteJid", "remoteJid", "jid", "from", "sender"]);
      const fromMe = Boolean(pick(m, ["fromMe", "key.fromMe", "from_me"]));
      const tipoRaw = String(pick(m, ["messageType", "type", "mediaType"]) ?? "").toLowerCase();
      const parsed = normalizeUazapiMessageType(m, tipoRaw);
      out.messages.push({
        externalId: pick<string>(m, ["messageid", "id", "key.id", "message.key.id"]) ?? null,
        // fromDigits = CONTATO da conversa (chatid). Em 1:1 é a outra ponta nas
        // duas direções; no fromMe o `sender` é o PRÓPRIO número do SDR — usá-lo
        // bagunçaria a thread. Grupos são descartados (isGroup) no webhook.
        // sender_pn = telefone real (em grupo o `sender` é um @lid, não telefone).
        fromDigits: jidToDigits(chatJid ?? pick(m, ["sender_pn", "sender", "senderJid", "from"])),
        fromMe,
        isGroup: isGroupJid(chatJid),
        tipo: parsed.tipo,
        conteudo: parsed.conteudo,
        caption: parsed.caption,
        mediaUrl: parsed.mediaUrl,
        mediaBase64: parsed.mediaBase64,
        mediaMime: parsed.mediaMime,
        mediaFilename: parsed.mediaFilename,
        // Vem no webhook antes de qualquer download: arquivo acima do teto nem é pedido à Uazapi.
        mediaBytes: Number(pick(m, ["content.fileLength", "fileLength"])) || null,
        senderName: pick<string>(m, ["senderName", "pushName", "notifyName", "verifiedName"]) ?? null,
        // O anúncio que abriu a conversa. Vem só na 1ª mensagem e não se recupera.
        referral: extrairReferral(m),
        timestamp: Number(pick(m, ["messageTimestamp", "timestamp", "t"])) || Math.floor(Date.now() / 1000),
        encaminhada: pick(m, ["content.contextInfo.isForwarded", "contextInfo.isForwarded"]) === true
          || Number(pick(m, ["content.contextInfo.forwardingScore", "contextInfo.forwardingScore"])) > 0,
        citada: textoCitado(m),
      });
    }
    return out;
  },

  isAllowedMediaHost(url: string, serverUrl: string): boolean {
    try {
      const h = new URL(url).hostname.toLowerCase();
      const server = new URL(serverUrl).hostname.toLowerCase();
      // mídia da própria Uazapi (mesmo host do servidor) ou subdomínios uazapi
      return h === server || h.endsWith(".uazapi.com") || h.endsWith("uazapi.com");
    } catch {
      return false;
    }
  },
};

/** O texto da mensagem respondida (texto, legenda ou nome do arquivo); null se não é resposta. */
function textoCitado(m: any): string | null {
  const q = pick<any>(m, ["content.contextInfo.quotedMessage", "contextInfo.quotedMessage"]);
  if (!q || typeof q !== "object") return null;
  const t = pick<string>(q, [
    "conversation", "extendedTextMessage.text", "imageMessage.caption", "videoMessage.caption",
    "documentMessage.caption", "documentMessage.fileName",
  ]);
  return typeof t === "string" && t.trim() ? t.trim() : null;
}

/** Deriva tipo + conteúdo/placeholder + mídia de uma mensagem uazapiGO (tolerante a campos). */
function normalizeUazapiMessageType(m: any, tipoRaw: string): {
  tipo: string; conteudo: string; caption: string;
  mediaUrl: string | null; mediaBase64: string | null; mediaMime: string | null; mediaFilename: string | null;
} {
  // NÃO incluir "content" aqui: em mídia, message.content é o OBJETO da mídia
  // (não texto). O texto da Uazapi vive em message.text.
  const text =
    pick<string>(m, ["text", "body", "conversation", "message.conversation", "message.extendedTextMessage.text"]) ?? "";
  const caption = pick<string>(m, ["caption", "content.caption", "message.imageMessage.caption", "message.videoMessage.caption"]) ?? "";
  // ⚠️ Uazapi manda mídia criptografada (content.directPath + mediaKey); content.URL
  // é stub ("https://a.whatsapp.net"). Baixar de verdade exige o endpoint de download
  // da Uazapi (follow-up). Por ora só nome/mime p/ o placeholder.
  const mediaUrl = pick<string>(m, ["file", "fileURL", "url", "mediaUrl", "downloadUrl"]) ?? null;
  const mediaBase64 = pick<string>(m, ["fileBase64", "base64", "media"]) ?? null;
  const mediaMime = pick<string>(m, ["mimetype", "mimeType", "mime_type", "content.mimetype"]) ?? null;
  const mediaFilename = pick<string>(m, ["fileName", "filename", "docName", "content.fileName", "content.title"]) ?? null;

  const has = (...needles: string[]) => needles.some((n) => tipoRaw.includes(n)) ||
    (mediaMime ? needles.some((n) => mediaMime!.toLowerCase().includes(n)) : false);

  if (has("image", "imagemessage")) return { tipo: "image", conteudo: caption || "[imagem]", caption, mediaUrl, mediaBase64, mediaMime, mediaFilename };
  if (has("video", "videomessage")) return { tipo: "video", conteudo: caption || "[vídeo]", caption, mediaUrl, mediaBase64, mediaMime, mediaFilename };
  if (has("audio", "ptt", "audiomessage")) return { tipo: "audio", conteudo: "[áudio]", caption: "", mediaUrl, mediaBase64, mediaMime, mediaFilename };
  if (has("document", "documentmessage")) return { tipo: "document", conteudo: mediaFilename || "[documento]", caption, mediaUrl, mediaBase64, mediaMime, mediaFilename };
  if (has("sticker", "stickermessage")) return { tipo: "sticker", conteudo: "[sticker]", caption: "", mediaUrl, mediaBase64, mediaMime: mediaMime || "image/webp", mediaFilename };
  if (tipoRaw.includes("location")) {
    const lat = pick(m, ["latitude", "message.locationMessage.degreesLatitude"]);
    const lng = pick(m, ["longitude", "message.locationMessage.degreesLongitude"]);
    return { tipo: "location", conteudo: `[localização: ${lat}, ${lng}]`, caption: "", mediaUrl: null, mediaBase64: null, mediaMime: null, mediaFilename: null };
  }
  if (tipoRaw.includes("contact")) {
    // Cartão de contato (contactMessage/contactsArrayMessage): sem este branch caía
    // no default "text" com conteúdo VAZIO e nome/telefones eram descartados.
    // Tolerante a formatos: junta os vCards achados e extrai nome + TEL/waid.
    const cands: any[] = [
      pick<any>(m, ["message.contactMessage"]),
      ...(pick<any[]>(m, ["message.contactsArrayMessage.contacts"]) ?? []),
      pick<any>(m, ["content"]),
    ].filter((c) => c && typeof c === "object" && (c.vcard || c.displayName));
    const linhas = cands.map((c: any) => {
      const nome = c?.displayName || "Contato";
      const fones = Array.from(
        new Set(
          Array.from(String(c?.vcard ?? "").matchAll(/waid=(\d+)|TEL[^:]*:([+\d\s()./-]{6,})/gi))
            .map((mm) => (mm[1] || mm[2] || "").trim())
            .filter(Boolean),
        ),
      ).join(", ");
      return fones ? `${nome} (${fones})` : nome;
    });
    return {
      tipo: "contacts",
      conteudo: linhas.length ? `Contato compartilhado: ${linhas.join(" · ")}` : "[contato]",
      caption: "", mediaUrl: null, mediaBase64: null, mediaMime: null, mediaFilename: null,
    };
  }
  if (tipoRaw.includes("reaction")) {
    // ⚠️ `reaction` NÃO é o emoji — é o ID da mensagem reagida. Payload real da Uazapi:
    //   { type:"reaction", text:"❤️", reaction:"A5F99CBF…",
    //     content:{ key:{ ID:"A5F99CBF…" }, text:"❤️" } }
    // Ele estava PRIMEIRO no pick e, como `pick` devolve a primeira chave não-nula
    // (string vazia inclusive), vencia sempre → 374 de 421 reações da linha Web (88,8%)
    // foram gravadas com o hexadecimal no lugar do emoji, e o chat mostrava o id.
    // O emoji mora em `content.text` (sempre) e em `text` (nem sempre).
    const emoji = (pick<string>(m, ["content.text", "text", "message.reactionMessage.text"]) ?? "").trim();
    // Texto vazio = o usuário REMOVEU a reação. Mantemos o marcador sem emoji; quem
    // traduz para "removeu a reação" é o `lerReacao` do front (fonte única).
    return { tipo: "reaction", conteudo: `[reacao]${emoji}`, caption: "", mediaUrl: null, mediaBase64: null, mediaMime: null, mediaFilename: null };
  }
  // default: texto
  return { tipo: "text", conteudo: text || "", caption: "", mediaUrl: null, mediaBase64: null, mediaMime: null, mediaFilename: null };
}

const PROVIDERS: Record<string, WaProvider> = { uazapi };

export function getWaProvider(name: string): WaProvider {
  const p = PROVIDERS[String(name ?? "").toLowerCase()];
  if (!p) throw new Error(`provider de WhatsApp desconhecido: ${name}`);
  return p;
}

export { onlyDigits, jidToDigits };
