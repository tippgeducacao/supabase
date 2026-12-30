// acesso: publico — formulário público de inscrição no Programa de Embaixadores (site da PPGVET): só cria tarefa no Gestor e recebe vídeo na pasta própria; limita a taxa por IP, fecha depois do prazo, aceita só caminho de vídeo que ela mesma gerou e tem teto de tamanho da pasta; não devolve nada do banco
//
// submeter-embaixador — inscrição no Programa de Embaixadores pela página
// `ppgvet.com.br/embaixadores` (pedido do Marketing em 11/12/2026). Cada inscrição vira
// uma tarefa em 📸 DEMANDAS MARKETING → "EMBAIXADORES", etapa "A Fazer", prazo 11/01,
// responsáveis Laura e Analice. Espelha `submeter-patrocinio`.
//
// Vídeo opcional desde 30/12/2026: a página não pede mais, o time pede depois (dono).
// O vídeo (até 1 min) NÃO passa por esta edge: arquivo de celular passa de 100 MB.
//   1) POST { acao: "link-do-video", nome, tipo, tamanho }
//      → { ok, caminho, url }: link assinado para o navegador subir o vídeo DIRETO no
//        storage (PUT, multipart, como o `uploadToSignedUrl` do supabase-js).
//   2) POST { acao: "inscrever", nome, email, telefone, instagram, video_caminho? | video_link?,
//             pagina, utm_*, id_envio, isca }
//      → { ok, protocolo } — confere o vídeo subido, se veio (existe e ≤ 500 MB), e cria a tarefa.
//
// ⚠️ O link assinado não limita tamanho (o bucket aceita 5 GB). O que segura o disco:
// teto por IP, chave `INSCRICOES_ABERTAS` (fecha quando o dono pedir) e TETO_DA_PASTA_BYTES (25 GB) na pasta inteira.
// Vídeo subido sem inscrição fica órfão na pasta; apagar a pasta depois do resultado.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.50.0";
import { chaveDoCliente, criarLimitador } from "../_shared/visitaChatgpt.ts";
import {
  INSCRICOES_ABERTAS,
  MAX_VIDEO_BYTES,
  PASTA_DOS_VIDEOS,
  TETO_DA_PASTA_BYTES,
  caminhoDoVideo,
  descricaoDaTarefa,
  lerInscricao,
  recusaDoVideo,
} from "../_shared/inscricaoEmbaixador.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// ── Destino: 📸 DEMANDAS MARKETING → EMBAIXADORES → "A Fazer" (30/12/2026; antes, 1-NOVAS TAREFAS)
const LIST_ID = "c18a2619-7c94-42f6-aa34-3e3613fded30";
const STATUS_A_FAZER = "ab773ab1-e25f-4a56-b4cc-4a1aee3c5f1c";
const LAURA_ID = "61dc434c-2d87-43a4-8a26-ac5f4008cc5f";
const ANALICE_ID = "1c8d0078-8ee0-4c67-803e-81446a31bfe4";
const ASSIGNEES = [LAURA_ID, ANALICE_ID];
// Véspera do resultado (12/01), para dar tempo de ver todos os vídeos.
const PRAZO = new Date("2027-01-11T23:59:00-03:00");

const BUCKET = "gt-doc-assets";
const PUBLIC_SUPABASE_URL = Deno.env.get("PUBLIC_SUPABASE_URL") || "https://api.ppgeducacao.site";
const toPublicUrl = (u: string) => u.replace(/^https?:\/\/kong:8000/i, PUBLIC_SUPABASE_URL);

