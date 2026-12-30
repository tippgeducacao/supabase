import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ErroBanco, ESPERAS_MS, gravarMensagemDeSaida, valeRepetir } from './gravarMensagemDeSaida.ts';

// 30/12/2026: com o banco preso por uma mudança em lote, 15 mensagens da IA chegaram a 10 leads e não ficaram no SAC.

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

const ENVIADA = '2026-12-30T13:00:16.000Z';
const linha = { telefone: '5500000000000', conteudo: 'oi', wa_message_id: 'wamid-1' };
const ocupado: ErroBanco = { code: '57014', message: 'canceling statement due to statement timeout' };

async function rodar(respostas: (ErroBanco | null)[], dados: Record<string, unknown> = linha, jaGravada?: () => Promise<void>) {
  const gravadas: Record<string, unknown>[] = [];
  const esperas: number[] = [];
  const fundo: Promise<unknown>[] = [];
  const banco = { from: () => ({ insert: async (l: Record<string, unknown>) => {
    gravadas.push(l);
    return { error: respostas.length ? respostas.shift()! : null };
  } }) };
  await gravarMensagemDeSaida(banco, dados, {
    enviadaEm: ENVIADA, rotulo: 'insert', jaGravada,
    segundoPlano: (t) => { fundo.push(t); }, esperar: async (ms) => { esperas.push(ms); },
  });
  const antesDoFundo = fundo.length;
  await Promise.all(fundo);
  return { gravadas, esperas, antesDoFundo };
}

describe('gravação da mensagem que já saiu', () => {
  it('banco livre: grava uma vez, igual a hoje', async () => {
    const r = await rodar([null]);
    expect(r.gravadas).toEqual([linha]);
    expect(r.antesDoFundo).toBe(0);
  });

  it('banco ocupado: repete em segundo plano com a hora real do envio', async () => {
    const r = await rodar([ocupado, { code: '55P03' }, null]);
    expect(r.gravadas).toHaveLength(3);
    expect(r.gravadas[2]).toEqual({ ...linha, created_at: ENVIADA });
    expect(r.esperas).toEqual([3_000, 10_000]);
  });

  it('a tentativa anterior tinha passado: para e não grava em dobro', async () => {
    const jaGravada = vi.fn(async () => {});
    const r = await rodar([{ message: 'fetch failed' }, { code: '23505' }], linha, jaGravada);
    expect(r.gravadas).toHaveLength(2);
    expect(jaGravada).toHaveBeenCalledOnce();
  });

  it('erro que não é de banco ocupado não é repetido', async () => {
    expect((await rodar([{ code: '23514' }])).gravadas).toHaveLength(1);
  });

  it('sem o código do WhatsApp, resposta perdida não é repetida (poderia duplicar)', async () => {
    expect((await rodar([{ message: 'fetch failed' }], { ...linha, wa_message_id: null })).gravadas).toHaveLength(1);
    expect(valeRepetir(ocupado, false)).toBe(true);
  });

  it('desiste depois da última espera e deixa o registro no log', async () => {
    const r = await rodar(Array(20).fill(ocupado));
    expect(r.gravadas).toHaveLength(ESPERAS_MS.length + 1);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('NÃO GRAVADA');
  });

  it('os dois caminhos de envio (Meta e linha Web) usam esta gravação', () => {
    const fonte = readFileSync('supabase/functions/crm-whatsapp-send/index.ts', 'utf8');
    expect(fonte.match(/await gravarMensagemDeSaida\(/g)).toHaveLength(2);
    // Sobra só a faixa silenciosa, que não envia nada.
    expect(fonte.match(/from\("crm_whatsapp_messages"\)\.insert\(/g)).toHaveLength(1);
  });
});
