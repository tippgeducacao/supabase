import { describe, expect, it } from 'vitest';
import { ementaDoSite } from './ementaDoSite';

const tabelas: Record<string, Record<string, unknown>[]> = {
  crm_cadencia_pos_materiais: [{ curso_ids: ['sa', 'gpa'], ementa_slug: 'sanidade-avicola' }],
  comercial_cursos: [{ slug: 'medicina-felina', nome: 'Medicina Felina' }, { slug: 'sem-pdf', nome: 'Sem PDF' }],
  ementa_cache: [{ slug: 'sanidade-avicola', caminho: 'sanidade-avicola.pdf' }, { slug: 'medicina-felina', caminho: 'medicina-felina.pdf' }],
};
const banco = {
  from: (t: string) => {
    let linhas = tabelas[t];
    const q = {
      select: () => q,
      eq: (c: string, v: unknown) => { if (c !== 'ativo') linhas = linhas.filter((l) => l[c] === v); return q; },
      maybeSingle: async () => ({ data: linhas[0] ?? null }),
      then: (ok: (r: { data: unknown }) => unknown) => Promise.resolve({ data: linhas }).then(ok),
    };
    return q;
  },
};
const ementa = (id: string, nome: string) => ementaDoSite(banco, { id, nome });

describe('ementa do site no lugar do PDF comercial', () => {
  it('acha pelo cadastro e, fora dele, pelo nome da pós', async () => {
    expect(await ementa('sa', 'PÓS | SANIDADE AVÍCOLA')).toEqual({
      url: 'https://api.ppgeducacao.site/storage/v1/object/public/ementas/sanidade-avicola.pdf', nome_arquivo: 'Ementa Sanidade Avícola.pdf',
    });
    expect((await ementa('mf', 'MEDICINA FELINA'))?.url).toContain('medicina-felina.pdf');
  });

  it('nunca manda a ementa de outra pós; sem ementa, null (vale o PDF comercial)', async () => {
    expect(await ementa('gpa', 'PÓS | GESTÃO E PRODUÇÃO AVÍCOLA')).toBeNull();
    expect(await ementa('x', 'Sem PDF')).toBeNull();
  });
});
