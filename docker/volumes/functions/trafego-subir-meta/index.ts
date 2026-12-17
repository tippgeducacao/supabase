// Tráfego Pago › Esteira: "Subir na Meta" (fase 3, 09/12/2026). A regra mora em ./handler.ts.
//
// Quem chama:
//   - o botão da Esteira, logo depois de `trafego_pedir_subida` pôr as peças na fila, com a sessão de
//     quem clicou (diretoria ou gestor de tráfego: `trafego_pode_operar_meta`):
//       { "acao": "rodar", "pedido_id": "…" }
//   - o cron `trafego-subir-meta` (a cada 2 min, só quando há trabalho), pelo cabeçalho X-Cron-Token
//     (segredo em app_secrets): continua a fila, confere vídeo processando e cumpre a agenda (e, desde
//     17/12/2026, a troca da verba da aula na última semana).
// O token da Meta é o de meta_accounts e não sai do servidor.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { getSegredo } from "../_shared/segredos.ts";
import { ErroDrive, lerLinkDoDrive, tokenDeAcesso, type Dependencias as DepsDrive } from "../trafego-drive-pasta/handler.ts";
import { ErroSubida, rodar, type Dependencias, type PecaNaFila } from "./handler.ts";

const BUCKET = "trafego-criativos";
const PUBLICO = (Deno.env.get("PUBLIC_SUPABASE_URL") || "https://api.ppgeducacao.site").replace(/\/$/, "");
const paraPublico = (u: string) => u.replace(/^https?:\/\/(supabase-)?kong:8000/i, PUBLICO);

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

