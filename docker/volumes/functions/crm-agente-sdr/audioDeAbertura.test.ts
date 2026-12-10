import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  ARQUIVO_DO_AUDIO, AUDIO_DE_ABERTURA_VALE_ATE, bytesDoAudio, cabeAudioDeAbertura, enviarAudioDeAbertura, linhaDoAudioDeAbertura, roteiroDoLead,
  urlDoAudio, type SituacaoDoAudio,
} from './audioDeAbertura.ts';
import { avaliarFicha, montarBlocoFicha } from './fichaAtendimento.ts';

const AGORA = Date.parse('2026-12-11T15:00:00.000Z');
const base = (extra: Partial<SituacaoDoAudio> = {}): SituacaoDoAudio => ({
  agora: AGORA, ligadaParaTodos: true, telefoneDeEnsaio: false, desde: '2026-12-10T20:00:00.000Z', leadCriadoEm: '2026-12-11T12:00:00.000Z',
  voz: 'masculina', canal: 'whatsapp', foraDoPublico: false, jaEnviado: false, agendado: false, horarioJaOfertado: false, ...extra,
});
const horario = (data: string, hora: string) => ({ data, dia_semana: 'sexta', horario: hora, display: hora.replace(':00', 'h').replace(':', 'h'), vendedor_id: 7, vendedor_nome: 'Monitor' });

describe('áudio de abertura: quem recebe', () => {
  it('lead novo de pós, cadastrado depois que a chave foi ligada: recebe', () => {
    expect(cabeAudioDeAbertura(base())).toEqual({ cabe: true, motivo: 'lead_novo' });
  });
  it('quem já estava na base não recebe, nem sem a data de início gravada', () => {
    expect(cabeAudioDeAbertura(base({ leadCriadoEm: '2026-12-09T12:00:00.000Z' })).motivo).toBe('lead_antigo');
    expect(cabeAudioDeAbertura(base({ desde: null })).motivo).toBe('lead_antigo');
    expect(cabeAudioDeAbertura(base({ leadCriadoEm: null })).motivo).toBe('lead_antigo');
  });
  it('no telefone de ensaio a data do cadastro não é conferida', () => {
    expect(cabeAudioDeAbertura(base({ ligadaParaTodos: false, telefoneDeEnsaio: true, leadCriadoEm: '2026-01-01T00:00:00.000Z' })).cabe).toBe(true);
  });
  it('uma vez por lead; nunca com reunião marcada, horário já ofertado, número sem voz, webchat ou fora do SDR de pós', () => {
    expect(cabeAudioDeAbertura(base({ jaEnviado: true })).motivo).toBe('ja_enviado');
    expect(cabeAudioDeAbertura(base({ agendado: true })).motivo).toBe('reuniao_marcada');
    expect(cabeAudioDeAbertura(base({ horarioJaOfertado: true })).motivo).toBe('horario_ja_ofertado');
    expect(cabeAudioDeAbertura(base({ voz: null })).motivo).toBe('numero_sem_voz');
    expect(cabeAudioDeAbertura(base({ canal: 'webchat' })).motivo).toBe('fora_do_publico');
    expect(cabeAudioDeAbertura(base({ foraDoPublico: true })).motivo).toBe('fora_do_publico');
    expect(cabeAudioDeAbertura(base({ ligadaParaTodos: false })).motivo).toBe('chave_desligada');
  });
  it('o áudio fala no valor de 2026: a partir de 01/01/2027 (São Paulo) não sai mais', () => {
    expect(AUDIO_DE_ABERTURA_VALE_ATE).toBe('2027-01-01T03:00:00.000Z');
    expect(cabeAudioDeAbertura(base({ agora: Date.parse('2027-01-01T02:59:00.000Z'), leadCriadoEm: '2026-12-31T12:00:00.000Z' })).cabe).toBe(true);
    expect(cabeAudioDeAbertura(base({ agora: Date.parse('2027-01-01T03:00:00.000Z'), leadCriadoEm: '2026-12-31T12:00:00.000Z' })).motivo).toBe('audio_vencido');
  });
  it('metade dos leads em cada roteiro, sempre o mesmo para o mesmo telefone', () => {
    expect(roteiroDoLead('5546999990002')).toBe('A');
    expect(roteiroDoLead('5546999990003')).toBe('B');
    expect(roteiroDoLead('5546999990003')).toBe('B');
  });
  it('os quatro áudios estão na função e são OGG de verdade', async () => {
    for (const voz of ['masculina', 'feminina'] as const) for (const r of ['A', 'B'] as const) {
      const bytes = await bytesDoAudio(ARQUIVO_DO_AUDIO[voz][r]);
      expect(bytes.length).toBeGreaterThan(50_000);
      expect(String.fromCharCode(...bytes.subarray(0, 4))).toBe('OggS');
    }
  });
});

