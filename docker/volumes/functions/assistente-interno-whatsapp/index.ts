// ============================================================================
// ASSISTENTE INTERNO (WhatsApp dos donos Rafael + Welinton) — edge standalone.
// 100% ISOLADO do comercial/João IA: linha própria (Uazapi), tabelas próprias
// (assistente_*), chave/modelo próprios. NUNCA escreve em crm_whatsapp_messages /
// sac_* / leads, nem chama crm-whatsapp-send. Deploy por git push (deploy-edges.yml).
// ============================================================================
import { getWaProvider } from "../_shared/waProviders.ts";
import {
  makeAdmin, canon, resolverDono, claimInbound, atualizarConteudoInbound, logMensagem, historicoRecente, tel,
  type Ctx,
} from "./db.ts";
import { carregarLinha, enviarTexto, baixarImagem, baixarAudioBytes, baixarVideoBytes, baixarDocumento, type LinhaWa } from "./wa.ts";
import { MAX_BYTES_AUDIO_CURTO, transcreverBytes } from "./transcrever.ts";
import { enfileirarTranscricao, enfileirarReuniaoAudio, processarTranscricoes } from "./transcricao.ts";
import { processarAgendaEntrevistas } from "./entrevistas.ts";
import { processarAlertaIa } from "./alertaIaTick.ts";
import { processarAlertaInstagram } from "./alertaInstagramTick.ts";
import { processarRoteiroConteudo } from "./roteiroConteudoTick.ts";
import { processarRelatoriosGrupo } from "./relatoriosGrupoTick.ts";
import { processarRelatorioTime } from "./relatorioTimeTick.ts";
import { processarNumerosDia } from "./numerosDiaTick.ts";
import { processarAvisosTarefas, sugerirParaTarefa } from "./avisosTarefasTick.ts";
import { previaAvisosPessoais, processarAvisosPessoais } from "./avisosPessoaisTick.ts";
import { previaBotTarefas, processarBotTarefas } from "./botTarefasTick.ts";
import { processarResumoEmail } from "./resumoEmailTick.ts";
import { pensar } from "./brain.ts";

// Áudio maior que isto = REUNIÃO → pipeline Gemini em background. A fronteira é o teto do
// envio inline ao Gemini (14 MB ≈ mais de 1h de nota de voz): sem o Whisper, um áudio entre
// 14 e 20 MB não teria quem o transcrevesse na hora.
const LIMITE_AUDIO_CURTO = MAX_BYTES_AUDIO_CURTO;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-admin-secret",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};
const json = (o: any, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...cors, "content-type": "application/json" } });

