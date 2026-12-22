// O que o build dos sites copia do sistema (Landing Pages). Usado pela edge pública mkt-lp-dados
// (o build lê) e pela mkt-lp-atualizar-sites (compara com a última atualização para só
// republicar quando algo mudou, pedido do usuário em 01/12/2026).
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { EMENTA_SIGLA_TO_SLUG } from "./siglasDasPos.ts";
import { bioUtil, intercalarAoRedor } from "./landingPages.ts";

const PDFS = "https://api.ppgeducacao.site/storage/v1/object/public/ementas";

type Linha = {
  nome: string; titulacao: string | null; foto_url: string | null; bio: string | null;
  lattes: string | null; coordenador: boolean; convidado: boolean;
};

export type DadosDosSites = {
  grupos: Record<string, string>;
  professores: Record<string, unknown[]>;
  ementas: Record<string, string>;
};

/** Lança erro se o banco falhar (o build falha de propósito e a versão anterior segue no ar). */
export async function montarDadosDosSites(admin: SupabaseClient): Promise<DadosDosSites> {
  const { data: grupos, error: erroGrupos } = await admin.rpc("mkt_grupos_do_site");
  if (erroGrupos) throw new Error(erroGrupos.message);

  const professores: Record<string, unknown[]> = {};
  for (const [sigla, slug] of Object.entries(EMENTA_SIGLA_TO_SLUG)) {
    const { data, error } = await admin.rpc("mkt_lp_professores", { p_slug: slug });
    if (error) throw new Error(error.message);
    // Só entra no site quem tem foto e bio (pedido do usuário, 01/12/2026). Completou no Pedagógico,
    // aparece na próxima atualização.
    // Ordem do banco: coordenador → destaque (estrela do Pedagógico) → nome. O carrossel abre com o
    // 1º no centro, então a lista vai intercalada (destaques dos dois lados).
    professores[sigla] = intercalarAoRedor(((data ?? []) as Linha[]).filter((p) => p.foto_url && bioUtil(p.bio))).map((p) => ({
      nome: p.nome,
      titulacao: p.titulacao,
      foto_url: p.foto_url,
      // A bio inteira do Pedagógico (Bio final, ou o currículo do curso para o coordenador): o card do
      // site mostra 5 linhas e "Ler mais". Sem resumo por IA desde 22/12/2026 (pedido do dono).
      bio: p.bio,
      lattes: p.lattes,
      coordenador: p.coordenador,
      convidado: p.convidado,
    }));
  }

  // `?v=` = quando o job subiu o PDF: PDF novo muda o link, e a atualização diária percebe.
  const { data: cache, error: erroCache } = await admin.from("ementa_cache").select("slug, gerado_em");
  if (erroCache) throw new Error(erroCache.message);
  const versao = new Map(((cache ?? []) as { slug: string; gerado_em: string }[]).map((c) => [c.slug, Date.parse(c.gerado_em)]));
  const ementas = Object.fromEntries(
    Object.entries(EMENTA_SIGLA_TO_SLUG).map(([sigla, slug]) => [sigla, `${PDFS}/${slug}.pdf?v=${versao.get(slug) ?? 0}`]),
  );

  // Em ordem de chave: o banco não ordena os grupos, e a comparação usa o JSON.
  const g = ((grupos ?? []) as { chave: string; url: string }[]).sort((a, b) => a.chave.localeCompare(b.chave));
  return { grupos: Object.fromEntries(g.map((x) => [x.chave, x.url])), professores, ementas };
}

/** sha256 do JSON: igual = nada mudou para os sites. */
export async function hashDosDados(d: DadosDosSites): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(d)));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
