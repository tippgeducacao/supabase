// crm-whatsapp-send
// Envia mensagem WhatsApp (texto, template ou documento/PDF) via Meta Cloud API para o CRM Comercial.
// Diferente do whatsapp-send-message (pedagógico) — usa crm_whatsapp_accounts e crm_whatsapp_messages.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { exigirAcesso, respostaAcessoNegado, AcessoNegado, type Chamador } from "../_shared/acesso.ts";
import { getWaProvider } from "../_shared/waProviders.ts";
import { falaDeModelo } from "../_shared/falaDeModelo.ts";
import { telefoneEnviavel, digitosParaEnvio } from "../_shared/telefone.ts";
import { phoneVariants, canonicalConversationPhone } from "./telefoneConversa.ts";
import { autorDaMensagemAgendada, confirmarAutoriaAposEco } from "./autoria.ts";
import { bloqueioJuridico } from "./juridico.ts";
import { textoVozIaParaPersistir } from "./textoVozIa.ts";
import { anexoDoBotaoDeLink, type BotaoDeLink, interativoDoBotaoDeLink, lerBotaoDeLink, textoDoBotaoDeLink } from "./botaoDeLink.ts";
import { linhaDaMensagemReagida } from "./linhaDaReacao.ts";
import { conferirLinhaAoVivo } from "./linhaAoVivo.ts";
import { JANELA_MIDIA_MS, JANELA_MIDIA_TELA_MS, midiaComJanela, PRAZO_MIDIA_UAZAPI_MS } from "./midiaComJanela.ts";
import { atualizarStatusWaConexao } from "../_shared/waConexaoStatus.ts";
// `whatsapp-anexos` passa a privado (30/10/2026): todo link do nosso storage que a edge BAIXA
// (media_id) ou REPASSA (link de reserva, cabeçalho de template, linha Web) é assinado antes
// pela service role. O que se grava na mensagem continua sendo o link original.
import { MidiaInvalida } from "../_shared/midiaRecebida.ts";
import { criarMidiaEnvio, ehEnvioAutomatico, type MidiaEnvio } from "../_shared/midiaEnvioAutorizada.ts";
import { conferirUrlPublica } from "../_shared/urlMidiaPublica.ts";
import { linkDaAgendaNoEnvio, linkDeAgendamentoComNumero } from "../_shared/agendaLeadLink.ts";
import { marcarComponentsDoModelo, marcarLink, marcarLinksNoTexto, utmDoWhatsapp } from "../_shared/utmEnvio.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const META_GRAPH = "https://graph.facebook.com/v21.0";

/**
 * A NOSSA origem respondeu 4xx: o arquivo não existe mais (objeto apagado/renomeado no
 * bucket, link quebrado). Distinto de qualquer outra falha de upload porque tem
 * tratamento oposto — ver `resolverMediaId`.
 */
class OrigemMidiaIndisponivel extends Error {
  constructor(readonly status: number, readonly url: string) {
    super(`origem da mídia respondeu HTTP ${status}`);
  }
}

/**
 * Sobe um arquivo de mídia pro endpoint /media da Meta e devolve o media_id.
 * É o que faz o WhatsApp renderizar áudio OGG/Opus como MENSAGEM DE VOZ (forma de
 * onda) em vez de "arquivo de áudio": enviar por `audio.id` (mídia carregada) ⇒ voz;
 * enviar por `audio.link` ⇒ arquivo. Baixa do nosso storage e reenvia como multipart.
 */
async function metaUploadMedia(
  midia: MidiaEnvio, phoneNumberId: string, accessToken: string, fileUrl: string, mime: string, filename: string,
): Promise<string> {
  // PDF de ementa troca de conteúdo no MESMO endereço, e a Cloudflare guarda o antigo por até 4 h:
  // o parâmetro novo obriga a buscar o atual (02/12/2026).
  const ementa = /\/storage\/v1\/object\/public\/ementas\/[^?]+\.pdf$/.test(fileUrl);
  const fileResp = await midia.baixar(ementa ? `${fileUrl}?v=${Date.now()}` : fileUrl);
  if (!fileResp.ok) {
    if (fileResp.status >= 400 && fileResp.status < 500) throw new OrigemMidiaIndisponivel(fileResp.status, fileUrl);
    throw new Error(`download mídia ${fileResp.status}`);
  }
  const bytes = new Uint8Array(await fileResp.arrayBuffer());
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mime);
  form.append("file", new Blob([bytes], { type: mime }), filename);
  const r = await fetch(`${META_GRAPH}/${phoneNumberId}/media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` }, // sem Content-Type: o FormData define o boundary
    body: form,
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.id) throw new Error(j?.error?.message ?? `media upload ${r.status}`);
  return String(j.id);
}

/**
 * media_id reusável para documento/imagem/vídeo — resolve do cache ou sobe 1x.
 *
 * ⚠️ Por que existe: enviar por `link` faz a Meta BAIXAR o arquivo do nosso storage a
 * CADA envio. Um 500 esporádico no caminho (Cloudflare/Kong/storage) vira erro
 * **131053** ("Downloading media from weblink failed with http code 500") e a mensagem
 * morre em silêncio — o erro chega ASSÍNCRONO (webhook), depois de a edge já ter
 * respondido "enviado", então ninguém reenvia. Medido em 2026-07-30: 15 pessoas em 48h,
 * **13 ficaram sem o cronograma** (a IA e a atendente tentaram e as duas falharam), em
 * surtos curtos (10:06-10:14 e 15:29-15:51) que não acompanham volume. Os cronogramas
 * têm 12-13 MB e um deles sozinho já foi baixado ~1.200x em 10 dias (~15 GB).
 *
 * Com media_id a Meta não baixa mais nada: 1 upload por (arquivo × número), reusado por
 * 25 dias (a Meta retém 30). Falhou o upload? devolve null e o chamador manda por link —
 * o comportamento de hoje, nunca pior.
 *
 * ⚠️ EXCEÇÃO — origem 4xx (`origemMorta`): aí o link também não vai funcionar, porque é o
 * NOSSO arquivo que sumiu. Mandar assim mesmo é o pior dos mundos: a edge responde
 * "enviado", a Meta falha ASSÍNCRONA com 131053 e o agente já disse ao lead "te mandei o
 * cronograma". Foi o que aconteceu de 03 a 08/09/2026, quando 14 linhas do
 * `crm_materiais_pos` ficaram apontando pra PDF apagado do bucket: 17 envios perdidos, o
 * lead sem o material e ninguém sabendo. Nesse caso o chamador ABORTA o envio (422
 * `anexo_indisponivel`) e registra alerta — quem pediu o PDF ouve "vou mandar em seguida",
 * que é verdade, em vez de "já mandei", que não era.
 */
type MidiaResolvida = { mediaId: string | null; origemMorta: number | null };

async function resolverMediaId(
  midia: MidiaEnvio, admin: any, phoneNumberId: string, accessToken: string,
  fileUrl: string, mime: string, filename: string,
): Promise<MidiaResolvida> {
  try {
    // Mesmo media_id em cache exige autorização: o cache não concede acesso ao arquivo.
    await midia.conferir(fileUrl);
    const { data: hit } = await admin
      .from("crm_whatsapp_media_cache")
      .select("media_id")
      .eq("url", fileUrl)
      .eq("phone_number_id", phoneNumberId)
      .gt("expira_em", new Date().toISOString())
      .maybeSingle();
    if (hit?.media_id) return { mediaId: String(hit.media_id), origemMorta: null };

    const mediaId = await metaUploadMedia(midia, phoneNumberId, accessToken, fileUrl, mime, filename);
    // upsert: outra rodada em paralelo pode ter subido o mesmo arquivo (2 ids válidos, tanto faz)
    await admin.from("crm_whatsapp_media_cache").upsert({
      url: fileUrl,
      phone_number_id: phoneNumberId,
      media_id: mediaId,
      mime,
      filename,
      criado_em: new Date().toISOString(),
      expira_em: new Date(Date.now() + 25 * 24 * 3600 * 1000).toISOString(),
    }, { onConflict: "url,phone_number_id" });
    return { mediaId, origemMorta: null };
  } catch (e) {
    if (e instanceof AcessoNegado || e instanceof MidiaInvalida) throw e;
    if (e instanceof OrigemMidiaIndisponivel) {
      console.error(`[crm-whatsapp-send] arquivo do anexo NÃO EXISTE (HTTP ${e.status}): ${fileUrl}`);
      return { mediaId: null, origemMorta: e.status };
    }
    console.warn("[crm-whatsapp-send] media_id indisponível, usando link:", e instanceof Error ? e.message : e);
    return { mediaId: null, origemMorta: null };
  }
}

/**
 * Anexo apontando pra arquivo que não existe mais: aborta o envio e deixa o rastro onde o
 * time olha — alerta de "Saúde da conta" (banner do CRM + aba) via a MESMA RPC idempotente
 * do webhook. Idempotente por (tipo, referencia): o mesmo arquivo morto tentado 30x vira
 * UM alerta, não 30.
 */
async function abortarPorAnexoMorto(
  admin: any, waAccountId: string | null, fileUrl: string, filename: string, status: number,
): Promise<Response> {
  const nome = filename || fileUrl.split("/").pop() || fileUrl;
  try {
    await admin.rpc("crm_whatsapp_alerta_registrar", {
      p_wa_account_id: waAccountId,
      p_tipo: "anexo_indisponivel",
      p_severidade: "critico",
      p_titulo: `Arquivo do anexo não existe mais: ${nome}`,
      p_descricao:
        `A origem respondeu HTTP ${status} para ${fileUrl}. O envio foi ABORTADO (nada foi ` +
        `entregue e ninguém prometeu ao lead). Se o material foi trocado com OUTRO nome, ` +
        `atualize a linha do curso em crm_materiais_pos (ou o anexo do fluxo/automação).`,
      p_evento: "anexo_indisponivel",
      p_referencia: fileUrl,
      p_dados: { url: fileUrl, filename: nome, http_status: status },
    });
  } catch (e) {
    console.error("[crm-whatsapp-send] falha ao registrar alerta de anexo morto:", e instanceof Error ? e.message : e);
  }
  return json({
    error: `o arquivo do anexo não existe mais (HTTP ${status}): ${nome}`,
    code: "anexo_indisponivel",
    anexo_url: fileUrl,
  }, 422);
}