/** Hash curto e estável p/ chave de dedup quando a mensagem vem sem id. */
function hashCurto(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const admin = makeAdmin();

  // Crons (gated pelo segredo do config): transcricao = 1 job da fila de reunião;
  // entrevistas = resumo das 8h + aviso 30 min antes das entrevistas do RH;
  // alerta_ia = IA do João sem crédito/chave + Instagram sem acesso (token morto) (a cada 2 min) → WhatsApp do TI;
  // roteiro = roteiro de conteúdo das 7h + lembrete do print na aula da noite (a cada 5 min);
  // relatorios_grupo = comercial das 8h + feedback do TI completo → grupo de WhatsApp (a cada 5 min);
  // avisos_tarefas = tarefa criada/arrastada numa etapa vigiada → grupo (gatilho + a cada 5 min);
  // avisos_pessoais = menção/canal/DM do Gestor → WhatsApp da pessoa (gatilho + a cada 5 min);
  // bot_comandos = cria tarefa pela conversa com a linha-bot (gatilho da fila + a cada 2 min);
  // relatorio_time = Relatório do time comercial (diário 8h, semanal quarta 12h) → WhatsApp dos donos.
  // numeros_dia = Números do comercial: geral do dia (8h) e da semana (quarta 12h) → grupo; por pessoa de
  //   captação/reativação (8h) → privado de quem cuida da área (numerosDiaTick.ts).
  // resumo_email = resumo dos e-mails da manhã (7h) das caixas do dono → WhatsApp dele (resumoEmailTick.ts).
  const cron = url.searchParams.get("cron");
  if (
    cron === "transcricao" || cron === "entrevistas" || cron === "alerta_ia" || cron === "roteiro"
    || cron === "relatorios_grupo" || cron === "avisos_tarefas" || cron === "bot_comandos"
    || cron === "avisos_pessoais" || cron === "relatorio_time" || cron === "resumo_email"
    || cron === "numeros_dia"
  ) {
    const { data: cfg } = await admin.from("assistente_config").select("cron_secret").eq("id", 1).maybeSingle();
    if (!cfg?.cron_secret || req.headers.get("x-assist-cron") !== cfg.cron_secret) return json({ error: "não autorizado" }, 401);
    try {
      const r = cron === "entrevistas" ? await processarAgendaEntrevistas(admin)
        // Resumo dos e-mails da manhã (7h): previa=1 monta sem enviar; agora=1 ignora o horário.
        : cron === "numeros_dia" ? await processarNumerosDia(admin, {
          previa: url.searchParams.get("previa"),
          teste: url.searchParams.get("teste"),
          para: url.searchParams.get("para"),
          hoje: url.searchParams.get("hoje"),
          hora: url.searchParams.get("hora"),
        })
        : cron === "resumo_email" ? await processarResumoEmail(admin, {
          previa: url.searchParams.get("previa"),
          agora: url.searchParams.get("agora"),
        })
        // Os dois alertas são independentes: um que quebre não cala o outro.
        : cron === "alerta_ia" ? {
          ...(await processarAlertaIa(admin).catch((e) => ({ erro_ia: String(e) }))),
          instagram: await processarAlertaInstagram(admin).catch((e) => ({ erro: String(e) })),
        }
        : cron === "roteiro" ? await processarRoteiroConteudo(admin, { previa: url.searchParams.get("previa") })
        : cron === "relatorios_grupo" ? await processarRelatoriosGrupo(admin, {
          previa: url.searchParams.get("previa"),
          teste: url.searchParams.get("teste"),
          grupos: url.searchParams.get("grupos"),
          conexao: url.searchParams.get("conexao"),
          hoje: url.searchParams.get("hoje"),
        })
        : cron === "avisos_tarefas"
          ? (url.searchParams.get("sugerir")
            ? await sugerirParaTarefa(admin, url.searchParams.get("sugerir")!)
            : await processarAvisosTarefas(admin))
        : cron === "bot_comandos"
          ? (url.searchParams.get("previa")
            ? await previaBotTarefas(admin, url.searchParams.get("previa")!.split(",").map(Number).filter(Number.isInteger))
            : await processarBotTarefas(admin))
        : cron === "relatorio_time" ? await processarRelatorioTime(admin, {
          previa: url.searchParams.get("previa"),
          gerar: url.searchParams.get("gerar"),
          teste: url.searchParams.get("teste"),
          reenviar: url.searchParams.get("reenviar"),
          refazer: url.searchParams.get("refazer"),
          tipo: url.searchParams.get("tipo"),
          de: url.searchParams.get("de"),
          ate: url.searchParams.get("ate"),
          id: url.searchParams.get("id"),
          para: url.searchParams.get("para"),
          hoje: url.searchParams.get("hoje"),
          minuto: url.searchParams.get("minuto"),
        })
        : cron === "avisos_pessoais"
          ? (url.searchParams.get("previa")
            ? await previaAvisosPessoais(admin, Number(url.searchParams.get("previa")) || 5)
            : await processarAvisosPessoais(admin))
        : await processarTranscricoes(admin);
      return json({ ok: true, ...r });
    } catch (e) { return json({ ok: false, erro: String(e) }); }
  }

  // Provisionamento da linha (quando o chip do Gustavo chegar). Gated por segredo.
  if (url.searchParams.get("admin")) return await adminAcao(req, url, admin);

  // ⚠️ BUMPE esta string a cada deploy: é o ÚNICO jeito de confirmar, de fora, que a versão
  // nova já está servindo (o edge-runtime serve o worker antigo por ~1 min após o push).
  if (req.method === "GET") return new Response("assistente-interno ok · build 20261227c", { headers: cors });

  // Autenticação do webhook (anti-spoofing): se ASSIST_WEBHOOK_SECRET estiver setado, exige ?k igual.
  // O número declarado no payload NÃO é autenticação (quem POSTa controla msg.fromDigits).
  const segredoWebhook = Deno.env.get("ASSIST_WEBHOOK_SECRET");
  if (segredoWebhook && url.searchParams.get("k") !== segredoWebhook) {
    return json({ ok: true }); // silencioso — não revela nada
  }

  let payload: any = {};
  try { payload = await req.json(); } catch { /* tolerante */ }

  // Processa SÍNCRONO (EdgeRuntime.waitUntil é cortado no self-hosted) e sempre responde 200.
  try {
    await processarWebhook(admin, payload);
  } catch (e) {
    console.error("[assistente] webhook erro:", e);
  }
  return json({ ok: true });
});

