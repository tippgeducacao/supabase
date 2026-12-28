import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { notaDoCadastroNaEscola } from './cadastroNaEscola';
import { bloqueioCronograma, SCRIPT_ANTES_DO_PORTFOLIO, type AvaliacaoFicha } from './fichaAtendimento';
import { AGENTE_AULA } from './prompts-aula';

// portfolio.ts lê Deno.env no import (mesmo padrão de saida.ts): importa depois do stub.
let enviarPortfolio: typeof import('./portfolio').enviarPortfolio;
let resultadoPortfolio: typeof import('./portfolio').resultadoPortfolio;
let pedidoDePortfolio: typeof import('./portfolio').pedidoDePortfolio;
let passoAulaSemPos: typeof import('./portfolio').passoAulaSemPos;
let FALA_DEPOIS_DO_PORTFOLIO: string;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  ({ enviarPortfolio, resultadoPortfolio, FALA_DEPOIS_DO_PORTFOLIO, pedidoDePortfolio, passoAulaSemPos } = await import('./portfolio'));
});

// Aula MVP (28/09/2026): o portfólio sai de verdade pelo WhatsApp e a formação vem antes.
const ctx = { remotejid: '5546988166051@s.whatsapp.net', telefone: '5546988166051', waAccountId: 'conta-1', leadId: 'lead-1', oportunidadeId: null };

const URL_CADASTRADA = 'https://exemplo.test/materiais-comerciais/Portfolio_do_mes.pdf';
/** O cadastro de materiais: a linha do portfólio, ou nenhuma. */
function banco(url: string | null = URL_CADASTRADA) {
  const filtros: Record<string, unknown> = {};
  const q: any = { filtros };
  for (const m of ['select', 'order', 'limit']) q[m] = () => q;
  q.eq = (k: string, v: unknown) => { filtros[k] = v; return q; };
  q.maybeSingle = async () => ({ data: url ? { url } : null, error: null });
  return { filtros, from: vi.fn(() => q) };
}

