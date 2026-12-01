// mkt-lp-atualizar-sites — manda PPGVET, PPG e Escola se republicarem com a cópia nova do sistema
// (Landing Pages: botão "Atualizar sites" e a atualização diária das 06:30). Chama o Deploy Hook de
// cada projeto na Vercel (endereços no cofre, `mkt_lp_hook_<site>`, lidos por mkt_lp_hooks) e anota
// em mkt_lp_atualizacoes. O build de cada site copia os dados da edge mkt-lp-dados.
// A diária só republica quando os dados mudaram (hash do JSON × `_hash` da última atualização que
// deu certo; pedido do usuário, 01/12/2026). O botão sempre republica.
// https://vercel.com/docs/deploy-hooks
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { hashDosDados, montarDadosDosSites } from "../_shared/dadosDosSites.ts";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  let quem: string | null = null;
  const segredoCron = req.headers.get("x-mkt-grupos-cron");
  if (segredoCron) {
    const { data, error } = await admin.rpc("mkt_grupos_validar_cron", { p_segredo: segredoCron });
    if (error || data !== true) return json({ ok: false, erro: "Não autorizado" }, 401);
  } else {
    try {
      const c = await exigirAcesso(req, { usuario: true, rpcPermissao: "is_marketing_user" });
      quem = c.tipo === "usuario" ? c.usuarioId : null;
    } catch (e) {
      return respostaAcessoNegado(e, corsHeaders);
    }
  }

  let hash: string;
  try {
    hash = await hashDosDados(await montarDadosDosSites(admin));
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
  if (segredoCron) {
    const { data: ultima } = await admin.from("mkt_lp_atualizacoes").select("resultado")
      .eq("ok", true).order("pedida_em", { ascending: false }).limit(1).maybeSingle();
    if ((ultima?.resultado as Record<string, unknown> | undefined)?._hash === hash) {
      return json({ ok: true, pulado: "nada mudou desde a última atualização" });
    }
  }

  const { data: hooks, error } = await admin.rpc("mkt_lp_hooks");
  if (error) return json({ ok: false, erro: error.message }, 500);
  if (!hooks?.length) return json({ ok: false, erro: "Nenhum site ligado (Deploy Hook) no cofre." }, 503);

  const resultado: Record<string, string> = {};
  for (const h of hooks as { site: string; url: string }[]) {
    try {
      const r = await fetch(h.url, { method: "POST", signal: AbortSignal.timeout(15000) });
      resultado[h.site] = r.ok ? "pedido" : `erro ${r.status}`;
    } catch (e) {
      resultado[h.site] = `erro ${e instanceof Error ? e.message : String(e)}`.slice(0, 120);
    }
  }
  const ok = Object.values(resultado).every((v) => v === "pedido");
  await admin.from("mkt_lp_atualizacoes").insert({
    origem: segredoCron ? "diaria" : "botao", pedida_por: quem, resultado: { ...resultado, _hash: hash }, ok,
  });
  return json({ ok, resultado });
});
