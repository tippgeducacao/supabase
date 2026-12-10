// Tráfego Pago: lista uma pasta (ou um arquivo) do Google Drive para virar criativos do pedido.
// Quem chama: o bloco "Tráfego pago" da tarefa (Link do Drive). Regra e porquês em ./handler.ts.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { ErroDrive, listarDoDrive, miniaturasDoDrive, parteDoVideo, tamanhoDaMiniatura, type Dependencias } from "./handler.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  // Colaborador logado que enxerga o Tráfego Pago (marketing e diretoria).
  try {
    await exigirAcesso(req, { usuario: true, rpcPermissao: "trafego_pode_ver" });
  } catch (e) {
    return respostaAcessoNegado(e, cors);
  }

  try {
    const corpo = (await req.json().catch(() => ({}))) as { link?: string; miniaturas?: unknown; tamanho?: unknown; baixar?: unknown; inicio?: unknown };
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const deps: Dependencias = {
      fetch,
      clientId: Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID") ?? "",
      clientSecret: Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET") ?? "",
      lerConexao: async () => {
        const { data, error } = await admin
          .from("trafego_drive_conexao")
          .select("conta_email, refresh_token")
          .eq("id", 1)
          .maybeSingle();
        if (error) throw error;
        return data;
      },
      registrarUso: async (erro) => {
        await admin
          .from("trafego_drive_conexao")
          .update({ ultimo_uso_em: new Date().toISOString(), ultimo_erro: erro })
          .eq("id", 1);
      },
    };
    // Uma parte de um vídeo, para o editor da Central de Ideias: { baixar: id do Drive, inicio: byte }.
    if (corpo.baixar !== undefined) {
      const parte = await parteDoVideo(corpo.baixar, corpo.inicio ?? 0, deps);
      return new Response(parte.body, { headers: { ...cors, "Content-Type": "application/octet-stream" } });
    }
    // Miniaturas das peças já no pedido (lista do pedido e Esteira): { miniaturas: [ids do Drive] }.
    if (Array.isArray(corpo.miniaturas)) {
      const motivos: Record<string, number> = {};
      const miniaturas = await miniaturasDoDrive(corpo.miniaturas as string[], deps, motivos, tamanhoDaMiniatura(corpo.tamanho));
      const ok = Object.values(miniaturas).filter(Boolean).length;
      // Só contagem e motivo (status do Drive), nunca id de arquivo nem token: é o que explica o ícone na tela.
      console.log("[trafego-drive-pasta] miniaturas", JSON.stringify({ pedidas: Object.keys(miniaturas).length, ok, motivos }));
      return json({ miniaturas, motivos });
    }
    return json(await listarDoDrive(String(corpo.link ?? ""), deps));
  } catch (e) {
    if (e instanceof ErroDrive) return json({ error: e.message }, e.status);
    console.error("[trafego-drive-pasta]", e);
    return json({ error: "Não deu para ler o Google Drive agora. Tente de novo." }, 500);
  }
});