describe('envio do portfólio', () => {
  // 17/12 e 24/12/2026: o PDF trocou de nome no bucket e o endereço fixo no código ficou morto.
  it('o endereço vem do cadastro de materiais, nunca do código', async () => {
    const enviar = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    const db = banco('https://exemplo.test/outro.pdf');
    await enviarPortfolio(db as any, ctx as any, 'tu_6', enviar as any);
    expect(db.from).toHaveBeenCalledWith('crm_materiais_pos');
    expect(db.filtros).toEqual({ tipo: 'portfolio', ativo: true });
    expect(JSON.parse((enviar.mock.calls[0] as any[])[1].body).anexo_url).toBe('https://exemplo.test/outro.pdf');
    for (const arquivo of ['../_shared/igWhatsapp.ts', './portfolio.ts', '../crm-whatsapp-webhook/portfolioInstagram.ts']) {
      expect(readFileSync(new URL(arquivo, import.meta.url), 'utf8')).not.toMatch(/materiais-comerciais\/[^`\s]*\.pdf/i);
    }
  });

  it('sem portfólio cadastrado não manda nada nem diz que mandou', async () => {
    const enviar = vi.fn();
    const r = await enviarPortfolio(banco(null) as any, ctx as any, 'tu_7', enviar as any);
    expect(enviar).not.toHaveBeenCalled();
    expect(r).toMatchObject({ portfolio_enviado: false, status: 'falhou' });
  });

  it('manda o PDF como documento pela conta da conversa e devolve a frase exata', async () => {
    const enviar = vi.fn(async () => new Response(JSON.stringify({ success: true, wa_message_id: 'wamid.1' }), { status: 200 }));
    const r = await enviarPortfolio(banco() as any, ctx as any, 'tu_1', enviar as any);
    const corpo = JSON.parse((enviar.mock.calls[0] as any[])[1].body);
    expect(corpo).toMatchObject({ telefone: '5546988166051', tipo: 'document', mime_type: 'application/pdf', wa_account_id: 'conta-1' });
    expect(corpo.anexo_url).toBe(URL_CADASTRADA);
    expect(r).toMatchObject({ id: 'tu_1', portfolio_enviado: true });
    expect(String(r.resultado)).toContain(FALA_DEPOIS_DO_PORTFOLIO);
  });

  it('falha no envio não vira "te enviei"', async () => {
    const enviar = vi.fn(async () => new Response('erro', { status: 500 }));
    const r = await enviarPortfolio(banco() as any, ctx as any, 'tu_2', enviar as any);
    expect(r).toMatchObject({ portfolio_enviado: false, status: 'falhou' });
    expect(String(r.resultado)).toContain('NÃO foi enviado');
  });

  // "Não tenho o portfólio completo para enviar agora": isso não pode (Gustavo, 23/12/2026). O áudio da Escola promete o PDF.
  it('lead da Escola que já tem pós: o portfólio sai e a conversa segue, sem recomeçar pela escolha da pós', async () => {
    const enviar = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    const comPos = await enviarPortfolio(banco() as any, { ...ctx, leadDaEscola: true } as any, 'tu_4', enviar as any);
    expect(comPos).toMatchObject({ portfolio_enviado: true });
    expect(String(comPos.resultado)).toContain('siga de onde a conversa estava');
    expect(String(comPos.resultado)).not.toContain('qual delas mais chama');
    const semPos = await enviarPortfolio(banco() as any, { ...ctx, leadDaEscola: true, semPosDefinida: true } as any, 'tu_5', enviar as any);
    expect(String(semPos.resultado)).toContain('qual delas mais chama a sua atenção?');
  });
  it('lead da Escola: a IA sabe que pode mandar, e a trava da graduação não segura o portfólio', () => {
    expect(notaDoCadastroNaEscola({ persona: 'escola' })).toContain('envie na hora com envia_informacoes (conteudo e curso_escolhido = "portfolio")');
    const fonte = readFileSync(new URL('./tools.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('if (ctx.ficha && !(ehPortfolio && (ctx.semPosDefinida || ctx.leadDaEscola))) {');
  });

  it('no webchat não tenta mandar PDF', async () => {
    const enviar = vi.fn();
    const r = await enviarPortfolio(banco() as any, { ...ctx, canal: 'webchat' } as any, 'tu_3', enviar as any);
    expect(enviar).not.toHaveBeenCalled();
    expect(r.portfolio_enviado).toBe(false);
  });
});

describe('formação antes do portfólio', () => {
  const falta = { semGraduacao: false, faltaParaCronograma: ['qual é a graduação dele'] } as unknown as AvaliacaoFicha;
  it('a trava do portfólio fala de portfólio e usa a frase aprovada', () => {
    const r = bloqueioCronograma('x', falta, 'portfolio');
    expect(r.resultado).toContain('o portfólio NÃO foi enviado');
    expect(r.instrucao).toContain(SCRIPT_ANTES_DO_PORTFOLIO);
    expect(r.instrucao).not.toContain('cronograma completo');
  });
  it('a trava do cronograma continua como antes', () => {
    expect(bloqueioCronograma('x', falta).resultado).toContain('o cronograma NÃO foi enviado');
  });
});

describe('roteiro da aula MVP', () => {
  it('traz as frases aprovadas', () => {
    expect(AGENTE_AULA).toContain('sobre o tema dessa aula a gente ainda não tem uma pós específica, mas temos o nosso catálogo com todas as pós e mbas da ppgvet. quer que eu te mande pra vc dar uma olhada?');
    expect(AGENTE_AULA).toContain(SCRIPT_ANTES_DO_PORTFOLIO);
    expect(AGENTE_AULA).toContain(FALA_DEPOIS_DO_PORTFOLIO);
    expect(resultadoPortfolio('i', { ok: true }).resultado).toContain('consulta_pos_disponiveis');
  });
});

// Simulador (28/09): Claude trocou os campos; Luna listou as pós em texto em vez de mandar o PDF.
describe('aula MVP: portfólio no ponto de uso', () => {
  it('curso_escolhido="portfolio" conta como pedido de portfólio, mesmo com conteudo="cronograma"', () => {
    expect(pedidoDePortfolio({ conteudo: 'cronograma', curso_escolhido: 'portfolio' })).toBe(true);
    expect(pedidoDePortfolio({ conteudo: 'portfolio', curso_escolhido: 'x' })).toBe(true);
    expect(pedidoDePortfolio({ conteudo: 'cronograma', curso_escolhido: 'Nutrição e Gestão de Bovinos' })).toBe(false);
  });
  it('com a formação registrada, o retorno manda chamar o portfólio agora', () => {
    const passo = passoAulaSemPos({ formacao: 'Agronomia', graduacao_concluida: 'sim' });
    expect(passo).toContain('conteudo="portfolio"');
    expect(passo).toContain('não liste as pós em texto');
  });
  it('sem graduação, ou só nome, não empurra portfólio', () => {
    expect(passoAulaSemPos({ graduacao_concluida: 'nao' })).toBe('');
    expect(passoAulaSemPos({ nome: 'Carla' })).toBe('');
  });
});

// 21/12/2026: lead sem pós do Linktree (cadastro próprio) não ouve "um colega seu passou o seu contato".
describe('fala depois do portfólio para o lead sem pós', () => {
  it('cadastro próprio usa a fala do link; indicação segue com quem indicou', async () => {
    const { falaDepoisDoPortfolioSemPos } = await import('./portfolio');
    const { FALA_DEPOIS_DO_PORTFOLIO_CADASTRO, FALA_DEPOIS_DO_PORTFOLIO_INDICACAO } = await import('./indicacaoPortfolio');
    expect(falaDepoisDoPortfolioSemPos({ cadastroProprio: true, quemIndicou: 'Sara' })).toBe(FALA_DEPOIS_DO_PORTFOLIO_CADASTRO);
    expect(falaDepoisDoPortfolioSemPos({ quemIndicou: 'Sara' })).toMatch(/Sara passou o seu contato/);
    expect(falaDepoisDoPortfolioSemPos({})).toBe(FALA_DEPOIS_DO_PORTFOLIO_INDICACAO);
  });
});
