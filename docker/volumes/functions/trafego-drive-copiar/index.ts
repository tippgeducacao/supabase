// Tráfego Pago: a cópia da peça aprovada na pasta da pós no Google Drive (21/12/2026). A regra mora em ./handler.ts.
//
// Quem chama:
//   - o front, logo depois da aprovação do diretor (`aprovarTrafego`), e o "Tentar de novo" da pasta na
//     Esteira, com a sessão de quem clicou (`trafego_pode_ver`): { task_id } ou { pedido_id }, e { forcar }
//   - o cron `trafego-drive-copiar` (a cada 5 min, só quando há trabalho), pelo cabeçalho X-Cron-Token
//     (segredo em app_secrets): pega o que a chamada do front não terminou e o que foi aprovado antes.
// O token do Drive é o da conexão da casa (`trafego_drive_conexao`) e não sai do servidor.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { getSegredo } from "../_shared/segredos.ts";
import type { Dependencias as DepsDrive } from "../trafego-drive-pasta/handler.ts";
import { ErroDaCopia, rodar, type Dependencias, type PecaParaCopiar } from "./handler.ts";

const BUCKET = "trafego-criativos";
const UUID = /^[0-9a-f-]{36}$/i;

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Objeto do Storage dentro de uma URL do próprio Supabase (anexo da tarefa). */
function objetoDoStorage(url: string): { bucket: string; caminho: string } | null {
  const m = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/([^?#]+)/.exec(url ?? "");
  return m ? { bucket: decodeURIComponent(m[1]), caminho: decodeURIComponent(m[2]) } : null;
}

const caminhoNaUrl = (caminho: string) => caminho.split("/").map(encodeURIComponent).join("/");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const urlSupabase = Deno.env.get("SUPABASE_URL")!.replace(/\/$/, "");
  const chaveServico = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(urlSupabase, chaveServico);

  try {
    await exigirAcesso(req, {
      usuario: true,
      rpcPermissao: "trafego_pode_ver",
      segredo: { cabecalho: "x-cron-token", valor: await getSegredo(admin as unknown as Parameters<typeof getSegredo>[0], "TRAFEGO_DRIVE_CRON_TOKEN") },
    });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const corpo = (await req.json().catch(() => ({}))) as { pedido_id?: unknown; task_id?: unknown; forcar?: unknown };
  let pedidoId = typeof corpo.pedido_id === "string" && UUID.test(corpo.pedido_id) ? corpo.pedido_id : null;
  if (!pedidoId && typeof corpo.task_id === "string" && UUID.test(corpo.task_id)) {
    const { data } = await admin.from("trafego_pedidos").select("id").eq("task_id", corpo.task_id).maybeSingle();
    pedidoId = (data?.id as string | undefined) ?? null;
    if (!pedidoId) return json({ error: "Esta tarefa não tem pedido de tráfego." }, 404);
  }

  const drive: DepsDrive = {
    fetch,
    clientId: Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID") ?? "",
    clientSecret: Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET") ?? "",
    lerConexao: async () => {
      const { data, error } = await admin.from("trafego_drive_conexao").select("conta_email, refresh_token").eq("id", 1).maybeSingle();
      if (error) throw error;
      return data;
    },
    registrarUso: async (erro) => {
      await admin.from("trafego_drive_conexao").update({ ultimo_uso_em: new Date().toISOString(), ultimo_erro: erro }).eq("id", 1);
    },
  };

  const deps: Dependencias = {
    fetch,
    drive,
    pegarFila: async (pedido, limite, forcar) => {
      const { data, error } = await admin.rpc("trafego_drive_copia_pegar", { p_pedido: pedido, p_limite: limite, p_forcar: forcar });
      if (error) throw new Error(`fila: ${error.message}`);
      return (data ?? []) as PecaParaCopiar[];
    },
    gravar: async (id, campos) => {
      const { error } = await admin.from("trafego_criativos").update(campos).eq("id", id);
      if (error) throw new Error(`gravar peça: ${error.message}`);
    },
    // Peça enviada ou anexo: o arquivo em fluxo, direto do Storage (sem carregar o vídeo inteiro).
    abrirArquivo: async (peca) => {
      const obj = peca.origem === "upload" && peca.storage_path ? { bucket: BUCKET, caminho: peca.storage_path } : objetoDoStorage(peca.url);
      const r = obj
        ? await fetch(`${urlSupabase}/storage/v1/object/${encodeURIComponent(obj.bucket)}/${caminhoNaUrl(obj.caminho)}`, {
          headers: { Authorization: `Bearer ${chaveServico}`, apikey: chaveServico },
        })
        : await fetch(peca.url);
      if (!r.ok || !r.body) {
        await r.body?.cancel().catch(() => {});
        throw new ErroDaCopia(`Não achei o arquivo da peça no armazenamento (${r.status}).`);
      }
      const mime = r.headers.get("content-type");
      const tamanho = Number(r.headers.get("content-length"));
      if (Number.isFinite(tamanho) && tamanho > 0) return { corpo: r.body, tamanho, mime };
      const bytes = new Uint8Array(await r.arrayBuffer());
      return { corpo: bytes, tamanho: bytes.length, mime };
    },
  };

  try {
    const resumo = await rodar(deps, { pedidoId, forcar: corpo.forcar === true, prazoMs: 40_000 });
    console.log("[trafego-drive-copiar]", JSON.stringify({ pedido: pedidoId ? "um" : "fila", ...resumo, erros: resumo.erros.length }));
    return json(resumo);
  } catch (e) {
    console.error("[trafego-drive-copiar]", e);
    return json({ error: "Não deu para copiar para o Drive agora. O sistema tenta de novo em alguns minutos." }, 500);
  }
});
