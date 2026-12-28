// Edge Function: ies-portal-comprovante — Portal da Unidade Certificadora (28/12/2026).
//
// Abre o comprovante do pagamento do repasse de um mês (o anexo da tarefa do Gestor que pagou o
// mês, guardado em ies_repasse_meses). Quem AUTORIZA é o banco: a RPC
// ies_portal_repasse_comprovante_abrir, chamada com o token de quem pediu, confere a conta ativa e o
// termo, confere que o mês pago é da unidade e registra "abriu_comprovante". Só depois esta edge
// gera o link de 5 minutos com a service_role — o papel ies_portal continua sem ler Storage.
//
// Chamadores: o Financeiro do portal (conta ies_portal), a visão da PPGVET (colaborador que opera o
// portal, pelo ies_admin_ver_como da unidade) e a aba Financeiro da tela Unidades certificadoras
// (origem "ppgvet": ies_admin_repasse_comprovante_abrir, mesmo portão, sem o "entrou no portal" da
// visão). Mesmo desenho de ies-portal-documento.
// Ver docs/Portal da IES.md.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MES = /^\d{4}-(0[1-9]|1[0-2])-01$/;
/** Os buckets de onde o comprovante pode vir (anexos do Gestor). O banco só grava estes; a edge confere de novo. */
const BUCKETS = new Set(["gt-chat-media", "gt-doc-assets"]);
const VALIDADE_S = 300;
const PUBLIC_SUPABASE_URL = Deno.env.get("PUBLIC_SUPABASE_URL") || "https://api.ppgeducacao.site";
/** URL interna do Kong → host público (o navegador da unidade não enxerga `kong:8000`). */
const urlPublica = (u: string) => u.replace(/^https?:\/\/(?:supabase-)?kong:8000/i, PUBLIC_SUPABASE_URL);

interface Corpo {
  /** O mês de referência, AAAA-MM-01. */
  mes?: string;
  /** Só na visão da PPGVET e na tela da PPGVET: a unidade. A conta da IES não manda (é a dela). */
  unidade_id?: string;
  /** "ppgvet" = a tela Unidades certificadoras (não é a visão do portal). */
  origem?: string;
  baixar?: boolean;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  let token: string;
  let papel: "authenticated" | "ies_portal";
  try {
    const quem = await exigirAcesso(req, { usuario: true, contaIes: true });
    if (quem.tipo !== "usuario") return json({ error: "Só pelo portal." }, 403);
    token = quem.token;
    papel = quem.papel;
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  try {
    const corpo = (await req.json().catch(() => ({}))) as Corpo;
    const mes = corpo.mes ?? "";
    if (!MES.test(mes)) return json({ error: "Mês inválido." }, 400);

    let rpc: string;
    let args: Record<string, unknown>;
    if (papel === "ies_portal") {
      rpc = "ies_portal_repasse_comprovante_abrir";
      args = { p_mes: mes };
    } else {
      if (!corpo.unidade_id || !UUID.test(corpo.unidade_id)) return json({ error: "Unidade inválida." }, 400);
      if (corpo.origem === "ppgvet") {
        rpc = "ies_admin_repasse_comprovante_abrir";
        args = { p_cert: corpo.unidade_id, p_mes: mes };
      } else {
        rpc = "ies_admin_ver_como";
        args = { p_cert: corpo.unidade_id, p_rpc: "ies_portal_repasse_comprovante_abrir", p_args: { p_mes: mes } };
      }
    }

    const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
    const apikey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const r = await fetch(`${url}/rest/v1/rpc/${rpc}`, {
      method: "POST",
      headers: { apikey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const resposta = await r.json().catch(() => null) as
      | { bucket?: string; storage_path?: string; nome_arquivo?: string | null; message?: string }
      | null;
    if (!r.ok) {
      // PT403/PT404 do banco viram 403/404 no PostgREST: repassa a mensagem dele, sem detalhe interno.
      const status = r.status === 403 || r.status === 404 ? r.status : 502;
      return json({ error: resposta?.message ?? "Não foi possível abrir o comprovante." }, status);
    }
    if (!resposta?.storage_path || !resposta.bucket || !BUCKETS.has(resposta.bucket)) {
      return json({ error: "Este mês não tem comprovante no portal." }, 404);
    }

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await admin.storage.from(resposta.bucket).createSignedUrl(
      resposta.storage_path,
      VALIDADE_S,
      corpo.baixar ? { download: resposta.nome_arquivo || true } : undefined,
    );
    if (error || !data?.signedUrl) return json({ error: "O arquivo não está disponível no momento." }, 404);
    return json({ url: urlPublica(data.signedUrl), nome_arquivo: resposta.nome_arquivo ?? null });
  } catch (e) {
    console.error("[ies-portal-comprovante]", e);
    return json({ error: "Erro inesperado." }, 500);
  }
});