/** Invalida o cache quando a Meta recusa o id (expirado/removido) — o chamador refaz por link. */
async function invalidarMediaId(admin: any, fileUrl: string, phoneNumberId: string): Promise<void> {
  try {
    await admin.from("crm_whatsapp_media_cache")
      .delete().eq("url", fileUrl).eq("phone_number_id", phoneNumberId);
  } catch { /* best-effort */ }
}

/**
 * Número que vai pra Meta/Uazapi. Delega pra `digitosParaEnvio` (régua compartilhada),
 * que preserva o DDI internacional e tira o "0" de tronco de quem digitou "(0xx) …" — são
 * 167 contatos na base (18/08/2026) que hoje têm número perfeitamente válido e mesmo
 * assim nunca receberiam nada, porque "5501499668988" não existe em E.164.
 */
function formatPhone(raw: string): string | null {
  return digitosParaEnvio(raw);
}

// A Meta REJEITA parâmetro de corpo de template que contenha quebra de linha (\n),
// tab (\t) ou 4+ espaços seguidos — erro 132018 ("issue with the parameters"). Vários
// leads do SprintHub chegam com a variável do curso terminando em "\n" (ex.: "CLÍNICA
// MÉDICA E CIRÚRGICA DE BOVINOS\n"), o que derrubava o 1º template SILENCIOSAMENTE — e
// NÃO aparecia como número inválido (≠ 131026). Normaliza o whitespace de TODO parâmetro
// de body aqui, no ponto ÚNICO por onde passa todo envio de template (webhook,
// reconciliação, broadcast, automações).
function sanitizarComponentsTemplate(components: unknown): any[] {
  if (!Array.isArray(components)) return [];
  return components.map((c: any) => {
    if (c?.type !== "body" || !Array.isArray(c?.parameters)) return c;
    return {
      ...c,
      parameters: c.parameters.map((p: any) =>
        p?.type === "text" && typeof p?.text === "string"
          ? { ...p, text: p.text.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim() }
          : p,
      ),
    };
  });
}

// Renderiza o corpo do template substituindo {{1}}, {{2}}, ... pelos parâmetros do "body".
function renderTemplate(corpo: string, components: unknown): string {
  const arr = Array.isArray(components) ? components : [];
  const params: any[] = (arr.find((c: any) => c?.type === "body") as any)?.parameters ?? [];
  let texto = corpo;
  params.forEach((p, i) => {
    texto = texto.split(`{{${i + 1}}}`).join(String(p?.text ?? ""));
  });
  return texto;
}

/**
 * Forma REAL do template NAQUELA conta (WABA): corpo aprovado + tipo do cabeçalho.
 *
 * ⚠️ NOME NÃO IDENTIFICA TEMPLATE — (nome, conta) identifica. O mesmo `prova_01` existe em
 * várias WABAs com formas diferentes: numa tem cabeçalho de vídeo, na outra não tem
 * cabeçalho nenhum. Sem este gate, a mídia fixa (global, por nome) era injetada em quem não
 * tem cabeçalho e a Meta recusava com (#132018) "header: Template does not contain title
 * component, no parameters allowed" — 1.600+ falhas em 7 dias (2026-08-28).
 *
 * Cache em `crm_whatsapp_template_bodies` por (template_name, wa_account_id): só o 1º envio
 * de cada template por conta bate na Meta; os demais leem do banco.
 * `header_format`: NULL = desconhecido · 'NONE' = sem cabeçalho · TEXT/IMAGE/VIDEO/DOCUMENT.
 *
 * ⚠️ O cache VENCE (CACHE_TEMPLATE_TTL_MS). Template editado na Meta mantém o NOME: sem
 * validade, o chat (e o histórico do agente) seguia gravando o corpo antigo para sempre —
 * `dia24` da cobrança editado em 15/10 e o chat mostrando o texto de 09/09 em 19/10, como se a
 * mensagem velha tivesse sido enviada. A Meta sempre entrega a versão aprovada atual.
 */
const CACHE_TEMPLATE_TTL_MS = 30 * 60 * 1000;
function cacheTemplateVencido(atualizadoEm: unknown): boolean {
  const t = atualizadoEm ? new Date(String(atualizadoEm)).getTime() : NaN;
  return !Number.isFinite(t) || Date.now() - t > CACHE_TEMPLATE_TTL_MS;
}

