// O que o sistema já sabe de uma pós, num texto só, para a IA (24/11/2026; saiu de ped-apresentacao-gerar
// em 17/12/2026 para servir também ped-coordenador-curriculo-gerar).
//
// Cadastro (com o perfil de público escolhido entre os Perfis de Marca e o lead qualificado), grade
// (ped_curso_aulas_blueprint), aulas ao vivo extras, professores e a ficha de venda (comercial_programa_data).

import { bioUtil } from "./landingPages.ts";
import { fichaSemVisual } from "./comercialQuizGeracao.ts";
import {
  montarMaterial,
  type AulaExtra, type LinhaGrade, type PosMaterial, type ProfessorMaterial,
} from "./apresentacaoVenda.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

interface TopicoCurriculo {
  titulo: string;
  texto: string;
}

/**
 * Bio que os materiais mostram para o coordenador: a versão escrita PARA ESTA PÓS, quando vale
 * (mesma regra de src/lib/pedagogico/coordenadorCurriculo.ts e da migration 20261217120000).
 * null = não vale, use a do cadastro.
 */
export function bioDoCoordenadorNaPos(
  curriculo: unknown,
  professorId: string,
  coordenadorId: string | null,
): string | null {
  if (!coordenadorId || professorId !== coordenadorId) return null;
  if (!curriculo || typeof curriculo !== "object" || Array.isArray(curriculo)) return null;
  const c = curriculo as { professor_id?: unknown; mini_bio?: unknown; topicos?: unknown };
  if (c.professor_id !== professorId) return null;
  const bio = typeof c.mini_bio === "string" ? c.mini_bio.trim() : "";
  if (bio) return bio;
  const topicos = (Array.isArray(c.topicos) ? c.topicos : [])
    .map((t: Partial<TopicoCurriculo> | null) => ({ titulo: String(t?.titulo ?? "").trim(), texto: String(t?.texto ?? "").trim() }))
    .filter((t) => t.titulo && t.texto);
  return topicos.length ? topicos.map((t) => `${t.titulo}: ${t.texto}`).join("; ") : null;
}

export interface MaterialDaPos {
  texto: string;
  nome: string;
  /** tamanho do material sem o perfil do Marketing, que sozinho não basta para gerar */
  doCurso: number;
  coordenadorId: string | null;
}

/** `professores: false` deixa a lista de professores fora (quem chama manda o que precisa à parte). */
export async function juntarMaterialDaPos(
  db: Db,
  posId: string,
  opcoes: { professores?: boolean } = {},
): Promise<MaterialDaPos | null> {
  const comProfessores = opcoes.professores !== false;
  const { data: pos, error: ePos } = await db
    .from("ped_pos_graduacoes")
    .select("id, nome, nome_comercial, marca, instituicao, formato, carga_horaria, periodo_total_meses, tcc, produto_tipo, curso_comercial_id, coordenador_professor_id, coordenador_curriculo, perfil_publico_id, lead_qualificado")
    .eq("id", posId)
    .maybeSingle();
  if (ePos) throw ePos;
  if (!pos) return null;

  let perfilPublico: PosMaterial["perfil_publico"] = null;
  if (pos.perfil_publico_id) {
    const { data: perfil, error: ePerfil } = await db
      .from("brand_profiles")
      .select("publico_alvo, persona_perfil_demografico, persona_dores, persona_desejos, persona_objecoes")
      .eq("id", pos.perfil_publico_id)
      .maybeSingle();
    if (ePerfil) throw ePerfil;
    perfilPublico = perfil;
  }

  const { data: grade, error: eGrade } = await db
    .from("ped_curso_aulas_blueprint")
    .select("modulo_numero, modulo_nome, tipo_modulo, aula_titulo, titulo, ementa, aula_numero, parte_numero, ordem_no_modulo")
    .eq("pos_graduacao_id", posId)
    .or("ativo.is.null,ativo.eq.true")
    .order("modulo_numero", { ascending: true, nullsFirst: false })
    .order("aula_numero", { ascending: true, nullsFirst: false })
    .order("parte_numero", { ascending: true, nullsFirst: false })
    .limit(600);
  if (eGrade) throw eGrade;

  const { data: extras } = await db
    .from("ped_curso_aula_ao_vivo_extra")
    .select("titulo, ementa, ativo")
    .eq("pos_graduacao_id", posId);

  let professores: ProfessorMaterial[] = [];
  if (comProfessores) {
    const { data: vinc } = await db.from("ped_professor_cursos").select("professor_id").eq("pos_graduacao_id", posId);
    const profIds = [...new Set((vinc ?? []).map((v: { professor_id: string }) => v.professor_id))];
    if (profIds.length) {
      const { data: profs } = await db
        .from("ped_professores")
        .select("id, nome, titulacao, area_expertise, especialidades, descricao_ia, bio_gerada_ia, bio_curta, mini_curriculo, ativo")
        .in("id", profIds);
      // deno-lint-ignore no-explicit-any
      professores = ((profs ?? []) as any[])
        .filter((p) => p.ativo !== false && p.nome)
        .map((p) => ({
          nome: p.nome,
          titulacao: p.titulacao,
          area_expertise: p.area_expertise,
          especialidades: Array.isArray(p.especialidades) ? p.especialidades : null,
          // Coordenador com currículo escrito para esta pós: é ele que os materiais mostram (17/12/2026).
          // Senão, a 1ª bio que serve (pula a recusa da IA), igual ao site e à ementa (mkt_bio_do_site).
          mini_bio: bioDoCoordenadorNaPos(pos.coordenador_curriculo, p.id, pos.coordenador_professor_id)
            ?? [p.descricao_ia, p.bio_gerada_ia, p.bio_curta, p.mini_curriculo].find(bioUtil)?.trim()
            ?? (p.descricao_ia || p.bio_gerada_ia || p.bio_curta || p.mini_curriculo || null),
          coordenador: p.id === pos.coordenador_professor_id,
        }));
    }
  }

  let ficha: Record<string, unknown> | null = null;
  if (pos.curso_comercial_id) {
    const { data: f } = await db
      .from("comercial_programa_data")
      .select("program")
      .eq("curso_id", pos.curso_comercial_id)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (f?.program) ficha = fichaSemVisual(f.program);
  }

  const montar = (perfil: PosMaterial["perfil_publico"]) =>
    montarMaterial(
      { ...(pos as PosMaterial), perfil_publico: perfil },
      (grade ?? []) as LinhaGrade[],
      // deno-lint-ignore no-explicit-any
      ((extras ?? []) as any[]).filter((e) => e.ativo !== false) as AulaExtra[],
      professores,
      ficha,
    );
  return {
    texto: montar(perfilPublico),
    doCurso: montar(null).length,
    nome: String(pos.nome_comercial || pos.nome).replace(/^\s*(?:p[óo]s|mba|curso)\s*\|\s*/i, ""),
    coordenadorId: pos.coordenador_professor_id ?? null,
  };
}
