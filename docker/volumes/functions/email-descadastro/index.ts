// Edge Function: email-descadastro
// Alvo do link "Descadastrar" e do cabeçalho List-Unsubscribe dos disparos.
//
// Sem estado: o token é um HMAC do próprio e-mail (_shared/envioComum.ts), então não há
// tabela de tokens e o link só descadastra o endereço que ele assina.
//
// GET (clique no link) só mostra a página com o botão "Confirmar descadastro" (24/12/2026:
// antivírus abria o link e descadastrava sozinho). POST descadastra: o botão da página e o
// one-click do Gmail/Yahoo (RFC 8058, List-Unsubscribe-Post, exigido desde 2024).
//
// Com `crm_disparos_config.email_preferencias_modo` ligado, o GET abre a página de preferências (uma chave
// por tipo) e o POST dela traz `acao` = salvar | sair. O one-click não traz `acao` e segue tirando de tudo.
//
// A lógica vive em `handler.ts`, testável sem subir o Deno.serve.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeaders, pagina, TENTAR_DE_NOVO, tratarDescadastro } from "./handler.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    return await tratarDescadastro(req, { supabase });
  } catch (e) {
    console.error("email-descadastro", e);
    return pagina("Não deu certo", "Tente novamente em instantes.", false, TENTAR_DE_NOVO);
  }
});
