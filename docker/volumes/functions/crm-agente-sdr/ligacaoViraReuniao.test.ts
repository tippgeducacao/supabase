import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { agendaDaEquipe, comLigacaoViraReuniao, janelaDeAgora, LINHA_LIGACAO_ANTES, LINHA_LIGACAO_DEPOIS, querAgora, textoDeAgora } from './ligacaoViraReuniao';
import { descricoesPorEtapa } from './promptPorEtapa';
import { V2_SAIDAS } from './prompts-luna-v2';
import { DESCRICOES_V2 } from './tools-luna-v2';

let T: typeof import('./tools');
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => '' } });
  T = await import('./tools');
});

const ferramentas = () => [
  { name: 'pausa_ia', description: DESCRICOES_V2.pausa_ia.descricao, parameters: { properties: {} } },
  { name: 'consulta_disponibilidade', description: DESCRICOES_V2.consulta_disponibilidade.descricao,
    parameters: { properties: { periodo_desejado: { type: 'string', enum: ['manha', 'tarde', 'noite', 'qualquer'], description: 'períodos' } } } },
];

describe('"me liga" leva para a reunião no Meet, em vez de pausar', () => {
  it('o texto que a regra troca existe na fonte (senão a troca não faz nada, em silêncio)', () => {
    expect(V2_SAIDAS).toContain(LINHA_LIGACAO_ANTES);
    expect(DESCRICOES_V2.pausa_ia.descricao).toContain('pausa para atendimento humano, ligação, matrícula paga');
  });

  it('com a chave: a pausa deixa de valer para todo pedido de ligação e a agenda aceita "agora"', () => {
    const [pausa, agenda] = descricoesPorEtapa(ferramentas(), { ligacaoViraReuniao: true });
    expect(pausa.description).toContain(LINHA_LIGACAO_DEPOIS);
    expect(pausa.description).not.toContain(LINHA_LIGACAO_ANTES);
    expect(pausa.description).not.toContain('atendimento humano, ligação');
    expect(agenda.parameters.properties.periodo_desejado!.enum).toContain('agora');
    expect(LINHA_LIGACAO_DEPOIS).toContain('online, por chamada de vídeo no Google Meet');
  });

  it('sem a chave, nada muda, e a troca não altera a ferramenta original', () => {
    const originais = ferramentas();
    const sem = descricoesPorEtapa(originais);
    expect(sem[0].description).toContain(LINHA_LIGACAO_ANTES);
    expect(sem[1].parameters.properties.periodo_desejado!.enum).not.toContain('agora');
    comLigacaoViraReuniao(originais);
    expect(originais).toEqual(ferramentas());
  });
});

