import { afterEach, describe, expect, it, vi } from 'vitest';
import { detalhar, diaFechado, filtroDoSite, FORA_DO_ANALYTICS, linhas, montarRelatorios, paginasDoSitemap, periodoAnterior, pontosAcumulados, filtroDaPagina, linhaDeHoje, paginasNoAr, post, regexDaPagina, ROBO, soEntradasReais, validarPedido, type Guardado, type LinhaGa4 } from './ga4';

/** O filtro como texto, com os pontos do endereço sem a barra da regex. */
const texto = (f: unknown) => JSON.stringify(f).replace(/\\\\\./g, '.');

describe('post: limite de pedidos ao mesmo tempo do GA4', () => {
  afterEach(() => vi.unstubAllGlobals());
  const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status });
  const cheio = () => resposta(429, { error: { message: 'Exhausted concurrent requests quota. Please send fewer requests concurrently.' } });
  it('espera e tenta de novo; outro erro sobe na hora; desiste na 5ª', async () => {
    const f = vi.fn().mockResolvedValueOnce(cheio()).mockResolvedValueOnce(resposta(200, { rows: [] }));
    vi.stubGlobal('fetch', f);
    expect(await post('t', 'runReport', {}, 0)).toEqual({ rows: [] });
    expect(f).toHaveBeenCalledTimes(2);
    const errado = vi.fn(async () => resposta(400, { error: { message: 'campo inválido' } }));
    vi.stubGlobal('fetch', errado);
    await expect(post('t', 'runReport', {}, 0)).rejects.toThrow('campo inválido');
    expect(errado).toHaveBeenCalledTimes(1);
    const sempre = vi.fn(async () => cheio());
    vi.stubGlobal('fetch', sempre);
    await expect(post('t', 'runReport', {}, 0)).rejects.toThrow('concurrent');
    expect(sempre).toHaveBeenCalledTimes(5);
  });
});

