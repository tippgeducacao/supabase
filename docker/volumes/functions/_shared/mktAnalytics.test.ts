import { describe, expect, it } from 'vitest';
import { caminhoNaEscolaDeHoje, nomeDaPagina, paginaNaLista, comAnterior, desistencia, funil, paginaRelevante, rejeicao, semUtmNoCrm, juntarDias, linkDaVersao, juntarPaginas, juntarUtm, juntarForaUtm, ordenar, paginasDoSeletor, semMarcaNoTitulo, sitesDoSeletor, slugDaPagina, titulosPorSlug, testesPorSorteio, valorUtm, variacao } from './mktAnalytics.ts';

const crm = (n: number) => ({ leads: n, qualificados: 0, reunioes: 0, matriculas: 0 });

describe('slugDaPagina (espelho de crm_pagina_slug)', () => {
  it.each([
    ['site.ppgvet.com.br', 'site'],
    ['site.ppgvet.com.br/', 'site'],
    ['https://site.ppgeducacao.com.br/?utm_source=x', 'site'],
    ['site.ppgvet.com.br/pos-sa-b', 'pos-sa-b'],
    ['https://site.ppgvet.com.br/pos/Pos-QSAOA?gclid=1', 'pos-qsaoa'],
    ['www.ppgvet.com.br', 'www.ppgvet.com.br'],
    ['AVES 02', 'aves 02'],
    ['academy.ppgvet.com.br/trilhas/salmonella', 'salmonella'],
    ['academy.ppgvet.com.br/trilhas/salmonella/ler?leitor=1', 'salmonella-ler'],
    ['', null],
  ])('%s → %s', (entrada, saida) => expect(slugDaPagina(entrada)).toBe(saida));
});

describe('sitesDoSeletor', () => {
  it('só os sites atuais, com a Escola; endereço antigo escolhido entra no fim', () => {
    const r = sitesDoSeletor(null);
    expect(r.map((s) => s.host)).toContain('academy.ppgvet.com.br/escola');
    expect(r.map((s) => s.host)).not.toContain('escoladeespecializacao.ppgvet.com.br');
    expect(r[0]).toEqual({ host: 'site.ppgvet.com.br', rotulo: 'PPGVET' });
    expect(r.map((s) => s.host)).not.toContain('aula.ppgvet.com.br');
    expect(sitesDoSeletor('escoladeespecializacao.ppgvet.com.br').at(-1)?.host).toBe('escoladeespecializacao.ppgvet.com.br');
    expect(sitesDoSeletor('site.ppgvet.com.br')).toHaveLength(r.length);
  });
});

describe('nomeDaPagina', () => {
  // Como a tela monta: filas de grupos + trilhas (mkt_trilhas) pelo slug e por trilha-<slug>.
  const nomes = new Map([
    ['sa', 'Sanidade Avícola'],
    ['trilha-doenca-de-newcastle', 'Trilha: Doença de Newcastle'],
    ['redefinindo-a-nutricao-de-pets', 'Trilha: Redefinindo a nutrição de pets ideal'],
  ]);
  it('pós pela sigla, home e o resto sem nome', () => {
    expect(nomeDaPagina('pos-sa', 'site.ppgvet.com.br', nomes)).toBe('Sanidade Avícola');
    expect(nomeDaPagina('sa', 'academy.ppgvet.com.br', nomes)).toBe('Sanidade Avícola');
    expect(nomeDaPagina('site', 'site.ppgvet.com.br', nomes)).toBe('Página inicial');
    expect(nomeDaPagina('escola', 'academy.ppgvet.com.br', nomes)).toBe('Página inicial da Escola');
    expect(nomeDaPagina('sobre-nos', 'site.ppgvet.com.br', nomes)).toBe('Sobre nós');
    expect(nomeDaPagina('curso-nb', 'site.ppgvet.com.br', new Map([['curso-nb', 'Curso: Nutrição de Bovinos']]))).toBe('Curso: Nutrição de Bovinos');
    expect(nomeDaPagina('form-sa', 'escoladeespecializacao.ppgvet.com.br', nomes)).toBe('Sanidade Avícola (formulário)');
    expect(nomeDaPagina('form-escoladeespecializacao', 'escoladeespecializacao.ppgvet.com.br', nomes)).toBe('Escola (formulário)');
    expect(nomeDaPagina('escoladeespecializacao', 'escoladeespecializacao.ppgvet.com.br', nomes)).toBe('Página inicial da Escola (endereço antigo)');
    expect(nomeDaPagina('pagina-nova', 'site.ppgvet.com.br', nomes)).toBeNull();
    expect(nomeDaPagina('trilha-doenca-de-newcastle', 'trilhas.ppgvet.com.br', nomes)).toBe('Trilha: Doença de Newcastle');
    expect(nomeDaPagina('form-redefinindo-a-nutricao-de-pets', 'trilhas.ppgvet.com.br', nomes)).toBe('Trilha: Redefinindo a nutrição de pets ideal (formulário)');
    expect(nomeDaPagina('trabalhe-conosco', 'site.ppgvet.com.br', nomes)).toBe('Trabalhe conosco');
    expect(nomeDaPagina(null, null, nomes)).toBeNull();
  });
});