describe('áudio de abertura: a ordem do envio', () => {
  const montar = (agenda: unknown, aceito = true, reservou = true) => {
    const ordem: string[] = [];
    const o = {
      previsto: { voz: 'feminina' as const, roteiro: 'B' as const }, agora: AGORA,
      consultarAgenda: vi.fn(async () => { ordem.push('agenda'); return agenda as never; }),
      url: vi.fn(async (a: string) => `https://x/${a}`),
      enviarAudio: vi.fn(async (_u: string, a: string) => { ordem.push(`audio:${a}`); return aceito; }),
      reservar: vi.fn(async () => { ordem.push('reserva'); return reservou; }),
      soltar: vi.fn(async () => { ordem.push('solta'); }),
      confirmar: vi.fn(async () => { ordem.push('confirma'); }),
      registrarAudio: vi.fn(async (t: string) => { ordem.push(`historico:${t}`); }),
      marcar: vi.fn(async () => { ordem.push('marca'); }),
      registrarConsulta: vi.fn(async () => { ordem.push('consulta'); }),
      enviarFala: vi.fn(async (f: string) => { ordem.push(`fala:${f}`); return true; }),
      esperar: vi.fn(async () => { ordem.push('espera'); }),
    };
    return { o, ordem };
  };
  const agendaOk = { situacao: 'ok', hoje: { iso: '2026-12-11' }, horarios: [horario('2026-12-11', '15:00'), horario('2026-12-11', '17:00'), horario('2026-12-12', '10:00')] };

  it('agenda, áudio, marca na jornada, espera, consulta no histórico e só então os horários', async () => {
    const { o, ordem } = montar(agendaOk);
    const r = await enviarAudioDeAbertura(o);
    expect(r.enviado).toBe(true);
    expect(ordem.slice(0, 4)).toEqual(['agenda', 'reserva', 'audio:abertura-feminina-b.ogg', 'confirma']);
    // O que o áudio disse entra no histórico em palavras, antes dos horários: a IA não ouve o arquivo.
    expect(ordem[4]).toMatch(/^historico:\[áudio gravado enviado ao lead\] Então, deixa eu te explicar\. Nós atendemos via Google Meet/);
    expect(ordem[4]).toMatch(/valores de 2026/);
    expect(ordem.slice(5, 8)).toEqual(['marca', 'espera', 'consulta']);
    expect(o.soltar).not.toHaveBeenCalled();
    expect(ordem[8]).toMatch(/^fala:tenho hoje às 15h ou amanhã às 10h\. qual fica melhor pra vc\?$/);
    expect(o.marcar).toHaveBeenCalledWith({ enviado_em: new Date(AGORA).toISOString(), voz: 'feminina', roteiro: 'B' });
  });
  it('sem horário na agenda o áudio não sai (ele promete os horários) e nada é marcado', async () => {
    for (const agenda of [{ situacao: 'ok', horarios: [] }, { situacao: 'sem_horario', horarios: [] }, null]) {
      const { o } = montar(agenda);
      expect(await enviarAudioDeAbertura(o)).toEqual({ enviado: false, motivo: 'agenda_sem_horario' });
      expect(o.enviarAudio).not.toHaveBeenCalled();
      expect(o.marcar).not.toHaveBeenCalled();
    }
  });
  it('uma vez só: sem conseguir a reserva na trava do banco, o áudio não sai e nada mais acontece', async () => {
    const { o, ordem } = montar(agendaOk, true, false);
    expect(await enviarAudioDeAbertura(o)).toEqual({ enviado: false, motivo: 'ja_enviado' });
    expect(ordem).toEqual(['agenda', 'reserva']);
    expect(o.enviarAudio).not.toHaveBeenCalled();
    expect(o.enviarFala).not.toHaveBeenCalled();
  });
  it('falha ao gravar a trava ou o histórico depois do envio não segura os horários', async () => {
    const { o } = montar(agendaOk);
    o.confirmar.mockRejectedValueOnce(new Error('banco fora'));
    o.registrarAudio.mockRejectedValueOnce(new Error('banco fora'));
    const r = await enviarAudioDeAbertura(o);
    expect(r.enviado).toBe(true);
    expect(o.enviarFala).toHaveBeenCalled();
  });
  it('áudio recusado: devolve a reserva, não marca e não manda horário (a rodada seguinte tenta de novo)', async () => {
    const { o } = montar(agendaOk, false);
    expect(await enviarAudioDeAbertura(o)).toEqual({ enviado: false, motivo: 'audio_nao_saiu' });
    expect(o.soltar).toHaveBeenCalledTimes(1);
    expect(o.confirmar).not.toHaveBeenCalled();
    expect(o.registrarAudio).not.toHaveBeenCalled();
    expect(o.marcar).not.toHaveBeenCalled();
    expect(o.enviarFala).not.toHaveBeenCalled();
  });
});

