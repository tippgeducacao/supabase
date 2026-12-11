// Trava da chave `followup_figurinha` (11/12/2026): a figurinha é o primeiro toque do ciclo, sai uma vez por
// lead, e o que ela mostra entra no histórico em palavras.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  cabeFigurinhaNoToque, carregarFigurinha, ehRegistroDeFigurinha, enviarFigurinha, figurinhasJaEnviadas, jornadaComFigurinha,
  registroDaFigurinhaNoHistorico, urlDaFigurinha,
} from './followupFigurinha';

const FIGURINHA = { chave: 'tem_gente_ai', storage_path: 'stickers/u1/abc.webp', descricao: 'um cavalo de desenho espiando pela janela, com a frase "tem gente aí".' };

describe('quando a figurinha cabe', () => {
  it('só no toque de 15 minutos e na primeira tentativa do ciclo', () => {
    expect(cabeFigurinhaNoToque({ stage: 1, tentativasNoCiclo: 0, jornada: {} })).toBe(true);
    expect(cabeFigurinhaNoToque({ stage: 1, tentativasNoCiclo: 1, jornada: {} })).toBe(false);
    // 11/12: saiu no toque de 7 h e no de 23 h para leads cujos toques tinham sido segurados.
    expect(cabeFigurinhaNoToque({ stage: 5, tentativasNoCiclo: 0, jornada: {} })).toBe(false);
    expect(cabeFigurinhaNoToque({ stage: 7, tentativasNoCiclo: 0, jornada: {} })).toBe(false);
  });

  it('uma vez por lead: no ciclo seguinte o primeiro toque volta a ser o de texto', () => {
    const jornada = jornadaComFigurinha({ coleta: { x: 1 } }, 'tem_gente_ai', '2026-12-11T18:00:00.000Z');
    expect(jornada.coleta).toEqual({ x: 1 });
    expect(figurinhasJaEnviadas(jornada)).toEqual(['tem_gente_ai']);
    expect(cabeFigurinhaNoToque({ stage: 1, tentativasNoCiclo: 0, jornada })).toBe(false);
    expect(figurinhasJaEnviadas(jornadaComFigurinha(jornada, 'tem_gente_ai', '2026-12-12T18:00:00.000Z'))).toEqual(['tem_gente_ai']);
  });

  it('jornada vazia ou torta não quebra', () => {
    expect(figurinhasJaEnviadas(null)).toEqual([]);
    expect(figurinhasJaEnviadas({ figurinhas_followup: 'x' })).toEqual([]);
  });
});

describe('o que entra na memória da conversa', () => {
  it('a descrição, como fala nossa, marcada como figurinha', () => {
    const m = registroDaFigurinhaNoHistorico(FIGURINHA) as any;
    expect(m.role).toBe('assistant');
    expect(m.content[0].text).toBe(`[Figurinha enviada ao lead: ${FIGURINHA.descricao}]`);
  });
});

describe('a figurinha é um toque a mais, na frente', () => {
  const fonte = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'followup.ts'), 'utf8');

  it('reconhece o próprio registro no histórico', () => {
    expect(ehRegistroDeFigurinha(registroDaFigurinhaNoHistorico(FIGURINHA))).toBe(true);
    expect(ehRegistroDeFigurinha({ role: 'assistant', content: 'tenho hoje às 15h ou 17h' } as any)).toBe(false);
    expect(ehRegistroDeFigurinha({ role: 'user', content: '[Figurinha enviada ao lead: x]' } as any)).toBe(false);
    expect(ehRegistroDeFigurinha(undefined)).toBe(false);
  });

  it('o toque da figurinha não conta como tentativa: o de horário não é pulado', () => {
    expect(fonte).toContain('if (texto.includes(MARCADOR_FOLLOWUP)) { if (!ehRegistroDeFigurinha(history[i + 1])) n++; continue; }');
  });

  it('com a figurinha já no histórico, ela não sai de novo', () => {
    expect(fonte).toContain('&& !history.some(ehRegistroDeFigurinha)');
  });
});

