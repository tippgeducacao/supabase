// Fila do robô de tarefas (`?cron=bot_comandos`, o endereço de sempre). Chamado na hora pelo gatilho
// da fila (wa_bot_comandos_cutucar) e a cada 2 min pelo cron `assistente-bot-comandos-tick`. A régua e
// os textos moram em botTarefas.ts.
//
// Quem grava na fila é o wa-uazapi-webhook: mensagem PRIVADA de quem está em wa_bot_tarefas_pessoas
// (cria tarefa) ou no grupo do TI (só recebe um aviso fixo). Cada mensagem fica guardada até 2 h,
// esperando a ordem; `respondido_em` preenchido = já usada.
//
// Travas: a ordem é reivindicada antes (UPDATE condicional) e o id da tarefa nasce com ela, gravado na
// fila ANTES de criar. Se o edge morrer no meio, a nova tentativa acha a tarefa pronta e só responde.
import { canonTelBr, getWaProvider } from "../_shared/waProviders.ts";
import { gravarRespostaNoBucket, toPublicUrl } from "../_shared/waMediaInbound.ts";
import { baixarAudioBytes, carregarLinhaWeb, enviarTexto, type LinhaWa } from "./wa.ts";
import { MAX_BYTES_AUDIO_CURTO, transcreverBytes } from "./transcrever.ts";
import { escreverTarefa, type ImagemIa } from "./botTarefasIa.ts";
import {
  ehDescarte, ehSaudacao, encontrarPorNome, escolherArquivos, loteSemConteudo, montarDescricao, palavrasDe, resolverResponsaveis, responsavelAvulso,
  separarLotes, textoCriada, textoDescartadas, textoGuardadas, TEXTO_COMO_USAR, TEXTO_FALHOU,
  TEXTO_NADA_A_DESCARTAR, TEXTO_SEM_CONTEUDO, TEXTO_SO_AVISOS,
  type ArquivoTarefa, type LoteTarefa, type MensagemFila, type Pessoa,
} from "./botTarefas.ts";

const MAX_TENTATIVAS = 3;
const JANELA_MS = 2 * 3600 * 1000;
const REIVINDICACAO_VENCE_MS = 5 * 60 * 1000;
const SILENCIO_MS = 8_000; // encaminhar 10 mensagens leva alguns segundos: só age depois de parar de chegar
const ESPERA_MAXIMA_MS = 25_000;
const BUCKET = "gt-doc-assets";
const MAX_IMAGENS_IA = 8;
const MAX_BYTES_IMAGEM_IA = 4 * 1024 * 1024;
const MIMES_IA = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const COLUNAS = "id, wa_conexao_id, external_id, de_telefone, texto, tipo, criado_em, tentativas, encaminhada, citada, legenda, arquivo_nome, arquivo_mime, arquivo_bytes, arquivo_caminho, transcricao, lembrete_em, tarefa_id";

interface PessoaBot { user_id: string; status_id: string }

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const agora = () => new Date().toISOString();

async function pendentes(admin: any, filtro?: { conexao: string; telefone: string }): Promise<MensagemFila[]> {
  let q = admin.from("wa_bot_comandos_fila").select(COLUNAS)
    .is("respondido_em", null)
    .lt("tentativas", MAX_TENTATIVAS)
    .gte("criado_em", new Date(Date.now() - JANELA_MS).toISOString())
    .order("id").limit(200);
  if (filtro) q = q.eq("wa_conexao_id", filtro.conexao).eq("de_telefone", filtro.telefone);
  const { data, error } = await q;
  if (error) throw new Error(`wa_bot_comandos_fila: ${error.message}`);
  return (data ?? []) as MensagemFila[];
}

/** Marca como usadas, só as que ainda não foram. Devolve quantas esta chamada marcou. */
async function usar(admin: any, ids: number[], campos: Record<string, unknown>): Promise<number> {
  if (!ids.length) return 0;
  const { data, error } = await admin.from("wa_bot_comandos_fila")
    .update({ respondido_em: agora(), ...campos }).in("id", ids).is("respondido_em", null).select("id");
  if (error) throw new Error(`wa_bot_comandos_fila: ${error.message}`);
  return (data ?? []).length;
}

