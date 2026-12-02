// email-resend-dominio — cria e verifica um domínio de envio no Resend pela API, sem abrir o painel
// (02/12/2026: domínio próprio da newsletter do blog, porque o email.ppgeducacao.com tem reputação
// baixa no Gmail). Só Marketing ou o segredo do cron do Marketing. Devolve os registros de DNS.
// https://resend.com/docs/api-reference/domains/create-domain
// Corpo: {"acao":"criar"|"ver"|"verificar","dominio":"news.ppgvet.com.br"}
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";

// Só subdomínio dos nossos domínios: a função não serve para cadastrar domínio de terceiro.
const DOMINIO_NOSSO = /^[a-z0-9-]{1,40}\.(ppgvet\.com\.br|ppgeducacao\.com(\.br)?)$/;
const API = "https://api.resend.com/domains";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const segredoCron = req.headers.get("x-mkt-grupos-cron");
  if (segredoCron) {
    const { data, error } = await admin.rpc("mkt_grupos_validar_cron", { p_segredo: segredoCron });
    if (error || data !== true) return json({ ok: false, erro: "Não autorizado" }, 401);
  } else {
    try {
      await exigirAcesso(req, { usuario: true, rpcPermissao: "is_marketing_user" });
    } catch (e) {
      return respostaAcessoNegado(e, corsHeaders);
    }
  }

  const corpo = await req.json().catch(() => ({})) as { acao?: string; dominio?: string; id?: string };
  const dominio = String(corpo.dominio ?? "").trim().toLowerCase();
  if (!DOMINIO_NOSSO.test(dominio)) return json({ ok: false, erro: "Domínio fora dos nossos" }, 400);
  const chave = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!chave) return json({ ok: false, erro: "Resend não configurado" }, 500);
  const resend = (caminho: string, metodo = "GET", body?: unknown) =>
    fetch(`${API}${caminho}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000),
    }).then(async (r) => ({ status: r.status, dados: await r.json().catch(() => null) }));

  try {
    if (corpo.acao === "criar") {
      const r = await resend("", "POST", { name: dominio, region: "sa-east-1" });
      return json({ ok: r.status < 300, status: r.status, dominio: r.dados }, r.status < 300 ? 200 : 502);
    }
    // ver / verificar: pelo id da criação, ou acha pelo nome (a lista pode voltar 429 com a conta ocupada).
    let id = /^[0-9a-f-]{36}$/.test(String(corpo.id ?? "")) ? String(corpo.id) : null;
    if (!id) {
      const lista = await resend("");
      if (lista.status >= 300) return json({ ok: false, status: lista.status, erro: "Resend recusou a lista" }, 502);
      id = (lista.dados?.data ?? []).find((d: { name: string }) => d.name === dominio)?.id ?? null;
      if (!id) return json({ ok: false, erro: "Domínio não está no Resend" }, 404);
    }
    if (corpo.acao === "apagar") {
      const r = await resend(`/${id}`, "DELETE");
      return json({ ok: r.status < 300, status: r.status, dominio: r.dados }, r.status < 300 ? 200 : 502);
    }
    if (corpo.acao === "verificar") await resend(`/${id}/verify`, "POST");
    const r = await resend(`/${id}`);
    if (r.dados?.name && r.dados.name !== dominio) return json({ ok: false, erro: "O id é de outro domínio" }, 400);
    return json({ ok: r.status < 300, status: r.status, dominio: r.dados });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