describe('juntar GA4 e CRM', () => {
  it('UTM: GA4 em maiúscula e "(not set)" casa com o CRM em minúsculo e null', () => {
    expect(valorUtm('(not set)')).toBeNull();
    const r = juntarUtm(
      [{ source: 'Meta', medium: 'paid_social', campaign: 'X', content: '(not set)', term: '(not set)', usuarios: 10, pessoas_lead: 2 }],
      [{ source: 'meta', medium: 'paid_social', campaign: 'x', content: null, term: null, ...crm(3) }],
      'tudo',
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ pessoas: 10, leadsGa4: 2, leads: 3 });
  });

  it('UTM agrupado por origem soma as campanhas', () => {
    const r = juntarUtm(
      [
        { source: 'meta', medium: 'paid_social', campaign: 'a', content: '', term: '', usuarios: 1, pessoas_lead: 0 },
        { source: 'meta', medium: 'paid_social', campaign: 'b', content: '', term: '', usuarios: 2, pessoas_lead: 1 },
      ],
      [],
      'origem',
    );
    expect(r).toEqual([expect.objectContaining({ pessoas: 3, leadsGa4: 1, chave: { source: 'meta', medium: 'paid_social' } })]);
  });

  it('agrupar só por origem ou só por meio', () => {
    const ga4 = [
      { source: 'meta', medium: 'paid_social', campaign: 'a', content: '', term: '', usuarios: 10, pessoas_lead: 1 },
      { source: 'google', medium: 'paid_social', campaign: 'b', content: '', term: '', usuarios: 5, pessoas_lead: 1 },
    ];
    expect(juntarUtm(ga4, [], 'meio')).toEqual([expect.objectContaining({ pessoas: 15, chave: { medium: 'paid_social' } })]);
    expect(juntarUtm(ga4, [], 'fonte').map((l) => l.chave.source)).toEqual(['meta', 'google']);
  });

  it('fora dos sites por UTM: agrupa por onde chegou + campos, sem misturar origens', () => {
    const linha = (origem: string, source: string | null, campaign: string | null, n: number) =>
      ({ origem, source, medium: source ? 'paid_social' : null, campaign, content: null, term: null, ...crm(n) });
    const r = juntarForaUtm([
      linha('Páginas da GreatPages', 'meta', 'a', 3),
      linha('Páginas da GreatPages', 'meta', 'b', 2),
      linha('Formulário Direto', 'meta', 'a', 4),
      linha('Indicação', null, null, 1),
    ], 'origem');
    expect(r.map((l) => [l.origem, l.chave.source, l.leads])).toEqual([
      ['Páginas da GreatPages', 'meta', 5],
      ['Formulário Direto', 'meta', 4],
      ['Indicação', null, 1],
    ]);
    expect(juntarForaUtm(undefined, 'tudo')).toEqual([]);
  });

  it('página: home do GA4 ("/") casa com a do CRM e www some', () => {
    const r = juntarPaginas(
      [{ host: 'www.site.ppgvet.com.br', pagina: '/', usuarios: 5, pessoas_lead: 1 }],
      [{ host: 'site.ppgvet.com.br', slug: 'site', ...crm(2) }],
    );
    expect(r).toEqual([expect.objectContaining({ slug: 'site', pessoas: 5, leads: 2 })]);
  });

  it('página: rejeição refeita pelo total de visitas (nunca média das %) e começou o formulário somado', () => {
    // A mesma pós com e sem query string vira uma linha só: 30 visitas a 10% + 10 visitas a 50% = 8 de 40 = 20%.
    const r = juntarPaginas(
      [{ host: 'site.ppgvet.com.br', pagina: '/pos-x', usuarios: 25, pessoas_lead: 2 }, { host: 'site.ppgvet.com.br', pagina: '/pos-x/', usuarios: 8, pessoas_lead: 0 }],
      [],
      [{ host: 'site.ppgvet.com.br', pagina: '/pos-x', usuarios: 6 }, { host: 'site.ppgvet.com.br', pagina: '/pos-x/', usuarios: 1 }],
      [{ host: 'site.ppgvet.com.br', pagina: '/pos-x', sessoes: 30, rejeicao: 0.1 }, { host: 'site.ppgvet.com.br', pagina: '/pos-x/', sessoes: 10, rejeicao: 0.5 }],
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ pessoas: 33, sessoes: 40, comecou: 7 });
    expect(rejeicao(r[0])).toBeCloseTo(20);
    expect(rejeicao({ sessoes: 0, rejeitadas: 0 })).toBeNull();
    // Edge de antes, sem a rejeição: "—", nunca 0%.
    expect(rejeicao(juntarPaginas([{ host: 'site.ppgvet.com.br', pagina: '/pos-x', usuarios: 5, sessoes: 6 }], [])[0])).toBeNull();
  });

  it('dias: período inteiro, inclusive o dia sem nada', () => {
    const r = juntarDias('2026-11-01', '2026-11-03', [{ dia: '2026-11-01', usuarios: 4, pessoas_lead: 1 }], [{ dia: '2026-11-03', ...crm(2) }]);
    expect(r.map((d) => [d.dia, d.pessoas, d.leads])).toEqual([['2026-11-01', 4, 0], ['2026-11-02', 0, 0], ['2026-11-03', 0, 2]]);
  });
});

