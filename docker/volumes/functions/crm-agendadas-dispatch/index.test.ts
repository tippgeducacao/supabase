import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTOR_REENVIO_MATERIAL } from '../_shared/reenvioMaterial';

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), fetch: vi.fn() }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.49.4', () => ({ createClient: () => mocks }));
let handler: (req: Request) => Promise<Response>;
let linha: Record<string, unknown>;
let pausado: boolean;
let optout: boolean;
let flags: Record<string, unknown>;
let ultimoInbound: string;
let outroEnvio: Record<string, unknown> | null;
let erroLeitura: unknown;
let alteracoes: Record<string, unknown>[];
let consultas: Array<{ tabela: string; filtros: unknown[][] }>;
const agora = new Date('2030-01-01T12:00:00Z');

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => 'sintetico' }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', mocks.fetch);
  await import('./index');
});
afterAll(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(agora);
  pausado = false; optout = false; flags = {}; outroEnvio = null; erroLeitura = null;
  ultimoInbound = '2030-01-01T11:50:00Z'; alteracoes = []; consultas = [];
  linha = { id: 'fila-1', telefone: '5511999990001', wa_account_id: 'conta-1',
    tipo_mensagem: 'midia', criado_por_nome: AUTOR_REENVIO_MATERIAL, criado_em: '2030-01-01T11:55:00Z',
    anexo_url: 'https://materiais.invalid/cronograma.pdf', filename: 'cronograma.pdf', mime_type: 'application/pdf' };
  mocks.rpc.mockImplementation(async (nome: string) => ({ data: nome === 'crm_agendadas_claim' ? [linha] : flags, error: null }));
  mocks.fetch.mockImplementation(async () => new Response(JSON.stringify({ success: true, wa_message_id: 'wamid.reenvio' })));
  mocks.from.mockImplementation((tabela: string) => {
    const filtros: unknown[][] = [];
    consultas.push({ tabela, filtros });
    const resultado = () => ({ data: tabela === 'cliente_ppg_leads_sdr' ? [{ pausa_ia: pausado, nao_perturbe: optout }]
      : tabela === 'crm_whatsapp_messages' ? filtros.some((f) => f[0] === 'direcao' && f[1] === 'outbound') ? outroEnvio : { created_at: ultimoInbound }
      : null, error: tabela === 'crm_whatsapp_messages' ? erroLeitura : null });
    const q = {
      select: () => q,
      update: (dados: Record<string, unknown>) => { alteracoes.push(dados); return q; },
      eq: (...args: unknown[]) => { filtros.push(args); return q; },
      in: (...args: unknown[]) => { filtros.push(args); return q; },
      contains: (...args: unknown[]) => { filtros.push(args); return q; },
      gte: (...args: unknown[]) => { filtros.push(args); return q; },
      neq: () => q, lt: () => q, order: () => q, limit: () => q,
      maybeSingle: async () => resultado(),
      then: (resolver: (r: ReturnType<typeof resultado>) => unknown) => Promise.resolve(resultado()).then(resolver),
    };
    return q;
  });
});
async function chamar() {
  const res = await handler(new Request('https://supabase.invalid/dispatch', { method: 'POST', headers: { Authorization: 'Bearer sintetico' } }));
  expect(res.status).toBe(200);
  return (await res.json()).results['fila-1'];
}

