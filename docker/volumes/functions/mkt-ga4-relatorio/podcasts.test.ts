import { describe, expect, it, vi } from 'vitest';
import { chaveDoLink, montarResposta, patrocinadoresDaPagina, PATROCINADOR_NO_LINKTREE_DESDE, PODCASTS, relatoriosDosPodcasts, temCarrossel } from './podcasts';
import { lugaresDoPodcast, patrocinadoresNosSites } from '../../../src/components/metricas-marketing/podcasts/nosSites';

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

const [aviario, suino] = PODCASTS.map((p) => p.canal);
const rel = (dims: string[], mets: string[], rows: (string | number)[][]) => ({
  dimensionHeaders: dims.map((name) => ({ name })),
  metricHeaders: mets.map((name) => ({ name })),
  rows: rows.map((r) => ({ dimensionValues: r.slice(0, dims.length).map((v) => ({ value: String(v) })), metricValues: r.slice(dims.length).map((v) => ({ value: String(v) })) })),
});
const vistas = (rows: (string | number)[][]) => rel(['hostName', 'pagePath'], ['screenPageViews', 'totalUsers'], rows);
const cliques = (rows: (string | number)[][]) => rel(['hostName', 'pagePath', 'linkUrl'], ['eventCount'], rows);

describe('podcasts nos sites', () => {
  it('a marca é o domínio; em rede social, o perfil; a PPGVET não é patrocinador', () => {
    expect(chaveDoLink('https://www.elanco.com/pt-br?x=1')).toBe('elanco.com');
    expect(chaveDoLink('https://www.instagram.com/RisanTroncos/')).toBe('instagram.com/risantroncos');
    expect(chaveDoLink('https://site.ppgvet.com.br/')).toBeNull();
    expect(chaveDoLink('/')).toBeNull();
  });

  it('lê os patrocinadores da página, sem a 2ª volta do carrossel e sem a PPGVET', () => {
    const a = (href: string, nome: string, x = '') => `<a href="${href}" target="_blank" ${x}data-track-label="apoiador ${nome}" class="flex">`;
    const html = a('https://www.elanco.com/br', 'Elanco') + a('https://x.com.br/', 'A &amp; B') + a('https://www.elanco.com/br', 'Elanco', 'tabindex="-1" ') + a('/', 'PPG Vet') + '<a href="https://y.com" data-track-label="rede-instagram">';
    expect(patrocinadoresDaPagina(html)).toEqual([{ chave: 'elanco.com', nome: 'Elanco' }, { chave: 'x.com.br', nome: 'A & B' }]);
  });

  it('consultas: sem robô, no máximo 9 campos, e o Linktree com patrocinador só desde o carrossel', () => {
    const antes = relatoriosDosPodcasts({ inicio: '2026-10-01', fim: '2026-12-29' });
    expect(antes).toHaveLength(3);
    const depois = relatoriosDosPodcasts({ inicio: '2026-12-01', fim: '2027-01-15' });
    expect(depois[3].dateRanges).toEqual([{ startDate: PATROCINADOR_NO_LINKTREE_DESDE, endDate: '2027-01-15' }]);
    for (const q of depois) {
      const f = JSON.stringify(q.dimensionFilter);
      expect(f).toContain('2000x2000');
      expect(new Set([...[...f.matchAll(/"fieldName":"([^"]+)"/g)].map((x) => x[1]), ...q.dimensions.map((d) => d.name)]).size).toBeLessThanOrEqual(9);
    }
  });

  it('junta por site e podcast; página da Escola com dois podcasts não conta visualização nem clique em dobro na marca', () => {
    const marca = [{ chave: 'akso.com.br', nome: 'Akso' }];
    const r = montarResposta({ inicio: '2026-11-01', fim: '2026-12-31' }, [
      vistas([['site.ppgvet.com.br', '/oaviario', 60, 39], ['links.ppgvet.com.br', '/oaviario', 32, 29], ['links.ppgvet.com.br', '/podcasts', 160, 148], ['escoladeespecializacao.ppgvet.com.br', '/ee-qsaoa', 94, 66], ['site.ppgvet.com.br', '/suinocast', 61, 38]]),
      cliques([['site.ppgvet.com.br', '/oaviario', 'https://akso.com.br/x', 2], ['site.ppgvet.com.br', '/oaviario', 'https://www.youtube.com/@oaviariopodcast', 9], ['escoladeespecializacao.ppgvet.com.br', '/ee-qsaoa', 'https://akso.com.br/', 1]]),
      rel(['eventName', 'customEvent:pos', 'customEvent:rotulo'], ['eventCount', 'totalUsers'], [['podcast_exibido', 'qsaoa', '', 6, 4], ['podcast_exibido', 'sa', '', 3, 3], ['patrocinador_clique', 'sa', 'https://akso.com.br/', 2, 1]]),
      vistas([['links.ppgvet.com.br', '/oaviario', 5, 5], ['site.ppgvet.com.br', '/oaviario', 7, 7]]),
    ], [marca, marca, [], null]);
    expect(r.podcasts[0]).toMatchObject({ ppgvet: { visualizacoes: 60, pessoas: 39 }, linktree: { visualizacoes: 32, pessoas: 29 }, linktree_com_patrocinador: 5 });
    // Escola: página pública até 30/11 + área do aluno desde 30/12, por pós; a que não teve visita aparece zerada.
    expect(r.escola).toHaveLength(10);
    expect(r.escola!.find((e) => e.sigla === 'qsaoa')).toEqual({ sigla: 'qsaoa', canais: [aviario, suino], visualizacoes: 100, pessoas: 70 });
    expect(r.escola_incompleta).toBe(true);
    const lugares = lugaresDoPodcast(r, aviario, new Map([['sa', 'Sanidade Avícola']]));
    expect(lugares.map((l) => [l.onde, l.visualizacoes, l.cliques])).toEqual([['PPGVET', 60, 2], ['Linktree', 32, 0], ['Escola · Sanidade Avícola', 3, 2], ['Escola · QSAOA', 100, 1], ['Escola · GPERA', 0, 0]]);
    expect(r.lista_do_linktree.visualizacoes).toBe(160);
    expect(r.patrocinadores_completos).toBe(false);
    expect(patrocinadoresNosSites(r, [aviario, suino])).toEqual([{ chave: 'akso.com.br', nome: 'Akso', canais: [aviario, suino], ppgvet: 121, linktree: 5, escola: 103, cliques: 5 }]);
    expect(patrocinadoresNosSites(r, [suino])[0]).toMatchObject({ ppgvet: 61, cliques: 1 });
    // De 01 a 29/12 a Escola não foi medida: null, nunca 0.
    expect(montarResposta({ inicio: '2026-12-01', fim: '2026-12-29' }, [vistas([]), cliques([])], [[], [], [], []]).escola).toBeNull();
  });

  it('marca que trocou de endereço é a mesma empresa; carrossel do Linktree só com link sponsored no ar', () => {
    expect(chaveDoLink('https://www.ndsamericas.com/')).toBe(chaveDoLink('https://www.rumen.it/en'));
    expect(temCarrossel('<a href="https://x.com" rel="noopener sponsored">')).toBe(true);
    expect(temCarrossel('<a href="https://x.com" rel="noopener">')).toBe(false);
  });
});