describe('áudio de abertura: a ficha e a rodada', () => {
  it('a ficha avisa a IA na rodada em que o áudio vai sair e depois que ele saiu', () => {
    const previsto = { cadastro: null, jornada: {}, audioDeAberturaPrevisto: true };
    expect(montarBlocoFicha(previsto, avaliarFicha(previsto))).toContain('logo depois da sua resposta desta rodada o sistema envia um áudio gravado');
    const enviado = { cadastro: null, jornada: { audio_abertura: { enviado_em: '2026-12-11T15:00:00.000Z' } } };
    expect(montarBlocoFicha(enviado, avaliarFicha(enviado))).toContain('Áudio de abertura: já enviado ao lead pelo sistema');
    expect(linhaDoAudioDeAbertura({})).toBe('');
    expect(montarBlocoFicha({ cadastro: null, jornada: {} }, avaliarFicha({ cadastro: null, jornada: {} }))).not.toContain('Áudio de abertura');
  });
  it('o arquivo sobe para o storage só quando ainda não está lá', async () => {
    const chamadas: string[] = [];
    const buscar = vi.fn(async (url: string, init?: RequestInit) => {
      chamadas.push(`${init?.method} ${url}`);
      return { ok: init?.method === 'POST', status: init?.method === 'POST' ? 200 : 404 } as Response;
    });
    const ler = vi.fn(async () => new Uint8Array([1, 2, 3]));
    const deps = { supabaseUrl: 'http://kong:8000', serviceRole: 'x', buscar: buscar as never, ler };
    const url = await urlDoAudio('teste-de-upload.ogg', deps);
    expect(url).toBe('https://api.ppgeducacao.site/storage/v1/object/public/materiais-comerciais/audio-de-abertura/teste-de-upload.ogg');
    expect(chamadas).toEqual([
      'HEAD http://kong:8000/storage/v1/object/public/materiais-comerciais/audio-de-abertura/teste-de-upload.ogg',
      'POST http://kong:8000/storage/v1/object/materiais-comerciais/audio-de-abertura/teste-de-upload.ogg',
    ]);
    await urlDoAudio('teste-de-upload.ogg', deps);
    expect(buscar).toHaveBeenCalledTimes(2);
  });
  it('na rodada, o áudio sai depois da resposta da IA e nunca em pausa, despedida ou reunião marcada', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    const iResposta = fonte.indexOf("(fala) => enviarResposta(ctx, fala, renovar, tel, pausouPorTool ? undefined : () => iaPausada(remotejid)));");
    const iAudio = fonte.indexOf('if (audioDeAbertura.previsto && envio?.aceitos && !pausouPorTool && !encerrouPorTool && !encerramento && !agendouNestaRodada) {');
    expect(iResposta).toBeGreaterThan(0);
    expect(iAudio).toBeGreaterThan(iResposta);
  });
});

describe('áudio de abertura: quando o lead chegou (caso do lead final 9774, 10/12/2026)', () => {
  // cliente_ppg_leads_sdr.created_at nunca é preenchido: a 1ª versão lia essa coluna e todo lead real virava
  // "lead antigo". O que diz quando o lead chegou é o 1º template ou, sem template, a 1ª mensagem da conversa.
  const banco = (dados: Record<string, unknown>) => ({
    from: (tabela: string) => {
      const q: any = { select: () => q, in: () => q, order: () => q, limit: () => q, maybeSingle: () => Promise.resolve({ data: dados[tabela] ?? null, error: null }) };
      return q;
    },
  });
  it('vale o primeiro template; sem template, a primeira mensagem; sem nada, não dá para saber', async () => {
    const { inicioDoLead } = await import('./audioDeAbertura');
    const jid = '5563981009774@s.whatsapp.net';
    expect(await inicioDoLead(banco({ cliente_ppg_leads_sdr: { template_inicial_em: '2026-12-10T18:47:00.000Z' }, cliente_ppg_mensagens_sdr: { timestamp: '2026-12-10T18:47:05.000Z' } }), jid))
      .toBe('2026-12-10T18:47:00.000Z');
    expect(await inicioDoLead(banco({ cliente_ppg_leads_sdr: { template_inicial_em: null }, cliente_ppg_mensagens_sdr: { timestamp: '2026-12-10T19:00:00.000Z' } }), jid))
      .toBe('2026-12-10T19:00:00.000Z');
    // Lead antigo que recebeu template novo hoje: a conversa dele começou antes, e é ela que vale.
    expect(await inicioDoLead(banco({ cliente_ppg_leads_sdr: { template_inicial_em: '2026-12-10T18:47:00.000Z' }, cliente_ppg_mensagens_sdr: { timestamp: '2026-11-01T12:00:00.000Z' } }), jid))
      .toBe('2026-11-01T12:00:00.000Z');
    expect(await inicioDoLead(banco({}), jid)).toBe(null);
  });
  it('o código do áudio não lê created_at do lead (a coluna é sempre vazia)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const codigo = readFileSync(join(__dirname, 'audioDeAbertura.ts'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(codigo).not.toContain('created_at');
  });
});
