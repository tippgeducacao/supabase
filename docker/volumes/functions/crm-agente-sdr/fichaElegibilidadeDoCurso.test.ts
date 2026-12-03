// Trava (03/12/2026): a ficha mostra a verificação de formação do CURSO ATUAL do lead, nunca a última de
// qualquer curso. Lead aprovado na pós A que troca para a B não pode aparecer como aprovado.
import { describe, expect, it } from 'vitest';
import { elegibilidadeDoCurso } from './fichaAtendimento';

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const CATALOGO: Record<string, string> = { 'Pós A': ID_A, 'Pós B': ID_B };
// Uma aprovação gravada, só para a pós A.
const LINHAS = [{ curso_id: ID_A, decisao: 'aprovado', motivo: 'APROVADO', atualizada_em: '2026-12-01T10:00:00Z' }];

function banco() {
  const filtros: Record<string, unknown> = {};
  const consulta: any = {
    select: () => consulta,
    in: () => consulta,
    eq: (coluna: string, valor: unknown) => { filtros[coluna] = valor; return consulta; },
    order: () => consulta,
    limit: () => consulta,
    maybeSingle: async () => ({
      data: LINHAS.find((l) => !('curso_id' in filtros) || l.curso_id === filtros.curso_id) ?? null,
    }),
  };
  return {
    filtros,
    from: () => consulta,
    rpc: async (_nome: string, p: Record<string, unknown>) => ({ data: { id: CATALOGO[String(p.p_valor)] ?? null } }),
  };
}

describe('ficha: verificação de formação do curso atual', () => {
  it('mostra a aprovação quando ela é do curso atual', async () => {
    expect(await elegibilidadeDoCurso(banco(), '5511999990000', 'Pós A')).toEqual({ decisao: 'aprovado', motivo: 'APROVADO' });
  });

  it('não mostra a aprovação de outro curso depois da troca', async () => {
    const b = banco();
    expect(await elegibilidadeDoCurso(b, '5511999990000', 'Pós B')).toBeNull();
    expect(b.filtros.curso_id).toBe(ID_B);
  });

  it('sem curso, ou curso fora do catálogo, não há verificação', async () => {
    expect(await elegibilidadeDoCurso(banco(), '5511999990000', '')).toBeNull();
    expect(await elegibilidadeDoCurso(banco(), '5511999990000', 'Curso que não existe')).toBeNull();
  });
});