async function formaDoTemplateNaConta(
  admin: any,
  wa: { id: string; waba_id?: string | null },
  accessToken: string,
  templateName: string,
): Promise<{ body_text: string | null; header_format: string | null }> {
  const vazio = { body_text: null, header_format: null };
  if (!templateName) return vazio;

  const { data: cache } = await admin
    .from("crm_whatsapp_template_bodies")
    .select("body_text, header_format, atualizado_em")
    .eq("template_name", templateName)
    .eq("wa_account_id", wa.id)
    .maybeSingle();
  // Só serve se a FORMA já está gravada — linha antiga (só corpo) ainda precisa da Meta.
  // Vencido ⇒ rebusca; se a Meta falhar, o cache velho segue valendo (catch abaixo).
  if (cache?.header_format && !cacheTemplateVencido(cache.atualizado_em)) {
    return { body_text: cache.body_text ?? null, header_format: String(cache.header_format).toUpperCase() };
  }
  if (!wa.waba_id) return { body_text: cache?.body_text ?? null, header_format: null };

  try {
    // ⚠️ `name=` na Meta casa por PREFIXO: `prova_01` traz `prova_01_utility` junto. Só o
    // nome EXATO serve — pegar o vizinho gravaria a forma do template errado no cache.
    const r = await fetch(
      `${META_GRAPH}/${wa.waba_id}/message_templates?name=${encodeURIComponent(templateName)}&fields=name,components&limit=50`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const j: any = await r.json().catch(() => ({}));
    const arr = Array.isArray(j?.data) ? j.data : [];
    const match = arr.find((t: any) => t?.name === templateName);
    if (!match) return { body_text: cache?.body_text ?? null, header_format: null };
    const comps = Array.isArray(match?.components) ? match.components : [];
    const bodyText = String(
      comps.find((c: any) => String(c?.type ?? "").toUpperCase() === "BODY")?.text ?? "",
    );
    const headerC = comps.find((c: any) => String(c?.type ?? "").toUpperCase() === "HEADER");
    // Sem HEADER → 'NONE' (não é NULL: "sem cabeçalho" é um fato, não um "não sei").
    const fmt = headerC ? String(headerC?.format ?? "TEXT").toUpperCase() : "NONE";
    await admin.from("crm_whatsapp_template_bodies").upsert(
      {
        template_name: templateName,
        wa_account_id: wa.id,
        header_format: fmt,
        atualizado_em: new Date().toISOString(),
        ...(bodyText ? { body_text: bodyText } : {}),
      },
      { onConflict: "template_name,wa_account_id" },
    );
    return { body_text: bodyText || (cache?.body_text ?? null), header_format: fmt };
  } catch (e: any) {
    console.log("[crm-whatsapp-send] forma do template falhou:", e?.message);
    return { body_text: cache?.body_text ?? null, header_format: null };
  }
}

/** Linha Web sem resposta no prazo: a fila de saída e o painel da cobrança mostram este texto. */
const RESPOSTA_SEM_CONFIRMACAO =
  "sem resposta do WhatsApp Web (tempo esgotado): a mensagem pode ter saído, confira a conversa antes de reenviar";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Envio por uma LINHA provider-agnóstica (wa_conexoes). Resolve o provider + token
// (segredo, só service_role), envia pelo adapter e persiste em crm_whatsapp_messages
// (-> trigger espelha pro SAC). Sem janela 24h/template (regra Meta não se aplica).
async function enviarViaConexao(midia: MidiaEnvio, admin: any, p: {
  conexaoId: string; to: string; tipo: string; conteudo?: string;
  anexo_url?: string; filename?: string; mime_type?: string;
  lead_id?: string | null; oportunidade_id?: string | null; origemFinal: string | null;
  reaction_message_id?: string | null;
  enviadoPorId?: string | null; enviadoPorNome?: string | null;
  fluxoId?: string | null; sacV2AutomacaoId?: string | null;
  textoVozIa?: string; emLote?: boolean;
  /** A tela de anexo aceita «em andamento» (202) quando a mídia passa da janela — ver midiaComJanela.ts. */
  aceitaEmAndamento?: boolean;
}): Promise<Response> {
  const { data: conex } = await admin
    .from("wa_conexoes")
    .select("id, provider, server_url, status_conexao")
    .eq("id", p.conexaoId)
    .maybeSingle();
  if (!conex) return json({ error: "conexão não encontrada" }, 404);
  const { data: sec } = await admin
    .from("wa_conexoes_secrets").select("token").eq("conexao_id", p.conexaoId).maybeSingle();
  // Status gravado diferente de "conectado" é conferido na Uazapi antes de recusar (10/12/2026).
  const linha = await conferirLinhaAoVivo({
    statusGravado: conex.status_conexao,
    consultar: sec?.token ? () => getWaProvider(conex.provider).status(conex.server_url, sec.token) : null,
    gravar: (status, numero) => atualizarStatusWaConexao(admin, conex.id, status, numero ? { numero } : {}),
  });
  if (!linha.pode) return json({ error: linha.mensagem, status_conexao: linha.status }, 409);
  if (!sec?.token) return json({ error: "token da conexão ausente" }, 500);

  const provider = getWaProvider(conex.provider);
  const numberDigits = p.to; // já normalizado (DDI original + número)

  let result: { externalId: string | null; ok: boolean; raw: unknown };
  let anexosPersist: any[] = [];
  let conteudoPersist = String(p.conteudo ?? "");

  try {
    if (p.tipo === "text") {
      if (!conteudoPersist.trim()) return json({ error: "conteudo vazio" }, 400);
      result = await provider.sendText(conex.server_url, sec.token, numberDigits, conteudoPersist.slice(0, 4096));
    } else if (["document", "audio", "image", "sticker", "video"].includes(p.tipo)) {
      const urlMidia = String(p.anexo_url ?? "").trim();
      if (!urlMidia) return json({ error: `anexo_url obrigatório para tipo ${p.tipo}` }, 400);
      const caption = p.tipo === "audio" || p.tipo === "sticker" ? "" : conteudoPersist.trim();
      const envio = provider.sendMedia(conex.server_url, sec.token, numberDigits, {
        tipo: p.tipo, url: await midia.paraTerceiros(urlMidia), caption, filename: p.filename, mime: p.mime_type,
        timeoutMs: PRAZO_MIDIA_UAZAPI_MS,
      });
      // O que se grava não depende da resposta: fica pronto ANTES, para a gravação em segundo plano.
      anexosPersist = [{
        tipo: p.tipo,
        mime_type: String(p.mime_type ?? (p.tipo === "audio" ? "audio/mp4" : p.tipo === "image" ? "image/jpeg" : p.tipo === "sticker" ? "image/webp" : "application/octet-stream")),
        url: urlMidia,
        filename: p.filename ?? `${p.tipo}`,
      }];
      if (p.tipo === "audio") conteudoPersist = p.textoVozIa ?? "";
      else if (p.tipo === "sticker") conteudoPersist = "";
      // Arquivo grande demora na Uazapi (63 s para 25 MB): quem chamou espera só a janela e a mensagem é
      // gravada quando o envio terminar (15/12/2026, midiaComJanela.ts).
      const corrida = await midiaComJanela({
        envio,
        janelaMs: p.aceitaEmAndamento ? JANELA_MIDIA_TELA_MS : JANELA_MIDIA_MS,
        gravar: (r) => gravar(r),
        rotulo: `mídia ${p.tipo} pela linha ${p.conexaoId}`,
      });
      if (!corrida.pronto) {
        return p.aceitaEmAndamento
          ? json({ success: true, em_andamento: true, wa_conexao_id: p.conexaoId }, 202)
          : json({ error: RESPOSTA_SEM_CONFIRMACAO, incerto: true }, 422);
      }
      result = corrida.valor;
    } else if (p.tipo === "reaction") {
      const emoji = conteudoPersist.trim();
      if (!emoji || !p.reaction_message_id) return json({ error: "reaction_message_id e conteudo (emoji) obrigatórios" }, 400);
      result = await provider.sendReaction(conex.server_url, sec.token, numberDigits, String(p.reaction_message_id), emoji);
      conteudoPersist = `[reacao]${emoji}`; // marcador renderizado como reação no chat
    } else {
      return json({ error: `tipo '${p.tipo}' não suportado nesta linha (use text, document, audio, image, video, sticker, reaction)` }, 400);
    }
  } catch (e) {
    // Tempo esgotado SEM resposta do uazapi: ele pode ter aceitado a mensagem (sob carga enfileira e responde
    // depois do limite). Não repetimos sozinhos — repetir mandou 77 cobranças em dobro em 29/10/2026 — e o erro
    // diz a verdade a quem chamou (a fila de saída e o painel da cobrança mostram este texto).
    if ((e as { name?: string } | null)?.name === "AbortError") {
      return json({ error: RESPOSTA_SEM_CONFIRMACAO, incerto: true }, 422);
    }
    throw e;
  }

  return await gravar(result);

  // Grava a mensagem e monta a resposta. A mídia que passou da janela chega aqui em segundo plano, quando a
  // Uazapi enfim responde: a Response então é descartada, mas a mensagem entra no chat (e no SAC, pelo gatilho).
  async function gravar(result: { externalId: string | null; ok: boolean; raw: unknown }): Promise<Response> {
    const nowIso = new Date().toISOString();
    const metadataSaida = {
      provider: conex.provider,
      origem: p.origemFinal,
      ...(p.emLote ? { em_lote: true } : {}),
      ...(p.fluxoId ? { fluxo_id: p.fluxoId } : {}),
      ...(p.sacV2AutomacaoId ? { sac_v2_automacao_id: p.sacV2AutomacaoId } : {}),
      enviado_por_id: p.enviadoPorId ?? null,
      enviado_por_nome: p.enviadoPorNome ?? null,
    };
    const { error: msgErr } = await admin.from("crm_whatsapp_messages").insert({
      provider: conex.provider,
      wa_conexao_id: p.conexaoId,
      wa_account_id: null,
      lead_id: p.lead_id ?? null,
      oportunidade_id: p.oportunidade_id ?? null,
      telefone: p.to,
      direcao: "outbound",
      tipo: p.tipo,
      conteudo: conteudoPersist,
      anexos: anexosPersist,
      wa_message_id: result.externalId,
      status_entrega: result.ok ? "sent" : "failed",
      erro: result.ok ? null : { provider_response: result.raw },
      metadata: metadataSaida,
    });
    if (msgErr) {
      console.error("[crm-whatsapp-send] insert (conexao) erro:", msgErr.message);
      // A mensagem já saiu: falha de contexto não pode responder erro de envio e
      // induzir o atendente/dispatcher a repetir a mensagem para o lead.
      try {
        await confirmarAutoriaAposEco(admin, {
          erro: msgErr, aceito: result.ok, waMessageId: result.externalId,
          conexaoId: p.conexaoId, metadata: metadataSaida,
        });
      } catch { console.error("[crm-whatsapp-send] autoria do eco não sincronizada"); }
    }

    if (!result.ok) {
      // 422 (NUNCA 502/504): o Cloudflare na frente da api. substitui 502/504 da
      // origem pela página de erro dele SEM headers CORS → o navegador bloqueia e
      // o front só vê "Failed to send a request to the Edge Function".
      return json({ error: "provider recusou o envio", provider_response: result.raw }, 422);
    }
    return json({ success: true, wa_message_id: result.externalId, sent_at: nowIso, wa_conexao_id: p.conexaoId });
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  // Atendimento (token do colaborador; ped-aula-avaliacao-enviar repassa o dele) ou interno
  // com a chave de serviço exata: edges (agente SDR, lembretes, webchat, fila de agendadas…)
  // e funções do banco via pg_net (`_get_service_role_key()`).
  let quem: Chamador;
  try { quem = await exigirAcesso(req, { usuario: true, servico: true, rpcPermissao: "crm_pode_ler_atendimentos" }); }
  catch (e) { return respostaAcessoNegado(e, corsHeaders); }

  try {
    const body = await req.json().catch(() => ({}));
    const midia = criarMidiaEnvio(quem, {
      base: SUPABASE_URL, chaveAnon: Deno.env.get("SUPABASE_ANON_KEY") ?? "", chaveServico: SERVICE_ROLE,
      publico: Deno.env.get("PUBLIC_SUPABASE_URL") || "https://api.ppgeducacao.site",
      conferirExterna: async (url) => { await conferirUrlPublica(url); },
      // Fila, fluxo e automação: a chave de serviço só abre o acervo das automações.
      soAcervoDeAutomacao: ehEnvioAutomatico(body),
    }, body?.midia_origem);
    // Também vale para a faixa de ensaio: não gravar referência forjada para depois
    // usá-la como prova de acesso numa renovação. O cache evita repetir a assinatura.
    for (const url of [body?.anexo_url, body?.header_media_url]) {
      if (typeof url === "string" && url.trim()) await midia.conferir(url.trim());
    }
    if (body?.template_components) await midia.componentes(body.template_components);
    const {
      wa_account_id,
      // Quando presente, a conversa é de uma LINHA provider-agnóstica (ex.: Uazapi):
      // roteamos pelo adapter do provider, sem janela 24h/template (regras da Meta).
      wa_conexao_id,
      telefone,
      tipo = "text",
      conteudo: conteudoBruto,
      template_name,
      template_lang,
      template_components,
      // Override da IMAGEM do cabeçalho do template POR ENVIO (fluxo/automação): quando
      // presente, usa esta URL no header em vez da imagem FIXA (crm_whatsapp_template_media).
      // É só o PARÂMETRO do envio — NÃO altera o template na Meta, então não há re-aprovação.
      header_media_url,
      header_media_format,
      // Nome do arquivo do cabeçalho DOCUMENT. Sem ele o WhatsApp mostra "Sem título"
      // (2026-08-19, cronograma do webchat). Vazio ⇒ derivamos do próprio nome do arquivo.
      header_media_filename,
      anexo_url,
      filename,
      mime_type,
      curso,
      lead_id,
      oportunidade_id,
      // Quem disparou: 'humano' (composer/atendente). Ausente = IA/automação (o
      // espelho trata template à parte). Guardado em metadata.origem p/ colorir o chat.
      origem,
      // Envio em lote do SAC (09/12/2026): vai para metadata.em_lote. A "vez da equipe" do agente SDR só vale
      // para mensagem mandada à mão na conversa; sem esta marca o lote era igual à mensagem à mão no banco.
      em_lote,
      // O dispatcher informa só o id; autoria é conferida no registro real abaixo.
      mensagem_agendada_id,
      // Só o crm-agendadas-dispatch manda (23/09/2026): recusa 130429 ("Rate limit hit",
      // Meta NÃO aceitou) volta SEM gravar linha em crm_whatsapp_messages — a fila reagenda
      // com backoff e a falha só é registrada na última tentativa. Sem isso cada tentativa
      // deixava uma "falha" na aba Entregas de uma mensagem que depois saiu.
      adiar_rate_limit,
      // Fluxo (crm_fluxos) que originou o envio. Vai pra metadata.fluxo_id e é o que permite
      // a aba Entregas contar mensagem SEM template (texto/mídia) — que não tem template_name
      // por onde casar. Só o motor do fluxo manda (crm_fluxo_exec_acao).
      fluxo_id,
      // Automação do SAC v2 (sac_v2_automacoes) que originou o envio. Vai pra
      // metadata.sac_v2_automacao_id e é o ÚNICO vínculo disparo→mensagem da v2: ela envia
      // por pg_net (fire-and-forget), fora da fila `crm_mensagens_agendadas`, então sem este
      // carimbo não há como medir entrega nem reenviar aos que não receberam.
      // Só o motor manda (sac_v2_acao_executar).
      sac_v2_automacao_id,
      // tipo=reaction: wamid da mensagem alvo (emoji vai em `conteudo`)
      reaction_message_id,
      // tipo=interactive (mensagem de SESSÃO — só dentro da janela de 24h aberta):
      //   interactive_tipo: "button" (até 3 botões de resposta) | "list" (menu de até 10 linhas)
      //   conteudo = corpo; interactive_footer = rodapé opcional
      //   button → interactive_buttons: [{ id, title }]
      //   list   → interactive_list_button (rótulo que abre a lista) + interactive_sections: [{ title?, rows: [{ id, title, description? }] }]
      interactive_tipo,
      interactive_footer,
      interactive_buttons,
      interactive_list_button,
      interactive_sections,
      //   cta_url → interactive_url + interactive_url_botao + interactive_imagem (opcional): botaoDeLink.ts
      interactive_url,
      interactive_url_botao,
      interactive_imagem,
    } = body ?? {};

    // UTM nos links de site nosso que saem sem marca (17/11/2026, `_shared/utmEnvio.ts`): todo envio de WhatsApp passa
    // aqui (fluxo, automação, disparo, réguas, agentes, envio manual), então ninguém precisa marcar link à mão.
    const utmWa = utmDoWhatsapp(template_name);
    const conteudo = typeof conteudoBruto === "string" ? marcarLinksNoTexto(conteudoBruto, utmWa) : conteudoBruto;

    if (!telefone || !tipo) {
      return json({ error: "telefone e tipo são obrigatórios" }, 400);
    }
    if (tipo === "text" && !String(conteudo ?? "").trim()) {
      return json({ error: "conteudo vazio para tipo text" }, 400);
    }
    if (tipo === "template" && !template_name) {
      return json({ error: "template_name obrigatório para tipo template" }, 400);
    }
    if (tipo === "document" && !String(anexo_url ?? "").trim() && !String(curso ?? "").trim()) {
      return json({ error: "informe anexo_url ou curso para tipo document" }, 400);
    }
    if ((tipo === "audio" || tipo === "sticker" || tipo === "image" || tipo === "video") && !String(anexo_url ?? "").trim()) {
      return json({ error: `anexo_url obrigatório para tipo ${tipo}` }, 400);
    }
    if (tipo === "reaction" && (!String(reaction_message_id ?? "").trim() || !String(conteudo ?? "").trim())) {
      return json({ error: "reaction_message_id e conteudo (emoji) são obrigatórios para tipo reaction" }, 400);
    }
    let botaoDeLink: BotaoDeLink | null = null;
    if (tipo === "interactive") {
      if (!String(conteudo ?? "").trim()) {
        return json({ error: "conteudo (corpo) obrigatório para tipo interactive" }, 400);
      }
      if (interactive_tipo === "button") {
        const btns = Array.isArray(interactive_buttons) ? interactive_buttons : [];
        if (btns.length < 1 || btns.length > 3) {
          return json({ error: "interactive_buttons: informe de 1 a 3 botões" }, 400);
        }
        if (btns.some((b: any) => !String(b?.title ?? "").trim())) {
          return json({ error: "cada botão precisa de um título" }, 400);
        }
      } else if (interactive_tipo === "list") {
        if (!String(interactive_list_button ?? "").trim()) {
          return json({ error: "interactive_list_button (rótulo do menu) obrigatório para lista" }, 400);
        }
        const secs = Array.isArray(interactive_sections) ? interactive_sections : [];
        const totalRows = secs.reduce((n: number, s: any) => n + (Array.isArray(s?.rows) ? s.rows.length : 0), 0);
        if (totalRows < 1 || totalRows > 10) {
          return json({ error: "a lista precisa de 1 a 10 opções no total" }, 400);
        }
        if (secs.some((s: any) => (s?.rows ?? []).some((r: any) => !String(r?.title ?? "").trim()))) {
          return json({ error: "cada opção da lista precisa de um título" }, 400);
        }
      } else if (interactive_tipo === "cta_url") {
        const url = marcarLink(String(interactive_url ?? ""), utmWa);
        const lido = lerBotaoDeLink({ conteudo, interactive_url: url, interactive_url_botao, interactive_imagem, interactive_footer });
        if ("erro" in lido) return json({ error: lido.erro }, 400);
        botaoDeLink = lido;
      } else {
        return json({ error: "interactive_tipo deve ser 'button', 'list' ou 'cta_url'" }, 400);
      }
    }

    // GUARDA DE ENVIO (2026-08-18) — o único ponto onde o número impossível é barrado.
    //
    // Esta função é o funil de TODO envio ao cliente (broadcast, agendadas-dispatch,
    // agente SDR, lembretes, webchat-reengajar, sdr-api, templates e os compositores
    // do CRM), então a régua mora aqui e não em cada chamador. Motivo: número
    // estruturalmente impossível — o caso da LP que trunca o celular em 13 chars — só
    // é recusado pela Meta com 131026 DEPOIS que o template já foi consumido. O
    // intake não descarta mais o número (ele é gravado e sinalizado no Contato 360);
    // quem impede o prejuízo é este `if`.
    //
    // Valida o valor CRU. O formatador preserva o DDI estrangeiro e só aplica
    // a régua brasileira a números BR; internacional e fixo continuam aceitos.
    if (!telefoneEnviavel(telefone)) {
      return json({
        error: "telefone_impossivel",
        detalhe: `"${telefone}" não é um número que possa existir — nada foi enviado. ` +
          "Confirme o número com o contato antes de disparar (a Meta cobraria o template mesmo assim).",
      }, 422);
    }

    const to = formatPhone(telefone);
    if (!to) return json({ error: "telefone inválido" }, 400);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE, {
      auth: { persistSession: false },
    });

    // ── FAIXA SILENCIOSA DE ENSAIO (16/09/2026) ──────────────────────────────────
    // Telefone em crm_agente_sdr_config.teste_telefones_silenciosos é um lead SINTÉTICO do
    // harness real do João (scripts/teste-agente/testar-aula-real.mjs): NADA sai para a
    // Meta/Uazapi. A mensagem é gravada como outbound com status 'simulado', então o
    // espelho do SAC e a memória do agente continuam iguais aos de um envio real, e o
    // card nasce em SAC - Testes IA. Fail-open: erro ao ler a lista = envio normal.
    // Compara pelos 8 últimos dígitos, como a allowlist de teste do agente.
    try {
      const { data: cfgSil } = await admin
        .from("crm_agente_sdr_config")
        .select("teste_telefones_silenciosos")
        .eq("id", 1)
        .maybeSingle();
      const silenciosos: string[] = Array.isArray(cfgSil?.teste_telefones_silenciosos) ? cfgSil.teste_telefones_silenciosos : [];
      const sufixo = String(to).replace(/\D/g, "").slice(-8);
      if (sufixo && silenciosos.some((t) => String(t).replace(/\D/g, "").slice(-8) === sufixo)) {
        const nowSil = new Date().toISOString();
        const waMsgIdSil = `simulado-${crypto.randomUUID()}`;
        const conteudoSil = tipo === "template"
          ? (String(conteudo ?? "").trim() || `[template] ${template_name}`)
          : String(conteudo ?? "").trim() || (anexo_url ? `[${tipo}] ${filename ?? anexo_url}` : `[${tipo}]`);
        const { error: silErr } = await admin.from("crm_whatsapp_messages").insert({
          wa_account_id: wa_account_id ?? null,
          wa_conexao_id: wa_conexao_id ?? null,
          lead_id: lead_id ?? null,
          oportunidade_id: oportunidade_id ?? null,
          telefone: to,
          direcao: "outbound",
          tipo,
          conteudo: conteudoSil,
          template_name: tipo === "template" ? template_name : null,
          anexos: anexo_url ? [{ url: anexo_url, filename: filename ?? null, mime_type: mime_type ?? null }] : [],
          wa_message_id: waMsgIdSil,
          // status_entrega tem CHECK (sent|delivered|read|failed): o "simulado" fica no metadata
          // e no prefixo do wa_message_id. (1ª versão gravava 'simulado' e o insert caía calado.)
          status_entrega: "sent",
          metadata: { origem: origem ?? "ia", simulado: true, ensaio: "faixa_silenciosa", template_lang: template_lang ?? null },
        });
        if (silErr) {
          console.error("[crm-whatsapp-send] faixa silenciosa: insert erro:", silErr.message);
          return json({ error: `faixa silenciosa: ${silErr.message}` }, 422);
        }
        if (tipo === "template") {
          const remoteJidSil = `${canonicalConversationPhone(telefone)}@s.whatsapp.net`;
          await admin.from("cliente_ppg_mensagens_sdr").insert({
            remotejid: remoteJidSil,
            conversation_history: falaDeModelo(conteudoSil),
            timestamp: nowSil,
          });
        }
        console.log(`[crm-whatsapp-send] faixa silenciosa: ${tipo} para ${to} gravado sem envio (${waMsgIdSil})`);
        return json({ success: true, wa_message_id: waMsgIdSil, sent_at: nowSil, wa_account_id: wa_account_id ?? null, simulado: true });
      }
    } catch (e) {
      console.error("[crm-whatsapp-send] faixa silenciosa: falha ao consultar a lista, seguindo com envio normal:", e);
    }

    // Origem da mensagem (colore o chat): 'humano' quando a chamada vem de um USUÁRIO
    // logado (atendente no CRM). O agente João e automações chamam com o SERVICE_ROLE
    // (Bearer) — esses NÃO são humano. Detecta pelo JWT do header, então vale pra
    // qualquer atendente mesmo com o front antigo em cache (não depende do composer
    // mandar `origem`). Template é resolvido à parte no espelho (tipo='template').
    let origemFinal: string | null = origem ? String(origem) : null;
    // QUEM enviou (humano): resolve SEMPRE o usuário do JWT — também quando o composer já
    // mandou origem='humano' — pra carimbar o nome do atendente na mensagem (balão rosa).
    let enviadoPorId: string | null = null;
    let enviadoPorNome: string | null = null;
    const authToken = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    {
      if (authToken && authToken !== SERVICE_ROLE) {
        try {
          const { data: u } = await admin.auth.getUser(authToken);
          if (u?.user?.id) {
            enviadoPorId = u.user.id;
            if (!origemFinal) origemFinal = "humano";
          }
        } catch { /* token não-usuário (anon/serviço): não é humano */ }
      }
      if (!enviadoPorId) {
        enviadoPorId = await autorDaMensagemAgendada(admin, {
          serviceRole: authToken === SERVICE_ROLE,
          mensagemId: mensagem_agendada_id, telefone: to, origem: origemFinal,
          fluxoId: fluxo_id, automacaoId: sac_v2_automacao_id,
        });
        if (enviadoPorId) origemFinal = "humano";
      }
    }
    if (enviadoPorId) {
      try {
        const { data: prof } = await admin.from("profiles").select("name").eq("id", enviadoPorId).maybeSingle();
        enviadoPorNome = (prof?.name ?? "").trim() || null;
      } catch { /* perfil indisponível — segue sem nome */ }
    }
    // ⚖️ Aluno Jurídico não recebe mensagem automática (29/12/2026). Só depois de saber quem
    // enviou: atendente e mensagem agendada por alguém da equipe passam. Ver juridico.ts.
    const motivoJuridico = await bloqueioJuridico(admin, { enviadoPorId, tipo, telefone: to });
    if (motivoJuridico) {
      console.log(`[crm-whatsapp-send] bloqueado (jurídico): ${tipo} para ${to}`);
      return json({ error: motivoJuridico, bloqueado: "aluno_juridico" }, 409);
    }
    const textoVozIa = textoVozIaParaPersistir({
      tipo, origem: origemFinal, conteudo, enviadoPorId,
      chamadaServico: Boolean(SERVICE_ROLE) && authToken === SERVICE_ROLE,
    });

    // ── Rota provider-agnóstica (Uazapi etc.) ────────────────────────────────
    // Roteamento de canal (prioridade): (1) wa_conexao_id explícito → linha web;
    // (2) wa_account_id explícito → conta Meta (ex.: botão "Testar") — NUNCA sobreposto;
    // (3) nenhum → AUTO-DETECTA pela última mensagem (CRM/SAC/Omnichat respondem no canal
    // certo sem passar nada). Conta/linha explícita SEMPRE ganha do auto-detect.
    // ⚠️ REAÇÃO sem linha explícita: o número é o da conversa da mensagem REAGIDA — de outro
    // número a Meta recusa (code 100). Ver linhaDaReacao.ts (16/10/2026).
    const linhaReacao = tipo === "reaction" && !wa_conexao_id && !wa_account_id
      ? await linhaDaMensagemReagida(admin, reaction_message_id)
      : null;
    const waAccountIdPedido = wa_account_id ?? linhaReacao?.waAccountId ?? null;
    let conexaoIdRota: string | null = wa_conexao_id ? String(wa_conexao_id) : (linhaReacao?.waConexaoId ?? null);
    if (!conexaoIdRota && !waAccountIdPedido) {
      let q = admin
        .from("crm_whatsapp_messages")
        .select("provider, wa_conexao_id")
        .order("created_at", { ascending: false })
        .limit(1);
      q = lead_id ? q.eq("lead_id", lead_id) : q.in("telefone", phoneVariants(telefone));
      const { data: lastRows } = await q;
      const last = (lastRows?.[0] ?? null) as { provider?: string; wa_conexao_id?: string } | null;
      if (last?.wa_conexao_id && last.provider && last.provider !== "meta") {
        conexaoIdRota = last.wa_conexao_id;
      }
    }
    if (conexaoIdRota) {
      return await enviarViaConexao(midia, admin, {
        conexaoId: conexaoIdRota, to, tipo, conteudo, anexo_url, filename, mime_type,
        lead_id, oportunidade_id, origemFinal, reaction_message_id, enviadoPorId, enviadoPorNome,
        textoVozIa, emLote: em_lote === true,
        aceitaEmAndamento: body?.aceita_em_andamento === true,
        fluxoId: fluxo_id ? String(fluxo_id) : null,
        sacV2AutomacaoId: sac_v2_automacao_id ? String(sac_v2_automacao_id) : null,
      });
    }

    // (Trava de frequência de template "1 por número a cada 24h" REMOVIDA a pedido do
    // diretor — templates podem ser enviados livremente. O parâmetro `forcar_template`
    // do body fica sem efeito, mantido só por compatibilidade com chamadas antigas.)

    // Busca conta WA ativa do CRM
    const { data: waRow, error: waErr } = await admin.rpc("get_crm_wa_account", {
      p_account_id: waAccountIdPedido,
    });
    if (waErr || !waRow || (Array.isArray(waRow) && waRow.length === 0)) {
      return json({ error: `Conta WhatsApp CRM não encontrada: ${waErr?.message ?? "nenhuma ativa"}` }, 500);
    }
    const wa = Array.isArray(waRow) ? waRow[0] : waRow;
    const { phone_number_id: phoneNumberId, access_token: accessToken, id: accountId } = wa;
    if (!phoneNumberId || !accessToken) {
      return json({ error: "Conta WA incompleta (falta phone_number_id ou access_token)" }, 500);
    }

    // Documento: resolve a URL do material pelo curso quando não veio explícita (IA manda só
    // o nome da pós; operador costuma mandar a URL direta do upload). Material em crm_materiais_pos.
    let docUrl = String(anexo_url ?? "").trim();
    let docFilename = String(filename ?? "").trim();
    if (tipo === "document" && !docUrl && String(curso ?? "").trim()) {
      // Match insensível a acento/caixa/espaço (a IA pode mandar "Sanidade Avícola" etc.).
      const norm = (s: string) =>
        [...s.normalize("NFD")].filter((ch) => { const n = ch.codePointAt(0); return n === undefined || n < 0x300 || n > 0x36f; }).join("").toLowerCase().replace(/\s+/g, " ").trim();
      const alvo = norm(String(curso));
      const { data: mats } = await admin
        .from("crm_materiais_pos")
        .select("curso, url, nome_arquivo")
        .eq("tipo", "cronograma")
        .eq("ativo", true);
      const mat = (mats ?? []).find((m: any) => norm(String(m.curso ?? "")) === alvo);
      if (mat?.url) {
        docUrl = String(mat.url);
        if (!docFilename) docFilename = String(mat.nome_arquivo ?? "");
      }
    }
    if (tipo === "document" && !docUrl) {
      return json({ error: `cronograma não encontrado para o curso '${curso ?? ""}'` }, 404);
    }
    if (!docFilename) {
      docFilename = tipo === "audio" ? "audio" : tipo === "sticker" ? "sticker.webp" : tipo === "image" ? "imagem.jpg" : tipo === "video" ? "video.mp4" : "documento.pdf";
    }

    // Monta payload Meta
    let waPayload: Record<string, unknown>;
    // media_id usado neste envio (document/image/video). Guardado pra, se a Meta recusar
    // o id (expirado/removido do lado dela), invalidar o cache e refazer por link.
    let mediaIdUsado: string | null = null;
    // Mídia do cabeçalho do template — capturada p/ persistir como anexo e a imagem
    // do template APARECER no chat (CRM + SAC via mirror), não só o texto do corpo.
    let templateHeaderMedia: { tipo: string; url: string; mime: string } | null = null;
    // Cabeçalho de template enviado por media_id: guardamos a URL/formato pra (a) persistir o
    // anexo no chat e (b) refazer por `link` se a Meta recusar o id.
    let headerMediaUrl: string | null = null;
    let headerMediaKey: string | null = null;
    let headerMediaId: string | null = null;
    // Forma do template NESTA conta (corpo + tipo do cabeçalho), resolvida no máximo 1x por
    // envio: decide se a mídia fixa pode ser injetada e ainda serve de corpo lá embaixo.
    let formaTemplate: { body_text: string | null; header_format: string | null } | null = null;
    if (tipo === "text") {
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: String(conteudo).slice(0, 4096), preview_url: true },
      };
    } else if (tipo === "template") {
      let comps = marcarComponentsDoModelo(sanitizarComponentsTemplate(template_components), utmWa);
      // LINK DA AGENDA DO COMERCIAL (16/11/2026). Modelo cujo botão de URL aponta para
      // /agendar-reuniao/{{1}} recebe AQUI o link do lead, assinado junto com o número que
      // está enviando — o mesmo motivo da mídia do cabeçalho logo abaixo: este é o ponto
      // único de todo envio, então vale para fluxo, automação, CRM v2, SAC e envio manual.
      // Modelo comum não passa por nada (a lista de modelos fica 60 s em memória).
      // Lead que já tem reunião marcada NÃO recebe o convite: a Meta recusaria o modelo sem
      // o parâmetro do botão, então o envio para aqui, com o motivo.
      const agenda = await linkDaAgendaNoEnvio(admin, {
        wabaId: wa.waba_id, template: template_name, contaId: accountId, leadId: lead_id, comps,
      });
      if (agenda.aplica) {
        if (!agenda.ok) {
          console.log(`[crm-whatsapp-send] ${template_name}: link da agenda não montado — ${agenda.erro}`);
          return json({ error: agenda.erro, codigo: "agenda_sem_link" }, 422);
        }
        comps = agenda.comps as any[];
      }
      // "Link de agendamento" no TEXTO (17/11/2026): a variável sai do banco com o link do
      // lead sem o número (o resolvedor não sabe por qual número o envio vai sair). Aqui o
      // link ganha o número que está enviando. Sem link no texto, nada é consultado; se a
      // troca falhar, o link segue como veio e abre a agenda do lead do mesmo jeito.
      comps = (await linkDeAgendamentoComNumero(admin, comps, accountId)) as any[];
      // Template com CABEÇALHO DE MÍDIA (IMAGE/VIDEO/DOCUMENT) EXIGE, em todo envio, o
      // componente de header com a mídia — senão a Meta recusa com 132012 ("header:
      // Format mismatch, expected IMAGE, received UNKNOWN"). O nosso envio só monta o
      // `body`; então injetamos aqui, no ponto ÚNICO, a mídia FIXA configurada por
      // template (crm_whatsapp_template_media) quando o chamador não mandou um header.
      // Cobre composer, automações e fluxos (o dispatcher reusa esta edge).
      const jaTemHeader = comps.some((c: any) => String(c?.type ?? "").toLowerCase() === "header");
      if (!jaTemHeader) {
        const overrideUrl = String(header_media_url ?? "").trim();
        let hdrUrl = "";
        let hdrFmt = "";
        // Nome que o lead vê no cartão do PDF, quando o modelo define um (27/11/2026).
        let hdrNomeExibido = "";
        if (overrideUrl) {
          // Override por envio: usa a URL passada (fluxo/automação escolheu a imagem).
          // Formato vem explícito ou é derivado da extensão (default IMAGE).
          hdrUrl = overrideUrl;
          hdrFmt =
            String(header_media_format ?? "").toUpperCase() ||
            (/\.(mp4|3gp|mov)(\?|$)/i.test(overrideUrl)
              ? "VIDEO"
              : /\.(pdf)(\?|$)/i.test(overrideUrl)
                ? "DOCUMENT"
                : "IMAGE");
        } else {
          // Sem override: mídia FIXA configurada por template (crm_whatsapp_template_media).
          const { data: media } = await admin
            .from("crm_whatsapp_template_media")
            // `*` de propósito: `nome_exibido` nasceu em 27/11/2026 e a edge não pode ficar
            // sem cabeçalho se subir antes da migration.
            .select("*")
            .eq("template_name", template_name)
            .maybeSingle();
          if (media?.media_url && media?.header_format) {
            hdrUrl = String(media.media_url);
            hdrFmt = String(media.header_format).toUpperCase();
            hdrNomeExibido = String((media as { nome_exibido?: unknown }).nome_exibido ?? "").trim();
          }
        }
        if (hdrUrl) {
          // ⚠️ Antes de injetar, confere a forma do template NESTA conta. A mídia fixa é
          // global POR NOME e o mesmo nome tem formas diferentes em cada WABA (num tem
          // cabeçalho de vídeo, no outro não tem cabeçalho nenhum). Injetar header em
          // template SEM cabeçalho faz a Meta recusar o disparo inteiro com (#132018)
          // "header: Template does not contain title component, no parameters allowed"
          // — 1.600+ falhas em 7 dias (prova_01/02/06/07, 2026-08-28).
          // Forma desconhecida (Meta fora do ar / template não listado) ⇒ injeta como antes,
          // pra não derrubar quem hoje funciona.
          formaTemplate = await formaDoTemplateNaConta(admin, wa, accessToken, String(template_name));
          const fmtReal = formaTemplate.header_format;
          if (fmtReal && !["IMAGE", "VIDEO", "DOCUMENT"].includes(fmtReal)) {
            console.log(
              `[crm-whatsapp-send] header NÃO injetado: ${template_name} em "${wa.nome}" tem cabeçalho ${fmtReal} — a mídia veio de um xará em outra WABA`,
            );
            hdrUrl = "";
          } else if (fmtReal && fmtReal !== hdrFmt) {
            // Cabeçalho de mídia, mas de OUTRO tipo do que está cadastrado: o arquivo tende
            // a não casar e a Meta responde 132012. Envia mesmo assim (a etiqueta na nossa
            // tabela pode estar velha), mas deixa o motivo no log.
            console.log(
              `[crm-whatsapp-send] ⚠️ ${template_name} em "${wa.nome}": cabeçalho real é ${fmtReal} e a mídia fixa está como ${hdrFmt}`,
            );
          }
        }
        if (hdrUrl) {
          const key = hdrFmt === "VIDEO" ? "video" : hdrFmt === "DOCUMENT" ? "document" : "image";
          // Cabeçalho por media_id, MESMO motivo do document/image/video soltos: por `link`
          // a Meta baixa o arquivo do nosso storage a CADA envio e, em volume, passa a
          // recusar — 739 falhas 131053 em 1.600 envios (46%) num reenvio de imagem de
          // 658 KB com URL sadia (2026-07-30). Com id ela não baixa nada: 1 upload por
          // (arquivo × número). Upload falhou ⇒ `link`, o comportamento antigo.
          const mime = key === "video" ? "video/mp4" : key === "document" ? "application/pdf" : "image/jpeg";
          // Nome do arquivo: o que o chamador mandou, senão o basename da URL (sem query
          // e com %20 e afins decodificados). É o que o WhatsApp exibe no card do PDF.
          const nomeDaUrl = (() => {
            try {
              const p = decodeURIComponent(new URL(hdrUrl).pathname.split("/").pop() ?? "");
              return p.trim();
            } catch { return ""; }
          })();
          const extPadrao = key === "video" ? "header.mp4" : key === "document" ? "header.pdf" : "header.jpg";
          // Ordem: o que o chamador mandou → o nome definido no modelo (`nome_exibido`, só PDF:
          // "Cronograma - Pós em Cannabis….pdf" em vez de "cannabis-medicinal.pdf") → o da URL.
          const nomeArq = String(header_media_filename ?? "").trim()
            || (key === "document" ? hdrNomeExibido : "") || nomeDaUrl || extPadrao;
          headerMediaUrl = hdrUrl;
          headerMediaKey = key;
          const midiaHdr = await resolverMediaId(midia, admin, phoneNumberId, accessToken, hdrUrl, mime, nomeArq);
          // Cabeçalho apontando pra arquivo apagado: por `link` a Meta recusa igual (131053 /
          // 132012) e o disparo inteiro sai "enviado" mentindo. Aborta e alerta.
          if (midiaHdr.origemMorta) {
            return await abortarPorAnexoMorto(admin, accountId, hdrUrl, nomeArq, midiaHdr.origemMorta);
          }
          headerMediaId = midiaHdr.mediaId;
          // ⚠️ `filename` é SÓ do document: mandar em image/video faz a Meta recusar o
          // parâmetro. Sem ele no document, o card chega como "Sem título".
          const midiaHeader: Record<string, unknown> = headerMediaId ? { id: headerMediaId } : { link: await midia.paraTerceiros(hdrUrl) };
          if (key === "document") midiaHeader.filename = nomeArq;
          comps.push({
            type: "header",
            parameters: [{ type: key, [key]: midiaHeader }],
          });
        }
      }
      // Captura a mídia do cabeçalho (injetada acima OU já vinda do chamador) p/ o anexo.
      const headerComp = comps.find((c: any) => String(c?.type ?? "").toLowerCase() === "header");
      const hp: any = Array.isArray(headerComp?.parameters) ? headerComp.parameters[0] : null;
      const ht = String(hp?.type ?? "").toLowerCase();
      // `link` some quando mandamos por media_id — aí a URL de origem vem de headerMediaUrl,
      // senão o anexo não é persistido e a mídia do template não aparece no chat.
      const hlink = (ht ? hp?.[ht]?.link : null) ?? (ht && ht === headerMediaKey ? headerMediaUrl : null);
      if (hlink && (ht === "image" || ht === "video" || ht === "document")) {
        templateHeaderMedia = {
          tipo: ht,
          url: String(hlink),
          mime: ht === "image" ? "image/jpeg" : ht === "video" ? "video/mp4" : "application/pdf",
        };
      }
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "template",
        template: {
          name: template_name,
          language: { code: template_lang || "pt_BR" },
          // IDs aqui só podem ter sido gerados pelo servidor: o corpo original
          // já passou por componentes() antes de qualquer operação privilegiada.
          components: await midia.componentes(comps, true),
        },
      };
    } else if (tipo === "document") {
      // PDF/arquivo por URL pública (Storage do Supabase, Drive, site…). caption = conteudo (opcional).
      // Preferimos media_id (a Meta NÃO baixa a URL ⇒ imune ao 131053); link é o fallback.
      const caption = String(conteudo ?? "").trim();
      const midiaDoc = await resolverMediaId(
        midia, admin, phoneNumberId, accessToken, docUrl,
        String(mime_type ?? "").trim() || "application/pdf", docFilename || "documento.pdf",
      );
      if (midiaDoc.origemMorta) {
        return await abortarPorAnexoMorto(admin, accountId, docUrl, docFilename, midiaDoc.origemMorta);
      }
      mediaIdUsado = midiaDoc.mediaId;
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "document",
        document: {
          ...(mediaIdUsado ? { id: mediaIdUsado } : { link: await midia.paraTerceiros(docUrl) }),
          filename: docFilename,
          ...(caption ? { caption: caption.slice(0, 1024) } : {}),
        },
      };
    } else if (tipo === "image") {
      // Imagem INLINE (não vira "arquivo"): type=image + caption opcional. Meta aceita
      // jpeg/png por URL pública.
      const caption = String(conteudo ?? "").trim();
      const midiaImg = await resolverMediaId(
        midia, admin, phoneNumberId, accessToken, docUrl,
        String(mime_type ?? "").trim() || "image/jpeg", docFilename || "imagem.jpg",
      );
      if (midiaImg.origemMorta) {
        return await abortarPorAnexoMorto(admin, accountId, docUrl, docFilename, midiaImg.origemMorta);
      }
      mediaIdUsado = midiaImg.mediaId;
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "image",
        image: {
          ...(mediaIdUsado ? { id: mediaIdUsado } : { link: await midia.paraTerceiros(docUrl) }),
          ...(caption ? { caption: caption.slice(0, 1024) } : {}),
        },
      };
    } else if (tipo === "video") {
      // Vídeo INLINE (player no WhatsApp, não "arquivo"): type=video + caption opcional.
      // Meta aceita mp4/3gp por URL pública (codec H.264 + AAC). Sem branch próprio, o
      // vídeo era enviado como `document` e chegava como arquivo pra baixar.
      const caption = String(conteudo ?? "").trim();
      const midiaVid = await resolverMediaId(
        midia, admin, phoneNumberId, accessToken, docUrl,
        String(mime_type ?? "").trim() || "video/mp4", docFilename || "video.mp4",
      );
      if (midiaVid.origemMorta) {
        return await abortarPorAnexoMorto(admin, accountId, docUrl, docFilename, midiaVid.origemMorta);
      }
      mediaIdUsado = midiaVid.mediaId;
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "video",
        video: {
          ...(mediaIdUsado ? { id: mediaIdUsado } : { link: await midia.paraTerceiros(docUrl) }),
          ...(caption ? { caption: caption.slice(0, 1024) } : {}),
        },
      };
    } else if (tipo === "audio") {
      // OGG/Opus → MENSAGEM DE VOZ (forma de onda) só se enviado por `audio.id` (mídia
      // carregada no /media); por `audio.link` a Meta renderiza como "arquivo de áudio".
      // Sobe o OGG e manda por id; qualquer falha cai no link (vira arquivo, mas envia).
      // `voice: true` é o flag OFICIAL da Cloud API que faz o áudio virar NOTA DE VOZ
      // (forma de onda) em vez de "arquivo de áudio". Exige OGG/Opus e mídia carregada
      // (audio.id). Ver doc Meta "Audio messages".
      const ehOgg = /audio\/ogg/i.test(String(mime_type ?? "")) || /\.ogg(\?|$)/i.test(docUrl);
      let audioObj: Record<string, unknown> = { link: await midia.paraTerceiros(docUrl) };
      if (ehOgg) {
        // ⚠️ Pelo CACHE de media_id, como documento/imagem/vídeo (17/09/2026). Até aqui o
        // áudio chamava `metaUploadMedia` direto: baixava o OGG do storage e subia pra Meta
        // A CADA envio. No 1:1 ninguém notava; no envio em lote do SAC 2.0 o MESMO áudio ia
        // para dezenas de pessoas e cada uma pagava o upload inteiro — medido: 32 áudios em
        // 140,96 s (4,32 s por mensagem), com a tela do atendente esperando. Agora é 1 upload
        // por (arquivo × número) e o resto reusa o id. Áudio gravado na conversa tem URL
        // única: custa 1 select + 1 upsert a mais, e nada muda no resultado.
        // Se a Meta recusar o id, a rede de segurança lá embaixo (`mediaIdUsado`) invalida
        // o cache e refaz por link — que mantém o `voice: true`.
        const midiaAud = await resolverMediaId(
          midia, admin, phoneNumberId, accessToken, docUrl, "audio/ogg", docFilename || "audio.ogg",
        );
        // Origem 4xx: o áudio não existe mais — por link a Meta falha do mesmo jeito.
        if (midiaAud.origemMorta) {
          return await abortarPorAnexoMorto(admin, accountId, docUrl, docFilename, midiaAud.origemMorta);
        }
        mediaIdUsado = midiaAud.mediaId;
        audioObj = mediaIdUsado ? { id: mediaIdUsado, voice: true } : { link: await midia.paraTerceiros(docUrl), voice: true };
      }
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "audio",
        audio: audioObj,
      };
    } else if (tipo === "sticker") {
      // Figurinha: webp estático (512x512, <100KB) ou animado (<500KB).
      // Por media_id, MESMO motivo do document/image/vídeo: por `link` a Meta baixa o
      // arquivo do nosso storage a CADA envio e o 131053 ("Downloading media from
      // weblink failed") é INTERMITENTE — e cresce com o tamanho. Medido em 2026-08-24
      // sobre o histórico real: figurinha ≤ 100 KB teve 1.512 envios e ZERO 131053;
      // acima de 100 KB, 91 falhas em 403 envios (a de 709 KB falhou 29 de 34 vezes).
      // O MESMO arquivo ora ia, ora não — é o download da Meta expirando, não a arte.
      // Foi o último tipo de mídia que ainda ia por link; agora nenhum vai.
      const midiaFig = await resolverMediaId(
        midia, admin, phoneNumberId, accessToken, docUrl, "image/webp", docFilename || "sticker.webp",
      );
      if (midiaFig.origemMorta) {
        return await abortarPorAnexoMorto(admin, accountId, docUrl, docFilename, midiaFig.origemMorta);
      }
      mediaIdUsado = midiaFig.mediaId;
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "sticker",
        sticker: mediaIdUsado ? { id: mediaIdUsado } : { link: await midia.paraTerceiros(docUrl) },
      };
    } else if (tipo === "reaction") {
      // Reação a uma mensagem existente: emoji em `conteudo`, alvo em reaction_message_id.
      waPayload = {
        messaging_product: "whatsapp",
        to,
        type: "reaction",
        reaction: { message_id: String(reaction_message_id), emoji: String(conteudo) },
      };
    } else if (tipo === "interactive") {
      // Mensagem interativa de SESSÃO (botões de resposta / lista). Só é entregue dentro
      // da janela de 24h aberta — fora dela a Meta recusa (use template). Limites da Meta:
      // botão title ≤ 20; lista: rótulo ≤ 20, título da linha ≤ 24, descrição ≤ 72, até 10 linhas.
      const bodyText = String(conteudo).slice(0, 1024);
      const footerText = String(interactive_footer ?? "").trim();
      const footerObj = footerText ? { footer: { text: footerText.slice(0, 60) } } : {};
      if (botaoDeLink) {
        waPayload = { messaging_product: "whatsapp", to, type: "interactive", interactive: interativoDoBotaoDeLink(botaoDeLink) };
      } else if (interactive_tipo === "button") {
        const buttons = (interactive_buttons as any[]).slice(0, 3).map((b, i) => ({
          type: "reply",
          reply: {
            id: String(b?.id ?? `btn_${i + 1}`).slice(0, 256),
            title: String(b?.title ?? "").slice(0, 20),
          },
        }));
        waPayload = {
          messaging_product: "whatsapp",
          to,
          type: "interactive",
          interactive: { type: "button", body: { text: bodyText }, ...footerObj, action: { buttons } },
        };
      } else {
        const sections = (interactive_sections as any[]).map((s, si) => ({
          ...(String(s?.title ?? "").trim() ? { title: String(s.title).slice(0, 24) } : {}),
          rows: (Array.isArray(s?.rows) ? s.rows : []).map((r: any, ri: number) => ({
            id: String(r?.id ?? `row_${si + 1}_${ri + 1}`).slice(0, 200),
            title: String(r?.title ?? "").slice(0, 24),
            ...(String(r?.description ?? "").trim() ? { description: String(r.description).slice(0, 72) } : {}),
          })),
        }));
        waPayload = {
          messaging_product: "whatsapp",
          to,
          type: "interactive",
          interactive: {
            type: "list",
            body: { text: bodyText },
            ...footerObj,
            action: { button: String(interactive_list_button).slice(0, 20), sections },
          },
        };
      }
    } else {
      return json({ error: `tipo '${tipo}' não suportado (use text, template, document, image, video, audio, sticker, reaction ou interactive)` }, 400);
    }

    console.log("[crm-whatsapp-send] -> Meta:", JSON.stringify(waPayload));

    const postMeta = (payload: Record<string, unknown>) =>
      fetch(`${META_GRAPH}/${phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

    let r = await postMeta(waPayload);
    let waResp = await r.json().catch(() => ({}));

    // media_id recusado (expirou/sumiu do lado da Meta) ⇒ invalida o cache e refaz por LINK.
    // Sem isso, um id morto derrubaria TODOS os envios daquele arquivo — pior que o 131053
    // que este caminho veio corrigir.
    if (!r.ok && mediaIdUsado) {
      console.warn("[crm-whatsapp-send] Meta recusou media_id, refazendo por link:", JSON.stringify(waResp?.error ?? {}));
      await invalidarMediaId(admin, docUrl, phoneNumberId);
      const obj = (waPayload as any)[tipo as string];
      if (obj && typeof obj === "object") { delete obj.id; obj.link = await midia.paraTerceiros(docUrl); }
      mediaIdUsado = null;
      r = await postMeta(waPayload);
      waResp = await r.json().catch(() => ({}));
    }
    // Mesma rede de segurança para o CABEÇALHO do template (id em `components`, não no topo
    // do payload — o bloco acima não o alcança).
    if (!r.ok && headerMediaId && headerMediaUrl && headerMediaKey) {
      console.warn("[crm-whatsapp-send] Meta recusou media_id do header, refazendo por link:", JSON.stringify(waResp?.error ?? {}));
      await invalidarMediaId(admin, headerMediaUrl, phoneNumberId);
      const hc = ((waPayload as any)?.template?.components ?? []).find(
        (c: any) => String(c?.type ?? "").toLowerCase() === "header",
      );
      const hpar = Array.isArray(hc?.parameters) ? hc.parameters[0] : null;
      if (hpar?.[headerMediaKey]) hpar[headerMediaKey] = { link: await midia.paraTerceiros(headerMediaUrl) };
      headerMediaId = null;
      r = await postMeta(waPayload);
      waResp = await r.json().catch(() => ({}));
    }
    console.log("[crm-whatsapp-send] <- Meta status:", r.status);

    // 130429 = teto de vazão do número na Meta. É transitório e a Meta NÃO aceitou (não há
    // wamid), então reenviar não duplica. Quem pediu (a fila) reagenda; aqui nada é gravado.
    if (!r.ok && adiar_rate_limit === true && Number(waResp?.error?.code) === 130429) {
      console.warn("[crm-whatsapp-send] 130429 adiado para nova tentativa da fila:", mensagem_agendada_id ?? "-");
      return json({
        error: waResp?.error?.message || "Rate limit hit",
        meta_code: 130429,
        reagendavel: true,
        status: r.status,
      }, 422);
    }

    const waMsgId = waResp?.messages?.[0]?.id ?? null;
    const nowIso = new Date().toISOString();

    // Resolve o TEXTO do template p/ aparecer no chat e SEMPRE semear o histórico do agente.
    // Prioridade: (1) template custom do CRM (crm_mensagem_templates); (2) cache dos corpos
    // aprovados da Meta (crm_whatsapp_template_bodies); (3) busca na Meta 1x e cacheia (num
    // disparo, só o 1º envio do template busca; os demais leem do cache). Sem corpo em lugar
    // nenhum -> placeholder "[template] <nome>" no seed.
    let templateTexto: string | null = null;
    if (tipo === "template") {
      let corpo: string | null = null;
      let corpoVencido: string | null = null;
      const { data: tpl } = await admin
        .from("crm_mensagem_templates")
        .select("conteudo")
        .eq("nome", template_name)
        .maybeSingle();
      if (tpl?.conteudo) corpo = String(tpl.conteudo);
      // A checagem do cabeçalho lá em cima já trouxe corpo + forma desta conta: reusa.
      if (!corpo && formaTemplate?.body_text) corpo = String(formaTemplate.body_text);
      if (!corpo) {
        // ⚠️ Cache é POR CONTA: o mesmo NOME tem corpo (e nº de variáveis) diferente em cada
        // WABA. Buscar só pelo nome pegava o corpo da outra conta e gravava no chat um texto
        // com as variáveis deslocadas — mensagem que o lead nunca recebeu (caso 2026-07-21,
        // lembrete_1_hora_antes_utility: cache do Wellinton [4 vars] × template novo [3 vars]).
        const { data: cache } = await admin
          .from("crm_whatsapp_template_bodies")
          .select("body_text, atualizado_em")
          .eq("template_name", template_name)
          .eq("wa_account_id", wa.id)
          .maybeSingle();
        if (cache?.body_text) {
          corpo = String(cache.body_text);
          // Vencido ⇒ tenta a Meta abaixo; se ela falhar, fica o corpo do cache.
          if (cacheTemplateVencido(cache.atualizado_em)) corpoVencido = corpo;
        }
      }
      if (corpoVencido) corpo = null;
      if (!corpo && wa.waba_id) {
        // Busca o corpo aprovado na Meta (1x) e cacheia para os próximos envios.
        try {
          const tr = await fetch(
            `${META_GRAPH}/${wa.waba_id}/message_templates?name=${encodeURIComponent(String(template_name))}&fields=name,components&limit=50`,
            { headers: { Authorization: `Bearer ${accessToken}` } },
          );
          const tj: any = await tr.json().catch(() => ({}));
          const arr = Array.isArray(tj?.data) ? tj.data : [];
          // Nome EXATO: `name=` na Meta casa por prefixo e o vizinho (`..._utility`) tem
          // outro corpo — cachear o do xará escrevia no chat uma mensagem que não foi enviada.
          const match = arr.find((t: any) => t?.name === template_name);
          const compsMeta = Array.isArray(match?.components) ? match.components : [];
          const bodyComp = compsMeta.find((c: any) => String(c?.type ?? "").toUpperCase() === "BODY");
          const bodyText = String(bodyComp?.text ?? "");
          if (bodyText) {
            corpo = bodyText;
            // Grava também a FORMA do cabeçalho: é o que impede a mídia fixa de um xará em
            // outra WABA de ser injetada no próximo envio (ver formaDoTemplateNaConta).
            const headerComp = compsMeta.find((c: any) => String(c?.type ?? "").toUpperCase() === "HEADER");
            await admin.from("crm_whatsapp_template_bodies")
              .upsert(
                {
                  template_name,
                  wa_account_id: wa.id,
                  body_text: bodyText,
                  header_format: headerComp ? String(headerComp?.format ?? "TEXT").toUpperCase() : "NONE",
                  atualizado_em: new Date().toISOString(),
                },
                { onConflict: "template_name,wa_account_id" },
              );
          }
        } catch (e: any) {
          console.log("[crm-whatsapp-send] fetch corpo template falhou:", e?.message);
        }
      }
      if (!corpo && corpoVencido) corpo = corpoVencido;
      // Renderiza com os componentes JÁ saneados, p/ o texto persistido bater com o enviado.
      if (corpo) templateTexto = renderTemplate(corpo, marcarComponentsDoModelo(sanitizarComponentsTemplate(template_components), utmWa));
    }

    // Conteúdo persistido (texto real do template quando temos o corpo; caption/nome do doc).
    // reaction usa o marcador [reacao]<emoji> — o chat e o preview renderizam como reação.
    let conteudoPersist: string;
    if (tipo === "text") conteudoPersist = String(conteudo);
    else if (tipo === "template") conteudoPersist = templateTexto ?? `[template] ${template_name}`;
    else if (tipo === "audio") conteudoPersist = textoVozIa;
    else if (tipo === "sticker") conteudoPersist = "";
    else if (tipo === "image" || tipo === "video") conteudoPersist = String(conteudo ?? "").trim(); // legenda (ou vazio)
    else if (tipo === "reaction") conteudoPersist = `[reacao]${String(conteudo)}`;
    else if (botaoDeLink) conteudoPersist = textoDoBotaoDeLink(botaoDeLink);
    else if (tipo === "interactive") {
      // No thread, mostra o corpo + as opções enviadas (os botões/lista em si só aparecem
      // no WhatsApp do contato), pra o operador ver o que mandou.
      const opcoes =
        interactive_tipo === "button"
          ? (interactive_buttons as any[]).map((b) => `▸ ${String(b?.title ?? "").trim()}`)
          : (interactive_sections as any[]).flatMap((s) =>
              (Array.isArray(s?.rows) ? s.rows : []).map((r: any) => `▸ ${String(r?.title ?? "").trim()}`),
            );
      conteudoPersist = `${String(conteudo).trim()}${opcoes.length ? `\n\n${opcoes.join("\n")}` : ""}`;
    }
    else conteudoPersist = String(conteudo ?? "").trim() || `[documento] ${docFilename}`;

    // Anexo (pra renderizar no chat — o CrmChatPanel lê crm_whatsapp_messages.anexos)
    const anexosPersist =
      tipo === "document"
        ? [{
            tipo: "document",
            mime_type: String(mime_type ?? "application/pdf"),
            url: docUrl,
            filename: docFilename,
          }]
        : tipo === "audio"
        ? [{
            tipo: "audio",
            mime_type: String(mime_type ?? "audio/mp4"),
            url: docUrl,
            filename: docFilename,
          }]
        : tipo === "sticker"
        ? [{
            tipo: "sticker",
            mime_type: String(mime_type ?? "image/webp"),
            url: docUrl,
            filename: docFilename,
          }]
        : tipo === "image"
        ? [{
            tipo: "image",
            mime_type: String(mime_type ?? "image/jpeg"),
            url: docUrl,
            filename: docFilename,
          }]
        : tipo === "video"
        ? [{
            tipo: "video",
            mime_type: String(mime_type ?? "video/mp4"),
            url: docUrl,
            filename: docFilename,
          }]
        // Template com cabeçalho de MÍDIA: persiste a imagem/vídeo/PDF do header como
        // anexo pra ela APARECER no chat (CRM + SAC via mirror), além do texto do corpo.
        : tipo === "template" && templateHeaderMedia
        ? [{
            tipo: templateHeaderMedia.tipo,
            mime_type: templateHeaderMedia.mime,
            url: templateHeaderMedia.url,
            filename:
              templateHeaderMedia.tipo === "image" ? "header.jpg"
              : templateHeaderMedia.tipo === "video" ? "header.mp4"
              : "header.pdf",
          }]
        : botaoDeLink
        ? anexoDoBotaoDeLink(botaoDeLink)
        // text/template(sem mídia)/reaction/interactive (botões e lista) não têm anexo: [] (default da
        // coluna, jsonb NOT NULL DEFAULT '[]') — nunca null, pra casar com o contrato.
        : [];

    // Persiste mensagem no CRM
    const { error: msgErr } = await admin.from("crm_whatsapp_messages").insert({
      wa_account_id: accountId,
      lead_id: lead_id ?? null,
      oportunidade_id: oportunidade_id ?? null,
      telefone: to,
      direcao: "outbound",
      tipo,
      conteudo: conteudoPersist,
      anexos: anexosPersist,
      template_name: tipo === "template" ? template_name : null,
      wa_message_id: waMsgId,
      status_entrega: r.ok ? "sent" : "failed",
      erro: r.ok ? null : { status: r.status, meta_response: waResp },
      metadata: {
        payload_enviado: waPayload,
        ...(origemFinal ? { origem: origemFinal } : {}),
        ...(em_lote === true ? { em_lote: true } : {}),
        ...(fluxo_id ? { fluxo_id: String(fluxo_id) } : {}),
        ...(mensagem_agendada_id ? { mensagem_agendada_id: String(mensagem_agendada_id) } : {}),
        ...(sac_v2_automacao_id ? { sac_v2_automacao_id: String(sac_v2_automacao_id) } : {}),
        ...(enviadoPorId ? { enviado_por_id: enviadoPorId, enviado_por_nome: enviadoPorNome } : {}),
      },
    });
    if (msgErr) console.error("[crm-whatsapp-send] insert erro:", msgErr.message);

    // Semeia o histórico do agente com o template enviado (role=assistant) — contexto da IA.
    // SEMPRE que o envio à Meta deu OK: usa o texto real quando temos o corpo (custom/cache/
    // Meta), senão um marcador "[template] <nome>" (a IA ao menos sabe que um template saiu).
    if (tipo === "template" && r.ok) {
      const remoteJid = `${canonicalConversationPhone(telefone)}@s.whatsapp.net`;
      const conteudoSeed = templateTexto ?? `[template] ${template_name}`;
      const { error: histErr } = await admin.from("cliente_ppg_mensagens_sdr").insert({
        remotejid: remoteJid,
        conversation_history: falaDeModelo(conteudoSeed),
        timestamp: nowIso,
      });
      if (histErr) console.error("[crm-whatsapp-send] hist sdr erro:", histErr.message);
    }

    // Documento enviado por HUMANO (SDR no chat) → semeia o histórico do agente com um
    // marcador (role=assistant), pra IA saber que houve uma tentativa de envio e não
    // duplicar sem necessidade quando despausarem (pedido 2026-07-03: "eles pausam pra
    // mandar o cronograma e a IA não fica sabendo"). Turnos assistant consecutivos são
    // FUNDIDOS pelos sanitizadores do agente (limparParaRouter/sanitizarHistorico), então
    // o marcador não quebra a alternância de roles da Claude API. Documento enviado pela
    // PRÓPRIA IA (tool envia_informacoes) NÃO semeia aqui — o contexto já chega pelo
    // tool_result (cronograma_enviado), semear de novo duplicaria.
    if (tipo === "document" && r.ok && origemFinal === "humano") {
      const remoteJid = `${canonicalConversationPhone(telefone)}@s.whatsapp.net`;
      const nomeDoc = docFilename || "documento";
      const quem = enviadoPorNome ? `O atendente humano ${enviadoPorNome}` : "Um atendente humano";
      const { error: histErr } = await admin.from("cliente_ppg_mensagens_sdr").insert({
        remotejid: remoteJid,
        conversation_history: {
          role: "assistant",
          content: `[ATENDIMENTO_HUMANO] ${quem} solicitou o envio do documento "${nomeDoc}" pelo WhatsApp. Id: ${waMsgId ?? 'indisponível'}. Aceite não comprova entrega nem abertura. Consulte o status atual; novo pedido ou dificuldade de acesso permite reenvio.`,
        },
        timestamp: nowIso,
      });
      if (histErr) console.error("[crm-whatsapp-send] hist sdr (doc humano) erro:", histErr.message);
    }

    if (!r.ok) {
      const errMsg =
        waResp?.error?.message ||
        waResp?.error?.error_user_msg ||
        `Meta API ${r.status}`;
      console.error("[crm-whatsapp-send] Meta erro:", r.status, JSON.stringify(waResp));
      // meta_code permite ao front traduzir o erro pra uma mensagem específica
      // (190 = token, 131047 = janela 24h, 1 = instabilidade da Meta, etc.)
      // 422 (NUNCA 502/504): o Cloudflare engole 502/504 da origem sem CORS.
      return json({
        error: errMsg,
        meta_code: waResp?.error?.code ?? null,
        meta_subcode: waResp?.error?.error_subcode ?? null,
        status: r.status,
      }, 422);
    }

    return json({
      success: true,
      wa_message_id: waMsgId,
      sent_at: nowIso,
      wa_account_id: accountId,
    });
  } catch (e) {
    if (e instanceof AcessoNegado) return respostaAcessoNegado(e, corsHeaders);
    if (e instanceof MidiaInvalida) return json({ error: e.message }, 403);
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[crm-whatsapp-send] fatal:", msg);
    return json({ error: "erro interno ao enviar mensagem" }, 500);
  }
});
