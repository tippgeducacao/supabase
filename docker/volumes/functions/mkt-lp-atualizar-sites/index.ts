// mkt-lp-atualizar-sites — avisa PPGVET, PPG e Trilhas que a cópia do sistema mudou (Landing Pages:
// botão "Atualizar sites" e a atualização diária das 06:30). Dispara em cada repo do GitHub a automação
// `atualizar-do-sistema.yml`, que copia a edge mkt-lp-dados para dentro do repo e grava só se mudou; a
// Vercel publica o commit. O site não fala com o sistema nem no build nem na visita (02/12/2026).
// Chave: a mesma do Construtor (app_secrets GITHUB_TOKEN_SITES, decisão do dono em 02/12/2026). O disparo
// é repository_dispatch, que só pede "Contents: write", permissão que ela já tem.
// A diária só dispara quando os dados mudaram (hash do JSON × `_hash` da última atualização que
// deu certo; pedido do usuário, 01/12/2026). O botão sempre dispara.
// O botão antes gera os resumos de bio pendentes (até 30, _shared/biosSiteGerar.ts, 22/12/2026), para a
// bio editada no Pedagógico sair já resumida; falha ou falta de tempo na geração nunca barra o disparo.
// https://docs.github.com/rest/repos/repos#create-a-repository-dispatch-event
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { getSegredo } from "../_shared/segredos.ts";
import { hashDosDados, montarDadosDosSites } from "../_shared/dadosDosSites.ts";
import { gerarResumosPendentes } from "../_shared/biosSiteGerar.ts";

// Teto da geração de resumos no botão: a tela espera a resposta e o Cloudflare corta em ~100 s (docs/Pedagógico.md).
const PRAZO_BIOS_MS = 60_000;

// Site → repo no GitHub (org tippgeducacao) com a automação atualizar-do-sistema.yml (ouve esse event_type).
// A Escola (ppgvetacademy) não entra: a chave não alcança o repo da Academy e ela confere sozinha todo
// dia às 6h45 (decisão do dono, 02/12/2026).
const REPOS: Record<string, string> = {
  ppgvet: "paginappgvet",
  ppg: "p-gina-ppg",
  trilhas: "trilhas-ppgvet",
  // Aulas gratuitas (aulas.ppgvet.com.br): só os grupos (07/12/2026).
  aulas: "aulagratuitappgvet",
};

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

  let bios: unknown = null;
  if (!segredoCron) {
    try {
      bios = await gerarResumosPendentes(admin, { prazoMs: PRAZO_BIOS_MS });
    } catch (e) {
      const erro = e instanceof Error ? e.message : String(e);
      console.error("[mkt-lp-atualizar-sites] resumos de bio:", erro);
      bios = { ok: false, erro };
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

  const token = await getSegredo(admin as unknown as Parameters<typeof getSegredo>[0], "GITHUB_TOKEN_SITES");
  if (!token) return json({ ok: false, erro: "Falta a chave do GitHub do Construtor (GITHUB_TOKEN_SITES)." }, 503);

  const resultado: Record<string, string> = {};
  for (const [site, repo] of Object.entries(REPOS)) {
    try {
      const r = await fetch(
        `https://api.github.com/repos/tippgeducacao/${repo}/dispatches`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "sistema-landing-pages",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ event_type: "atualizar-do-sistema" }),
          signal: AbortSignal.timeout(15000),
        },
      );
      resultado[site] = r.ok ? "pedido" : `erro ${r.status}`;
    } catch (e) {
      resultado[site] = `erro ${e instanceof Error ? e.message : String(e)}`.slice(0, 120);
    }
  }
  const ok = Object.values(resultado).every((v) => v === "pedido");
  await admin.from("mkt_lp_atualizacoes").insert({
    origem: segredoCron ? "diaria" : "botao", pedida_por: quem, resultado: { ...resultado, _hash: hash }, ok,
  });
  return json({ ok, resultado, ...(bios ? { bios } : {}) });
});