/** Objeto do Storage dentro de uma URL do próprio Supabase (anexo da tarefa). */
function objetoDoStorage(url: string): { bucket: string; caminho: string } | null {
  const m = /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/([^?#]+)/.exec(url ?? "");
  return m ? { bucket: decodeURIComponent(m[1]), caminho: decodeURIComponent(m[2]) } : null;
}

const extensao = (nome: string | null | undefined) => (nome ?? "").match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  const urlSupabase = Deno.env.get("SUPABASE_URL")!;
  const chaveServico = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin = createClient(urlSupabase, chaveServico);

  try {
    await exigirAcesso(req, {
      usuario: true,
      rpcPermissao: "trafego_pode_operar_meta",
      segredo: { cabecalho: "x-cron-token", valor: await getSegredo(admin as unknown as Parameters<typeof getSegredo>[0], "TRAFEGO_SUBIR_CRON_TOKEN") },
    });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const corpo = (await req.json().catch(() => ({}))) as { acao?: string; pedido_id?: string };
  if (corpo.acao !== "rodar") return json({ error: "Ação desconhecida." }, 400);
  const pedidoId = typeof corpo.pedido_id === "string" && /^[0-9a-f-]{36}$/i.test(corpo.pedido_id) ? corpo.pedido_id : null;

  // Google Drive: a conexão da casa (a mesma da lista de arquivos do pedido).
  const depsDrive: DepsDrive = {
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
  let tokenDrive: string | null = null;
  const baixarDoDrive = async (peca: PecaNaFila): Promise<Response> => {
    const link = lerLinkDoDrive(peca.url);
    if (!link) throw new ErroSubida("O link do Drive da peça não é de um arquivo.", false);
    if (!tokenDrive) {
      const conexao = await depsDrive.lerConexao();
      if (!conexao?.refresh_token) throw new ErroSubida("O Google Drive não está conectado. A diretoria conecta em Tráfego Pago › Nomenclatura.", false);
      try {
        tokenDrive = await tokenDeAcesso(depsDrive, conexao.refresh_token);
      } catch (e) {
        if (e instanceof ErroDrive) throw new ErroSubida(e.message, e.status >= 500);
        throw e;
      }
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${tokenDrive}` };
    if (link.chaveRecurso) headers["X-Goog-Drive-Resource-Keys"] = `${link.id}/${link.chaveRecurso}`;
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/${link.id}?alt=media&supportsAllDrives=true`, { headers });
    if (!r.ok) {
      await r.body?.cancel();
      if (r.status === 404 || r.status === 403) {
        throw new ErroSubida(`O Drive não entregou o arquivo (${r.status}): ele saiu da pasta ou a conta conectada perdeu o acesso.`, false);
      }
      throw new ErroSubida(`O Drive não respondeu (${r.status}).`, true);
    }
    return r;
  };

  const baixarDoStorage = async (bucket: string, caminho: string): Promise<{ bytes: Uint8Array; mime: string | null }> => {
    const { data, error } = await admin.storage.from(bucket).download(caminho);
    if (error || !data) throw new ErroSubida(`Não achei o arquivo da peça no armazenamento (${error?.message ?? "vazio"}).`, false);
    return { bytes: new Uint8Array(await data.arrayBuffer()), mime: data.type || null };
  };

  const deps: Dependencias = {
    fetch,
    tokenDaConta: async (conta) => {
      const { data } = await admin
        .from("meta_accounts")
        .select("access_token")
        .eq("is_active", true)
        .in("ad_account_id", [conta, `act_${conta}`])
        .limit(1)
        .maybeSingle();
      return (data?.access_token as string | null) ?? null;
    },
    pegarFila: async (pedido, limite) => {
      const { data, error } = await admin.rpc("trafego_subida_pegar", { p_pedido: pedido, p_limite: limite });
      if (error) throw new Error(`fila: ${error.message}`);
      return (data ?? []) as PecaNaFila[];
    },
    pegarConjunto: async (pedido) => {
      const { data, error } = await admin.rpc("trafego_subida_pegar_conjunto", { p_pedido: pedido });
      if (error) throw new Error(`conjunto: ${error.message}`);
      return data === true;
    },
    gravarPeca: async (id, campos) => {
      const { error } = await admin.from("trafego_criativos").update(campos).eq("id", id);
      if (error) throw new Error(`gravar peça: ${error.message}`);
    },
    gravarPedido: async (id, campos) => {
      const { error } = await admin.from("trafego_pedidos").update(campos).eq("id", id);
      if (error) throw new Error(`gravar pedido: ${error.message}`);
    },
    statusInicial: async (id) => {
      const { data, error } = await admin.rpc("trafego_subida_status_inicial", { p_criativo: id });
      if (error) throw new Error(`status inicial: ${error.message}`);
      return data === "ACTIVE" ? "ACTIVE" : "PAUSED";
    },
    agendaDevida: async () => {
      const { data, error } = await admin.rpc("trafego_agenda_devida");
      if (error) throw new Error(`agenda: ${error.message}`);
      return (data ?? []) as Awaited<ReturnType<Dependencias["agendaDevida"]>>;
    },
    verbaDevida: async () => {
      const { data, error } = await admin.rpc("trafego_verba_devida");
      if (error) throw new Error(`verba: ${error.message}`);
      return (data ?? []) as Awaited<ReturnType<Dependencias["verbaDevida"]>>;
    },
    registrarAcao: async (a) => {
      await admin.from("trafego_meta_acoes").insert({ ...a, feito_por: a.feito_por ?? null });
    },
    registrarEvento: async (pedido, task, tipo, detalhe) => {
      await admin.from("trafego_eventos").insert({ pedido_id: pedido, task_id: task, tipo, detalhe, autor: null });
    },
    midiaDaPeca: async (peca) => {
      const nome = `${peca.nome_final}.${extensao(peca.nome_original) ?? "jpg"}`;
      if (peca.origem === "upload" && peca.storage_path) {
        const m = await baixarDoStorage(BUCKET, peca.storage_path);
        return { ...m, nome };
      }
      if (peca.origem === "drive") {
        const r = await baixarDoDrive(peca);
        return { bytes: new Uint8Array(await r.arrayBuffer()), mime: r.headers.get("content-type"), nome };
      }
      const obj = objetoDoStorage(peca.url);
      if (obj) return { ...(await baixarDoStorage(obj.bucket, obj.caminho)), nome };
      const r = await fetch(peca.url);
      if (!r.ok) throw new ErroSubida(`O link do anexo não abriu (${r.status}).`, r.status >= 500);
      return { bytes: new Uint8Array(await r.arrayBuffer()), mime: r.headers.get("content-type"), nome };
    },
    urlDoVideo: async (peca) => {
      const assinar = async (bucket: string, caminho: string) => {
        const { data, error } = await admin.storage.from(bucket).createSignedUrl(caminho, 6 * 3600);
        if (error || !data?.signedUrl) throw new ErroSubida(`Não deu para gerar o link do vídeo (${error?.message ?? "vazio"}).`, true);
        return paraPublico(data.signedUrl);
      };
      if (peca.origem === "upload" && peca.storage_path) return assinar(BUCKET, peca.storage_path);
      if (peca.origem === "drive") {
        // A Meta baixa o vídeo por link, e o Drive não abre sem login: copia para o Storage primeiro
        // (em fluxo, sem carregar o arquivo inteiro na memória da função).
        const r = await baixarDoDrive(peca);
        const caminho = `subida/${peca.criativo_id}.${extensao(peca.nome_original) ?? "mp4"}`;
        const envio = await fetch(`${urlSupabase.replace(/\/$/, "")}/storage/v1/object/${BUCKET}/${caminho}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${chaveServico}`,
            "Content-Type": r.headers.get("content-type") || "video/mp4",
            "x-upsert": "true",
          },
          body: r.body,
          // @ts-ignore: Deno exige duplex para corpo em fluxo
          duplex: "half",
        });
        if (!envio.ok) throw new ErroSubida(`Não deu para copiar o vídeo do Drive (${envio.status}).`, envio.status >= 500);
        return assinar(BUCKET, caminho);
      }
      const obj = objetoDoStorage(peca.url);
      if (obj) return assinar(obj.bucket, obj.caminho);
      return peca.url;
    },
  };

  try {
    const resumo = await rodar(deps, { pedidoId, prazoMs: 45_000 });
    console.log("[trafego-subir-meta]", JSON.stringify({ pedido: pedidoId ? "um" : "fila", ...resumo, erros: resumo.erros.length }));
    return json(resumo);
  } catch (e) {
    console.error("[trafego-subir-meta]", e);
    return json({ error: "Não deu para subir agora. As peças seguem na fila e o sistema tenta de novo em instantes." }, 500);
  }
});
