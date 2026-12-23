import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { silencioAte } from '../_shared/silencioNoturno';
import { faladoEmOutroDia, notaDoDiaDaFala, silencioDaIa } from './mensagemDaNoite';

let slotEscolhidoNaFala: typeof import('./horarioEscolhido').slotEscolhidoNaFala;
let parDaConsulta: typeof import('./followupToques').parDaConsulta;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => '' } });
  ({ slotEscolhidoNaFala } = await import('./horarioEscolhido'));
  ({ parDaConsulta } = await import('./followupToques'));
});

// Silêncio da noite (pedido do Gustavo, 23/12/2026): das 22:00 às 06:30 a IA não responde; o que chegou espera a manhã.
const ler = (c: string) => readFileSync(new URL(c, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const seg = (iso: string) => String(Date.parse(iso) / 1000);
const TERCA_23H10 = '2026-12-22T23:10:00-03:00';
const QUARTA_6H31 = new Date('2026-12-23T06:31:00-03:00');
const banco = (data: unknown, error: { message: string } | null = null) => ({ rpc: vi.fn(async () => ({ data, error })) });
const tel = () => ({ registrar: vi.fn() }) as any;

describe('a IA pergunta ao banco se está em silêncio', () => {
  it('em silêncio: não começa a rodada e registra a hora em que responde', async () => {
    const b = banco('2026-12-23T09:30:00+00:00');
    const t = tel();
    expect(await silencioDaIa(b, '5546999990001@s.whatsapp.net', t)).toBe(true);
    expect(b.rpc).toHaveBeenCalledWith('crm_sdr_silencio_ate', { p_telefone: '5546999990001@s.whatsapp.net' });
    expect(t.registrar).toHaveBeenCalledWith('silencio_noturno', { responde_em: '2026-12-23T09:30:00.000Z' });
  });
  it('fora do silêncio (nulo): segue sem registrar nada', async () => {
    const t = tel();
    expect(await silencioDaIa(banco(null), '5546999990001', t)).toBe(false);
    expect(t.registrar).not.toHaveBeenCalled();
  });
  it('leitura falhou: o lead é respondido, e o erro fica na trilha', async () => {
    const t = tel();
    expect(await silencioDaIa(banco(null, { message: 'fora do ar' }), '5546999990001', t)).toBe(false);
    expect(t.registrar.mock.calls[0][0]).toBe('erro');
    await expect(silencioAte(banco(null, { message: 'fora do ar' }), null)).rejects.toThrow('fora do ar');
  });
});

describe('"hoje" e "amanhã" contam do dia em que o lead escreveu', () => {
  const daNoite = [{ timestamp: seg(TERCA_23H10) }];
  it('escreveu na terça às 23h10, respondido na quarta: "amanhã" é a quarta', () => {
    const nota = notaDoDiaDaFala(daNoite, QUARTA_6H31);
    expect(nota).toContain('terça-feira, 22/12/2026, às 23:10');
    expect(nota).toContain('"amanhã" é quarta-feira, 23/12/2026, que é o dia de AGORA');
  });
  it('mensagem do mesmo dia (inclusive da madrugada) ou sem hora não ganha nota', () => {
    expect(notaDoDiaDaFala([{ timestamp: seg('2026-12-23T00:40:00-03:00') }], QUARTA_6H31)).toBe('');
    expect(notaDoDiaDaFala([{ timestamp: undefined }, null], QUARTA_6H31)).toBe('');
    expect(faladoEmOutroDia([{ timestamp: seg('2026-12-23T00:40:00-03:00') }], QUARTA_6H31.getTime())).toBeNull();
  });
  it('a mesma hora oferecida em dois dias: "amanhã às 10h" da noite escolhe a quarta, não a quinta', () => {
    const slot = (data: string) => ({ data, horario: '10:00', vendedor_id: 'v1', vendedor_nome: 'Monitor' });
    const historico = [
      { role: 'user', content: 'quero saber mais' },
      ...parDaConsulta('Clínica de Bovinos', { slots_raw: [slot('2026-12-23'), slot('2026-12-24')] }, 'toolu_1'),
      { role: 'assistant', content: 'pra conversa com o monitor tenho esses horários. qual fica melhor pra vc?' },
    ];
    const agora = QUARTA_6H31.getTime();
    expect(slotEscolhidoNaFala(historico, 'pode ser amanhã às 10h', agora, null, Date.parse(TERCA_23H10)).slot?.data).toBe('2026-12-23');
    expect(slotEscolhidoNaFala(historico, 'pode ser amanhã às 10h', agora).slot?.data).toBe('2026-12-24');
  });
});

describe('onde o silêncio entra', () => {
  const index = ler('./index.ts');
  it('é conferido antes de tirar a mensagem da fila: sair sem drenar é o que a guarda até de manhã', () => {
    const laco = index.slice(index.indexOf('while (true) {\n        // Silêncio da noite'));
    expect(laco.length).toBeGreaterThan(100);
    expect(laco.indexOf('if (await silencioDaIa(supabase, remotejid, telPrep)) break;')).toBeLessThan(laco.indexOf('bufferDrenar(remotejid)'));
    expect(index.indexOf('await bufferInserir(remotejid, {')).toBeLessThan(index.indexOf('if (await silencioDaIa('));
  });
  it('o dia da fala chega à IA, ao horário escolhido e ao "hoje não consigo"', () => {
    expect(index).toContain('+ notaDoDiaDaFala(itens, agoraDaRodada)');
    expect(index).toContain('faladoEm: faladoEmOutroDia(preparo.itens ?? [], Date.now())');
    expect(index).toContain('leadDescartouHoje(preparo.itens ?? []) && faladoEmOutroDia(preparo.itens ?? [], Date.now()) === null');
  });
  it('um dono só do horário: o follow-up pergunta ao mesmo lugar e nenhum arquivo repete as horas', () => {
    const followup = ler('./followup.ts');
    expect(followup).toContain('silencioAte(supabase, null)');
    expect(followup).not.toMatch(/22 \* 60|6 \* 60 \+ 30/);
  });
});

describe('o que o banco faz com a fila da noite', () => {
  const sql = ler('../../migrations/20261223150000_sdr_silencio_noturno.sql');
  it('nasce desligado, com telefones de teste, e o horário é 22:00 às 06:30', () => {
    expect(sql).toContain('silencio_noturno boolean not null default false');
    expect(sql).toContain("silencio_noturno_telefones text[] not null default '{}'");
    expect(sql).toContain("silencio_noturno_inicio time not null default '22:00'");
    expect(sql).toContain("silencio_noturno_fim time not null default '06:30'");
  });
  it('a faxina de 1 hora não apaga a mensagem da noite, e os prazos contam do fim do silêncio', () => {
    expect(sql).toContain("crm_sdr_silencio_libera_em(b.remotejid, b.criado_em) < now() - interval '1 hour'");
    expect(sql).toContain("crm_sdr_silencio_libera_em(b.remotejid, b.criado_em) between now() - interval '30 minutes' and now()");
    expect(sql).toContain("crm_sdr_silencio_libera_em(u.telefone, u.created_at) > now() - interval '2 hours'");
  });
  it('quem já está na fila não é apresentado de novo por nenhuma das três retomadas', () => {
    expect(sql.match(/not exists \(select 1 from public\.crm_agente_sdr_buffer bf/gi) ?? []).toHaveLength(3);
  });
  it('troca sobre a definição viva, parando se o trecho não aparecer uma vez, e sem porta aberta', () => {
    expect(sql).toContain('if v_qtd <> 1 then');
    for (const f of ['crm_sdr_silencio_libera_em(text, timestamptz)', 'crm_sdr_silencio_ate(text)', 'crm_agente_sdr_reconciliar(integer)',
      'crm_agente_sdr_retomar_vez(integer)', 'crm_agente_sdr_retomar_pausa(integer, integer)']) {
      expect(sql).toContain(`revoke execute on function public.${f} from public, anon, authenticated;`);
    }
  });
});