async function responder(linha: LinhaWa, telefone: string, texto: string): Promise<void> {
  const r = await enviarTexto(linha, telefone, texto);
  // A Uazapi devolve { ok:false } SEM lançar em não-2xx.
  if (r && (r as any).ok === false) throw new Error("envio recusado pelo provider (ok:false)");
}

/** Espera parar de chegar mensagem desta pessoa e devolve o que está guardado. */
async function esperarSilencio(admin: any, conexao: string, telefone: string): Promise<MensagemFila[]> {
  const limite = Date.now() + ESPERA_MAXIMA_MS;
  for (;;) {
    const lista = await pendentes(admin, { conexao, telefone });
    const ultima = Math.max(0, ...lista.map((m) => Date.parse(m.criado_em)));
    const falta = ultima + SILENCIO_MS - Date.now();
    if (!lista.length || falta <= 0 || Date.now() >= limite) return lista;
    await dormir(Math.min(falta + 200, limite - Date.now()));
  }
}

/** Áudio vira texto uma vez só. Não conseguiu = segue sem (a tarefa avisa). */
async function transcrever(admin: any, linha: LinhaWa, m: MensagemFila): Promise<void> {
  if (m.tipo !== "audio" || m.transcricao !== null) return;
  let texto = "";
  try {
    if ((m.arquivo_bytes ?? 0) > MAX_BYTES_AUDIO_CURTO) throw new Error("áudio grande demais");
    const { bytes, mime } = await baixarAudioBytes(linha, m.external_id);
    if (bytes.length > MAX_BYTES_AUDIO_CURTO) throw new Error("áudio grande demais");
    texto = await transcreverBytes(admin, bytes, mime);
  } catch (e) {
    console.error("[bot-tarefas] transcrição falhou:", (e as Error).message);
  }
  m.transcricao = texto;
  await admin.from("wa_bot_comandos_fila").update({ transcricao: texto }).eq("id", m.id);
}

