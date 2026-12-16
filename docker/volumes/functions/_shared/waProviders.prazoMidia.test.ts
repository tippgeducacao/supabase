import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getWaProvider } from './waProviders.ts';

// 15/12/2026: PDF de 25 MB levou 63 s na Uazapi e o adapter abortava aos 20 s. Quem precisa (crm-whatsapp-send)
// passa um prazo maior por chamada; quem não passa segue com os 20 s de sempre.

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** fetch que só responde quando abortado (como uma Uazapi que ainda está subindo o arquivo). */
function fetchQueNaoResponde() {
  return vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
    init?.signal?.addEventListener('abort', () => rej(new DOMException('The signal has been aborted', 'AbortError')));
  }));
}

const MIDIA = { tipo: 'document', url: 'https://m.test/pos_fitoterapia.pdf', filename: 'pos_fitoterapia.pdf' };

describe('uazapi sendMedia: prazo por chamada', () => {
  it('sem prazo: desiste aos 20 s (comportamento de sempre) e não repete', async () => {
    const fetchMock = fetchQueNaoResponde();
    vi.stubGlobal('fetch', fetchMock);
    const chamada = getWaProvider('uazapi').sendMedia('https://p.test', 'token', '5511900000000', MIDIA);
    const pega = expect(chamada).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(20_000);
    await pega;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('com prazo de 150 s: aos 63 s ainda espera e a resposta da Uazapi é aceita', async () => {
    let responder!: (r: Response) => void;
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((res, rej) => {
      responder = res;
      init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
    }));
    vi.stubGlobal('fetch', fetchMock);
    const chamada = getWaProvider('uazapi').sendMedia('https://p.test', 'token', '5511900000000', { ...MIDIA, timeoutMs: 150_000 });
    await vi.advanceTimersByTimeAsync(63_000);
    responder(new Response(JSON.stringify({ messageid: 'wamid-63s' }), { status: 200 }));
    await expect(chamada).resolves.toMatchObject({ ok: true, externalId: 'wamid-63s' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('com prazo de 150 s: estourou, desiste sem repetir o envio', async () => {
    const fetchMock = fetchQueNaoResponde();
    vi.stubGlobal('fetch', fetchMock);
    const chamada = getWaProvider('uazapi').sendMedia('https://p.test', 'token', '5511900000000', { ...MIDIA, timeoutMs: 150_000 });
    const pega = expect(chamada).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(150_000);
    await pega;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