describe('"liga agora": o primeiro horário livre da equipe', () => {
  afterEach(() => { vi.useRealTimers(); });
  const slot = (inicio: string, v: string) => ({ inicio, vendedor_id: v, vendedor_nome: v });
  const consultar = async (responder: (q: URLSearchParams) => unknown[], periodo = 'agora') => {
    vi.useFakeTimers({ now: new Date('2026-12-28T13:51:00Z'), toFake: ['Date'] }); // 10h51 em Brasília
    const pedidos: URLSearchParams[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const q = new URL(String(url), 'http://x').searchParams;
      pedidos.push(q);
      return new Response(JSON.stringify({ data: { slots: responder(q), curso: { nome: 'Sanidade Avícola' } } }), { status: 200 });
    }));
    const vazio = { select: () => vazio, eq: () => vazio, in: () => vazio, order: () => vazio, limit: () => vazio, maybeSingle: async () => ({ data: null, error: null }) } as any;
    const banco = { from: () => vazio, rpc: async () => ({ data: null, error: null }) } as any;
    const dados = await T.dadosDisponibilidade(banco, { curso_escolhido: 'Sanidade Avícola', data_desejada: '2026-12-28', periodo_desejado: periodo },
      { telefone: '5511999990001', remotejid: '5511999990001@s.whatsapp.net', canal: 'whatsapp' } as any);
    return { dados, pedidos };
  };

  it('procura só na próxima hora, com o telefone: sem vaga do dono nela, a agenda passa para os colegas', async () => {
    const { dados, pedidos } = await consultar((q) => (q.get('ate') ? [slot('2026-12-28T14:00:00Z', 'colega')] : [slot('2026-12-28T21:00:00Z', 'dono')]));
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].get('telefone')).toBe('5511999990001');
    expect(Date.parse(pedidos[0].get('ate')!) - Date.parse(pedidos[0].get('de')!)).toBe(60 * 60_000);
    expect(dados.horarios.map((x) => x.horario)).toEqual(['11:00']);
    expect(dados.vaga_agora).toBe(true);
    const texto = T.textoDisponibilidade(dados, true);
    expect(texto).toContain(textoDeAgora(true));
    expect(texto).not.toContain('2 destes horários');
  });

  it('sem vaga na próxima hora, cai no dia de hoje e diz isso', async () => {
    const { dados, pedidos } = await consultar((q) => (q.get('ate') ? [] : [slot('2026-12-28T17:00:00Z', 'dono')]));
    expect(pedidos.at(-1)!.get('data')).toBe('2026-12-28');
    expect(pedidos.at(-1)!.get('periodo')).toBeNull();
    expect(dados.vaga_agora).toBe(false);
    expect(T.textoDisponibilidade(dados, true)).toContain(textoDeAgora(false));
  });

  it('sem vaga na próxima hora, o horário mais cedo da equipe no dia vem antes do primeiro do dono', async () => {
    const { dados, pedidos } = await consultar((q) => (q.get('ate') ? []
      : q.get('telefone') ? [slot('2026-12-28T20:30:00Z', 'dono'), slot('2026-12-28T21:00:00Z', 'dono')]
      : [slot('2026-12-28T18:00:00Z', 'colega'), slot('2026-12-28T20:30:00Z', 'colega')]));
    expect(pedidos).toHaveLength(3);
    expect(dados.horarios.map((x) => [x.horario, x.vendedor_id])).toEqual([['15:00', 'colega'], ['17:30', 'dono'], ['18:00', 'dono']]);
  });

  it('no mesmo horário o lead fica com o dono; se uma das consultas falha, vale a outra', () => {
    const c = (v: string, ...horas: string[]) => ({ slots: horas.map((h) => slot(`2026-12-28T${h}:00Z`, v)), erro: null as string | null });
    expect(agendaDaEquipe(c('dono', '18:00'), c('colega', '18:00')).slots).toEqual([slot('2026-12-28T18:00:00Z', 'dono')]);
    expect(agendaDaEquipe(c('dono', '20:00'), { slots: [], erro: 'HTTP 500' }).slots[0]).toMatchObject({ vendedor_id: 'dono' });
    expect(agendaDaEquipe({ slots: [], erro: 'HTTP 500' }, c('colega', '18:00')).slots[0]).toMatchObject({ vendedor_id: 'colega' });
  });

  it('quem não pede "agora" continua só com a agenda do dono', async () => {
    const { dados, pedidos } = await consultar((q) => [slot('2026-12-28T20:30:00Z', q.get('telefone') ? 'dono' : 'colega')], 'tarde');
    expect(pedidos.every((q) => q.get('telefone') === '5511999990001')).toBe(true);
    expect(dados.horarios.map((x) => x.vendedor_id)).toEqual(['dono']);
  });

  it('hora dita pelo lead vale mais que "agora"; a janela é de uma hora', () => {
    expect(querAgora({ periodo_desejado: 'agora' })).toBe(true);
    expect(querAgora({ periodo_desejado: 'agora', horario_inicio_desejado: '19:30' })).toBe(false);
    expect(querAgora({ periodo_desejado: 'tarde' })).toBe(false);
    expect(janelaDeAgora(new Date('2026-12-28T13:51:00Z'))).toEqual({ de: '2026-12-28T13:51:00.000Z', ate: '2026-12-28T14:51:00.000Z' });
  });
});