/** Leva a imagem/vídeo/arquivo da mensagem para o Storage do Gestor, em fluxo, uma vez só. */
async function guardarArquivo(admin: any, linha: LinhaWa, m: MensagemFila): Promise<ArquivoTarefa | null> {
  if (m.tipo !== "image" && m.tipo !== "video" && m.tipo !== "document") return null;
  const nomePadrao = m.tipo === "image" ? "imagem.jpg" : m.tipo === "video" ? "video.mp4" : "arquivo";
  if (!m.arquivo_caminho) {
    const provider = getWaProvider(linha.provider || "uazapi");
    const dl = await provider.downloadMedia(linha.server_url, linha.token, m.external_id, { audioMp3: false, timeoutMs: 60_000 });
    let resposta: Response;
    if (dl.url) {
      if (!provider.isAllowedMediaHost(dl.url, linha.server_url)) throw new Error("host de mídia não permitido");
      resposta = await fetch(dl.url, { signal: AbortSignal.timeout(90_000) });
    } else if (dl.base64) {
      const b64 = dl.base64.includes(",") ? dl.base64.slice(dl.base64.indexOf(",") + 1) : dl.base64;
      resposta = new Response(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    } else throw new Error("arquivo indisponível no WhatsApp");
    const mime = (m.arquivo_mime || dl.mime || resposta.headers.get("content-type") || "application/octet-stream").split(";")[0].trim();
    const g = await gravarRespostaNoBucket(admin, resposta, { mime, filename: m.arquivo_nome || nomePadrao }, {
      pasta: "gt-task-attachments/", prefixo: `${Date.now()}-whatsapp`, bucket: BUCKET,
    });
    m.arquivo_caminho = g.path;
    m.arquivo_mime = mime;
    m.arquivo_bytes = g.bytes;
    await admin.from("wa_bot_comandos_fila")
      .update({ arquivo_caminho: g.path, arquivo_mime: mime, arquivo_bytes: g.bytes }).eq("id", m.id);
  }
  // Foto mandada como "documento" também entra como imagem na tarefa.
  const tipo = (m.arquivo_mime ?? "").startsWith("image/") ? "image" : (m.arquivo_mime ?? "").startsWith("video/") ? "video" : "file";
  const url = toPublicUrl(admin.storage.from(BUCKET).getPublicUrl(m.arquivo_caminho).data.publicUrl);
  return { url, nome: m.arquivo_nome || nomePadrao, tipo };
}

async function imagemParaIa(admin: any, m: MensagemFila, numero: number): Promise<ImagemIa | null> {
  const mime = (m.arquivo_mime ?? "").toLowerCase().replace("image/jpg", "image/jpeg");
  if (!m.arquivo_caminho || !MIMES_IA.includes(mime) || (m.arquivo_bytes ?? Infinity) > MAX_BYTES_IMAGEM_IA) return null;
  const { data, error } = await admin.storage.from(BUCKET).download(m.arquivo_caminho);
  if (error || !data) return null;
  const buf = new Uint8Array(await data.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return { base64: btoa(bin), mime, numero, mensagemId: m.id };
}

/** O time do TI (quem recebe demanda) e todo mundo ativo, para achar o responsável pelo nome. */
async function pessoas(admin: any, dono: string): Promise<{ time: Pessoa[]; todos: Pessoa[]; dono: Pessoa }> {
  const [{ data: resp, error: e1 }, { data: perfis, error: e2 }] = await Promise.all([
    admin.from("gt_avisos_responsaveis").select("user_id").eq("ativo", true),
    admin.from("profiles").select("id, name").eq("ativo", true),
  ]);
  if (e1 || e2) throw new Error(`pessoas: ${(e1 ?? e2).message}`);
  const todos = ((perfis ?? []) as any[]).filter((p) => p.name).map((p) => ({ id: p.id, nome: String(p.name) }));
  const doTime = new Set(((resp ?? []) as any[]).map((r) => r.user_id));
  const eu = todos.find((p) => p.id === dono);
  if (!eu) throw new Error("dono da conversa inativo");
  return { time: todos.filter((p) => doTime.has(p.id)), todos, dono: eu };
}

async function atribuir(admin: any, tarefaId: string, quem: Pessoa[], por: string): Promise<void> {
  if (!quem.length) return;
  const { error } = await admin.from("gt_task_assignees").upsert(
    quem.map((p) => ({ task_id: tarefaId, user_id: p.id, assigned_by: por })),
    { onConflict: "task_id,user_id", ignoreDuplicates: true },
  );
  if (error) throw new Error(`gt_task_assignees: ${error.message}`);
}

async function reivindicar(admin: any, ordem: MensagemFila): Promise<string | null> {
  const vence = new Date(Date.now() - REIVINDICACAO_VENCE_MS).toISOString();
  const tarefaId = ordem.tarefa_id ?? crypto.randomUUID();
  const { data, error } = await admin.from("wa_bot_comandos_fila")
    .update({ reivindicado_em: agora(), tentativas: ordem.tentativas + 1, tarefa_id: tarefaId })
    .eq("id", ordem.id).eq("tentativas", ordem.tentativas).is("respondido_em", null)
    .or(`reivindicado_em.is.null,reivindicado_em.lt.${vence}`)
    .select("id");
  if (error) throw new Error(`wa_bot_comandos_fila: ${error.message}`);
  return (data ?? []).length ? tarefaId : null;
}

/** Cria a tarefa do lote e devolve a resposta. Idempotente pelo id já gravado na fila. */
async function criarTarefa(admin: any, linha: LinhaWa, cfg: PessoaBot, lote: LoteTarefa, tarefaId: string): Promise<string> {
  const { data: etapa, error: e1 } = await admin.from("gt_list_statuses").select("name, list_id").eq("id", cfg.status_id).maybeSingle();
  if (e1 || !etapa?.list_id) throw new Error(`etapa: ${e1?.message ?? "não encontrada"}`);
  const { data: jaExiste, error: e2 } = await admin.from("gt_tasks").select("id, title").eq("id", tarefaId).maybeSingle();
  if (e2) throw new Error(`gt_tasks: ${e2.message}`);
  if (jaExiste) {
    const { data: ass } = await admin.from("gt_task_assignees").select("user_id").eq("task_id", tarefaId);
    const { todos } = await pessoas(admin, cfg.user_id);
    const ids = new Set(((ass ?? []) as any[]).map((a) => a.user_id));
    return textoCriada({
      id: tarefaId, titulo: jaExiste.title, etapa: etapa.name, arquivos: [], avisos: [],
      responsaveis: todos.filter((p) => ids.has(p.id)),
    });
  }

  const vistos: { arquivo: ArquivoTarefa; numero: number | null; mensagem: MensagemFila }[] = [];
  const imagens: ImagemIa[] = [];
  const avisos: string[] = [];
  let falhas = 0;
  for (const m of lote.mensagens) { // um por vez: o worker tem memória curta
    try {
      const a = await guardarArquivo(admin, linha, m);
      if (!a) continue;
      const img = a.tipo === "image" && imagens.length < MAX_IMAGENS_IA ? await imagemParaIa(admin, m, imagens.length + 1) : null;
      if (img) imagens.push(img);
      vistos.push({ arquivo: a, numero: img?.numero ?? null, mensagem: m });
    } catch (e) {
      console.error("[bot-tarefas] arquivo falhou:", (e as Error).message);
      falhas++;
    }
  }
  if (falhas) avisos.push(falhas === 1 ? "1 arquivo não veio do WhatsApp. Anexe na tarefa." : `${falhas} arquivos não vieram do WhatsApp. Anexe na tarefa.`);
  if (lote.mensagens.some((m) => m.tipo === "audio" && !m.transcricao)) avisos.push("Um áudio não deu para ouvir e ficou de fora.");

  const lida = await escreverTarefa(admin, lote.mensagens, imagens);
  const { entram, ficam } = escolherArquivos(vistos, lida.imagens);
  const arquivos = entram.map((v) => v.arquivo);
  const { time, todos, dono } = await pessoas(admin, cfg.user_id);
  const dito = lote.mensagens.filter((m) => !m.encaminhada).map(palavrasDe).join("\n");
  const resp = resolverResponsaveis(lida.responsaveis, dito, time, todos, dono);
  avisos.push(...resp.avisos);

  const { error: e3 } = await admin.from("gt_tasks").insert({
    id: tarefaId,
    list_id: etapa.list_id,
    status_id: cfg.status_id,
    title: lida.titulo,
    description: montarDescricao(lida.blocos, arquivos) || null,
    priority: "normal",
    tags: [],
    created_by: cfg.user_id,
    reporter_id: cfg.user_id,
  });
  if (e3) throw new Error(`gt_tasks: ${e3.message}`);
  let responsaveis = resp.pessoas;
  try {
    await atribuir(admin, tarefaId, resp.pessoas, cfg.user_id);
  } catch (e) { // a tarefa já existe: avisa em vez de tentar tudo de novo
    console.error("[bot-tarefas] responsável falhou:", (e as Error).message);
    responsaveis = [];
    avisos.push("Não consegui gravar o responsável. Coloque na tarefa.");
  }
  if (ficam.length) { // imagem que não entrou não fica solta no Storage
    const { error: eLimpar } = await admin.storage.from(BUCKET).remove(ficam.map((v) => v.mensagem.arquivo_caminho));
    if (eLimpar) console.error("[bot-tarefas] limpeza de imagem:", eLimpar.message);
    await admin.from("wa_bot_comandos_fila").update({ arquivo_caminho: null }).in("id", ficam.map((v) => v.mensagem.id));
  }
  return textoCriada({ id: tarefaId, titulo: lida.titulo, etapa: etapa.name, responsaveis, arquivos, avisos, imagensFora: ficam.length });
}

async function processarLote(admin: any, linha: LinhaWa, cfg: PessoaBot, lote: LoteTarefa): Promise<string | null> {
  const ids = lote.mensagens.map((m) => m.id);
  const tel = lote.ordem.de_telefone;
  if (loteSemConteudo(lote)) {
    if (await usar(admin, [lote.ordem.id], { comando: "sem_conteudo" })) await responder(linha, tel, TEXTO_SEM_CONTEUDO);
    return null;
  }
  const tarefaId = await reivindicar(admin, lote.ordem);
  if (!tarefaId) return null; // outro edge pegou
  let texto: string;
  try {
    texto = await criarTarefa(admin, linha, cfg, lote, tarefaId);
  } catch (e) {
    const msg = (e as Error).message.slice(0, 300);
    console.error("[bot-tarefas] criar falhou:", msg);
    const ultima = lote.ordem.tentativas + 1 >= MAX_TENTATIVAS;
    await admin.from("wa_bot_comandos_fila").update({
      erro: msg, reivindicado_em: null, ...(ultima ? { respondido_em: agora(), comando: "falhou" } : {}),
    }).eq("id", lote.ordem.id);
    if (ultima) await responder(linha, tel, TEXTO_FALHOU).catch(() => { /* o erro já está na fila */ });
    return `${lote.ordem.id}: ${msg}`;
  }
  // A tarefa existe: consome as mensagens ANTES de responder, para nunca virar duas tarefas.
  await usar(admin, ids, { comando: `tarefa ${tarefaId}`, tarefa_id: tarefaId, erro: null });
  try {
    await responder(linha, tel, texto);
  } catch (e) {
    await admin.from("wa_bot_comandos_fila").update({ erro: `resposta: ${(e as Error).message}`.slice(0, 300) }).eq("id", lote.ordem.id);
  }
  return null;
}

/** Mensagens sem ordem: saudação, "cancelar", "responsável X" ou material para guardar. */
async function semOrdem(admin: any, linha: LinhaWa, cfg: PessoaBot, lista: MensagemFila[]): Promise<void> {
  const tel = lista[0].de_telefone;
  const conexao = lista[0].wa_conexao_id;
  const ultima = lista[lista.length - 1];
  const soTexto = (m: MensagemFila) => !m.encaminhada && (!m.tipo || m.tipo === "text" || m.tipo === "audio");

  if (soTexto(ultima) && ehDescarte(palavrasDe(ultima))) {
    if (await usar(admin, lista.map((m) => m.id), { comando: "descartado" })) {
      await responder(linha, tel, lista.length > 1 ? textoDescartadas(lista.length - 1) : TEXTO_NADA_A_DESCARTAR);
    }
    return;
  }

  const nome = soTexto(ultima) ? responsavelAvulso(palavrasDe(ultima)) : null;
  if (nome) {
    const { data: feita } = await admin.from("wa_bot_comandos_fila").select("tarefa_id")
      .eq("wa_conexao_id", conexao).eq("de_telefone", tel).like("comando", "tarefa %")
      .gte("respondido_em", new Date(Date.now() - JANELA_MS).toISOString())
      .order("respondido_em", { ascending: false }).limit(1).maybeSingle();
    if (feita?.tarefa_id) {
      if (!(await usar(admin, [ultima.id], { comando: "responsavel" }))) return;
      const { time, todos } = await pessoas(admin, cfg.user_id);
      let b = encontrarPorNome(time, nome);
      if (b.tipo === "nenhuma") b = encontrarPorNome(todos, nome);
      if (b.tipo === "ok") {
        await atribuir(admin, feita.tarefa_id, [b.item], cfg.user_id);
        await responder(linha, tel, `👤 Coloquei *${b.item.nome}* como responsável da última tarefa.`);
      } else {
        await responder(linha, tel, b.tipo === "varias"
          ? `Achei mais de uma pessoa: ${b.opcoes.map((o) => o.nome).join(", ")}. Mande o nome completo.`
          : `Não achei "${nome}" no sistema.`);
      }
      return;
    }
  }

  const saudacoes = lista.filter((m) => soTexto(m) && ehSaudacao(palavrasDe(m)));
  if (saudacoes.length) {
    const n = await usar(admin, saudacoes.map((m) => m.id), { comando: "como_usar" });
    if (n && saudacoes.length === lista.length) await responder(linha, tel, TEXTO_COMO_USAR);
  }
  const material = lista.filter((m) => !saudacoes.includes(m));
  if (!material.some((m) => !m.lembrete_em)) return;
  const { data } = await admin.from("wa_bot_comandos_fila")
    .update({ lembrete_em: agora() }).in("id", material.map((m) => m.id)).is("lembrete_em", null).select("id");
  if ((data ?? []).length) await responder(linha, tel, textoGuardadas(material.length));
}

/** Quem é do grupo do TI mas não cria tarefa por aqui: um aviso por dia, e a mensagem não vira atendimento. */
async function foraDaLista(admin: any, linha: LinhaWa, lista: MensagemFila[]): Promise<void> {
  const { de_telefone: tel, wa_conexao_id: conexao } = lista[0];
  const { data: recente } = await admin.from("wa_bot_comandos_fila").select("id")
    .eq("wa_conexao_id", conexao).eq("de_telefone", tel).eq("comando", "so_avisos")
    .gte("respondido_em", new Date(Date.now() - 24 * 3600 * 1000).toISOString()).limit(1);
  const n = await usar(admin, lista.map((m) => m.id), { comando: "so_avisos" });
  if (n && !(recente ?? []).length) await responder(linha, tel, TEXTO_SO_AVISOS);
}

export async function processarBotTarefas(admin: any): Promise<Record<string, unknown>> {
  const grupos = new Map<string, { conexao: string; telefone: string }>();
  for (const m of await pendentes(admin)) {
    grupos.set(`${m.wa_conexao_id}|${m.de_telefone}`, { conexao: m.wa_conexao_id, telefone: m.de_telefone });
  }
  const erros: string[] = [];
  for (const g of grupos.values()) {
    try {
      const { data: bot } = await admin.from("wa_bot_comandos").select("ativo").eq("wa_conexao_id", g.conexao).maybeSingle();
      if (!bot?.ativo) continue; // desligado: o que sobrou vence sozinho em 2 h
      const linha = await carregarLinhaWeb(admin, g.conexao);
      if (!linha) throw new Error("linha inativa ou sem token");
      const { data: cfg, error } = await admin.from("wa_bot_tarefas_pessoas").select("user_id, status_id")
        .eq("wa_conexao_id", g.conexao).eq("canon", canonTelBr(g.telefone) ?? "").eq("ativo", true).maybeSingle();
      if (error) throw new Error(`wa_bot_tarefas_pessoas: ${error.message}`);

      const lista = await esperarSilencio(admin, g.conexao, g.telefone);
      if (!lista.length) continue;
      if (!cfg) { await foraDaLista(admin, linha, lista); continue; }
      for (const m of lista) await transcrever(admin, linha, m);

      const lotes = separarLotes(lista);
      if (!lotes.length) { await semOrdem(admin, linha, cfg as PessoaBot, lista); continue; }
      for (const lote of lotes) {
        const erro = await processarLote(admin, linha, cfg as PessoaBot, lote);
        if (erro) erros.push(erro);
      }
    } catch (e) {
      erros.push(`${g.telefone.slice(-4)}: ${(e as Error).message.slice(0, 200)}`);
      console.error("[bot-tarefas]", (e as Error).message);
    }
  }
  return { conversas: grupos.size, ...(erros.length ? { erros } : {}) };
}

/**
 * Ensaio (`?cron=bot_comandos&previa=<ids da fila, separados por vírgula>`): a tarefa que sairia destas
 * mensagens, sem criar, sem baixar do WhatsApp, sem responder e sem mexer na fila.
 */
export async function previaBotTarefas(admin: any, ids: number[]): Promise<Record<string, unknown>> {
  const { data, error } = await admin.from("wa_bot_comandos_fila").select(COLUNAS).in("id", ids).order("id");
  if (error) return { erro: error.message };
  const lotes = separarLotes((data ?? []) as MensagemFila[]);
  if (!lotes.length) return { erro: "nenhuma ordem de criar tarefa nestas mensagens" };
  const saida: unknown[] = [];
  for (const lote of lotes) {
    const { data: cfg } = await admin.from("wa_bot_tarefas_pessoas").select("user_id, status_id")
      .eq("wa_conexao_id", lote.ordem.wa_conexao_id).eq("canon", canonTelBr(lote.ordem.de_telefone) ?? "").maybeSingle();
    if (!cfg) { saida.push({ erro: "telefone fora da lista" }); continue; }
    const imagens: ImagemIa[] = [];
    for (const m of lote.mensagens) {
      const img = m.tipo === "image" ? await imagemParaIa(admin, m, imagens.length + 1) : null;
      if (img) imagens.push(img);
    }
    const lida = await escreverTarefa(admin, lote.mensagens, imagens);
    const { time, todos, dono } = await pessoas(admin, cfg.user_id);
    const dito = lote.mensagens.filter((m) => !m.encaminhada).map(palavrasDe).join("\n");
    saida.push({ ...lida, imagens_vistas: imagens.length, responsavel: resolverResponsaveis(lida.responsaveis, dito, time, todos, dono), html: montarDescricao(lida.blocos, []) });
  }
  return { previa: saida };
}
