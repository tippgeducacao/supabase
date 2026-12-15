import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { segredosDe } from "../_shared/sacTalentosAssinatura.ts";
import { entregar, type Saida } from "../sac-central-talentos/contrato.ts";

Deno.serve(async req => {
  if (req.method !== "POST") return new Response(null,{status:405});
  if (!req.headers.get("x-cron-token")) return new Response(null,{status:401});
  const db = createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const {data: token} = await db.from("app_secrets").select("valor").eq("chave","SAC_CT_CRON_TOKEN").single();
  try {
    await exigirAcesso(req,{segredo:{cabecalho:"x-cron-token",valor:token?.valor ?? null}});
  } catch(e) { return respostaAcessoNegado(e); }
  const {data: config} = await db.from("app_secrets").select("chave,valor")
    .in("chave", ["SAC_TALENTOS_ATIVO","SAC_CT_PARA_CENTRAL"]);
  const valores = new Map(config?.map(c => [c.chave, c.valor] as const));
  const segredos = segredosDe(valores.get("SAC_CT_PARA_CENTRAL"));
  if (valores.get("SAC_TALENTOS_ATIVO")!=="true" || !segredos.length) return new Response(null,{status:503});
  const {data,error} = await db.rpc("sac_ct_reservar");
  if (error) return new Response(null,{status:503});
  const resultados = await Promise.allSettled((data as Saida[]).map(async item => {
    const resposta = await entregar(item,segredos);
    const {error} = await db.rpc("sac_ct_resultado",{p_evento:item.evento,p_reserva:item.reserva,...resposta});
    if (error) throw new Error("confirmacao");
  }));
  return Response.json({processados:resultados.length},{status:resultados.some(r=>r.status==="rejected") ? 503 : 200});
});
