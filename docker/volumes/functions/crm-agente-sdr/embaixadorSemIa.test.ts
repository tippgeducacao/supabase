import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { MOTIVO_PAUSA_EMBAIXADOR, motivoSemIa, pausarEmbaixador } from '../_shared/embaixadorSemIa.ts';

const banco = (resposta: unknown) => ({ rpc: vi.fn(async () => resposta as { data: unknown; error: unknown }) });
const ler = (p: string) => readFileSync(resolve(__dirname, p), 'utf8').replace(/\r/g, '');

describe('embaixador: a IA não atende', () => {
  it('pergunta ao banco pelo telefone, sem olhar o número que recebeu', async () => {
    const b = banco({ data: 'embaixador', error: null });
    expect(await motivoSemIa(b, '5546999999999')).toBe('embaixador');
    expect(b.rpc).toHaveBeenCalledWith('emb_ia_nao_atende', { p_telefone: '5546999999999' });
    expect(await motivoSemIa(banco({ data: 'sac_embaixadores', error: null }), '1')).toBe('sac_embaixadores');
    expect(await motivoSemIa(banco({ data: null, error: null }), '1')).toBeNull();
  });

  it('falha aberta: erro na consulta nunca engole mensagem de lead', async () => {
    const calar = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await motivoSemIa(banco({ data: null, error: { message: 'x' } }), '1')).toBeNull();
    expect(await motivoSemIa({ rpc: () => Promise.reject(new Error('rede')) }, '1')).toBeNull();
    calar.mockRestore();
  });

  it('inscrito é pausado sem prazo; quem só respondeu ao convite não', async () => {
    const b = banco({ data: null, error: null });
    await pausarEmbaixador(b, '5546999999999', 'sac_embaixadores');
    expect(b.rpc).not.toHaveBeenCalled();
    await pausarEmbaixador(b, '5546999999999', 'embaixador');
    expect(b.rpc).toHaveBeenCalledWith('crm_set_pausa_ia', {
      p_telefone: '5546999999999', p_pausa: true, p_motivo: MOTIVO_PAUSA_EMBAIXADOR,
    });
  });

  it('a tranca está nas barreiras de entrada, e a regra antiga saiu do webhook', () => {
    const index = ler('index.ts');
    const gates = index.slice(index.indexOf('async function gatesDeEntrada'), index.indexOf('Deno.serve(async (req)'));
    expect(gates).toContain('await motivoSemIa(supabase, payload.telefone)');
    expect(gates.indexOf('motivoSemIa(')).toBeLessThan(gates.indexOf('ehAlunoMatriculado('));
    expect(ler('../crm-whatsapp-webhook/index.ts')).not.toContain('ehEmbaixadorNoNumeroDosAvisos');
  });

  it('o follow-up também pergunta antes de enviar, e fecha o toque sem repetir', () => {
    const worker = ler('../crm-followup-worker/index.ts');
    const processar = worker.slice(worker.indexOf('async function processar('), worker.indexOf('async function comConcorrencia'));
    expect(processar).toContain("await motivoSemIa(supabase, String(job.remotejid).split('@')[0])");
    expect(processar.indexOf('motivoSemIa(')).toBeLessThan(processar.indexOf('processarFollowupEnfileirado('));
    expect(processar).toContain('resultado: SKIP_EMBAIXADOR');
  });
});
