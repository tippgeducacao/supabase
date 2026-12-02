// acesso: publico — só o que as páginas já mostram ao visitante: link do grupo, nome, título, foto, bio curta e Lattes do professor, PDF da ementa
//
// mkt-lp-dados — tudo que os sites copiam do sistema (Landing Pages, 01/12/2026). Quem chama é
// scripts/puxar-do-sistema.mjs, na automação atualizar-do-sistema de cada repo do GitHub, que grava a
// cópia no repo; nem o build nem o visitante do site falam com o sistema (02/12/2026).
//   GET → { grupos: {chave: link}, professores: {sigla: [...]}, ementas: {sigla: urlDoPdf} }
// Erro = 503: a automação não grava nada e o site segue com a última cópia.
// A montagem mora em _shared/dadosDosSites.ts (a mkt-lp-atualizar-sites compara o mesmo JSON).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { montarDadosDosSites } from "../_shared/dadosDosSites.ts";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (req) => {
  if (req.method !== "GET") return json({ erro: "Método não permitido" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  try {
    return json(await montarDadosDosSites(admin));
  } catch (e) {
    return json({ erro: e instanceof Error ? e.message : String(e) }, 503);
  }
});
