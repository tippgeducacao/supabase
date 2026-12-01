// acesso: publico — só o que as páginas já mostram ao visitante: link do grupo, nome, título, foto, bio curta e Lattes do professor, PDF da ementa
//
// mkt-lp-dados — tudo que o build dos sites copia do sistema (Landing Pages, 01/12/2026). Quem chama é
// scripts/puxar-do-sistema.mjs, ANTES do build da Vercel; o site não consulta o sistema ao vivo.
//   GET → { grupos: {chave: link}, professores: {sigla: [...]}, ementas: {sigla: urlDoPdf} }
// Erro = 503: o build falha de propósito e a versão anterior do site segue no ar.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { EMENTA_SIGLA_TO_SLUG } from "../_shared/siglasDasPos.ts";
import { primeiraFrase } from "../_shared/landingPages.ts";

const PDFS = "https://api.ppgeducacao.site/storage/v1/object/public/ementas";
const EMENTAS_PRONTAS = false;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

type Linha = {
  nome: string; titulacao: string | null; foto_url: string | null; bio: string | null;
  bio_site: string | null; lattes: string | null; coordenador: boolean; convidado: boolean;
};

Deno.serve(async (req) => {
  if (req.method !== "GET") return json({ erro: "Método não permitido" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: grupos, error: erroGrupos } = await admin.rpc("mkt_grupos_do_site");
  if (erroGrupos) return json({ erro: erroGrupos.message }, 503);

  const professores: Record<string, unknown[]> = {};
  for (const [sigla, slug] of Object.entries(EMENTA_SIGLA_TO_SLUG)) {
    const { data, error } = await admin.rpc("mkt_lp_professores", { p_slug: slug });
    if (error) return json({ erro: error.message }, 503);
    // Só entra no site quem tem foto e bio (pedido do usuário, 01/12/2026). Completou no Pedagógico,
    // aparece na próxima atualização.
    professores[sigla] = ((data ?? []) as Linha[]).filter((p) => p.foto_url && p.bio).map((p) => ({
      nome: p.nome,
      titulacao: p.titulacao,
      foto_url: p.foto_url,
      // O resumo do site (≤185); enquanto ele não existe, a 1ª frase da bio do Pedagógico.
      bio: p.bio_site ?? primeiraFrase(p.bio),
      lattes: p.lattes,
      coordenador: p.coordenador,
      convidado: p.convidado,
    }));
  }

  // Desligado até o gerador do PDF ficar certo (página fixa, sem o botão do sistema, comprimido e
  // linearizado): decisão do usuário, 01/12/2026 — os sites ficam com o PDF otimizado que já têm.
  const ementas = EMENTAS_PRONTAS
    ? Object.fromEntries(
      Object.entries(EMENTA_SIGLA_TO_SLUG).map(([sigla, slug]) => [sigla, `${PDFS}/${slug}.pdf`]),
    )
    : {};
  return json({
    grupos: Object.fromEntries(((grupos ?? []) as { chave: string; url: string }[]).map((g) => [g.chave, g.url])),
    professores,
    ementas,
  });
});