describe('reenvio do cronograma na fila real, com transporte simulado', () => {
  it('envio de aula mantém identificação do fluxo e cabeçalho, sem ativar contexto antes do aceite', async () => {
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'convite_aula', criado_por_nome: 'Fluxo de aula', automacao_id: 'fluxo-1',
      contexto_campanha: { persona: 'aula', aula_id: 'aula-1', header_media_url: 'https://imagem.invalid/aula.jpg', header_media_format: 'IMAGE' } };
    flags = { permitido: true };
    expect(await chamar()).toBe('enviado');
    expect(mocks.rpc).toHaveBeenCalledWith('crm_aula_contexto_disparo', { p_aula_id: 'aula-1' });
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({ fluxo_id: 'fluxo-1', mensagem_agendada_id: 'fila-1', header_media_url: 'https://imagem.invalid/aula.jpg' });
    expect(alteracoes.at(-1)).toMatchObject({ status: 'enviado', wa_message_id: 'wamid.reenvio' });
  });
  it.each(['incompleta', 'sem_wamid'])('aula %s não é marcada enviada', async (falha) => {
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'convite_aula', criado_por_nome: 'Fluxo de aula',
      contexto_campanha: { persona: 'aula', aula_id: 'aula-1' } };
    if (falha === 'incompleta') mocks.rpc.mockImplementation(async (nome: string) => ({ data: nome === 'crm_agendadas_claim' ? [linha] : null, error: nome === 'crm_aula_contexto_disparo' ? { message: 'Sem certificado' } : null }));
    else mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    expect(await chamar()).toMatch(/^erro:/);
    expect(alteracoes.at(-1)?.status).toBe('erro');
    if (falha === 'incompleta') expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('primeira mensagem do cadastro feito de noite: mesmo corpo do envio direto, com a mídia e sem marca de automação', async () => {
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'escola_boas_vindas_sa_v1', criado_por_nome: 'Cadastro feito de noite', anexo_url: null,
      contexto_campanha: { origem: 'cadastro', header_media_url: 'https://imagem.invalid/capa.jpg', header_media_format: 'IMAGE' } };
    expect(await chamar()).toBe('enviado');
    const corpo = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(corpo).toMatchObject({ tipo: 'template', template_name: 'escola_boas_vindas_sa_v1', wa_account_id: 'conta-1', header_media_url: 'https://imagem.invalid/capa.jpg', header_media_format: 'IMAGE' });
    expect(corpo).not.toHaveProperty('origem');
    expect(corpo).not.toHaveProperty('fluxo_id');
  });
  it('envia pela conta original e registra o aceite com id', async () => {
    expect(await chamar()).toBe('enviado');
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({
      mensagem_agendada_id: 'fila-1', wa_account_id: 'conta-1', tipo: 'document', anexo_url: linha.anexo_url,
    });
    expect(alteracoes.at(-1)).toMatchObject({ status: 'enviado', wa_message_id: 'wamid.reenvio' });
    expect(consultas.filter((q) => q.tabela === 'crm_whatsapp_messages').every((q) =>
      q.filtros.some((f) => f[0] === 'wa_account_id' && f[1] === 'conta-1'))).toBe(true);
  });
  it('recusa transitória registra nova tentativa trinta minutos depois', async () => {
    mocks.fetch.mockResolvedValue(new Response(JSON.stringify({ error: 'Serviço indisponível', meta_code: 131016 }), { status: 422 }));
    expect(await chamar()).toBe('reagendado');
    expect(alteracoes.at(-1)).toMatchObject({ status: 'agendado', enviar_em: '2030-01-01T12:30:00.000Z' });
  });
  it.each([200, 502])('resposta sem confirmação HTTP %s não duplica automaticamente', async (status) => {
    mocks.fetch.mockResolvedValue(new Response('{}', { status }));
    expect(await chamar()).toMatch(/^erro:/);
    expect(alteracoes.at(-1)?.status).toBe('erro');
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
  it('timeout não vira sucesso nem outro retry', async () => {
    mocks.fetch.mockRejectedValue(new Error('Timeout simulado'));
    expect(await chamar()).toMatch(/^erro:/);
    expect(alteracoes.at(-1)?.status).toBe('erro');
  });
  it.each(['pausa', 'optout', 'arquivado', 'timer'])('cancela se o contato está em %s', async (motivo) => {
    pausado = motivo === 'pausa'; optout = motivo === 'optout';
    flags = { arquivado: motivo === 'arquivado', timer_ativo: motivo === 'timer' };
    expect(await chamar()).toBe('cancelado');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it.each(['janela', 'prazo', 'banco', 'conta'])('não envia com impedimento de %s', async (motivo) => {
    if (motivo === 'janela') ultimoInbound = '2029-12-31T12:00:00Z';
    if (motivo === 'prazo') linha.criado_em = '2030-01-01T10:59:00Z';
    if (motivo === 'banco') erroLeitura = { message: 'Indisponível' };
    if (motivo === 'conta') linha.wa_account_id = null;
    expect(await chamar()).toMatch(/^erro:/);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('cancela a pendência se alguém já enviou o mesmo arquivo depois dela', async () => {
    outroEnvio = { id: 'outro-envio' };
    expect(await chamar()).toBe('cancelado');
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('template de automação do funil leva o arquivo do cabeçalho escolhido na ação (PDF por envio)', async () => {
    const PDF = 'https://api.ppgeducacao.site/storage/v1/object/public/ementas/producao-suinos.pdf';
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'cadencia_cronograma_pdf', criado_por_nome: 'Automação', automacao_id: 'auto-1',
      anexo_url: null, filename: null, mime_type: null,
      contexto_campanha: { header_media_url: PDF, header_media_format: 'IMAGE', header_media_filename: 'Cronograma - Pós em Suínos.pdf' } };
    flags = { permitido: true };
    expect(await chamar()).toBe('enviado');
    const corpo = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    // o formato é sempre documento: o que vem na linha não manda
    expect(corpo).toMatchObject({ tipo: 'template', template_name: 'cadencia_cronograma_pdf', origem: 'automacao',
      header_media_url: PDF, header_media_format: 'DOCUMENT', header_media_filename: 'Cronograma - Pós em Suínos.pdf' });
    expect(corpo.fluxo_id).toBeUndefined();
  });
  it('cadência D60: a imagem da pós sai como IMAGE, sem nome de arquivo', async () => {
    const IMG = 'https://sistemappgvet.ppgeducacao.site/cadencia-d60/cba_c01.jpg';
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'cad60_c01_d09_teste_rapido_img_v2', criado_por_nome: 'Automação', automacao_id: 'auto-1',
      anexo_url: null, filename: null, mime_type: null,
      contexto_campanha: { header_media_url: IMG, header_media_format: 'DOCUMENT', header_media_filename: 'x.pdf' } };
    flags = { permitido: true };
    expect(await chamar()).toBe('enviado');
    const corpo = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(corpo).toMatchObject({ header_media_url: IMG, header_media_format: 'IMAGE' });
    expect(corpo.header_media_filename).toBeUndefined();
  });
  it.each([
    'https://sistemappgvet.ppgeducacao.site/cadencia-d60/../index.html',
    'https://sistemappgvet.ppgeducacao.site/outra-pasta/cba_c01.jpg',
    'https://externo.example/ementas/qualquer.pdf',
    'https://api.ppgeducacao.site/storage/v1/object/sign/whatsapp-recebidos/abc/documento.pdf',
    'https://api.ppgeducacao.site/storage/v1/object/public/whatsapp-anexos/abc/documento.pdf',
    'https://api.ppgeducacao.site/storage/v1/object/public/ementas/../whatsapp-anexos/x.pdf',
  ])('arquivo fora do acervo público de ementas não é repassado ao envio: %s', async (url) => {
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'cadencia_cronograma_pdf', criado_por_nome: 'Automação', automacao_id: 'auto-1',
      anexo_url: null, filename: null, mime_type: null,
      contexto_campanha: { header_media_url: url, header_media_format: 'DOCUMENT', header_media_filename: 'x.pdf' } };
    flags = { permitido: true };
    await chamar();
    const corpo = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(corpo.header_media_url).toBeUndefined();
    expect(corpo.header_media_format).toBeUndefined();
    expect(corpo.header_media_filename).toBeUndefined();
  });
  it('template de automação sem arquivo escolhido segue sem cabeçalho no pedido (vale a mídia fixa do modelo)', async () => {
    linha = { ...linha, tipo_mensagem: 'template', template_name: 'cadencia_email_resposta', criado_por_nome: 'Automação', automacao_id: 'auto-1',
      anexo_url: null, filename: null, mime_type: null, contexto_campanha: null };
    flags = { permitido: true };
    expect(await chamar()).toBe('enviado');
    const corpo = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(corpo.header_media_url).toBeUndefined();
    expect(corpo.header_media_filename).toBeUndefined();
  });
  it('preserva o envio normal das mensagens agendadas por operadores', async () => {
    linha.criado_por_nome = 'Operador'; linha.tipo_mensagem = 'texto'; linha.conteudo = 'Olá';
    expect(await chamar()).toBe('enviado');
    expect(consultas.some((q) => q.tabela === 'cliente_ppg_leads_sdr')).toBe(false);
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({ tipo: 'text', conteudo: 'Olá' });
  });
});
