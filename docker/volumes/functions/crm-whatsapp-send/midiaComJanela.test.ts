import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JANELA_MIDIA_MS, JANELA_MIDIA_TELA_MS, midiaComJanela, PRAZO_MIDIA_UAZAPI_MS } from './midiaComJanela.ts';

// 15/12/2026: o pos_fitoterapia.pdf (25,75 MB) da Flávia levou 63 s na Uazapi. O adapter desistia aos 20 s,
// a tela dizia «tempo esgotado», o lead recebia o PDF e o chat não mostrava nada (reenviar mandava em dobro).
// Agora quem chama espera só a janela e a mensagem é gravada quando o envio terminar.

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

type R = { externalId: string | null; ok: boolean; raw: unknown };
const aceito: R = { externalId: 'wamid-1', ok: true, raw: {} };

/** Um envio que só termina quando o teste manda. */
function envioControlado() {
  let resolver!: (r: R) => void;
  let rejeitar!: (e: unknown) => void;
  const envio = new Promise<R>((res, rej) => { resolver = res; rejeitar = rej; });
  return { envio, resolver, rejeitar };
}

describe('mídia pela linha Web: janela de resposta e gravação em segundo plano', () => {
  it('a Uazapi tem muito mais prazo que a janela, e as duas janelas ficam abaixo do corte de ~60 s do Kong', () => {
    expect(PRAZO_MIDIA_UAZAPI_MS).toBeGreaterThanOrEqual(120_000);
    expect(JANELA_MIDIA_MS).toBe(20_000); // a resposta para fila/automação não muda
    expect(JANELA_MIDIA_TELA_MS).toBeGreaterThanOrEqual(JANELA_MIDIA_MS);
    expect(JANELA_MIDIA_TELA_MS).toBeLessThanOrEqual(45_000);
  });

  it('terminou dentro da janela: devolve o resultado e NÃO grava em segundo plano (quem chamou grava)', async () => {
    const { envio, resolver } = envioControlado();
    const gravar = vi.fn().mockResolvedValue(undefined);
    const segundoPlano = vi.fn();
    const corrida = midiaComJanela({ envio, janelaMs: 20_000, gravar, rotulo: 't', segundoPlano });
    await vi.advanceTimersByTimeAsync(5_000);
    resolver(aceito);
    await expect(corrida).resolves.toEqual({ pronto: true, valor: aceito });
    expect(gravar).not.toHaveBeenCalled();
    expect(segundoPlano).not.toHaveBeenCalled();
  });

  it('passou da janela: responde «não pronto» e grava UMA vez quando a Uazapi termina (63 s, o caso da Flávia)', async () => {
    const { envio, resolver } = envioControlado();
    const gravar = vi.fn().mockResolvedValue(undefined);
    const trabalhos: Promise<unknown>[] = [];
    const corrida = midiaComJanela({ envio, janelaMs: JANELA_MIDIA_TELA_MS, gravar, rotulo: 't', segundoPlano: (p) => trabalhos.push(p) });
    await vi.advanceTimersByTimeAsync(JANELA_MIDIA_TELA_MS);
    await expect(corrida).resolves.toEqual({ pronto: false });
    expect(trabalhos).toHaveLength(1);
    expect(gravar).not.toHaveBeenCalled(); // ainda não terminou

    await vi.advanceTimersByTimeAsync(63_000 - JANELA_MIDIA_TELA_MS);
    resolver(aceito);
    await trabalhos[0];
    expect(gravar).toHaveBeenCalledTimes(1);
    expect(gravar).toHaveBeenCalledWith(aceito);
  });

  it('a Uazapi recusou depois da janela: grava também (a mensagem falha aparece no chat)', async () => {
    const { envio, resolver } = envioControlado();
    const gravar = vi.fn().mockResolvedValue(undefined);
    const trabalhos: Promise<unknown>[] = [];
    const corrida = midiaComJanela({ envio, janelaMs: 20_000, gravar, rotulo: 't', segundoPlano: (p) => trabalhos.push(p) });
    await vi.advanceTimersByTimeAsync(20_000);
    await corrida;
    const recusado: R = { externalId: null, ok: false, raw: { error: 'x' } };
    resolver(recusado);
    await trabalhos[0];
    expect(gravar).toHaveBeenCalledWith(recusado);
  });

  it('falhou DEPOIS da janela (prazo da Uazapi estourou): só log, sem gravar e sem rejeição solta', async () => {
    const erroLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { envio, rejeitar } = envioControlado();
    const gravar = vi.fn();
    const trabalhos: Promise<unknown>[] = [];
    const corrida = midiaComJanela({ envio, janelaMs: 20_000, gravar, rotulo: 'linha X', segundoPlano: (p) => trabalhos.push(p) });
    await vi.advanceTimersByTimeAsync(20_000);
    await corrida;
    rejeitar(new DOMException('The signal has been aborted', 'AbortError'));
    await expect(trabalhos[0]).resolves.toBeUndefined();
    expect(gravar).not.toHaveBeenCalled();
    expect(erroLog).toHaveBeenCalledWith(expect.stringContaining('linha X'), 'AbortError', expect.any(String));
  });

  it('falhou DENTRO da janela: o erro sobe para quem chamou (tratamento de hoje) e nada vai para segundo plano', async () => {
    const { envio, rejeitar } = envioControlado();
    const segundoPlano = vi.fn();
    const corrida = midiaComJanela({ envio, janelaMs: 20_000, gravar: vi.fn(), rotulo: 't', segundoPlano });
    rejeitar(new TypeError('fetch failed'));
    await expect(corrida).rejects.toThrow('fetch failed');
    expect(segundoPlano).not.toHaveBeenCalled();
  });
});