async function processarWebhook(admin: any, payload: any) {
  const linha = await carregarLinha(admin);
  const provider = getWaProvider(linha?.provider || "uazapi");
  const parsed = provider.parseWebhook(payload);

  if (parsed.evento.includes("connection") && parsed.connection && linha) {
    await admin.from("assistente_wa_linha").update({
      status_conexao: parsed.connection.status,
      numero: parsed.connection.numero ?? linha.numero,
      atualizado_em: new Date().toISOString(),
    }).eq("id", linha.id);
    return;
  }

  for (const msg of parsed.messages) {
    if (msg.fromMe || msg.isGroup) continue;
    await processarMensagem(admin, linha, msg);
  }
}

async function processarMensagem(admin: any, linha: LinhaWa | null, msg: any) {
  // 1) GATE de allowlist — número fora dos donos é IGNORADO em silêncio (não responde, não grava).
  const c = canon(msg.fromDigits);
  if (!c) return;
  const dono = await resolverDono(admin, c);
  if (!dono) return;

  // 2) CLAIM (dedup robusto): grava a marca ANTES do processamento pesado; reentrega = ignora.
  const tipoIn = msg.tipo === "text" ? "texto" : String(msg.tipo || "texto");
  const msgKey = msg.externalId || `syn:${msg.fromDigits}:${msg.timestamp}:${hashCurto(msg.conteudo || "")}`;
  const claim = await claimInbound(admin, c, msgKey, tipoIn, msg.conteudo || "");
  if (claim.dup) return;

  const rodada = crypto.randomUUID();
  let texto: string = msg.conteudo || "";
  let tipo = tipoIn;
  let imagem: { base64: string; mime: string } | null = null;
  let documento: { base64: string; mime: string } | null = null;

  if (msg.tipo === "audio") {
    if (!linha) return;
    try {
      const { bytes, mime } = await baixarAudioBytes(linha, msg.externalId);
      if (bytes.length > 120 * 1024 * 1024) {
        await enviar(admin, linha, msg.fromDigits, c, "Esse áudio é grande demais (mais de ~2h) 😅. Me manda em partes que eu transcrevo cada uma.");
        return;
      }
      if (bytes.length > LIMITE_AUDIO_CURTO) {
        // REUNIÃO (áudio longo) → 2 jobs em background (resumo + transcrição verbatim). Não segue pro cérebro.
        await enfileirarReuniaoAudio(admin, { canon: c, numero: msg.fromDigits, linhaId: linha.id ?? null, bytes, mime });
        await atualizarConteudoInbound(admin, claim.id, "[áudio de reunião — transcrevendo]", "audio");
        await enviar(admin, linha, msg.fromDigits, c,
          "🎙️ Recebi seu áudio de reunião! Já tô transcrevendo — te mando a *transcrição completa* e na sequência a *ata executiva* com decisões, pendências e o checklist por pessoa. Reunião de 1h chega em ~5 min.\n\n👥 *Quem participou da reunião?* Me responde aqui com os nomes (ex.: \"eu e a Adriane\") que a ata já sai com os participantes certos — sem isso eu NÃO chuto nome, deixo em aberto pra você completar.");
        return;
      }
      texto = await transcreverBytes(admin, bytes, mime);
      tipo = "audio";
      await atualizarConteudoInbound(admin, claim.id, texto, "audio");
    } catch (e) {
      await tel(admin, c, rodada, "erro_transcricao", null, null, String(e));
      // O motivo curto vai junto: só os 2 donos falam com o bot, e sem ele a próxima falha é cega
      // (em 11/09 a telemetria estava inacessível e o chat só dizia "tive um problema").
      await enviar(admin, linha, msg.fromDigits, c,
        `Tive um problema pra processar esse áudio agora 😕. Pode reenviar? (Áudio de reunião grande TAMBÉM funciona — é só tentar de novo; ou me manda por texto.)\n\n_Motivo técnico: ${String((e as Error)?.message ?? e).slice(0, 160)}_`);
      return;
    }
  } else if (msg.tipo === "video") {
    // VÍDEO → análise em background (Gemini aceita vídeo; o Opus não). Mesma fila da reunião.
    if (!linha) return;
    try {
      const { bytes, mime } = await baixarVideoBytes(linha, msg.externalId);
      if (bytes.length > 200 * 1024 * 1024) {
        await enviar(admin, linha, msg.fromDigits, c, "Esse vídeo é grande demais (mais de ~200 MB) 😅. Me manda uma versão mais curta/leve.");
        return;
      }
      await enfileirarTranscricao(admin, {
        canon: c, numero: msg.fromDigits, linhaId: linha.id ?? null, bytes, mime,
        tipo: "video", instrucao: (msg.caption || "").trim() || null,
      });
      await atualizarConteudoInbound(admin, claim.id, msg.caption?.trim() ? `[vídeo] ${msg.caption}` : "[vídeo — analisando]", "video");
      await enviar(admin, linha, msg.fromDigits, c,
        "🎬 Recebi seu vídeo! Tô analisando (o que aparece, as falas e — se for criativo — sugestões) e te devolvo aqui em alguns minutos. Pode seguir usando normal. 👍");
      return;
    } catch (e) {
      await tel(admin, c, rodada, "erro_video", null, null, String(e));
      await enviar(admin, linha, msg.fromDigits, c, "Tive um problema pra baixar esse vídeo 😕. Pode reenviar? (versão mais leve ajuda.)");
      return;
    }
  } else if (msg.tipo === "image") {
    if (!linha) return;
    try {
      imagem = await baixarImagem(linha, msg.externalId);
      if (!imagem) throw new Error("download vazio");
      texto = (msg.conteudo || "").trim() || "(imagem sem legenda)";
      tipo = "image";
      await atualizarConteudoInbound(admin, claim.id, msg.conteudo?.trim() ? msg.conteudo : "[imagem]", "image");
    } catch (e) {
      await tel(admin, c, rodada, "erro_imagem", null, null, String(e));
      await enviar(admin, linha, msg.fromDigits, c, "Não consegui abrir essa imagem 😕. Pode reenviar?");
      return;
    }
  } else if (msg.tipo === "document") {
    // PDF → bloco 'document' nativo do Opus (lê texto + visual). Outros formatos: peça PDF.
    if (!linha) return;
    try {
      const doc = await baixarDocumento(linha, msg.externalId);
      if (!doc) throw new Error("download vazio");
      // conteudo do documento = NOME do arquivo; caption = pergunta do dono (se houver).
      const nomeArq = String(msg.mediaFilename || msg.conteudo || "");
      const ehPdf = /pdf/i.test(doc.mime) || /\.pdf(\b|$)/i.test(nomeArq);
      if (!ehPdf) {
        await enviar(admin, linha, msg.fromDigits, c,
          "Recebi seu arquivo 📎. Por enquanto eu leio *PDF* (além de imagem, áudio e vídeo). Se der, me manda em PDF que eu leio tudo.");
        return;
      }
      if (doc.bytes > 20 * 1024 * 1024) {
        await enviar(admin, linha, msg.fromDigits, c, "Esse PDF é grande demais (mais de ~20 MB) 😅. Me manda uma versão menor ou em partes.");
        return;
      }
      documento = { base64: doc.base64, mime: "application/pdf" };
      texto = (msg.caption || "").trim() || (nomeArq ? `Leia o PDF "${nomeArq}" e me diga o que é / resuma.` : "Leia este PDF e me diga o que é / resuma.");
      tipo = "document";
      await atualizarConteudoInbound(admin, claim.id, texto, "document");
    } catch (e) {
      await tel(admin, c, rodada, "erro_documento", null, null, String(e));
      await enviar(admin, linha, msg.fromDigits, c, "Não consegui abrir esse PDF 😕. Pode reenviar?");
      return;
    }
  } else if (msg.tipo !== "text") {
    return; // reaction/location/etc.
  }

  if (!texto.trim()) return;

  // linha/numero entram no ctx p/ as ferramentas que ENVIAM arquivo (ex.: gerar_pdf).
  const ctx: Ctx = { admin, dono, canon: c, rodada_id: rodada, linha, numero: msg.fromDigits };
  let resposta: string;
  const t0 = Date.now();
  try {
    const historico = await historicoRecente(admin, c);
    resposta = await pensar(ctx, historico, imagem, documento);
    await tel(admin, c, rodada, "resposta", { chars: resposta.length }, Date.now() - t0, null);
  } catch (e) {
    await tel(admin, c, rodada, "erro", null, Date.now() - t0, String(e));
    resposta = "Tive um problema pra processar agora 😕. Pode tentar de novo?";
  }
  await enviar(admin, linha, msg.fromDigits, c, resposta);
}

