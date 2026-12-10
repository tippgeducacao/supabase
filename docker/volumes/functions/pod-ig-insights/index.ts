// Podcasts › Instagram: todas as métricas de conta que a Graph API dá para o período escolhido, mais o
// alcance entre seguidores e não seguidores, quem seguiu e deixou de seguir e o público (idade, gênero, cidade) de quem segue.
// Quem chama: Portal Marketing › Podcasts, com a sessão de quem está logado
//   { "de": "2026-11-01", "ate": "2026-11-30", "contas": ["<ig_accounts.id>", ...] }
// Ver: mkt_analytics_pode (Marketing e diretoria). Tokens: os de ig_accounts, que não saem do servidor.
// Regras em ./insights.ts e docs/Marketing — Podcasts.md.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import {
  erroDoPedido, lerMetricas, lerQuebra, METRICAS_SOMAVEIS, METRICAS_UNICAS, pedacosDoPeriodo, somar, somarQuebras, type Pedaco,
} from "./insights.ts";

const META_API = "https://graph.facebook.com/v21.0";

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- resposta livre da Graph API
async function graph(caminho: string, token: string): Promise<any> {
  const resp = await fetch(`${META_API}/${caminho}&access_token=${token}`);
  const corpo = await resp.json().catch(() => ({}));
  if (corpo?.error) throw new Error(`${corpo.error.message} [${corpo.error.code}]`);
  return corpo;
}

/** Várias métricas numa chamada; se a Meta recusar uma, tenta uma a uma e deixa de fora só a recusada. */
async function metricasDoPedaco(igUser: string, token: string, metricas: readonly string[], p: Pedaco, erros: string[]) {
  const base = (m: string) => `${igUser}/insights?metric=${m}&metric_type=total_value&period=day&since=${p.since}&until=${p.until}`;
  try {
    return lerMetricas(await graph(base(metricas.join(",")), token));
  } catch {
    const saida: Record<string, number> = {};
    await Promise.all(metricas.map(async (m) => {
      try { Object.assign(saida, lerMetricas(await graph(base(m), token))); }
      catch (e) { erros.push(`${m}: ${e instanceof Error ? e.message : e}`); }
    }));
    return saida;
  }
}

async function quebra(caminho: string, token: string, erros: string[]) {
  try { return lerQuebra(await graph(caminho, token)); }
  catch (e) { erros.push(`${caminho.split("?")[1]?.slice(0, 60)}: ${e instanceof Error ? e.message : e}`); return []; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  try {
    await exigirAcesso(req, { usuario: true, rpcPermissao: "mkt_analytics_pode" });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  try {
    const { de, ate, contas } = await req.json().catch(() => ({}));
    const erroPedido = erroDoPedido(de, ate, contas);
    if (erroPedido) return json({ erro: erroPedido }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: linhas, error } = await admin
      .from("ig_accounts").select("id, ig_user_id, access_token").in("id", contas).eq("is_active", true);
    if (error) throw new Error(`ig_accounts: ${error.message}`);

    const pedacos = pedacosDoPeriodo(de, ate);
    const umPedaco = pedacos.length === 1;

    const resultado = await Promise.all((linhas ?? []).map(async (c) => {
      const erros: string[] = [];
      if (!c.ig_user_id || !c.access_token) return { id: c.id, erros: ["conta sem token"] };
      const tk = c.access_token as string;
      const u = c.ig_user_id as string;

      const totais: Record<string, number> = {};
      for (const parcial of await Promise.all(pedacos.map((p) => metricasDoPedaco(u, tk, METRICAS_SOMAVEIS, p, erros)))) {
        somar(totais, parcial);
      }
      // Pessoa única não soma entre pedaços: só com o período numa consulta só.
      const unicas = umPedaco ? await metricasDoPedaco(u, tk, METRICAS_UNICAS, pedacos[0], erros) : {};
      const p0 = pedacos[0];
      const alcancePorTipo = umPedaco
        ? await quebra(`${u}/insights?metric=reach&metric_type=total_value&period=day&breakdown=follow_type&since=${p0.since}&until=${p0.until}`, tk, erros)
        : [];

      // Quem seguiu e quem deixou de seguir: conta (não pessoa única), soma entre pedaços.
      const seguidas = somarQuebras(await Promise.all(pedacos.map((p) =>
        quebra(`${u}/insights?metric=follows_and_unfollows&metric_type=total_value&period=day&breakdown=follow_type&since=${p.since}&until=${p.until}`, tk, erros)
      )));

      const demo = (b: string) =>
        quebra(`${u}/insights?metric=follower_demographics&period=lifetime&timeframe=this_month&metric_type=total_value&breakdown=${b}`, tk, erros);
      const [idade, genero, cidade] = await Promise.all([demo("age"), demo("gender"), demo("city")]);

      return {
        id: c.id,
        totais,
        alcance: unicas.reach ?? null,
        contas_engajadas: unicas.accounts_engaged ?? null,
        alcance_por_tipo: alcancePorTipo,
        seguiram: seguidas.FOLLOWER ?? null,
        deixaram_de_seguir: seguidas.NON_FOLLOWER ?? null,
        publico: { idade, genero, cidades: cidade.slice(0, 8) },
        erros,
      };
    }));

    for (const r of resultado) if (r.erros?.length) console.log(`[pod-ig-insights] ${r.id}: ${r.erros.join(" | ")}`);
    return json({ de, ate, pedacos: pedacos.length, contas: resultado });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[pod-ig-insights]", msg);
    return json({ erro: msg }, 500);
  }
});