// Em memória, por instância: freio para abuso, não contabilidade.
const podeLink = criarLimitador({ max: 6, janelaMs: 10 * 60 * 1000 });
const podeInscrever = criarLimitador({ max: 10, janelaMs: 10 * 60 * 1000 });

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function aleatorio(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Método não permitido" }, 405);
  if (!INSCRICOES_ABERTAS)
    return json({ ok: false, encerradas: true, error: "As inscrições foram encerradas." }, 410);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceKey) {
    console.error("[submeter-embaixador] credenciais ausentes no runtime");
    return json({ ok: false, error: "Configuração do servidor inválida" }, 500);
  }
  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const ip = chaveDoCliente(req.headers);

  let corpo: Record<string, unknown>;
  try {
    const lido = await req.json();
    if (!lido || typeof lido !== "object") throw new Error("corpo");
    corpo = lido as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "JSON inválido" }, 400);
  }

  try {
    // ── 1) Link para o navegador subir o vídeo direto no storage
    if (corpo.acao === "link-do-video") {
      if (!podeLink(ip)) return json({ ok: false, error: "Muitas tentativas. Tente de novo em 10 minutos." }, 429);
      const nome = String(corpo.nome ?? "");
      const recusa = recusaDoVideo(nome, String(corpo.tipo ?? ""), Number(corpo.tamanho));
      if (recusa) return json({ ok: false, error: recusa }, 400);

      // Soma a pasta inteira, de 1000 em 1000 (sem paginar, passou de 1000 arquivos o teto parava de valer).
      let ocupado = 0;
      for (let offset = 0; ; offset += 1000) {
        const { data: itens, error: listErr } = await supabase.storage
          .from(BUCKET)
          .list(PASTA_DOS_VIDEOS, { limit: 1000, offset });
        if (listErr) throw new Error(`list: ${listErr.message}`);
        ocupado += (itens ?? []).reduce((s, o) => s + Number(o.metadata?.size ?? 0), 0);
        if (!itens || itens.length < 1000) break;
      }
      if (ocupado + Number(corpo.tamanho) > TETO_DA_PASTA_BYTES) {
        console.error("[submeter-embaixador] pasta no teto:", ocupado);
        return json({ ok: false, error: "Não deu para receber o arquivo agora. Mande um link do vídeo." }, 507);
      }

      const caminho = caminhoDoVideo(nome, aleatorio());
      const { data, error } = await supabase.storage.from(BUCKET).createSignedUploadUrl(caminho);
      if (error || !data) throw new Error(`link: ${error?.message}`);
      return json({ ok: true, caminho, url: toPublicUrl(data.signedUrl) });
    }

    // ── 2) Inscrição → tarefa
    if (corpo.acao !== "inscrever") return json({ ok: false, error: "Ação inválida" }, 400);
    if (!podeInscrever(ip)) return json({ ok: false, error: "Muitas tentativas. Tente de novo em 10 minutos." }, 429);
    // Robô preencheu a isca: finge sucesso e não cria nada.
    if (String(corpo.isca ?? "").trim()) return json({ ok: true, protocolo: "ok" });

    const i = lerInscricao(corpo);
    if ("erro" in i) return json({ ok: false, error: i.erro }, 400);

    // Reenvio do mesmo envio (rede caiu depois de criar): devolve o que já existe.
    if (i.idEnvio) {
      const { data: antes } = await supabase
        .from("gt_form_submissions")
        .select("payload")
        .eq("list_id", LIST_ID)
        .eq("payload->>id_envio", i.idEnvio)
        .limit(1)
        .maybeSingle();
      const p = antes?.payload as { protocolo?: string } | undefined;
      if (p?.protocolo) return json({ ok: true, protocolo: p.protocolo });
    }

    let videoUrl: string | null = null;
    let videoTipo = "video/mp4";
    let videoTamanho = 0;
    const videoNome = i.videoCaminho ? i.videoCaminho.split("/").pop()!.replace(/^[a-f0-9]{16}-/, "") : "";
    if (i.videoCaminho) {
      const arquivo = i.videoCaminho.split("/").pop()!;
      const { data: achados, error } = await supabase.storage
        .from(BUCKET)
        .list(PASTA_DOS_VIDEOS, { search: arquivo, limit: 1 });
      const obj = achados?.find((o) => o.name === arquivo);
      if (error || !obj) return json({ ok: false, error: "O vídeo não chegou. Envie de novo." }, 400);
      videoTamanho = Number(obj.metadata?.size ?? 0);
      videoTipo = String(obj.metadata?.mimetype ?? videoTipo);
      if (videoTamanho > MAX_VIDEO_BYTES) {
        await supabase.storage.from(BUCKET).remove([i.videoCaminho]);
        return json({ ok: false, error: "O vídeo passa de 500 MB. Mande um link do vídeo." }, 400);
      }
      videoUrl = toPublicUrl(supabase.storage.from(BUCKET).getPublicUrl(i.videoCaminho).data.publicUrl);
    }

    const agora = new Date();
    const protocolo = `EMB-${agora.getTime().toString(36).toUpperCase()}`;
    const recebidoEm = agora.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });

    const { data: task, error: taskErr } = await supabase
      .from("gt_tasks")
      .insert({
        list_id: LIST_ID,
        status_id: STATUS_A_FAZER,
        title: `Embaixador: ${i.nome} (@${i.instagram})`.slice(0, 240),
        description: descricaoDaTarefa(i, { videoUrl, videoNome, protocolo, recebidoEm }),
        priority: "normal",
        progress: 0,
        sort_order: 0,
        due_date: "2027-01-11",
        due_at: PRAZO.toISOString(),
        assignee_id: LAURA_ID,
        reporter_id: LAURA_ID,
        tags: ["embaixadores"],
      })
      .select("id")
      .single();
    if (taskErr || !task) {
      console.error("[submeter-embaixador] erro criando tarefa:", taskErr?.message);
      return json({ ok: false, error: "Falha ao criar a inscrição. Tente de novo." }, 500);
    }

    const { error: assignErr } = await supabase
      .from("gt_task_assignees")
      .insert(ASSIGNEES.map((user_id) => ({ task_id: task.id, user_id })));
    if (assignErr) console.error("[submeter-embaixador] erro atribuindo responsáveis:", assignErr.message);

    // Card em CRM › 0.1 Marketing › Novos embaixadores. Falha aqui não derruba a inscrição (a tarefa já existe).
    const { data: card, error: cardErr } = await supabase.rpc("emb_card_novo_embaixador", {
      p_nome: i.nome,
      p_whatsapp: i.telefone,
      p_email: i.email,
      p_origem: "Inscrição pela página",
      p_instagram: i.instagram,
    });
    if (cardErr || !(card as { ok?: boolean } | null)?.ok) {
      console.error("[submeter-embaixador] card do funil não criado:", cardErr?.message ?? JSON.stringify(card));
    }

    if (videoUrl) {
      const { error: attErr } = await supabase.from("gt_task_attachments").insert({
        task_id: task.id,
        file_url: videoUrl,
        file_name: videoNome,
        file_type: videoTipo,
        file_size: videoTamanho,
      });
      if (attErr) console.error("[submeter-embaixador] erro anexo:", attErr.message);
    }

    const { error: subErr } = await supabase.from("gt_form_submissions").insert({
      list_id: LIST_ID,
      task_id: task.id,
      submitter_name: i.nome,
      submitter_email: i.email,
      payload: {
        formulario: "embaixadores",
        protocolo,
        id_envio: i.idEnvio || null,
        recebidoEm: agora.toISOString(),
        contato: { nome: i.nome, email: i.email, telefone: i.telefone, instagram: i.instagram },
        video: { caminho: i.videoCaminho, url: videoUrl, link: i.videoLink },
        pagina: i.pagina,
        utms: i.utms,
      },
    });
    if (subErr) console.error("[submeter-embaixador] erro persistindo submissão:", subErr.message);

    console.log(`[submeter-embaixador] ok ${protocolo} -> task ${task.id}`);
    return json({ ok: true, protocolo });
  } catch (e) {
    console.error("[submeter-embaixador] erro inesperado:", (e as Error)?.message ?? e);
    return json({ ok: false, error: "Erro interno. Tente de novo." }, 500);
  }
});
