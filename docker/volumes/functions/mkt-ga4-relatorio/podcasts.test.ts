import { describe, expect, it, vi } from 'vitest';
import { chaveDoLink, montarResposta, patrocinadoresDaPagina, PODCASTS, relatoriosDosPodcasts } from './podcasts';
import { cliquesPorPatrocinador, visualizacoesNosSites } from '../../../src/components/metricas-marketing/podcasts/nosSites';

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

  it('consultas: sem robô e no máximo 9 campos', () => {
    const depois = relatoriosDosPodcasts({ inicio: '2026-12-01', fim: '2027-01-15' });
    expect(depois).toHaveLength(3);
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
    ], [marca, marca, [], null]);
    expect(r.podcasts[0]).toMatchObject({ ppgvet: { visualizacoes: 60, pessoas: 39 }, linktree: { visualizacoes: 32, pessoas: 29 } });
    // Escola: página pública até 30/11 + área do aluno desde 30/12, por pós; a que não teve visita aparece zerada.
    expect(r.escola).toHaveLength(10);
    expect(r.escola!.find((e) => e.sigla === 'qsaoa')).toEqual({ sigla: 'qsaoa', canais: [aviario, suino], visualizacoes: 100, pessoas: 70 });
    expect(r.escola_incompleta).toBe(true);
    expect(r.lista_do_linktree.visualizacoes).toBe(160);
    expect(r.patrocinadores_completos).toBe(false);
    // Pós com os dois podcasts: a visualização e o clique contam uma vez no total.
    expect(visualizacoesNosSites(r, [aviario])).toBe(60 + 32 + 100 + 3);
    expect(visualizacoesNosSites(r, [aviario, suino])).toBe(60 + 32 + 61 + 100 + 3);
    expect(cliquesPorPatrocinador(r, [aviario, suino])).toEqual([{ chave: 'akso.com.br', nome: 'Akso', canais: [aviario, suino], cliques: 5 }]);
    expect(cliquesPorPatrocinador(r, [suino])[0].cliques).toBe(1);
    // De 01 a 29/12 a Escola não foi medida: null, nunca 0.
    expect(montarResposta({ inicio: '2026-12-01', fim: '2026-12-29' }, [vistas([]), cliques([])], [[], [], [], []]).escola).toBeNull();
  });

  it('marca que trocou de endereço é a mesma empresa', () => {
    expect(chaveDoLink('https://www.ndsamericas.com/')).toBe(chaveDoLink('https://www.rumen.it/en'));
  });
});
