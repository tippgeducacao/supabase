// Leitura da consulta 6 do EDUQ ("STATUS DOS ALUNOS"). Puro, sem Deno nem rede: é o que o
// vitest testa (mapear.test.ts). O NOME da situação sai do código no banco
// (eduq_api_matriculas_upsert), para existir num lugar só.

export interface ItemMatricula {
  id_aluno: number;
  nome: string | null;
  turma: string;
  status_codigo: number | null;
  curso: string | null;
  cpf: string | null;
  data_matricula: string | null; // AAAA-MM-DD
  data_status: string | null; // AAAA-MM-DD
  motivo: string | null;
}

const txt = (v: unknown): string | null => {
  const s = v == null ? "" : String(v).trim();
  return s === "" ? null : s;
};

/** Primeiro campo presente entre os apelidos: a EDUQ já mandou snake_case e PascalCase. */
function campo(t: Record<string, unknown>, ...nomes: string[]): unknown {
  for (const n of nomes) if (t[n] != null && t[n] !== "") return t[n];
  return null;
}

/** "2026-03-26T00:00:00" → "2026-03-26"; "26/03/2026" → "2026-03-26"; resto → null. */
export function dataIso(v: unknown): string | null {
  const s = txt(v);
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return null;
}

export function paraItem(t: Record<string, unknown>): ItemMatricula | null {
  const id = Number(campo(t, "id_aluno", "IdAluno", "AlunoId", "idAluno"));
  if (!Number.isInteger(id) || id <= 0) return null;
  const turma = txt(campo(t, "turma_periodo_atual", "TurmaPeriodoAtual", "turma", "Turma"));
  if (!turma) return null;
  const cod = Number(campo(t, "status_matricula", "StatusMatricula", "situacao_matricula"));
  return {
    id_aluno: id,
    nome: txt(campo(t, "nome_aluno", "NomeAluno", "nome", "Nome")),
    turma,
    status_codigo: Number.isInteger(cod) ? cod : null,
    curso: txt(campo(t, "curso", "Curso")),
    cpf: txt(campo(t, "cpf", "Cpf", "CPF")),
    data_matricula: dataIso(campo(t, "data_matricula", "DataMatricula")),
    data_status: dataIso(campo(t, "data_status", "DataStatus")),
    motivo: txt(campo(t, "motivo_cancelamento_trancamento", "MotivoCancelamentoTrancamento", "motivo")),
  };
}
