// SEM USO desde 22/12/2026: os sites mostram a bio inteira, sem resumo por IA, e o cron mkt-lp-bios-diario
// parou (migration 20261222140000). Fica no repo porque tirar uma edge do deploy não é garantido
// (docs/Infraestrutura e Deploy.md); ver docs/Marketing — Portal e Conteúdo.md.
// mkt-bios-site-gerar — resume a bio do Pedagógico para o card do site (≤185 caracteres), com o
// Claude, só com fatos da bio (Landing Pages, pedido do usuário em 01/12/2026: "deixar claro quem é o
// professor e suas experiências, para criar autoridade"). Guarda em mkt_professores_bio_site com o
// hash da bio de origem: bio mudou no Pedagógico, o resumo é refeito no lote seguinte.
// Quem chama: cron mkt-lp-bios-diario (segredo no cabeçalho) ou o Marketing logado. Até 30 por chamada.
// A geração mora em _shared/biosSiteGerar.ts (o botão "Atualizar sites" usa a mesma, 22/12/2026).
// Cada professor que passa pelo modelo deixa uma linha em mkt_bios_site_tentativas (deu certo ou não,
// o motivo de cada tentativa e o último texto), para conferir falha depois.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { gerarResumosPendentes } from "../_shared/biosSiteGerar.ts";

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

  const r = await gerarResumosPendentes(admin);
  if (!r.ok) return json({ ok: false, erro: r.erro }, r.status);
  return json(r);
});