describe('o envio', () => {
  it('vai como sticker, pelo endereço do bucket que a função de envio abre', async () => {
    const buscar = vi.fn(async (_url: unknown, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({ success: true }) })) as any;
    const r = await enviarFigurinha(FIGURINHA, { telefone: '5546999990000', waAccountId: 'conta-1', serviceRole: 'k', sendUrl: 'http://envio', buscar });
    expect(r.ok).toBe(true);
    const corpo = JSON.parse(buscar.mock.calls[0][1].body);
    expect(corpo).toMatchObject({ telefone: '5546999990000', tipo: 'sticker', origem: 'ia', wa_account_id: 'conta-1', mime_type: 'image/webp' });
    expect(corpo.anexo_url).toBe(urlDaFigurinha(FIGURINHA.storage_path));
    expect(corpo.anexo_url).toBe('https://api.ppgeducacao.site/storage/v1/object/public/whatsapp-anexos/stickers/u1/abc.webp');
  });

  it('recusa do envio ou erro de rede não derruba: devolve o motivo', async () => {
    const recusou = vi.fn(async () => ({ ok: false, status: 422, json: async () => ({ error: 'anexo morto' }) })) as any;
    expect(await enviarFigurinha(FIGURINHA, { telefone: '1', waAccountId: null, serviceRole: 'k', sendUrl: 'u', buscar: recusou })).toEqual({ ok: false, erro: 'HTTP 422: anexo morto' });
    const caiu = vi.fn(async () => { throw new Error('rede'); }) as any;
    expect(await enviarFigurinha(FIGURINHA, { telefone: '1', waAccountId: null, serviceRole: 'k', sendUrl: 'u', buscar: caiu })).toEqual({ ok: false, erro: 'rede' });
  });
});

describe('a leitura da tabela', () => {
  const banco = (data: unknown, error: unknown = null) => ({ from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) }) }) });

  it('figurinha ativa com arquivo e descrição', async () => {
    expect(await carregarFigurinha(banco(FIGURINHA))).toEqual(FIGURINHA);
  });

  it('sem linha, sem descrição ou com erro: não há figurinha (o toque de texto assume)', async () => {
    expect(await carregarFigurinha(banco(null))).toBeNull();
    expect(await carregarFigurinha(banco({ ...FIGURINHA, descricao: ' ' }))).toBeNull();
    expect(await carregarFigurinha(banco(FIGURINHA, { message: 'fora' }))).toBeNull();
  });
});

describe('no follow-up', () => {
  const fonte = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'followup.ts'), 'utf8');

  it('a figurinha é conferida antes de gerar o toque de texto, e a falha dela não encerra o toque', () => {
    const iFigurinha = fonte.indexOf('cabeFigurinhaNoToque({ stage, tentativasNoCiclo: contarTentativasDoCiclo(history)');
    const iGeracao = fonte.indexOf('await gerarFollowup(supabase, leadGeracao');
    expect(iFigurinha).toBeGreaterThan(0);
    expect(iFigurinha).toBeLessThan(iGeracao);
    expect(fonte).toContain("tel.registrar('followup_figurinha_falhou'");
  });

  it('passa pelo portão dos toques antes de sair, e fica fora da aula e de quem só mandou resposta automática', () => {
    const iPortao = fonte.indexOf("tipo: 'figurinha', fala: `(figurinha, sem texto)");
    const iEnvio = fonte.indexOf('await enviarFigurinha(figurinha');
    expect(iPortao).toBeGreaterThan(0);
    expect(iPortao).toBeLessThan(iEnvio);
    expect(fonte).toContain("lead.contexto_campanha?.persona !== 'aula' && !soRoboRespondeu(history)");
    expect(fonte).toContain('toque_figurinha_retido:');
  });
});
