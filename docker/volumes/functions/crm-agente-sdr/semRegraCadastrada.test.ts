import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { semRegraCadastrada } from './linhaDaMatriz.ts';

const A = '267aac29-05b2-43b9-9afa-4125dead0fde';
const B = '5aedb8e2-2869-468d-a3fe-7732616c9380';
const linha = (curso_id: string | null) => ({ pos_graduacao: 'x', pode_fazer: 'Medicina Veterinária', curso_id });

describe('pós sem regra de formação cadastrada não é reprovada (04/12 a 10/12: Marketing e Vendas no Agronegócio)', () => {
  it('pós do catálogo sem linha apontando para ela: sem regra', () => {
    expect(semRegraCadastrada([linha(B)], A)).toBe(true);
  });
  it('com linha apontando para ela, segue a matriz', () => {
    expect(semRegraCadastrada([linha(B), linha(A)], A)).toBe(false);
  });
  it('sem id resolvido, ou com a coluna ainda vazia na tabela, nada muda', () => {
    expect(semRegraCadastrada([linha(B)], null)).toBe(false);
    expect(semRegraCadastrada([linha(B)], 'marketing')).toBe(false);
    expect(semRegraCadastrada([linha(null), linha(null)], A)).toBe(false);
    expect(semRegraCadastrada(null, A)).toBe(false);
  });
  it('a conferência roda antes da IA da matriz, e o id do curso não vai para ela', () => {
    const fonte = readFileSync(new URL('./compatibilidadeCurso.ts', import.meta.url), 'utf8');
    const iConfere = fonte.indexOf('semRegraCadastrada(linhas, await idDoCurso(supabase, input.curso_interesse))');
    const iMatriz = fonte.indexOf('await chamarModeloDaMatriz(supabase, ctx, system, user');
    expect(iConfere).toBeGreaterThan(0);
    expect(iMatriz).toBeGreaterThan(iConfere);
    expect(fonte).toContain('JSON.stringify(cursos, null, 1)');
  });
});
