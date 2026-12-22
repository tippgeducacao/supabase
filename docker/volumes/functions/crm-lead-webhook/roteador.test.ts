import { describe, expect, it } from 'vitest';
import { camposFaltando, corpoParaFicha, ehTeste, escolherRota, etiquetaDoPayload, paginaDoPayload, rotaDaPosEscolhida, rotearSites } from './roteador';

const rota = (site: string, formulario: string, pos: string, evento = '', id = `${site}/${formulario}/${pos}/${evento}`) =>
  ({ site, formulario, pos, evento, curso: null, integration_id: id });

describe('roteador dos sites', () => {
  const rotas = [
    rota('*', '*', '*', '*', 'reserva'),
    rota('ppgvet', 'pos', 'mifv', '', 'form-pos-mifv'),
    rota('escola', 'pos', 'sa', '', 'form-lp-sa'),
    rota('*', 'pos', 'crcv', '', 'crcv-geral'),
    rota('ppgvet', 'evento', 'rngb', 'simposio', 'rngb-simposio'),
  ];
  const escolher = (p: Record<string, unknown>) => escolherRota(rotas, etiquetaDoPayload(p))?.integration_id;

  it('acha a rota exata, sem diferenciar maiúscula nem espaço', () => {
    expect(escolher({ site: 'PPGVET ', formulario: 'pos', pos: 'MIFV' })).toBe('form-pos-mifv');
    expect(escolher({ site: 'escola', formulario: 'pos', pos: 'sa' })).toBe('form-lp-sa');
  });

  it('a mesma pós em outro site não pega a rota do site errado', () => {
    expect(escolher({ site: 'escola', formulario: 'pos', pos: 'mifv' })).toBe('reserva');
  });

  it('curinga de site vale para todos; evento só casa o próprio evento', () => {
    expect(escolher({ site: 'ppg', formulario: 'pos', pos: 'crcv' })).toBe('crcv-geral');
    expect(escolher({ site: 'ppgvet', formulario: 'evento', pos: 'rngb', evento: 'simposio' })).toBe('rngb-simposio');
    expect(escolher({ site: 'ppgvet', formulario: 'evento', pos: 'rngb', evento: 'outro' })).toBe('reserva');
  });

  it('pós nova sem rota cai na reserva; sem reserva, null', () => {
    expect(escolher({ site: 'ppgvet', formulario: 'pos', pos: 'nova' })).toBe('reserva');
    expect(escolherRota(rotas.slice(1), etiquetaDoPayload({ site: 'x', formulario: 'pos', pos: 'nova' }))).toBeNull();
  });

  // 21/12/2026: o Linktree manda `monitor` na raiz (lead de pós) e nas subpáginas de podcast (ouvinte).
  it('a página separa a raiz do Linktree das subpáginas; página sem rota própria cai na rota geral', () => {
    const doLinktree = [
      { ...rota('linktree', 'monitor', '*', '*', 'ouvintes'), pagina: '*' },
      { ...rota('linktree', 'monitor', '*', '*', 'especialista'), pagina: 'links.ppgvet.com.br' },
    ];
    const pela = (pagina: string) => escolherRota(doLinktree, etiquetaDoPayload({ site: 'linktree', formulario: 'monitor', pagina }))?.integration_id;
    expect(pela('links.ppgvet.com.br/')).toBe('especialista');
    expect(pela('https://www.Links.ppgvet.com.br/?utm_source=ig')).toBe('especialista');
    expect(pela('links.ppgvet.com.br/oaviario')).toBe('ouvintes');
    expect(pela('')).toBe('ouvintes');
    // Rota gravada antes da coluna (sem pagina) vale para qualquer página.
    expect(escolher({ site: 'ppgvet', formulario: 'pos', pos: 'mifv', pagina: 'site.ppgvet.com.br/mifv' })).toBe('form-pos-mifv');
  });

  it('a página normalizada', () => {
    expect(paginaDoPayload('links.ppgvet.com.br/')).toBe('links.ppgvet.com.br');
    expect(paginaDoPayload('HTTPS://links.ppgvet.com.br/oaviario/#topo')).toBe('links.ppgvet.com.br/oaviario');
    expect(paginaDoPayload(null)).toBe('');
  });

  it('teste pela flag ou pelo e-mail reservado', () => {
    expect(ehTeste({ teste: true })).toBe(true);
    expect(ehTeste({ teste: 'true' })).toBe(true);
    expect(ehTeste({ email: 'QA@Teste.PPGVET.com.br' })).toBe(true);
    expect(ehTeste({ email: 'maria@gmail.com' })).toBe(false);
    expect(ehTeste({ email: 'x@naoteste.ppgvet.com.br.evil' })).toBe(false);
  });

  it('newsletter não exige WhatsApp; pós exige', () => {
    expect(camposFaltando({ site: 'blog', formulario: 'newsletter', nome: 'a', email: 'b' })).toEqual([]);
    expect(camposFaltando({ site: 'ppgvet', formulario: 'pos', nome: 'a', email: 'b' })).toEqual(['whatsapp']);
  });

  it('a ficha recebe os nomes antigos e a trava de reenvio, sem a flag de teste', () => {
    const corpo = corpoParaFicha(
      { teste: false, nome: 'Maria', email: 'm@x.com', profissao: 'Zootecnista', referrer: 'https://www.google.com/', id_envio: 'abc', cidade: 'Ampére' },
      { curso: 'Medicina Integrativa' },
      'form-pos-mifv',
    );
    expect(corpo).toMatchObject({
      eu_sou: 'Zootecnista', curso: 'Medicina Integrativa', Nome: 'Maria', E_mail: 'm@x.com',
      Referral_Source: 'https://www.google.com/', dados_completos: { id: 'abc' }, Cidade_do_usuario: 'Ampére',
    });
    expect(corpo).not.toHaveProperty('teste');
  });

  it('hub: sem curso na rota, vale a pós escolhida; campo próprio passa como veio', () => {
    const corpo = corpoParaFicha({ curso_interesse: 'Sanidade Avícola', acesso: 'https://x/ee-sa' }, { curso: '' }, 'form-lp-escola');
    expect(corpo).toMatchObject({ curso: 'Sanidade Avícola', acesso: 'https://x/ee-sa' });
  });

  it('cursos: os nomes da GreatPages que as receitas form-curso-* leem', () => {
    const corpo = corpoParaFicha(
      { whatsapp: '5546999990000', profissao: 'Estudante', utm_source: 'meta', ip: '1.2.3.4', dispositivo: 'Mobile',
        url: 'https://site/curso-cc', tempo_formacao: '2 anos', enviado_em: '2026-11-16T17:00:01.000Z' },
      { curso: null },
      'form-curso-cc',
    );
    expect(corpo).toMatchObject({
      Seu_WhatsApp: '+5546999990000', Eu_sou: 'Estudante', UTM_Source: 'meta', IP_do_usuario: '1.2.3.4',
      Dispositivo: 'Mobile', URL: 'https://site/curso-cc', Tempo_de_Formacao: '2 anos',
      Data_da_conversao: '2026-11-16 17:00:01', Id_do_formulario: 'form-curso-cc', Politicas_de_privacidade: 'true',
    });
  });
});

