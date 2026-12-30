/**
 * A ementa COM VALOR que o job `ementas-cache` refaz sozinho (bucket `ementas`, preço do Pedagógico), no lugar do
 * PDF comercial fixo de `crm_materiais_pos`. Só para quem pede `material: 'ementa'`: o João, no chat do site e no
 * WhatsApp (dono, 30/12/2026). No WhatsApp o preço só chega à pessoa por este PDF, então sem a versão com valor
 * vale o comercial, nunca a ementa sem preço.
 */
// deno-lint-ignore no-explicit-any -- cliente do Supabase
type Banco = { from: (tabela: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Endereço público: o `SUPABASE_URL` do servidor é interno (kong) e sairia quebrado na conversa da equipe. */
const BUCKET = 'https://api.ppgeducacao.site/storage/v1/object/public/ementas';

/** "PÓS | MEDICINA FELINA", "Pós-Graduação em Medicina Felina" → "medicina felina". */
const chave = (nome: string) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/^\s*(?:pos|mba)\s*\|\s*/, '').replace(/^pos-graduacao em\s+/, '').replace(/[^a-z0-9]+/g, ' ').trim();

export async function ementaDoSite(
  banco: Banco, curso: { id?: string | null; nome?: string | null },
): Promise<{ url: string; nome_arquivo: string } | null> {
  if (!curso.id || !curso.nome) return null;
  const { data: cadastro } = await banco.from('crm_cadencia_pos_materiais').select('curso_ids, ementa_slug');
  // Só o 1º curso da linha: Gestão e Produção Avícola divide a linha com Sanidade Avícola, mas a ementa é da segunda.
  let slug = ((cadastro ?? []) as { curso_ids: string[] | null; ementa_slug: string | null }[])
    .find((m) => m.curso_ids?.[0] === curso.id)?.ementa_slug ?? null;
  if (!slug) {
    const { data: paginas } = await banco.from('comercial_cursos').select('slug, nome').eq('ativo', true);
    const alvo = chave(curso.nome);
    slug = ((paginas ?? []) as { slug: string; nome: string }[]).find((p) => chave(p.nome) === alvo)?.slug ?? null;
  }
  if (!slug) return null;
  const url = `${BUCKET}/cronograma-${slug}-com-valor.pdf`;
  // Pós sem preço no Pedagógico não tem o arquivo.
  const existe = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false);
  if (!existe) return null;
  const nome = curso.nome.replace(/^\s*(?:p[oó]s|mba)\s*\|\s*/i, '').trim();
  return {
    url,
    nome_arquivo: `Cronograma ${nome === nome.toUpperCase() ? titulo(nome) : nome}.pdf`,
  };
}

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'com', 'a', 'o', 'para']);
const titulo = (nome: string) => nome.toLowerCase().split(' ')
  .map((p, i) => (i && MINUSCULAS.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
