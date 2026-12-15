import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { segredosDe } from "../_shared/sacTalentosAssinatura.ts";
import { entregar, type Saida } from "../sac-central-talentos/contrato.ts";

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response(null, {headers:corsHeaders});
  if (req.method !== "POST") return new Response(null,{status:405,headers:corsHeaders});
  const db = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  // A tela pode acordar a fila após uma ação confirmada pela RPC. Não aceita
  // destinatário nem conteúdo do browser: a fila já foi autorizada no banco.
  const token = req.headers.has("x-cron-token")
    ? (await db.from("app_secrets").select("valor").eq("chave","SAC_CT_CRON_TOKEN").single()).data
    : null;
  try {
    await exigirAcesso(req,{usuario:true,rpcPermissao:"sac_ct_acesso",segredo:{cabecalho:"x-cron-token",valor:token?.valor ?? null}});
  } catch(e) { return respostaAcessoNegado(e,corsHeaders); }
  const {data: config} = await db.from("app_secrets").select("chave,valor")
    .in("chave", ["SAC_TALENTOS_ATIVO","SAC_CT_PARA_CENTRAL"]);
  const valores = new Map(config?.map(c => [c.chave, c.valor] as const));
  const segredos = segredosDe(valores.get("SAC_CT_PARA_CENTRAL"));
  if (valores.get("SAC_TALENTOS_ATIVO")!=="true" || !segredos.length) return new Response(null,{status:503,headers:corsHeaders});
  const {data,error} = await db.rpc("sac_ct_reservar");
  if (error) return new Response(null,{status:503,headers:corsHeaders});
  const resultados = await Promise.allSettled((data as Saida[]).map(async item => {
    const resposta = await entregar(item,segredos);
    const {error} = await db.rpc("sac_ct_resultado",{p_evento:item.evento,p_reserva:item.reserva,...resposta});
    if (error) throw new Error("confirmacao");
  }));
  return Response.json({processados:resultados.length},{status:resultados.some(r=>r.status==="rejected") ? 503 : 200,headers:corsHeaders});
});