describe('mkt-ga4-relatorio', () => {
  it('período anterior: mesmo tamanho, logo antes', () => {
    expect(periodoAnterior({ inicio: '2026-11-12', fim: '2026-11-18', site: null })).toEqual({ inicio: '2026-11-05', fim: '2026-11-11' });
    expect(periodoAnterior({ inicio: '2026-03-02', fim: '2026-03-02', site: null })).toEqual({ inicio: '2026-03-01', fim: '2026-03-01' });
  });

  it('período anterior: mês com mês', () => {
    // Mês passado inteiro → o mês inteiro antes (31 × 30 dias).
    expect(periodoAnterior({ inicio: '2026-10-01', fim: '2026-10-31', site: null })).toEqual({ inicio: '2026-09-01', fim: '2026-09-30' });
    expect(periodoAnterior({ inicio: '2026-03-01', fim: '2026-03-31', site: null })).toEqual({ inicio: '2026-02-01', fim: '2026-02-28' });
    // Este mês até ontem → os mesmos dias do mês anterior.
    expect(periodoAnterior({ inicio: '2026-11-01', fim: '2026-11-17', site: null })).toEqual({ inicio: '2026-10-01', fim: '2026-10-17' });
    // 1 a 30/03 → 1 a 28/02 (fevereiro não tem 29 e 30).
    expect(periodoAnterior({ inicio: '2026-03-01', fim: '2026-03-30', site: null })).toEqual({ inicio: '2026-02-01', fim: '2026-02-28' });
    // Janeiro → dezembro do ano anterior.
    expect(periodoAnterior({ inicio: '2027-01-01', fim: '2027-01-31', site: null })).toEqual({ inicio: '2026-12-01', fim: '2026-12-31' });
  });

  it('valida o pedido', () => {
    expect(validarPedido({ inicio: '2026-11-01', fim: '2026-11-30', site: 'Site.PPGVET.com.br' })).toEqual({
      inicio: '2026-11-01', fim: '2026-11-30', site: 'site.ppgvet.com.br', pagina: null, detalhe: false,
    });
    expect(validarPedido({ inicio: '2026-11-01', fim: '2026-11-01', site: 'site.ppgvet.com.br', pagina: 'Pos-CA' }).pagina).toBe('pos-ca');
    // Página só dentro de um site (a home de cada site tem o slug do subdomínio) e sem pedaço de caminho.
    expect(() => validarPedido({ inicio: '2026-11-01', fim: '2026-11-01', pagina: 'pos-ca' })).toThrow();
    expect(() => validarPedido({ inicio: '2026-11-01', fim: '2026-11-01', site: 'site.ppgvet.com.br', pagina: 'a/b' })).toThrow();
    expect(validarPedido({ inicio: '2026-11-18', fim: '2026-11-18', detalhe: true }).detalhe).toBe(true);
    expect(validarPedido({ inicio: '2026-11-18', fim: '2026-11-18', detalhe: 'sim' }).detalhe).toBe(false);
    expect(validarPedido({ inicio: '2026-11-01', fim: '2026-11-01' }).site).toBeNull();
    expect(() => validarPedido({ inicio: '2026-02-30', fim: '2026-03-01' })).toThrow();
    expect(() => validarPedido({ inicio: '2026-11-02', fim: '2026-11-01' })).toThrow();
    expect(() => validarPedido({ inicio: '2024-01-01', fim: '2026-11-01' })).toThrow();
    expect(() => validarPedido({ inicio: '2026-11-01', fim: '2026-11-02', site: 'x" OR 1' })).toThrow();
    expect(() => validarPedido(null)).toThrow();
  });

  it('filtra o site em todos os relatórios, e no de experimento junto com o evento', () => {
    const { lote, experimentos } = montarRelatorios({ inicio: '2026-11-01', fim: '2026-11-02', site: 'site.ppgvet.com.br' });
    expect(lote.requests).toHaveLength(5); // limite do batchRunReports
    for (const r of lote.requests) expect(texto(r.dimensionFilter)).toContain('site.ppgvet.com.br');
    expect(texto(experimentos.dimensionFilter)).toContain('experience_impression');
    expect(texto(experimentos.dimensionFilter)).toContain('site.ppgvet.com.br');
    // Sem site escolhido: tira os sites que não são captação de aluno (contratação, fórum, curso presencial).
    const todos = montarRelatorios({ inicio: '2026-11-01', fim: '2026-11-02', site: null });
    for (const r of todos.lote.requests) expect(texto(r.dimensionFilter)).toContain('"notExpression"');
    expect(texto(todos.lote.requests[0].dimensionFilter)).toContain(FORA_DO_ANALYTICS[0]);
    // 01 a 02/11 começa no dia 1: compara com os mesmos dias do mês anterior.
    expect(todos.anterior.requests[0].dateRanges).toEqual([{ startDate: '2026-10-01', endDate: '2026-10-02' }]);
  });

  it('Escola: Academy /escola + o endereço antigo', () => {
    expect(validarPedido({ inicio: '2026-11-01', fim: '2026-11-01', site: 'academy.ppgvet.com.br/escola' }).site).toBe('academy.ppgvet.com.br/escola');
    expect(() => validarPedido({ inicio: '2026-11-01', fim: '2026-11-01', site: 'academy.ppgvet.com.br/escola/x' })).toThrow();
    const f = texto(filtroDoSite('academy.ppgvet.com.br/escola'));
    expect(f).toContain('escoladeespecializacao.ppgvet.com.br');
    expect(f).toContain('(academy.ppgvet.com.br)(/(escola)(/.*)?)');
    // O ponto é ponto, e o endereço vai inteiro: outro site com o mesmo fim não entra.
    const re = new RegExp(`^(?:${(filtroDoSite('site.ppgvet.com.br') as { filter: { stringFilter: { value: string } } }).filter.stringFilter.value})$`);
    for (const u of ['site.ppgvet.com.br', 'site.ppgvet.com.br/', 'site.ppgvet.com.br/pos-sa?utm_source=x']) expect(re.test(u)).toBe(true);
    for (const u of ['sitexppgvet.com.br/', 'www.site.ppgvet.com.br/', 'site.ppgvet.com.br.x/']) expect(re.test(u)).toBe(false);
    // A aula gratuita soma o endereço de antes de 15/12/2026.
    const aula = texto(filtroDoSite('aulas.ppgvet.com.br'));
    expect(aula).toContain('(aulas.ppgvet.com.br|aula.ppgvet.com.br)');
  });

  it('página escolhida: filtra quem passou por ela nos relatórios do site, com os endereços do mesmo slug', () => {
    const casa = (site: string, slug: string, caminho: string) => new RegExp(`^(?:${regexDaPagina(site, slug)})$`, 'i').test(caminho);
    expect(casa('site.ppgvet.com.br', 'pos-ca', '/pos-ca')).toBe(true);
    expect(casa('site.ppgvet.com.br', 'pos-ca', '/pos-ca/')).toBe(true);
    expect(casa('site.ppgvet.com.br', 'pos-ca', '/POS-CA.html')).toBe(true);
    expect(casa('site.ppgvet.com.br', 'pos-ca', '/x/pos-ca')).toBe(true);
    expect(casa('site.ppgvet.com.br', 'pos-ca', '/pos-cab')).toBe(false);
    expect(casa('site.ppgvet.com.br', 'pos-ca', '/')).toBe(false);
    // A home ("/") é o subdomínio, como no slugDaPagina.
    expect(casa('site.ppgvet.com.br', 'site', '/')).toBe(true);
    expect(casa('site.ppgvet.com.br', 'site', '/pos-ca')).toBe(false);
    // Ponto no slug não vira "qualquer letra".
    expect(casa('site.ppgvet.com.br', 'a.b', '/axb')).toBe(false);
    const { lote, anterior } = montarRelatorios({ inicio: '2026-11-01', fim: '2026-11-02', site: 'site.ppgvet.com.br', pagina: 'pos-ca' });
    // Quem PASSOU pela página, não só quem entrou por ela (podcast com mais leads do que pessoas, 30/12/2026).
    for (const r of [...lote.requests, ...anterior.requests]) {
      expect(texto(r.dimensionFilter)).toContain('/*');
      expect(texto(r.dimensionFilter)).not.toContain('landingPage');
    }
    // Escola: a visita que entrou por outra página da Academy também conta, com ou sem página escolhida.
    for (const pagina of [null, 'coop'])
      expect(texto(filtroDoSite('academy.ppgvet.com.br/escola')) + texto(pagina && filtroDaPagina('academy.ppgvet.com.br/escola', pagina))).not.toContain('landingPage');
  });

  it('detalhe do teste: só quando pedido; série acumulada desde o início, por página, aparelho, hoje e form_start só nas pós', () => {
    expect(montarRelatorios({ inicio: '2026-11-18', fim: '2026-11-20', site: null }).detalheTeste).toBeNull();
    const { detalheTeste } = montarRelatorios({ inicio: '2026-11-18', fim: '2026-11-24', site: null, detalhe: true });
    const [pagina, aparelho, form, hoje] = detalheTeste!.extras.requests;
    expect(pagina.dimensions.map((d) => d.name)).toEqual(['customEvent:exp_variant_string', 'pagePath']);
    expect(aparelho.dimensions.map((d) => d.name)).toEqual(['customEvent:exp_variant_string', 'deviceCategory']);
    expect(texto(form.dimensionFilter)).toContain('form_start');
    expect(texto(form.dimensionFilter)).toContain('^/pos-[a-z0-9]+/?$');
    expect(hoje.dateRanges).toEqual([{ startDate: '2026-11-24', endDate: '2026-11-24' }]);
    // 7 dias = 7 pontos, todos do início até o dia.
    expect(detalheTeste!.dias).toHaveLength(7);
    expect(detalheTeste!.pontoAcumulado('2026-11-24').dateRanges).toEqual([{ startDate: '2026-11-18', endDate: '2026-11-24' }]);
    expect(texto(detalheTeste!.pontoAcumulado('2026-11-20').dimensionFilter)).toContain('experience_impression');
    expect(linhas({ dimensionHeaders: [{ name: 'customEvent:exp_variant_string' }, { name: 'deviceCategory' }], metricHeaders: [{ name: 'totalUsers' }], rows: [{ dimensionValues: [{ value: 'PPG-form-aberto-b' }, { value: 'mobile' }], metricValues: [{ value: '3' }] }] }))
      .toEqual([{ exp: 'PPG-form-aberto-b', aparelho: 'mobile', usuarios: 3 }]);
  });

  it('série acumulada: no máximo 30 pontos, sempre com o último dia', () => {
    expect(pontosAcumulados('2026-11-18', '2026-11-18')).toEqual(['2026-11-18']);
    const longo = pontosAcumulados('2026-01-01', '2026-03-31'); // 90 dias
    expect(longo.length).toBeLessThanOrEqual(30);
    expect(longo.at(-1)).toBe('2026-03-31');
  });

  it('visitas de teste nunca contam; form_start nos dois períodos', () => {
    for (const site of [null, 'site.ppgvet.com.br']) {
      const { lote, anterior, experimentos } = montarRelatorios({ inicio: '2026-11-10', fim: '2026-11-16', site });
      for (const r of [...lote.requests, ...anterior.requests, experimentos]) expect(texto(r.dimensionFilter)).toContain('teste_claude');
      expect(anterior.requests).toHaveLength(5); // limite do batchRunReports é 5
      const [, , atual, ant, porPagina] = anterior.requests;
      expect(texto(porPagina.dimensionFilter)).toContain('form_start');
      expect((porPagina as { dimensions?: { name: string }[] }).dimensions?.map((d) => d.name)).toEqual(['hostName', 'pagePath']);
      expect(texto(atual.dimensionFilter)).toContain('form_start');
      expect(atual.dateRanges).toEqual([{ startDate: '2026-11-10', endDate: '2026-11-16' }]);
      expect(ant.dateRanges).toEqual([{ startDate: '2026-11-03', endDate: '2026-11-09' }]);
    }
    expect(FORA_DO_ANALYTICS).toContain('ppgteste.ppgvet.com.br');
  });

  it('robô fora pelo aparelho, nunca pelo país, e página sem lead fora dos totais, menos quando escolhida', () => {
    const todos = (site: string | null, pagina: string | null = null) => {
      const { lote, anterior, passou, entradas } = montarRelatorios({ inicio: '2026-12-23', fim: '2026-12-29', site, pagina });
      return [...lote.requests, ...anterior.requests, passou, entradas].map((r) => texto(r.dimensionFilter));
    };
    for (const f of [...todos(null), ...todos('site.ppgvet.com.br'), ...todos('site.ppgvet.com.br', 'pos-sa')]) {
      expect(f).toContain('2000x2000');
      expect(f).not.toContain('"Brazil"');
      expect(f).toContain('trabalhe-conosco|embaixadores');
    }
    // O robô sai também da página sem lead escolhida; a exclusão dela é que cai.
    for (const f of todos('site.ppgvet.com.br', 'trabalhe-conosco')) {
      expect(f).toContain('2000x2000');
      expect(f).not.toContain('trabalhe-conosco|embaixadores');
    }
    // Tela de celular que existe de verdade só sai junto com o país dos centros de dados.
    expect(ROBO.telas).not.toContain('412x915');
    const conta = (site: string, pagina: string) => montarRelatorios({ inicio: '2026-12-23', fim: '2026-12-29', site, pagina }).inscricoes;
    expect(texto(conta('site.ppgvet.com.br', 'embaixadores'))).toContain('inscricao_vaga');
    expect(conta('site.ppgvet.com.br', 'pos-sa')).toBeNull();
  });

  it('aba Páginas: quem passou por cada página, no mesmo filtro, sem a não encontrada', () => {
    const { passou } = montarRelatorios({ inicio: '2026-12-23', fim: '2026-12-29', site: 'site.ppgvet.com.br' });
    expect(passou.dimensions.map((d) => d.name)).toEqual(['hostName', 'pagePath']);
    // A taxa do GA4 é sobre pessoas ativas: sem activeUsers, os leads saíam a mais.
    expect(passou.metrics.map((x) => x.name)).toContain('activeUsers');
    const f = texto(passou.dimensionFilter);
    for (const parte of ['site.ppgvet.com.br', 'teste_claude', 'Página não encontrada']) expect(f).toContain(parte);
  });

  it('partes da Academy: Escola, Trilhas, o resto e tudo junto, cada uma com o endereço antigo', () => {
    const f = (site: string) => texto(filtroDoSite(site));
    expect(f('academy.ppgvet.com.br/trilhas')).toContain('trilhas.ppgvet.com.br');
    expect(f('academy.ppgvet.com.br/trilhas')).toContain('/(trilhas)(/.*)?');
    expect(f('academy.ppgvet.com.br/plataforma')).toContain('notExpression');
    expect(f('academy.ppgvet.com.br/plataforma')).toContain('/(escola|trilhas)(/.*)?');
    for (const antigo of ['escoladeespecializacao.ppgvet.com.br', 'trilhas.ppgvet.com.br']) {
      expect(f('academy.ppgvet.com.br')).toContain(antigo);
      expect(f('academy.ppgvet.com.br/plataforma')).not.toContain(antigo);
    }
  });

  it('trilha: formulário e leitura separados, somando o endereço antigo de cada um', () => {
    const form = texto(filtroDaPagina('academy.ppgvet.com.br/trilhas', 'salmonella'));
    expect(form).toContain('/form-salmonella/*');
    expect(form).not.toContain('/trilha-salmonella');
    const ler = texto(filtroDaPagina('academy.ppgvet.com.br/trilhas', 'salmonella-ler'));
    expect(ler).toContain('/trilhas/salmonella/.+');
    expect(ler).toContain('/trilha-salmonella/*');
    expect(linhaDeHoje({ host: 'trilhas.ppgvet.com.br', pagina: '/form-salmonella' })).toEqual({ host: 'academy.ppgvet.com.br', pagina: '/trilhas/salmonella' });
    expect(linhaDeHoje({ host: 'trilhas.ppgvet.com.br', pagina: '/trilha-salmonella' }).pagina).toBe('/trilhas/salmonella/ler');
    expect(linhaDeHoje({ host: 'trilhas.ppgvet.com.br', pagina: '/' }).pagina).toBe('/trilhas');
  });

  it('no máximo 9 campos por consulta, contando os do filtro (limite do GA4)', () => {
    for (const site of [null, 'site.ppgvet.com.br', 'academy.ppgvet.com.br/escola', 'academy.ppgvet.com.br/plataforma'])
      for (const pagina of site ? [null, 'escola'] : [null]) {
        const { lote, anterior, passou, entradas } = montarRelatorios({ inicio: '2026-12-23', fim: '2026-12-29', site, pagina });
        for (const q of [...lote.requests, ...anterior.requests, passou, entradas]) {
          const campos = new Set([...JSON.stringify(q.dimensionFilter).matchAll(/"fieldName":"([^"]+)"/g)].map((x) => x[1]));
          for (const d of (q as { dimensions?: { name: string }[] }).dimensions ?? []) campos.add(d.name);
          expect(campos.size, [...campos].join(', ')).toBeLessThanOrEqual(9);
        }
      }
  });

  it('página de entrada traz a rejeição', () => {
    const { lote } = montarRelatorios({ inicio: '2026-11-10', fim: '2026-11-16', site: null });
    expect(lote.requests[3].metrics.map((x) => x.name)).toContain('bounceRate');
    expect(linhas({ dimensionHeaders: [{ name: 'landingPage' }], metricHeaders: [{ name: 'sessions' }, { name: 'bounceRate' }], rows: [{ dimensionValues: [{ value: '/pos-x' }], metricValues: [{ value: '40' }, { value: '0.25' }] }] }))
      .toEqual([{ pagina: '/pos-x', sessoes: 40, rejeicao: 0.25 }]);
  });

  it('lê as linhas com nome curto, data e número', () => {
    expect(linhas({
      dimensionHeaders: [{ name: 'date' }],
      metricHeaders: [{ name: 'sessions' }, { name: 'keyEvents:generate_lead' }],
      rows: [{ dimensionValues: [{ value: '20261118' }], metricValues: [{ value: '10' }, { value: '2' }] }],
    })).toEqual([{ dia: '2026-11-18', sessoes: 10, leads: 2 }]);
    // Total (sem dimensão) vem sem dimensionValues.
    expect(linhas({ metricHeaders: [{ name: 'totalUsers' }], rows: [{ metricValues: [{ value: '7' }] }] })).toEqual([{ usuarios: 7 }]);
    expect(linhas({})).toEqual([]);
    // Pessoas que viraram lead = taxa por pessoa × pessoas.
    expect(linhas({ metricHeaders: [{ name: 'totalUsers' }, { name: 'activeUsers' }, { name: 'userKeyEventRate:generate_lead' }], rows: [{ metricValues: [{ value: '210' }, { value: '200' }, { value: '0.115' }] }] }))
      .toEqual([{ usuarios: 210, ativos: 200, taxa_pessoa: 0.115, pessoas_lead: 23 }]);
  });

  it('dia fechado = 3 dias ou mais pelo relógio (o GA4 pode mudar o dia por 24-48 h)', () => {
    const agora = new Date('2026-11-25T15:00:00Z');
    expect(diaFechado('2026-11-22', agora)).toBe(true);
    expect(diaFechado('2026-11-23', agora)).toBe(false);
    expect(diaFechado('2026-11-25', agora)).toBe(false);
  });

  describe('série acumulada com os dias guardados', () => {
    // 01 a 10/11/2026: todos fechados hoje (o relógio é o de verdade, bem depois).
    const { detalheTeste } = montarRelatorios({ inicio: '2026-11-01', fim: '2026-11-10', site: null, detalhe: true });
    const chave = { inicio: '2026-11-01', site: '' };
    const linha = (n: number): LinhaGa4[] => [{ exp: 'PPG-x-a', usuarios: n }];
    /** GA4 falso: responde cada ponto com o número do dia e conta os pontos pedidos. */
    const ga4Falso = () => {
      const pedidos: string[] = [];
      const enviar = async (_t: string, _m: string, corpo: unknown) => {
        const reqs = (corpo as { requests: { dateRanges: { endDate: string }[]; dimensions: unknown[]; dimensionFilter: unknown }[] }).requests;
        // O lote de extras (por página, aparelho, form_start e hoje) não é ponto da curva.
        if (reqs.some((r) => r.dimensions.length > 1 || texto(r.dimensionFilter).includes('form_start'))) return { reports: [] };
        pedidos.push(...reqs.map((r) => r.dateRanges[0].endDate));
        return { reports: reqs.map((r) => ({ dimensionHeaders: [{ name: 'customEvent:exp_variant_string' }], metricHeaders: [{ name: 'totalUsers' }], rows: [{ dimensionValues: [{ value: 'PPG-x-a' }], metricValues: [{ value: String(Number(r.dateRanges[0].endDate.slice(8))) }] }] })) };
      };
      return { pedidos, enviar };
    };

    it('só pede ao GA4 o que não está guardado, e guarda o que pediu', async () => {
      const guardados = new Map([['2026-11-01', linha(100)], ['2026-11-02', linha(200)]]);
      const gravados: string[] = [];
      const guardado: Guardado = {
        ler: async (_c, dias) => new Map(dias.filter((d) => guardados.has(d)).map((d) => [d, guardados.get(d)!])),
        gravar: async (_c, pontos) => { gravados.push(...pontos.keys()); },
      };
      const { pedidos, enviar } = ga4Falso();
      const d = await detalhar('t', detalheTeste!, chave, guardado, enviar);
      expect(pedidos.filter((x) => x <= '2026-11-02')).toEqual([]); // os 2 guardados não vão ao GA4
      expect(gravados).toHaveLength(8);
      expect(d!.acumulado.find((l) => l.dia === '2026-11-01')?.usuarios).toBe(100);
      expect(d!.acumulado.find((l) => l.dia === '2026-11-10')?.usuarios).toBe(10);
      expect(d!.acumulado).toHaveLength(10);
    });

    it('banco fora do ar: pede tudo ao GA4 e a aba abre igual', async () => {
      const guardado: Guardado = { ler: async () => { throw new Error('fora'); }, gravar: async () => { throw new Error('fora'); } };
      const { pedidos, enviar } = ga4Falso();
      const d = await detalhar('t', detalheTeste!, chave, guardado, enviar);
      expect(pedidos).toHaveLength(10);
      expect(d!.acumulado).toHaveLength(10);
    });

    it('dia recente nunca é guardado', async () => {
      const hoje = new Date().toISOString().slice(0, 10);
      const ontem = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
      const recente = montarRelatorios({ inicio: ontem, fim: hoje, site: null, detalhe: true }).detalheTeste!;
      const gravados: string[] = [];
      const guardado: Guardado = { ler: async () => new Map(), gravar: async (_c, p) => { gravados.push(...p.keys()); } };
      await detalhar('t', recente, { inicio: ontem, site: '' }, guardado, ga4Falso().enviar);
      expect(gravados).toEqual([]);
    });
  });
  it('sitemap: só os caminhos do próprio site, a Escola só /escola, e falha vira lista vazia', async () => {
    const xml = '<urlset><url><loc>https://site.ppgvet.com.br/</loc></url><url><loc> https://site.ppgvet.com.br/pos-sa </loc></url>'
      + '<url><loc>https://outro.com/x</loc></url><url><loc>https://academy.ppgvet.com.br/escola/sa</loc></url><url><loc>https://academy.ppgvet.com.br/cursos</loc></url></urlset>';
    const buscar = (async () => new Response(xml)) as unknown as typeof fetch;
    expect(await paginasDoSitemap('site.ppgvet.com.br', buscar)).toEqual(['/', '/pos-sa']);
    expect(await paginasDoSitemap('academy.ppgvet.com.br/escola', buscar)).toEqual(['/escola/sa']);
    expect(await paginasDoSitemap('site.ppgvet.com.br', (async () => new Response('', { status: 404 })) as unknown as typeof fetch)).toEqual([]);
  });

  it('por página: só onde a visita entrou naquele site, sem a página não encontrada', () => {
    const porPagina: LinhaGa4[] = [
      { host: 'site.ppgvet.com.br', pagina: '/', sessoes: 830 },
      // Entrou em links.ppgvet.com.br/podcasts e passou pelo site: o landingPage não diz o site.
      { host: 'site.ppgvet.com.br', pagina: '/podcasts', sessoes: 8 },
      { host: 'links.ppgvet.com.br', pagina: '/podcasts', sessoes: 15 },
      { host: 'site.ppgvet.com.br', pagina: '/trabalhe-conosco*', sessoes: 1 },
    ];
    const entradas: LinhaGa4[] = [
      { host: 'site.ppgvet.com.br', caminho: '/', titulo: 'PPGVET', eventCount: 830 },
      { host: 'links.ppgvet.com.br', caminho: '/podcasts', titulo: 'Podcasts | PPGVET', eventCount: 15 },
      { host: 'site.ppgvet.com.br', caminho: '/trabalhe-conosco*', titulo: 'Página não encontrada | PPGVET', eventCount: 1 },
    ];
    expect(soEntradasReais(porPagina, entradas).map((l) => `${l.host}${l.pagina}`)).toEqual(['site.ppgvet.com.br/', 'links.ppgvet.com.br/podcasts']);
    // O relatório de entradas falhou: fica tudo, como antes.
    expect(soEntradasReais(porPagina, null)).toBe(porPagina);
  });

  it('entradas: início de visita, com site, caminho e título, no mesmo filtro do site', () => {
    const { entradas } = montarRelatorios({ inicio: '2026-11-26', fim: '2026-12-02', site: 'site.ppgvet.com.br', pagina: null });
    expect(entradas.dimensions.map((d) => d.name)).toEqual(['hostName', 'pagePath', 'pageTitle']);
    const filtros = texto(entradas.dimensionFilter);
    expect(filtros).toContain('"session_start"');
    expect(filtros).toContain('(site.ppgvet.com.br)');
  });

  it('Escola: o endereço antigo conta na página de hoje', () => {
    expect(linhaDeHoje({ host: 'escoladeespecializacao.ppgvet.com.br', pagina: '/ee-coop', sessoes: 2 })).toEqual({ host: 'academy.ppgvet.com.br', pagina: '/escola/coop', sessoes: 2 });
    expect(linhaDeHoje({ host: 'escoladeespecializacao.ppgvet.com.br', pagina: '/form-escoladeespecializacao' }).pagina).toBe('/escola');
    expect(linhaDeHoje({ host: 'escoladeespecializacao.ppgvet.com.br', pagina: '(not set)' }).pagina).toBe('(not set)');
    const deHoje = { host: 'academy.ppgvet.com.br', pagina: '/escola/coop' };
    expect(linhaDeHoje(deHoje)).toBe(deHoje);
  });

  it('Mundo Pet: /petfood conta em /mundopet na PPGVET e no Links, na linha e no filtro', () => {
    for (const host of ['site.ppgvet.com.br', 'links.ppgvet.com.br']) {
      expect(linhaDeHoje({ host, pagina: '/petfood/', sessoes: 2 })).toEqual({ host, pagina: '/mundopet', sessoes: 2 });
      const f = filtroDaPagina(host, 'mundopet') as { filter: { stringFilter: { value: string } } };
      const re = new RegExp(`^(?:${f.filter.stringFilter.value})$`, 'i');
      for (const c of ['/petfood', '/mundopet/', '/petfood?utm_source=x']) expect(re.test(host + c)).toBe(true);
      expect(re.test(`${host}/suinocast`)).toBe(false);
    }
    // No blog, /pet-food é assunto, não o podcast.
    expect(linhaDeHoje({ host: 'blog.ppgvet.com.br', pagina: '/pet-food' }).pagina).toBe('/pet-food');
  });

  it('Escola: a página escolhida soma o endereço antigo; fora da Escola, só o caminho', () => {
    const coop = texto(filtroDaPagina('academy.ppgvet.com.br/escola', 'coop'));
    expect(coop).toContain('escoladeespecializacao.ppgvet.com.br');
    expect(coop).toContain('/(form|ee)-(coop)/*');
    const inicio = texto(filtroDaPagina('academy.ppgvet.com.br/escola', 'escola'));
    expect(inicio).toContain('notExpression');
    expect(texto(filtroDaPagina('site.ppgvet.com.br', 'pos-sa'))).toContain('(site.ppgvet.com.br)((.*/)?pos-sa');
  });

  it('menu: páginas do último ano que ainda abrem, sem 404, sem redirecionamento e sem repetir o sitemap', async () => {
    const status: Record<string, number> = { '/wellinton': 200, '/termos-de-uso': 301, '/sumiu': 404, '/bloqueado': 403 };
    const pedidos: string[] = [];
    const buscar = (async (u: string) => {
      const c = new URL(u).pathname;
      pedidos.push(c);
      if (c === '/cai') throw new Error('rede');
      return new Response('', { status: status[c] ?? 200 });
    }) as unknown as typeof fetch;
    const titulos: LinhaGa4[] = ['/', '/podcasts/', '/wellinton', '/termos-de-uso', '/sumiu', '/bloqueado', '/cai', '/x*']
      .map((caminho) => ({ caminho, titulo: caminho === '/x*' ? 'Página não encontrada | PPGVET' : 'ok' }));
    const vivas = await paginasNoAr('links.ppgvet.com.br', titulos, ['/', '/podcasts'], buscar);
    expect(vivas.sort()).toEqual(['/bloqueado', '/cai', '/wellinton']);
    expect(pedidos).not.toContain('/');
    expect(pedidos).not.toContain('/x*');
    // Blog: sem os posts; Escola: só /escola.
    expect(await paginasNoAr('blog.ppgvet.com.br', [{ caminho: '/posts/a', titulo: 'a' }, { caminho: '/pet-food', titulo: 'b' }], [], buscar)).toEqual(['/pet-food']);
    expect(await paginasNoAr('academy.ppgvet.com.br/escola', [{ caminho: '/ee-coop', titulo: 'a' }, { caminho: '/escola/sa', titulo: 'b' }], [], buscar)).toEqual(['/escola/sa']);
  });
});