describe('UTMs e páginas', () => {
  it('orgânico e indicação sem lead no CRM viram "—"; com lead, mostra o número', () => {
    expect(semUtmNoCrm({ chave: { source: 'google', medium: 'organic' }, leads: 0 })).toBe(true);
    expect(semUtmNoCrm({ chave: { source: 'facebook.com', medium: 'referral' }, leads: 0 })).toBe(true);
    expect(semUtmNoCrm({ chave: { source: 'google', medium: 'organic' }, leads: 2 })).toBe(false);
    expect(semUtmNoCrm({ chave: { source: 'google', medium: 'cpc' }, leads: 0 })).toBe(false);
    expect(semUtmNoCrm({ chave: { source: 'google' }, leads: 0 })).toBe(false);
  });
  it('lista enxuta: 5 pessoas ou mais, ou com lead', () => {
    const l = { pessoas: 1, leadsGa4: 0, leads: 0, qualificados: 0, reunioes: 0, matriculas: 0 };
    expect(paginaRelevante(l)).toBe(false);
    expect(paginaRelevante({ ...l, pessoas: 5 })).toBe(true);
    expect(paginaRelevante({ ...l, leads: 1 })).toBe(true);
    expect(paginaRelevante({ ...l, leadsGa4: 1 })).toBe(true);
  });
  it('lista enxuta: página de pós entra sempre, mesmo pequena (CBEAP, 22/12/2026)', () => {
    const l = { pessoas: 1, leadsGa4: 0, leads: 0, qualificados: 0, reunioes: 0, matriculas: 0 };
    const siglas = new Set(['cbeap', 'sa']);
    expect(paginaNaLista({ ...l, slug: 'pos-cbeap' }, siglas)).toBe(true);
    expect(paginaNaLista({ ...l, slug: 'sa' }, siglas)).toBe(true);
    expect(paginaNaLista({ ...l, slug: 'sobre-nos' }, siglas)).toBe(false);
    expect(paginaNaLista({ ...l, slug: null }, siglas)).toBe(false);
    expect(paginaNaLista({ ...l, slug: 'sobre-nos', pessoas: 5 }, siglas)).toBe(true);
  });
  it('nome da pós sem grupo vem do curso (CBEAP)', () => {
    const nomes = new Map([['cbeap', 'Comportamento e Bem-Estar de Animais de Produção']]);
    expect(nomeDaPagina('pos-cbeap', 'site.ppgvet.com.br', nomes)).toBe('Comportamento e Bem-Estar de Animais de Produção');
  });
});