async function enviar(admin: any, linha: LinhaWa | null, numeroDigits: string, canonDono: string, texto: string) {
  if (linha) {
    try { await enviarTexto(linha, numeroDigits, texto); }
    catch (e) { console.error("[assistente] envio falhou:", e); }
  }
  await logMensagem(admin, canonDono, "outbound", texto, "texto");
}

// ── Admin: provisionar a linha dedicada quando o número chegar ────────────────
async function adminAcao(req: Request, url: URL, admin: any): Promise<Response> {
  const segredo = Deno.env.get("ASSIST_ADMIN_SECRET");
  const dado = req.headers.get("x-admin-secret") || url.searchParams.get("secret");
  if (!segredo || dado !== segredo) return json({ error: "não autorizado" }, 401);

  const acao = url.searchParams.get("admin");
  const provider = getWaProvider("uazapi");
  const server = Deno.env.get("UAZAPI_SERVER_URL") || "";
  const adminToken = Deno.env.get("UAZAPI_ADMIN_TOKEN") || "";
  const webhookBase = Deno.env.get("WA_WEBHOOK_PUBLIC_BASE") || "https://api.ppgeducacao.site/functions/v1";

  try {
    if (acao === "criar_linha") {
      const inst = await provider.createInstance(server, adminToken, "assistente-interno");
      const { data: linha } = await admin.from("assistente_wa_linha").insert({
        provider: "uazapi", server_url: server, instancia_externa_id: inst.instanceId,
        instancia_nome: "assistente-interno", status_conexao: "desconectado",
      }).select().single();
      await admin.from("assistente_wa_secrets").insert({ linha_id: linha.id, token: inst.token });
      const k = Deno.env.get("ASSIST_WEBHOOK_SECRET");
      const webhookUrl = `${webhookBase}/assistente-interno-whatsapp?linha=${linha.id}${k ? `&k=${encodeURIComponent(k)}` : ""}`;
      await provider.setWebhook(server, inst.token!, webhookUrl, ["messages", "connection"]);
      return json({ ok: true, linha_id: linha.id, webhook: webhookUrl });
    }
    if (acao === "conectar") {
      const linha = await carregarLinha(admin);
      if (!linha) return json({ error: "linha não criada (rode admin=criar_linha antes)" }, 400);
      const r = await provider.connect(linha.server_url, linha.token);
      await admin.from("assistente_wa_linha").update({
        status_conexao: r.status, qrcode: r.qrcode, atualizado_em: new Date().toISOString(),
      }).eq("id", linha.id);
      return json({ ok: true, status: r.status, qrcode: r.qrcode, paircode: r.paircode });
    }
    if (acao === "status") {
      const linha = await carregarLinha(admin);
      if (!linha) return json({ error: "linha não criada" }, 400);
      const r = await provider.status(linha.server_url, linha.token);
      await admin.from("assistente_wa_linha").update({
        status_conexao: r.status, numero: r.numero ?? linha.numero, atualizado_em: new Date().toISOString(),
      }).eq("id", linha.id);
      return json({ ok: true, status: r.status, numero: r.numero });
    }
    return json({ error: "ação admin desconhecida (criar_linha|conectar|status)" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message });
  }
}