// 22/12/2026: a Escola tem um formulário só (hub) para todas as pós. O lead tem de cair na ficha da pós
// escolhida, que é a que põe o segmento; na do hub ele ficava sem segmento nenhum.
describe('hub da Escola: a pós escolhida no formulário', () => {
  const dePos = [
    { curso: 'Sanidade Avícola', integration_id: 'sa' },
    { curso: 'Nutrição e Gestão de Bovinos', integration_id: 'ngb' },
    { curso: 'Reprodução, Nutrição e Gestão de Bovinos', integration_id: 'rngb' },
    { curso: 'Saúde unica e Zoonoses', integration_id: 'suz' },
  ];
  const pela = (p: Record<string, unknown>) => rotaDaPosEscolhida(dePos, { formulario: 'hub', ...p })?.integration_id ?? null;

  it('casa pelo nome inteiro do curso, sem ligar para acento, caixa e espaço', () => {
    expect(pela({ curso_interesse: 'Sanidade Avícola' })).toBe('sa');
    expect(pela({ curso_interesse: ' SAUDE  ÚNICA e zoonoses ' })).toBe('suz');
    // Um nome contém o outro: não pode trocar uma pós pela outra.
    expect(pela({ curso_interesse: 'Nutrição e Gestão de Bovinos' })).toBe('ngb');
    expect(pela({ curso_interesse: 'Reprodução, Nutrição e Gestão de Bovinos' })).toBe('rngb');
  });

  it('sem curso, com curso desconhecido ou com pós na etiqueta, não mexe', () => {
    expect(pela({})).toBeNull();
    expect(pela({ curso_interesse: 'Bovinos' })).toBeNull();
    expect(pela({ curso_interesse: 'Sanidade Avícola', pos: 'ngb' })).toBeNull();
    expect(rotaDaPosEscolhida(dePos, { formulario: 'monitor', curso_interesse: 'Sanidade Avícola' })).toBeNull();
  });

  const ficha = (id: string, segmento?: string) => ({
    id, slug: `form-lp-${id}`, nome: id, secret: 'x', ativa: true,
    config: { acoes: { itens: segmento ? [{ tipo: 'modificar_segmentos', params: { adicionar: [segmento] } }] : [] } },
  });
  const base = { site: 'escola', evento: '', pagina: '*', ativa: true };
  const banco: Record<string, Record<string, unknown>[]> = {
    crm_webhook_rotas: [
      { ...base, formulario: 'hub', pos: '', curso: '', integration_id: 'escola' },
      ...dePos.map((r) => ({ ...base, formulario: 'pos', pos: r.integration_id, ...r })),
    ],
    crm_webhook_integrations: [ficha('escola'), ficha('sa', 'seg-sa')],
    crm_segmentos: [{ id: 'seg-sa', nome: '[Pós] Sanidade Avícola' }],
  };
  // Cliente do banco de mentira: aplica eq/in de verdade; `falhaNaConsulta` = a n-ésima leitura de rotas dá erro.
  const clienteFalso = (falhaNaConsulta = 0) => {
    let leituras = 0;
    const from = (tabela: string) => {
      const filtros: ((l: Record<string, unknown>) => boolean)[] = [];
      const linhas = () => (banco[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      const q: Record<string, unknown> = {
        select: () => q,
        insert: async () => ({ error: null }),
        eq: (c: string, v: unknown) => (c.includes('.') || filtros.push((l) => l[c] === v), q),
        neq: (c: string, v: unknown) => (filtros.push((l) => l[c] !== v), q),
        in: (c: string, v: unknown[]) => (filtros.push((l) => v.includes(l[c])), q),
        maybeSingle: async () => ({ data: linhas()[0] ?? null }),
        then: (ok: (r: unknown) => unknown) =>
          ok(tabela === 'crm_webhook_rotas' && ++leituras === falhaNaConsulta ? { data: null, error: { message: 'timeout' } } : { data: linhas(), error: null }),
      };
      return q;
    };
    return { from };
  };
  const enviar = async (extra: Record<string, unknown>, falhaNaConsulta = 0) => {
    let recebido: Request | null = null;
    const r = await rotearSites({
      req: new Request('https://x/functions/v1/crm-lead-webhook?int=sites'),
      payload: { site: 'escola', formulario: 'hub', nome: 'Teste', email: 'a@b.com', whatsapp: '5546999990000', ...extra },
      admin: clienteFalso(falhaNaConsulta), roteador: { id: 'roteador', slug: 'sites' }, ipOrigem: null,
      receber: async (req) => ((recebido = req), new Response('{}')),
    });
    return { status: r.status, corpo: await r.json(), int: recebido && new URL((recebido as Request).url).searchParams.get('int') };
  };

  it('o lead vai para a ficha da pós, com o segmento dela', async () => {
    expect((await enviar({ curso_interesse: 'Sanidade Avícola' })).int).toBe('form-lp-sa');
    const teste = await enviar({ curso_interesse: 'Sanidade Avícola', teste: true });
    expect(teste.corpo.destino).toMatchObject({ integracao: 'form-lp-sa', segmentos: ['[Pós] Sanidade Avícola'] });
  });

  it('pós sem ficha própria continua entrando pelo hub', async () => {
    expect((await enviar({ curso_interesse: 'Pós que não existe' })).int).toBe('form-lp-escola');
    expect((await enviar({})).int).toBe('form-lp-escola');
  });

  it('banco falhou ao procurar a pós: 503, para o site repetir em vez de entrar sem segmento', async () => {
    const r = await enviar({ curso_interesse: 'Sanidade Avícola' }, 2);
    expect([r.status, r.int]).toEqual([503, null]);
  });
});
