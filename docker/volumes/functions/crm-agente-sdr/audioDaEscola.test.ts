import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { ARQUIVO_DO_AUDIO_DA_ESCOLA, audioDaEscolaJaEnviado, enviarAudioDaEscola, MARCA_DO_AUDIO_DA_ESCOLA, TRANSCRICAO_DO_AUDIO_DA_ESCOLA } from './audioDaEscola';
import { bytesDoAudio } from './audioDeAbertura';
import { MARCA_DO_AUDIO_NO_HISTORICO } from './audioDeAberturaFicha';
import { portfolioJaEnviado } from './indicacaoPortfolio';

function montar(voz: 'masculina' | 'feminina' | null = 'masculina', aceito = true, teste = false) {
  const ordem: string[] = [];
  const o = {
    historico: [] as { role: 'user' | 'assistant'; content: string }[],
    voz: vi.fn(async () => voz),
    telefoneDeTeste: vi.fn(async () => teste),
    url: vi.fn(async (arquivo: string) => `https://x/${arquivo}`),
    enviarAudio: vi.fn(async (_url: string, arquivo: string) => { ordem.push(`audio:${arquivo}`); return aceito; }),
    registrarAudio: vi.fn(async (texto: string) => { ordem.push(`historico:${texto}`); }),
    esperar: vi.fn(async () => { ordem.push('espera'); }),
  };
  return { o, ordem };
}

describe('áudio do lead da Escola (21/12/2026)', () => {
  it('manda o áudio, registra as palavras no histórico e espera antes do portfólio', async () => {
    const { o, ordem } = montar();
    expect(await enviarAudioDaEscola(o)).toEqual({ enviado: true });
    expect(ordem).toEqual(['audio:escola-masculina.ogg', `historico:${MARCA_DO_AUDIO_DA_ESCOLA} ${TRANSCRICAO_DO_AUDIO_DA_ESCOLA}`, 'espera']);
  });
  it('uma vez por conversa: o registro que ele deixa no histórico impede o segundo', async () => {
    const { o } = montar();
    o.historico = [{ role: 'assistant', content: `${MARCA_DO_AUDIO_DA_ESCOLA} ${TRANSCRICAO_DO_AUDIO_DA_ESCOLA}` }];
    expect(audioDaEscolaJaEnviado(o.historico)).toBe(true);
    expect(await enviarAudioDaEscola(o)).toEqual({ enviado: false, motivo: 'ja_enviado' });
    expect(o.enviarAudio).not.toHaveBeenCalled();
  });
  it('a voz é a do número: linha feminina manda a gravação feminina; linha sem voz não manda nenhuma', async () => {
    const f = montar('feminina');
    expect(await enviarAudioDaEscola(f.o)).toEqual({ enviado: true });
    expect(f.ordem[0]).toBe('audio:escola-feminina.ogg');
    const n = montar(null);
    expect(await enviarAudioDaEscola(n.o)).toEqual({ enviado: false, motivo: 'numero_sem_voz' });
    expect(n.o.enviarAudio).not.toHaveBeenCalled();
  });
  it('telefone de teste recebe a voz do número e, em linha sem voz, a masculina', async () => {
    for (const [voz, arquivo] of [['feminina', 'escola-feminina.ogg'], [null, 'escola-masculina.ogg']] as const) {
      const { o } = montar(voz, true, true);
      expect(await enviarAudioDaEscola(o)).toEqual({ enviado: true });
      expect(o.enviarAudio).toHaveBeenCalledWith(`https://x/${arquivo}`, arquivo);
    }
  });
  it('áudio recusado ou com erro não lança e não entra no histórico: o portfólio segue', async () => {
    const recusado = montar('masculina', false);
    expect(await enviarAudioDaEscola(recusado.o)).toEqual({ enviado: false, motivo: 'audio_nao_saiu' });
    const comErro = montar();
    comErro.o.url.mockRejectedValueOnce(new Error('storage fora'));
    expect(await enviarAudioDaEscola(comErro.o)).toEqual({ enviado: false, motivo: 'erro', erro: 'storage fora' });
    expect(recusado.o.registrarAudio).not.toHaveBeenCalled();
    expect(comErro.o.registrarAudio).not.toHaveBeenCalled();
  });
  it('o registro não passa por convite pro meet nem por portfólio enviado', () => {
    // A marca do áudio de abertura quer dizer "convite já feito" (aberturaMapa.ts). Este áudio não convida.
    const registro = `${MARCA_DO_AUDIO_DA_ESCOLA} ${TRANSCRICAO_DO_AUDIO_DA_ESCOLA}`;
    expect(registro).not.toContain(MARCA_DO_AUDIO_NO_HISTORICO);
    const fonte = readFileSync(new URL('./aberturaMapa.ts', import.meta.url), 'utf8');
    const re = /const RE_CONVITE_FEITO = \/(.+)\/i;/.exec(fonte);
    expect(re).not.toBeNull();
    expect(new RegExp(re![1], 'i').test(registro)).toBe(false);
    expect(portfolioJaEnviado([{ role: 'assistant', content: registro }])).toBe(false);
  });
  it.each([['masculina', 65857], ['feminina', 58220]] as const)('a gravação %s é uma nota de voz de verdade (OGG com Opus)', async (voz, tamanho) => {
    const bytes = await bytesDoAudio(ARQUIVO_DO_AUDIO_DA_ESCOLA[voz]);
    expect(bytes.length).toBe(tamanho);
    const inicio = String.fromCharCode(...bytes.subarray(0, 40));
    expect(inicio.startsWith('OggS')).toBe(true);
    expect(inicio).toContain('OpusHead');
  });
  it('na rodada: áudio, depois portfólio, depois a pergunta', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    const iAudio = fonte.indexOf('if (aberturaDaEscola) await executarAudioDaEscola(supabase, {');
    const iPortfolio = fonte.indexOf("await enviarPortfolio(ctx, aberturaDaEscola ? 'portfolio-escola'");
    const iPergunta = fonte.indexOf('falaDepoisDoPortfolioSemPos(ctx)', iPortfolio);
    expect(iAudio).toBeGreaterThan(0);
    expect(iPortfolio).toBeGreaterThan(iAudio);
    expect(iPergunta).toBeGreaterThan(iPortfolio);
  });
  // Gustavo, 23/12/2026: quem já escolheu a pós também recebe o áudio, seguido do cronograma.
  it('com a pós escolhida: áudio e, em seguida, o cronograma', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    const iEntrega = fonte.indexOf('if (daEscola && ctx.fluxoDaEscola) {');
    const iAudio = fonte.indexOf('await executarAudioDaEscola(supabase, {', iEntrega);
    const iCronograma = fonte.indexOf('await chamarEmCodigo({ id: `escola_', iEntrega);
    expect(iEntrega).toBeGreaterThan(0);
    expect(iAudio).toBeGreaterThan(iEntrega);
    expect(iCronograma).toBeGreaterThan(iAudio);
  });
});
