import { describe, expect, it } from 'vitest';
import { audioJaReservado, confirmarAudio, reservarAudio, RESERVA_VENCE_EM_MS, soltarAudio, telefoneDaTrava } from './audioDeAberturaTrava';

// Banco falso com a regra que importa: UMA linha por telefone (chave primária), como a tabela de verdade.
function banco() {
  const linhas = new Map<string, Record<string, any>>();
  const from = () => {
    let verbo = 'select'; let valor: any = null; const filtros: ((l: Record<string, any>) => boolean)[] = [];
    const alvo = () => [...linhas.values()].filter((l) => filtros.every((f) => f(l)));
    const rodar = () => {
      if (verbo === 'insert') {
        if (linhas.has(valor.telefone)) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        linhas.set(valor.telefone, { enviado_em: null, ...valor });
        return { data: null, error: null };
      }
      if (verbo === 'update') { const a = alvo(); for (const l of a) Object.assign(l, valor); return { data: a.map((l) => ({ telefone: l.telefone })), error: null }; }
      if (verbo === 'delete') { for (const l of alvo()) linhas.delete(l.telefone); return { data: null, error: null }; }
      return { data: alvo()[0] ?? null, error: null };
    };
    const q: any = {
      select: () => q, insert: (v: any) => { verbo = 'insert'; valor = v; return q; },
      update: (v: any) => { verbo = 'update'; valor = v; return q; }, delete: () => { verbo = 'delete'; return q; },
      eq: (c: string, v: any) => { filtros.push((l) => l[c] === v); return q; },
      is: (c: string, v: any) => { filtros.push((l) => (l[c] ?? null) === v); return q; },
      lt: (c: string, v: any) => { filtros.push((l) => String(l[c]) < String(v)); return q; },
      maybeSingle: () => Promise.resolve(rodar()),
      then: (ok: any, erro: any) => Promise.resolve(rodar()).then(ok, erro),
    };
    return q;
  };
  return { from, linhas };
}
const AGORA = Date.parse('2026-12-10T19:00:00.000Z');
const pedido = (telefone: string, agora = AGORA) => ({ telefone, remotejid: `${telefone}@s.whatsapp.net`, waAccountId: 'conta', voz: 'feminina', roteiro: 'B', agora });

describe('trava do áudio de abertura: uma vez por telefone, para sempre', () => {
  it('com 9 ou sem 9, com 55 ou sem, com @ ou sem: a mesma pessoa tem a mesma chave', () => {
    for (const t of ['5546988166051', '554688166051', '46988166051', '4688166051', '5546988166051@s.whatsapp.net', '+55 (46) 98816-6051']) {
      expect(telefoneDaTrava(t), t).toBe('554688166051');
    }
    expect(telefoneDaTrava('')).toBe('');
  });

  it('a primeira reserva passa; a segunda não, nem por outra variante do número, nem com a ficha do lead zerada', async () => {
    const b = banco();
    expect(await reservarAudio(b, pedido('5546988166051'))).toBe(true);
    await confirmarAudio(b, '5546988166051', AGORA);
    // A trava não lê a ficha do lead: lead apagado e recriado, jornada zerada, tanto faz.
    expect(await reservarAudio(b, pedido('554688166051'))).toBe(false);
    expect(await reservarAudio(b, pedido('5546988166051', AGORA + 365 * 86_400_000))).toBe(false);
    expect(await audioJaReservado(b, '46988166051', AGORA + 365 * 86_400_000)).toBe(true);
    expect(b.linhas.size).toBe(1);
  });

  it('duas rodadas ao mesmo tempo: só uma reserva', async () => {
    const b = banco();
    const r = await Promise.all([reservarAudio(b, pedido('5546988166051')), reservarAudio(b, pedido('554688166051'))]);
    expect(r.filter(Boolean)).toHaveLength(1);
  });

  it('a Meta recusou: a reserva é devolvida e a rodada seguinte pode mandar; linha já enviada nunca é devolvida', async () => {
    const b = banco();
    expect(await reservarAudio(b, pedido('5546988166051'))).toBe(true);
    await soltarAudio(b, '5546988166051');
    expect(await audioJaReservado(b, '5546988166051', AGORA)).toBe(false);
    expect(await reservarAudio(b, pedido('5546988166051'))).toBe(true);
    await confirmarAudio(b, '5546988166051', AGORA);
    await soltarAudio(b, '5546988166051');
    expect(await audioJaReservado(b, '5546988166051', AGORA)).toBe(true);
  });

  it('reserva de rodada que morreu no meio (sem envio há mais de 10 min) pode ser retomada, uma vez', async () => {
    const b = banco();
    expect(await reservarAudio(b, pedido('5546988166051'))).toBe(true);
    expect(await reservarAudio(b, pedido('5546988166051', AGORA + 60_000))).toBe(false);
    expect(await audioJaReservado(b, '5546988166051', AGORA + 60_000)).toBe(true);
    const depois = AGORA + RESERVA_VENCE_EM_MS + 1000;
    expect(await audioJaReservado(b, '5546988166051', depois)).toBe(false);
    expect(await reservarAudio(b, pedido('5546988166051', depois))).toBe(true);
    expect(await reservarAudio(b, pedido('5546988166051', depois + 1000))).toBe(false);
  });

  it('falha de leitura = já enviado: na dúvida, o áudio não sai', async () => {
    const quebrado = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { message: 'fora' } }) }) }) }) };
    expect(await audioJaReservado(quebrado, '5546988166051')).toBe(true);
    expect(await audioJaReservado(banco(), '')).toBe(true);
  });
});
