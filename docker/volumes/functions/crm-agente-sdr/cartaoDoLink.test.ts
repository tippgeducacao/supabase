import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cartaoDoLink, comCartoes } from './cartaoDoLink';
import { DESPEDIDA_COM_PLATAFORMAS, jaMandouAsPlataformas } from './despedidaComPlataformas';
import { falaDoLink, FRASE_DO_LINK } from './fluxoDaEscola';
import { fracionarTextoDeterministico } from './fracionamentoTexto';
import { interativoDoBotaoDeLink, lerBotaoDeLink, textoDoBotaoDeLink, type BotaoDeLink } from '../crm-whatsapp-send/botaoDeLink';

let saida: typeof import('./saida');
const transporte = vi.fn();
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  vi.stubGlobal('fetch', transporte);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  vi.useFakeTimers();
  saida = await import('./saida');
});
beforeEach(() => { transporte.mockReset(); });
afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const corpos = () => transporte.mock.calls.map((c) => JSON.parse(c[1].body));
const mandar = async (texto: string) => {
  const p = saida.enviarResposta({ telefone: '5511999990001' } as never, texto, vi.fn());
  await vi.runAllTimersAsync();
  return p;
};

describe('link dos nossos sites vai como imagem com botão (30/12/2026)', () => {
  it('a despedida vira a frase de abertura e dois cartões, sem mudar as palavras', () => {
    const baloes = fracionarTextoDeterministico(DESPEDIDA_COM_PLATAFORMAS);
    const r = comCartoes(baloes);
    expect(r.map((b) => b.cartao?.interactive_url_botao)).toEqual([undefined, 'Ver vagas', 'Ver cursos']);
    expect(r.flatMap((b) => b.textos)).toEqual(baloes);
    expect(r[1].cartao).toMatchObject({ conteudo: 'a Central de Talentos, que é uma central de vagas de emprego:', interactive_url: 'https://centraldetalentos.ppgvet.com.br/' });
  });

  it('o acesso da Escola também, pelo toque no botão ou dentro da fala', () => {
    for (const t of [falaDoLink('Ana'), FRASE_DO_LINK]) {
      expect(cartaoDoLink(t)).toMatchObject({ interactive_url: 'https://academy.ppgvet.com.br/escola#entrar', interactive_url_botao: 'Entrar na Escola' });
    }
  });

  it('outro link, link no meio da frase ou dois links: texto como sempre', () => {
    for (const t of ['sua reunião: https://meet.google.com/abc-defg-hij', 'entra em https://academy.ppgvet.com.br/ e me conta',
      'veja https://ppgvet.com.br e aqui: https://academy.ppgvet.com.br/', 'https://academy.ppgvet.com.br/', 'oi: tudo bem?']) {
      expect(cartaoDoLink(t)).toBeNull();
    }
  });

  it('envia o cartão; recusado pelo número, manda os mesmos balões em texto', async () => {
    transporte.mockImplementation(async () => new Response('{"success":true}', { status: 200 }));
    await mandar(DESPEDIDA_COM_PLATAFORMAS);
    expect(corpos().map((c) => c.tipo)).toEqual(['text', 'interactive', 'interactive']);

    transporte.mockReset();
    transporte.mockImplementation(async (_u: string, o: { body: string }) =>
      JSON.parse(o.body).tipo === 'interactive' ? new Response('{}', { status: 400 }) : new Response('{"success":true}', { status: 200 }));
    expect(await mandar(DESPEDIDA_COM_PLATAFORMAS)).toMatchObject({ aceitos: 3, estado: 'aceito' });
    expect(corpos().filter((c) => c.tipo === 'text')).toHaveLength(5);
  });

  it('erro do servidor não repete em texto: a mensagem pode ter saído', async () => {
    transporte.mockImplementation(async () => new Response('{}', { status: 500 }));
    await mandar('a Central de Talentos:\n\nhttps://centraldetalentos.ppgvet.com.br/');
    expect(corpos()).toHaveLength(1);
  });

  it('o pedido chega à Meta no formato testado, e o chat guarda o endereço', () => {
    const p = lerBotaoDeLink(cartaoDoLink('a Central:\n\nhttps://centraldetalentos.ppgvet.com.br/')!) as BotaoDeLink;
    expect(interativoDoBotaoDeLink(p)).toEqual({
      type: 'cta_url', header: { type: 'image', image: { link: 'https://centraldetalentos.ppgvet.com.br/og/central-de-talentos-v2.png' } },
      body: { text: 'a Central:' },
      action: { name: 'cta_url', parameters: { display_text: 'Ver vagas', url: 'https://centraldetalentos.ppgvet.com.br/' } },
    });
    expect(jaMandouAsPlataformas(textoDoBotaoDeLink(p))).toBe(true);
    expect(lerBotaoDeLink({ conteudo: 'x', interactive_url: 'http://a.com', interactive_url_botao: 'a' })).toHaveProperty('erro');
    expect(lerBotaoDeLink({ conteudo: 'x', interactive_url: 'https://a.com', interactive_url_botao: 'a'.repeat(21) })).toHaveProperty('erro');
  });
});
