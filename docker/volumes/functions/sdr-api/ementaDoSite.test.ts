import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ementaDoSite } from './ementaDoSite';

const tabelas: Record<string, Record<string, unknown>[]> = {
  crm_cadencia_pos_materiais: [{ curso_ids: ['sa', 'gpa'], ementa_slug: 'sanidade-avicola' }],
  comercial_cursos: [{ slug: 'medicina-felina', nome: 'Medicina Felina' }, { slug: 'sem-pdf', nome: 'Sem PDF' }],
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

beforeEach(() => vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: !url.includes('sem-pdf') }))));
afterEach(() => vi.unstubAllGlobals());

describe('ementa com valor no lugar do PDF comercial', () => {
  it('acha pelo cadastro e, fora dele, pelo nome da pós', async () => {
    expect(await ementa('sa', 'PÓS | SANIDADE AVÍCOLA')).toEqual({
      url: 'https://api.ppgeducacao.site/storage/v1/object/public/ementas/cronograma-sanidade-avicola-com-valor.pdf', nome_arquivo: 'Cronograma Sanidade Avícola.pdf',
    });
    expect((await ementa('mf', 'MEDICINA FELINA'))?.url).toContain('cronograma-medicina-felina-com-valor.pdf');
  });

  it('nunca manda a ementa de outra pós; sem ementa, null (vale o PDF comercial)', async () => {
    expect(await ementa('gpa', 'PÓS | GESTÃO E PRODUÇÃO AVÍCOLA')).toBeNull();
    expect(await ementa('x', 'Sem PDF')).toBeNull();
  });
});
