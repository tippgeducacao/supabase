// Trava da chave `trava_horario_lida` (11/12/2026): a trava de horário inventado só barra horário OFERECIDO,
// e a resposta barrada duas vezes vira a oferta do código, não silêncio.
import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { (globalThis as any).Deno = { env: { get: () => '' } }; });
import type { Msg } from './historico';
import { fusoPeloDdd } from './fusoDoLead';
import { oferecidosDaResposta, ofertaNoLugarDoSilencio, pedidoHorariosOferecidos, PROMPT_HORARIOS_OFERECIDOS } from './horarioOferecido';
import { conferirFala, type SituacaoDaFala } from './travasDaFala';

const AGORA = Date.parse('2026-12-11T13:40:00-03:00');
const HOJE = '2026-12-11';
const SEGUNDA = '2026-12-14';
const consulta = (data: string, ...horas: string[]): Msg => ({
  role: 'user', content: [{ type: 'tool_result', tool_use_id: `c-${data}`, content: JSON.stringify({ slots_raw: horas.map((horario) => ({ data, horario, vendedor_id: 'v1', vendedor_nome: 'Monitor' })) }) }],
} as Msg);
const situacao = (texto: string, messages: Msg[], extra: Partial<SituacaoDaFala> = {}): SituacaoDaFala => ({
  texto, messages, comFicha: true, v2: false, leadAgendado: false, marcadaNaAgenda: false, agendouNestaRodada: false, horarioDaAula: null, ...extra,
});

// O caso do teste de 11/12: o lead disse "só consigo depois das 18h" e a IA respondeu com o limite de hoje.
const FALA = 'Hj o atendimento vai só até 17h30, então consegui na segunda-feira. Pra conversa com o monitor, tenho às 18h ou às 20h. Qual fica melhor pra vc?';
const HISTORICO = [consulta(HOJE, '14:30', '17:00'), consulta(SEGUNDA, '18:00', '18:30', '20:00')];

describe('a trava de horário com o leitor', () => {
  it('sem o leitor (chave desligada): barra o horário citado, como antes', async () => {
    const v = await conferirFala(situacao(FALA, HISTORICO), new Set());
    expect(v.acao).toBe('reinstruir');
  });

  it('o leitor diz que o horário suspeito é só citação: a fala passa', async () => {
    const lerOferecidos = vi.fn(async () => [] as string[]);
    const v = await conferirFala(situacao(FALA, HISTORICO, { lerOferecidos }), new Set(), ['horario']);
    expect(v.acao).toBe('passa');
    expect(lerOferecidos).toHaveBeenCalledWith(FALA, ['17:30']);
  });

  it('o leitor diz que é oferta: barra só o que foi oferecido', async () => {
    const fala = 'às 17h não tenho mais vaga, mas consigo às 15h. pode ser?';
    const v = await conferirFala(situacao(fala, [consulta(HOJE, '16:00')], { lerOferecidos: async () => ['15:00'] }), new Set(), ['horario']);
    expect(v.acao).toBe('reinstruir');
    if (v.acao !== 'passa') expect(v.evento.dados.horarios).toEqual(['15:00']);
  });

  it('o leitor falhou: vale a conferência de sempre', async () => {
    const v = await conferirFala(situacao(FALA, HISTORICO, { lerOferecidos: async () => null }), new Set(), ['horario']);
    expect(v.acao).toBe('reinstruir');
  });

  it('sem horário suspeito o leitor nem é chamado', async () => {
    const lerOferecidos = vi.fn(async () => [] as string[]);
    const v = await conferirFala(situacao('tenho às 18h ou às 20h. qual fica melhor pra vc?', HISTORICO, { lerOferecidos }), new Set(), ['horario']);
    expect(v.acao).toBe('passa');
    expect(lerOferecidos).not.toHaveBeenCalled();
  });
});

describe('o leitor', () => {
  it('o pedido leva a fala e os horários suspeitos', () => {
    const pedido = pedidoHorariosOferecidos(FALA, ['17:30']) as any;
    expect(pedido.messages[0].content).toContain(FALA);
    expect(pedido.messages[0].content).toContain('17:30');
    expect(pedido.tool_choice).toEqual({ type: 'tool', name: 'horarios_oferecidos_output' });
  });

  it('o prompt descreve os casos que a trava barrava sem ser oferta', () => {
    for (const trecho of ['não tenho mais vaga', 'atendemos até 17h30', 'outro fuso', '1h a menos', 'Em dúvida entre oferta e citação, é oferta']) {
      expect(PROMPT_HORARIOS_OFERECIDOS).toContain(trecho);
    }
  });

  it('a resposta só vale para horário que estava na lista', () => {
    const resp = (oferecidos: unknown) => ({ content: [{ type: 'tool_use', input: { oferecidos } }] });
    expect(oferecidosDaResposta(resp(['15:00', '9h', '22:00']), ['15:00', '09:00'])).toEqual(['15:00', '09:00']);
    expect(oferecidosDaResposta(resp([]), ['15:00'])).toEqual([]);
    expect(() => oferecidosDaResposta(resp('15:00'), ['15:00'])).toThrow();
    expect(() => oferecidosDaResposta({ content: [] }, ['15:00'])).toThrow();
  });
});

describe('a oferta do código no lugar do silêncio', () => {
  it('usa só a última consulta: o que o lead acabou de pedir', () => {
    expect(ofertaNoLugarDoSilencio(HISTORICO, AGORA)).toBe('tenho segunda-feira, dia 14/12, às 18h ou 20h. qual fica melhor pra vc?');
  });

  it('com o fuso do lead, a frase leva a condição', () => {
    expect(ofertaNoLugarDoSilencio([consulta(HOJE, '14:30', '17:00')], AGORA, fusoPeloDdd('5565999990000')))
      .toBe('tenho hoje às 14h30 ou 17h, horário de Brasília. pelo seu DDD, aí seria 13h30 ou 16h se vc estiver no MT. qual fica melhor pra vc?');
  });

  it('sem horário que ainda valha, não há oferta', () => {
    expect(ofertaNoLugarDoSilencio([], AGORA)).toBe('');
    expect(ofertaNoLugarDoSilencio([consulta(HOJE, '09:00')], AGORA)).toBe('');
  });
});
