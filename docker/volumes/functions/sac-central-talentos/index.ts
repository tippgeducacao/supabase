// acesso: publico — Standard Webhooks no corpo bruto antes de receber qualquer evento da Central.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { segredosDe } from "../_shared/sacTalentosAssinatura.ts";
import { receber } from "./contrato.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, {status:405});
  if (!req.headers.get("webhook-id") || !req.headers.get("webhook-timestamp") || !req.headers.get("webhook-signature")) {
    return Response.json({ok:false,codigo:"assinatura_invalida"}, {status:401});
  }
  // Só a configuração privada é consultada antes da assinatura. A chave de
  // entrada pode ser rotacionada sem reiniciar os outros serviços da VPS.
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const {data: config} = await db.from("app_secrets").select("chave,valor")
    .in("chave", ["SAC_TALENTOS_ATIVO","SAC_CT_DA_CENTRAL"]);
  const valores = new Map(config?.map(c => [c.chave, c.valor] as const));
  const segredos = valores.get("SAC_TALENTOS_ATIVO")==="true"
    ? segredosDe(valores.get("SAC_CT_DA_CENTRAL")) : [];
  return receber(req, segredos, async (p) => {
    const { data, error } = await db.rpc("sac_ct_receber",{p});
    // A Central registra só a categoria da falha para permitir diagnóstico
    // sem expor dados do atendimento, conteúdo ou detalhes do Postgres.
    if (error) {
      const codigo = /^(?:PGRST\d{3}|[A-Z0-9]{5})$/.test(error.code) ? error.code : "rede";
      return {http:503,ok:false,codigo:"indisponivel",falha:codigo};
    }
    return data;
  });
});
