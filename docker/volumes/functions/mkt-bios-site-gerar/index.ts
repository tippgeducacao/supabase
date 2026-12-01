// mkt-bios-site-gerar — resume a bio do Pedagógico para o card do site (≤185 caracteres), com o
// Claude, só com fatos da bio (Landing Pages, pedido do usuário em 01/12/2026: "deixar claro quem é o
// professor e suas experiências, para criar autoridade"). Guarda em mkt_professores_bio_site com o
// hash da bio de origem: bio mudou no Pedagógico, o resumo é refeito no lote seguinte.
// Quem chama: cron mkt-lp-bios-diario (segredo no cabeçalho) ou o Marketing logado. Até 30 por chamada.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { bioSiteValida, pedidoDaBio } from "../_shared/landingPages.ts";

const MODELO = "claude-sonnet-5-5";
const POR_CHAMADA = 30;
const AO_MESMO_TEMPO = 4;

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

  const { data: chave } = await admin.from("ai_api_keys").select("api_key").eq("provider", "anthropic")
    .eq("is_active", true).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!chave?.api_key) return json({ ok: false, erro: "Chave da Anthropic não configurada em /ia-config." }, 503);

  const { data: pendentes, error } = await admin.rpc("mkt_bios_site_pendentes", { p_limite: POR_CHAMADA });
  if (error) return json({ ok: false, erro: error.message }, 500);
  const fila = (pendentes ?? []) as { professor_id: string; nome: string; bio: string; fonte_hash: string }[];

  let feitos = 0, falhas = 0;
  const resumir = async (p: (typeof fila)[number]) => {
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      try {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": chave.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({ model: MODELO, max_tokens: 200, messages: [{ role: "user", content: pedidoDaBio(p.nome, p.bio) }] }),
          signal: AbortSignal.timeout(30000),
        });
        if (!r.ok) continue;
        const corpo = await r.json();
        const texto = bioSiteValida(corpo?.content?.[0]?.text);
        if (!texto) continue;
        const { error: e } = await admin.from("mkt_professores_bio_site").upsert({
          professor_id: p.professor_id, fonte_hash: p.fonte_hash, bio_site: texto, modelo: MODELO, gerada_em: new Date().toISOString(),
        });
        if (!e) { feitos++; return; }
      } catch { /* tenta de novo */ }
    }
    falhas++; // fica pendente: o site usa a 1ª frase até o próximo lote
  };
  for (let i = 0; i < fila.length; i += AO_MESMO_TEMPO) await Promise.all(fila.slice(i, i + AO_MESMO_TEMPO).map(resumir));

  console.log(`[mkt-bios-site-gerar] feitos=${feitos} falhas=${falhas}`);
  return json({ ok: true, feitos, falhas, restam: fila.length === POR_CHAMADA });
});