describe('Visão geral', () => {
  const ga4 = { sessoes: 120, usuarios: 100, leads: 12, pessoas_lead: 11, comecou: 20 };
  const crm1 = { leads: 10, qualificados: 6, reunioes: 2, matriculas: 1 };
  it('funil: sem dado do GA4 no período anterior, a comparação some só na etapa do GA4', () => {
    const f = funil(ga4, crm1, { sessoes: 0, usuarios: 0, leads: 0, pessoas_lead: 0, comecou: 0 }, { leads: 8, qualificados: 4, reunioes: 2, matriculas: 0 });
    expect(f.map((e) => [e.nome, e.valor, e.anterior])).toEqual([
      ['Pessoas', 100, null], ['Começou o formulário', 20, null], ['Leads', 10, 8], ['Qualificados', 6, 4], ['Reunião realizada', 2, 2], ['Matrícula', 1, 0],
    ]);
    // Com o período anterior do GA4, o começou compara também.
    expect(funil(ga4, crm1, { ...ga4, comecou: 16 }, null)[1]).toEqual({ nome: 'Começou o formulário', valor: 20, anterior: 16 });
  });
  it('desistência: começou e não mandou, nunca negativa', () => {
    expect(desistencia(ga4)).toEqual({ pessoas: 9, taxa: 45 });
    expect(desistencia({ ...ga4, comecou: 5 })).toEqual({ pessoas: 0, taxa: 0 });
    expect(desistencia({ ...ga4, comecou: undefined })).toEqual({ pessoas: 0, taxa: null });
  });
  it('variação: sem base é null (nunca "-100%" falso)', () => {
    expect(variacao(10, 8)).toBe(25);
    expect(variacao(10, 0)).toBeNull();
    expect(variacao(10, null)).toBeNull();
  });
  it('série com o período anterior alinhada por posição', () => {
    const dias = juntarDias('2026-11-08', '2026-11-09', [{ dia: '2026-11-08', usuarios: 50, pessoas_lead: 5 }], [{ dia: '2026-11-08', ...crm(4) }]);
    const ant = juntarDias('2026-11-06', '2026-11-07', [{ dia: '2026-11-06', usuarios: 40, pessoas_lead: 2 }], []);
    const s = comAnterior(dias, ant);
    expect(s[0]).toMatchObject({ dia: '2026-11-08', pessoas: 50, leads: 4, taxa: 8, ant_pessoas: 40, ant_leads: 0 });
    expect(s[1].ant_taxa).toBeNull();
  });
});

describe('ordenar', () => {
  it('número, texto em português e vazio sempre no fim', () => {
    const l = [{ n: 2, t: 'Ônibus' }, { n: null, t: '' }, { n: 10, t: 'abacate' }];
    expect(ordenar(l, (x) => x.n, true).map((x) => x.n)).toEqual([10, 2, null]);
    expect(ordenar(l, (x) => x.n, false).map((x) => x.n)).toEqual([2, 10, null]);
    expect(ordenar(l, (x) => x.t, false).map((x) => x.t)).toEqual(['abacate', 'Ônibus', '']);
  });
});

describe('testes A/B', () => {
  it('por sorteio: controle é a versão a e divisão torta avisa', () => {
    const [t] = testesPorSorteio(
      [{ exp: 'PPG-hero-a', usuarios: 5300 }, { exp: 'PPG-hero-b', usuarios: 4700 }],
      [{ exp: 'PPG-hero-a', ...crm(30) }, { exp: 'PPG-hero-b', ...crm(30) }],
    );
    expect(t).toMatchObject({ nome: 'hero', versaoA: 'a', versaoB: 'b', expostos: [5300, 4700] });
    expect(t.avisos.some((a) => a.startsWith('Divisão torta'))).toBe(true);
    // A regra dos 7 dias vem do cadastro: com 3 dias de teste, nada de vencedor.
    const [cedo] = testesPorSorteio(
      [{ exp: 'PPG-hero-a', usuarios: 1000 }, { exp: 'PPG-hero-b', usuarios: 1000 }],
      [{ exp: 'PPG-hero-a', ...crm(40) }, { exp: 'PPG-hero-b', ...crm(120) }],
      3, { hero: 3 },
    );
    expect(cedo.lead.veredito).toBe('cedo');
    // Pouco dado: sem vencedor, com "faltam ~X".
    expect(t.lead.veredito).not.toBe('b-ganha');
    expect(t.faltam?.pessoas).toBeGreaterThan(0);
  });

  it('chave com hífen não se confunde com a versão', () => {
    const r = testesPorSorteio([{ exp: 'PPG-hero-form-a', usuarios: 10 }, { exp: 'PPG-hero-form-b', usuarios: 10 }], []);
    expect(r.map((x) => x.nome)).toEqual(['hero-form']);
  });
});

