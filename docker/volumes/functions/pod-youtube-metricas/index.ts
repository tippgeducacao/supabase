// Podcasts › YouTube: 1x/dia (cron 'pod-youtube-metricas', 6h10 de Brasília) guarda os números
// públicos de cada canal dos podcasts (pod_metricas_diarias) e de cada vídeo (pod_youtube_video_metricas).
// Quem chama: só o cron, com a chave de serviço. Credencial: a conta de serviço gsc-claude do vault
// ('google_datamanager_sa', a mesma do GA4 e da Central de Ideias), escopo youtube.readonly.
// Regras e porquês em docs/Marketing — Podcasts.md.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { tokenDaContaDeServico } from "../_shared/googleContaServico.ts";
import {
  diaEmSaoPaulo, ESCOPO_YOUTUBE, idsDosVideos, lerCanais, lerVideos, linhasDeCurtidasDoDia, linhasDoDia, unificarPatrocinadores, type Buscar,
} from "./youtube.ts";

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    await exigirAcesso(req, { servico: true });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  try {
    const { data: podcasts, error: erroPods } = await admin
      .from("ped_podcasts").select("youtube_channel_id").eq("ativo", true).not("youtube_channel_id", "is", null);
    if (erroPods) throw new Error(`ped_podcasts: ${erroPods.message}`);
    const idsCanais = [...new Set((podcasts ?? []).map((p) => p.youtube_channel_id as string))];
    if (!idsCanais.length) return json({ canais: 0, videos: 0 });

    const { data: saTexto, error: erroSa } = await admin.rpc("_get_google_datamanager_sa");
    if (erroSa || typeof saTexto !== "string" || !saTexto) throw new Error("Sem a chave do Google no vault");
    const token = await tokenDaContaDeServico(JSON.parse(saTexto), ESCOPO_YOUTUBE);

    const buscar: Buscar = async (url) => {
      const resp = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      const corpo = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(`YouTube HTTP ${resp.status}: ${corpo?.error?.message ?? ""}`);
      return corpo;
    };

    const agora = new Date();
    const dia = diaEmSaoPaulo(agora);
    const carimbo = agora.toISOString();
    const canais = await lerCanais(buscar, idsCanais);

    const { error: erroDia } = await admin.from("pod_metricas_diarias")
      .upsert(canais.flatMap((c) => linhasDoDia(c, dia, carimbo)), { onConflict: "plataforma,conta_id,dia,metrica" });
    if (erroDia) throw new Error(`pod_metricas_diarias: ${erroDia.message}`);

    // Os canais em paralelo: a paginação do playlist (50 por página) é sequencial dentro de cada um.
    const porCanal = await Promise.all(canais.filter((c) => c.uploads).map(async (canal) =>
      lerVideos(buscar, await idsDosVideos(buscar, canal.uploads!))));
    const videos = unificarPatrocinadores(porCanal.flat());
    for (let i = 0; i < videos.length; i += 500) {
      const { error } = await admin.from("pod_youtube_video_metricas")
        .upsert(videos.slice(i, i + 500).map((v) => ({ ...v, atualizado_em: carimbo })), { onConflict: "video_id" });
      if (error) throw new Error(`pod_youtube_video_metricas: ${error.message}`);
    }
    const totalVideos = videos.length;
    const { error: erroCurtidas } = await admin.from("pod_metricas_diarias")
      .upsert(linhasDeCurtidasDoDia(videos, dia, carimbo), { onConflict: "plataforma,conta_id,dia,metrica" });
    if (erroCurtidas) throw new Error(`pod_metricas_diarias (curtidas): ${erroCurtidas.message}`);

    return json({ dia, canais: canais.length, videos: totalVideos });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[pod-youtube-metricas]", msg);
    return json({ erro: msg }, 500);
  }
});
