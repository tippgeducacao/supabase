// Tráfego Pago › Campanhas: os números da Meta ao vivo e o pausar/ativar. Regras e porquês em ./handler.ts.
//
// Quem chama: a aba Campanhas do Tráfego Pago (Portal Marketing), com a sessão de quem está logado.
//   { "acao": "metricas", "inicio": "2026-11-27", "fim": "2026-12-03", "contas": ["1187337038878748"] }
//   { "acao": "status", "conta": "1187337038878748", "nivel": "anuncio", "id": "1202…", "ativo": false }
// Ver: trafego_pode_ver (Marketing e diretoria). Pausar e ativar: trafego_pode_operar_meta (diretoria e
// o gestor de tráfego avisado na aprovação). Token: o de meta_accounts, que não sai do servidor.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import {
  contaSemPrefixo, ErroGerenciador, lerMetricas, mudarStatus, validarPedidoStatus, type ContaMeta,
} from "./handler.ts";

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  let chamador;
  try {
    chamador = await exigirAcesso(req, { usuario: true, rpcPermissao: "trafego_pode_ver" });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const corpo = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const lerContas = async (): Promise<ContaMeta[]> => {
    const { data, error } = await admin
      .from("meta_accounts")
      .select("ad_account_id, account_name, access_token")
      .eq("is_active", true);
    if (error) throw new ErroGerenciador(500, error.message);
    return ((data ?? []) as { ad_account_id: string; account_name: string | null; access_token: string | null }[])
      .filter((c) => !!c.access_token)
      .map((c) => ({ id: contaSemPrefixo(c.ad_account_id), nome: c.account_name, token: c.access_token as string }));
  };

  try {
    if (corpo.acao === "metricas") {
      return json(await lerMetricas({ fetch }, await lerContas(), corpo));
    }

    if (corpo.acao === "status") {
      // Pausar e ativar é de quem opera o tráfego; a conferência roda com a sessão da pessoa.
      const token = chamador.tipo === "usuario" ? chamador.token : "";
      const r = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/trafego_pode_operar_meta`, {
        method: "POST",
        headers: {
          apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      if (!r.ok || (await r.json().catch(() => false)) !== true) {
        return json({ error: "Pausar e ativar na Meta é da diretoria e do gestor de tráfego." }, 403);
      }

      const pedido = validarPedidoStatus(corpo);
      const conta = (await lerContas()).find((c) => c.id === pedido.conta);
      const registrar = (extra: { objeto_nome?: string | null; status_depois?: string | null; erro?: string | null }) =>
        admin.from("trafego_meta_acoes").insert({
          ad_account_id: pedido.conta,
          nivel: pedido.nivel,
          objeto_id: pedido.id,
          acao: pedido.ativo ? "ativar" : "pausar",
          feito_por: chamador.tipo === "usuario" ? chamador.usuarioId : null,
          ...extra,
        });
      try {
        const feito = await mudarStatus({ fetch }, conta, pedido);
        await registrar({ objeto_nome: feito.nome, status_depois: feito.status_efetivo ?? feito.status });
        return json(feito);
      } catch (e) {
        await registrar({ erro: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    }

    return json({ error: "Ação desconhecida." }, 400);
  } catch (e) {
    if (e instanceof ErroGerenciador) return json({ error: e.message, ...(e.limite ? { limite: true } : {}) }, e.status);
    console.error("trafego-gerenciador", e);
    return json({ error: "Não deu para falar com a Meta agora. Tente de novo." }, 500);
  }
});