describe('linkDaVersao', () => {
  it('abre a versão pelo ?ab= dos sites, mantendo a query da página', () => {
    expect(linkDaVersao('https://site.ppgvet.com.br/pos-sa', 'form-aberto', 'b')).toBe('https://site.ppgvet.com.br/pos-sa?ab=form-aberto:b');
    expect(linkDaVersao('https://site.ppgvet.com.br/pos-sa?x=1', 'form-aberto', 'a')).toBe('https://site.ppgvet.com.br/pos-sa?x=1&ab=form-aberto:a');
  });
  it('menu de página: todas com visita, uma por slug, as do sitemap sem visita no fim, e a escolhida sempre', () => {
    const p = juntarPaginas(
      [
        { host: 'site.ppgvet.com.br', pagina: '/pos-ca', usuarios: 40 },
        { host: 'site.ppgvet.com.br', pagina: '/pos-ca/', usuarios: 3 },
        { host: 'site.ppgvet.com.br', pagina: '/velha', usuarios: 1 },
        { host: 'site.ppgvet.com.br', pagina: '/', usuarios: 90 },
      ],
      [{ host: 'site.ppgvet.com.br', slug: 'curso-cc', ...crm(1) }],
    );
    const menu = paginasDoSeletor(p, null, 'site.ppgvet.com.br', ['/', '/pos-sa', '/contato/', '/pos-ca']);
    expect(menu.map((o) => o.slug)).toEqual(['site', 'pos-ca', 'velha', 'curso-cc', 'contato', 'pos-sa']);
    expect(menu.every((o) => o.rotulo.startsWith('/'))).toBe(true);
    expect(paginasDoSeletor(p, 'sumiu').map((o) => o.slug)).toContain('sumiu');
  });
  it('menu de página do blog: só as fixas, sem os posts', () => {
    const p = juntarPaginas(
      [
        { host: 'blog.ppgvet.com.br', pagina: '/', usuarios: 50 },
        { host: 'blog.ppgvet.com.br', pagina: '/avicultura/micotoxinas-na-tmr', usuarios: 30 },
        { host: 'blog.ppgvet.com.br', pagina: '/avicultura', usuarios: 9 },
      ],
      [{ host: 'blog.ppgvet.com.br', slug: 'post-do-crm', ...crm(2) }],
    );
    const menu = paginasDoSeletor(p, null, 'blog.ppgvet.com.br', ['/', '/avicultura', '/carreira', '/avicultura/micotoxinas-na-tmr']);
    expect(menu).toEqual([{ slug: 'blog', rotulo: '/' }, { slug: 'avicultura', rotulo: '/avicultura' }, { slug: 'carreira', rotulo: '/carreira' }]);
  });
  it('nome pela página no GA4 quando o sistema não conhece, sem a marca no fim', () => {
    const t = titulosPorSlug([
      { caminho: '/pos-nm', titulo: 'Pós-Graduação em Nutrição de Monogástricos | PPGVET' },
      { caminho: '/pos-nm/', titulo: 'outro título menos visto' },
      { caminho: '/', titulo: 'Home | PPGVET' },
      { caminho: '/x', titulo: '(not set)' },
    ]);
    expect(t.get('pos-nm')).toBe('Pós-Graduação em Nutrição de Monogástricos');
    expect(t.has('x')).toBe(false);
    expect(nomeDaPagina('pos-nm', 'site.ppgvet.com.br', new Map(), t)).toBe('Pós-Graduação em Nutrição de Monogástricos');
    expect(nomeDaPagina('pos-sa', 'site.ppgvet.com.br', new Map([['sa', 'Sanidade Avícola']]), new Map([['pos-sa', 'outro']]))).toBe('Sanidade Avícola');
    expect(semMarcaNoTitulo('Micotoxinas na TMR - Blog PPGVET')).toBe('Micotoxinas na TMR');
  });
});

describe('caminhoNaEscolaDeHoje (espelho das regras de rota da Academy na Vercel)', () => {
  it.each([
    ['/ee-coop', '/escola/coop'],
    ['/form-cbea/', '/escola/cbea'],
    ['/EE-SA?utm_source=whatsapp', '/escola/sa'],
    ['/form-escoladeespecializacao', '/escola'],
    ['/ee-xyz', '/escola'],
    ['/', '/escola'],
    ['/ee-coop-2', '/escola'],
  ])('%s → %s', (antigo, hoje) => expect(caminhoNaEscolaDeHoje(antigo)).toBe(hoje));
});
