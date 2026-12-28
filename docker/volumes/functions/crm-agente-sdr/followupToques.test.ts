import { beforeEach, describe, expect, it, vi } from 'vitest';

// Trava dos três tipos de toque do follow-up (04/12/2026, chave `followup_toques`).
vi.mock('./agente.ts', () => ({ chamarAnthropic: vi.fn(), MODELO_AGENTE: 'modelo-teste' }));
vi.mock('./saida.ts', () => ({ enviarResposta: vi.fn() }));
vi.mock('./eventos.ts', () => ({ criarTelemetria: () => ({ rodadaId: 'rodada', registrar: vi.fn() }), resumir: (s: string) => s }));
vi.mock('./tools.ts', () => ({
  dadosDisponibilidade: vi.fn(),
  saidaDisponibilidade: (d: any, id: string) => ({
    resultado: 'Horários livres para a conversa com o monitor',
    slots_raw: d.horarios.map((h: any) => ({ data: h.data, dia_semana: h.dia_semana, horario: h.horario, vendedor_id: h.vendedor_id, vendedor_nome: h.vendedor_nome })),
    id,
  }),
}));

import { chamarAnthropic } from './agente';
import { dadosDisponibilidade } from './tools';
import { gerarFollowup } from './followup';
import { escolheuHorarioOfertado } from './agendaEscolhida';
import { MARCADOR_FOLLOWUP, type Msg } from './historico';
import { horarioDeSlot } from './horarioNoEnvio';
import { opcoesDeAgenda } from './travasDeterministicas';
import {
  cabePerguntaDaPos, candidatosDoToque, escolherHorarios, ESCOPO_TOQUE, falaDoHorario, horarioJaOfertadoNoCiclo, ID_TOQUE_HORARIO, ID_TOQUE_TEM_POS,
  FOLLOWUP_TOQUE_SYSTEM, lerPortao, listaDeHorarios, MOTIVOS_DO_PORTAO, toquesDeHorarioNoCiclo, parDaConsulta, passoDoMapaNoCiclo, PERGUNTA_TEM_POS, perguntasJaFeitas,
  prepararToqueDeHorario, ultimoTipoDoCiclo,
  cabeNaRestricao, prepararToqueNaAgenda, restricaoDoLead, type PedidoDeAgenda,
} from './followupToques';

// Sexta, 04/12/2026, 14h em Brasília.
const AGORA = Date.parse('2026-12-04T14:00:00-03:00');
const HOJE = '2026-12-04';
const slot = (data: string, horario: string) => horarioDeSlot({ data, horario, vendedor_id: 'v1', vendedor_nome: 'Monitor' });

describe('a ordem dos toques', () => {
  it('abre com o horário, depois a pergunta genérica, depois a da área', () => {
    expect(candidatosDoToque(1, null)[0]).toBe('horario');
    expect(candidatosDoToque(2, 'horario')[0]).toBe('generica');
    expect(candidatosDoToque(3, 'generica')[0]).toBe('mapa');
    expect(candidatosDoToque(4, 'mapa')[0]).toBe('horario');
  });

  it('nunca repete o tipo do toque anterior, em nenhuma tentativa', () => {
    for (let tentativa = 1; tentativa <= 7; tentativa++) {
      for (const ultimo of ['horario', 'generica', 'mapa'] as const) {
        expect(candidatosDoToque(tentativa, ultimo)).not.toContain(ultimo);
      }
    }
  });

  it('lê o tipo do último toque só do ciclo atual (depois da última mensagem do lead)', () => {
    const desde = '2026-12-04T15:00:00.000Z';
    const jornada = { followup_carreira: [
      { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_HORARIO, enviado_em: '2026-12-04T14:00:00.000Z' },   // ciclo anterior
      { escopo: 'mapa:bovinos', pergunta_id: 'contratado:carreira:1', enviado_em: '2026-12-04T16:00:00.000Z' },
    ] };
    expect(ultimoTipoDoCiclo(jornada, desde)).toBe('mapa');
    expect(horarioJaOfertadoNoCiclo(jornada, desde)).toBe(false);
    expect(ultimoTipoDoCiclo({ followup_carreira: [jornada.followup_carreira[0]] }, desde)).toBeNull();
    expect(ultimoTipoDoCiclo({}, desde)).toBeNull();
  });

  it('no mapa alterna carreira e ganho, e só o primeiro leva a lembrança', () => {
    const desde = '2026-12-04T15:00:00.000Z';
    const mapa = (n: number) => ({ followup_carreira: Array.from({ length: n }, (_, i) => (
      { escopo: 'mapa:bovinos', pergunta_id: `p${i}`, enviado_em: `2026-12-04T1${6 + i}:00:00.000Z` })) });
    expect(passoDoMapaNoCiclo(mapa(0), desde, 'bovinos')).toEqual({ passo: 2, primeiro: true });
    expect(passoDoMapaNoCiclo(mapa(1), desde, 'bovinos')).toEqual({ passo: 3, primeiro: false });
    expect(passoDoMapaNoCiclo(mapa(2), desde, 'bovinos')).toEqual({ passo: 2, primeiro: false });
  });
});

describe('a pergunta genérica', () => {
  const perguntou = (texto: string): Msg[] => [{ role: 'user', content: 'oi' }, { role: 'assistant', content: texto }];

  it('cabe quando a ficha não sabe e ninguém perguntou', () => {
    expect(cabePerguntaDaPos({ jornada: { coleta: {} } }, perguntou('me conta, vc já se formou?'))).toBe(true);
  });

  it('não cabe quando a ficha já sabe ou a pergunta já foi feita, em qualquer das formas', () => {
    expect(cabePerguntaDaPos({ jornada: { coleta: { possui_pos: 'nao' } } }, [])).toBe(false);
    expect(cabePerguntaDaPos({ jornada: { cronograma: { pos_perguntada_em: '2026-12-01T10:00:00Z' } } }, [])).toBe(false);
    expect(cabePerguntaDaPos({}, perguntou('chegou o arquivo pra vc? e me diz, vc já possui alguma pós-graduação?'))).toBe(false);
    expect(cabePerguntaDaPos({}, perguntou('você já fez alguma pós ou está pensando na primeira?'))).toBe(false);
    expect(cabePerguntaDaPos({}, perguntou(`Ana, ${PERGUNTA_TEM_POS}`))).toBe(false);
  });
});

describe('o toque de horário', () => {
  it('oferece o mais próximo e um segundo de outro dia', () => {
    const escolhidos = escolherHorarios([slot(HOJE, '16:00'), slot(HOJE, '16:30'), slot('2026-12-05', '09:30')], AGORA);
    expect(escolhidos.map((h) => `${h.data} ${h.horario}`)).toEqual([`${HOJE} 16:00`, '2026-12-05 09:30']);
  });

  it('no mesmo dia prefere duas horas de distância; horário em cima da hora fica de fora', () => {
    const escolhidos = escolherHorarios([slot(HOJE, '14:30'), slot(HOJE, '15:30'), slot(HOJE, '16:00'), slot(HOJE, '18:00')], AGORA);
    expect(escolhidos.map((h) => h.horario)).toEqual(['15:30', '18:00']);
    expect(escolherHorarios([slot(HOJE, '14:40')], AGORA)).toEqual([]);
  });

  it('fala os horários como gente fala', () => {
    expect(listaDeHorarios([slot(HOJE, '16:00'), slot('2026-12-05', '09:30')], HOJE)).toBe('hoje às 16h ou amanhã às 9h30');
    expect(listaDeHorarios([slot(HOJE, '16:00'), slot(HOJE, '18:30')], HOJE)).toBe('hoje às 16h ou 18h30');
    expect(listaDeHorarios([slot('2026-12-07', '09:00')], HOJE)).toBe('segunda-feira, dia 07/12, às 9h');
  });

  it('retoma o convite com horário quando a conversa já teve o convite', () => {
    const fala = falaDoHorario({ horarios: [slot(HOJE, '16:00'), slot('2026-12-05', '09:30')], hojeIso: HOJE, nome: 'Ana',
      pos: 'a pós em sanidade avícola', conviteFeito: true });
    expect(fala).toBe('Ana, pra sua conversa com o monitor tenho hoje às 16h ou amanhã às 9h30. qual fica melhor pra vc?');
  });

  it('faz o convite já com horário quando ainda não houve convite, sem pedir formação', () => {
    const fala = falaDoHorario({ horarios: [slot(HOJE, '16:00'), slot('2026-12-05', '09:30')], hojeIso: HOJE, nome: 'Ana',
      pos: 'a pós em sanidade avícola', conviteFeito: false });
    expect(fala).toBe('Ana, consigo te apresentar a pós em sanidade avícola numa conversa rápida no meet com o monitor. '
      + 'tenho hoje às 16h ou amanhã às 9h30, qual fica melhor pra vc?');
  });

  it('nunca pergunta período: toda mensagem de horário leva hora', () => {
    for (const [conviteFeito, reoferta] of [[true, false], [false, false], [true, true]]) {
      for (const horarios of [[slot(HOJE, '16:00')], [slot(HOJE, '16:00'), slot('2026-12-05', '09:30')]]) {
        const fala = falaDoHorario({ horarios, hojeIso: HOJE, nome: '', pos: '', conviteFeito, reoferta });
        expect(fala).toMatch(/\d{1,2}h/);
        // "amanhã" contém "manhã": só conta a palavra inteira.
        expect(fala).not.toMatch(/per[ií]odo|(?<![a-zà-ú])manh[ãa]|tarde|noite/i);
      }
    }
    expect(falaDoHorario({ horarios: [], hojeIso: HOJE, nome: 'Ana', pos: '', conviteFeito: true })).toBe('');
  });

  it('usa os horários já oferecidos que ainda valem, sem consultar a agenda de novo', async () => {
    const consultar = vi.fn();
    const historico = parDaConsulta('Sanidade Avícola', { slots_raw: [slot(HOJE, '17:00'), slot('2026-12-07', '10:00')] }, 'toolu_1');
    const toque = await prepararToqueDeHorario({ historico, agora: AGORA, temPos: true, nome: 'Ana', pos: 'a pós', conviteFeito: true, consultar });
    expect(consultar).not.toHaveBeenCalled();
    expect(toque?.daAgenda).toBe(false);
    expect(toque?.fala).toContain('hoje às 17h ou segunda-feira, dia 07/12, às 10h');
  });

  // 04/12/2026: a grade mudou e o toque reofereceu "segunda às 7h30", tirado da conversa. Horário já oferecido
  // que saiu da grade não vale mais: fica o que está na grade ou, sem nenhum, a agenda é consultada de novo.
  it('horário já oferecido que saiu da grade não é reoferecido', async () => {
    const consultar = vi.fn(async () => null);
    const comUmBom = parDaConsulta('Sanidade Avícola', { slots_raw: [slot('2026-12-07', '07:30'), slot('2026-12-07', '10:00')] }, 'toolu_1');
    const toque = await prepararToqueDeHorario({ historico: comUmBom, agora: AGORA, temPos: true, nome: 'Ana', pos: 'a pós', conviteFeito: true, consultar });
    expect(toque?.fala).toContain('às 10h');
    expect(toque?.fala).not.toContain('7h30');
    expect(consultar).not.toHaveBeenCalled();

    const soForaDaGrade = parDaConsulta('Sanidade Avícola', { slots_raw: [slot('2026-12-07', '07:30'), slot('2026-12-07', '13:00'), slot('2026-12-05', '10:00')] }, 'toolu_1');
    expect(await prepararToqueDeHorario({ historico: soForaDaGrade, agora: AGORA, temPos: true, nome: 'Ana', pos: 'a pós', conviteFeito: true, consultar })).toBeNull();
    expect(consultar).toHaveBeenCalledTimes(1);
  });

  it('a mesma oferta não sai igual: a segunda vez muda a fala e a terceira não sai', async () => {
    const consultar = vi.fn();
    const historico = parDaConsulta('Sanidade Avícola', { slots_raw: [slot('2026-12-07', '10:00'), slot('2026-12-07', '14:30')] }, 'toolu_1');
    const base = { historico, agora: AGORA, temPos: true, nome: 'Ana', pos: 'a pós', conviteFeito: true, consultar };
    const primeira = await prepararToqueDeHorario({ ...base, ofertasNoCiclo: 0 });
    const segunda = await prepararToqueDeHorario({ ...base, ofertasNoCiclo: 1 });
    expect(primeira?.fala).toBe('Ana, pra sua conversa com o monitor tenho segunda-feira, dia 07/12, às 10h ou 14h30. qual fica melhor pra vc?');
    expect(segunda?.fala).toBe('Ana, ainda tenho segunda-feira, dia 07/12, às 10h ou 14h30 pra sua conversa com o monitor. consegue em algum desses?');
    expect(await prepararToqueDeHorario({ ...base, ofertasNoCiclo: 2 })).toBeNull();
    expect(consultar).not.toHaveBeenCalled();
    // Horário novo da agenda (os antigos passaram) é oferta nova: sai com a fala normal, mesmo depois de dois toques.
    const novo = await prepararToqueDeHorario({ ...base, historico: [], ofertasNoCiclo: 2, consultar: async () => ({ situacao: 'ok', horarios: [slot(HOJE, '16:00')] }) });
    expect(novo?.fala).toBe('Ana, pra sua conversa com o monitor tenho hoje às 16h. esse horário fica bom pra vc?');
    expect(falaDoHorario({ horarios: [slot(HOJE, '16:00')], hojeIso: HOJE, nome: 'Ana', pos: '', conviteFeito: true, reoferta: true }))
      .toBe('Ana, ainda tenho hoje às 16h pra sua conversa com o monitor. consegue nesse horário?');
  });

  it('conta os toques de horário do ciclo', () => {
    const desde = '2026-12-04T15:00:00.000Z';
    const jornada = { followup_carreira: [
      { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_HORARIO, enviado_em: '2026-12-04T14:00:00.000Z' },   // ciclo anterior
      { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_HORARIO, enviado_em: '2026-12-04T15:20:00.000Z' },
      { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_TEM_POS, enviado_em: '2026-12-04T16:00:00.000Z' },
      { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_HORARIO, enviado_em: '2026-12-04T17:00:00.000Z' },
    ] };
    expect(toquesDeHorarioNoCiclo(jornada, desde)).toBe(2);
    expect(toquesDeHorarioNoCiclo({}, desde)).toBe(0);
  });

  it('o portão só segura pelos motivos da lista: silêncio do lead não é motivo', () => {
    for (const motivo of MOTIVOS_DO_PORTAO) {
      expect(FOLLOWUP_TOQUE_SYSTEM).toContain(`- ${motivo}:`);
      expect(lerPortao(JSON.stringify({ enviar: false, motivo }))).toEqual({ enviar: false, motivo });
    }
    expect(FOLLOWUP_TOQUE_SYSTEM).toContain('Silêncio não é motivo');
    // O caso do ensaio de 04/12: o modelo segurou um lead que só tinha parado de responder, com um motivo dele.
    expect(lerPortao('{"enviar": false, "motivo": "horario_de_hoje_ja_ofertado"}')).toEqual({ enviar: false, motivo: 'fora_da_lista:horario_de_hoje_ja_ofertado' });
    expect(lerPortao('{"enviar": false}')).toEqual({ enviar: false, motivo: 'fora_da_lista:sem_motivo' });
  });

  it('sem horário oferecido, consulta a agenda; agenda sem horário, fora do ar ou lead sem pós não vira toque', async () => {
    const agenda = { situacao: 'ok', horarios: [slot(HOJE, '16:00')] };
    const base = { historico: [] as Msg[], agora: AGORA, temPos: true, nome: 'Ana', pos: 'a pós', conviteFeito: true };
    const toque = await prepararToqueDeHorario({ ...base, consultar: async () => agenda });
    expect(toque).toMatchObject({ daAgenda: true, fala: 'Ana, pra sua conversa com o monitor tenho hoje às 16h. esse horário fica bom pra vc?' });
    expect(await prepararToqueDeHorario({ ...base, consultar: async () => ({ situacao: 'sem_horario', horarios: [] }) })).toBeNull();
    expect(await prepararToqueDeHorario({ ...base, consultar: async () => ({ situacao: 'erro_tecnico', horarios: [slot(HOJE, '16:00')] }) })).toBeNull();
    expect(await prepararToqueDeHorario({ ...base, consultar: async () => null })).toBeNull();
    const consultar = vi.fn();
    expect(await prepararToqueDeHorario({ ...base, temPos: false, consultar })).toBeNull();
    expect(consultar).not.toHaveBeenCalled();
  });

  it('o que o toque oferece, o agente principal aceita: o registro é lido pela trava de horário', () => {
    const oferecidos = [slot(HOJE, '16:00'), slot('2026-12-05', '09:30')];
    const historico: Msg[] = [
      { role: 'user', content: 'quero saber mais' },
      { role: 'user', content: MARCADOR_FOLLOWUP },
      ...parDaConsulta('Sanidade Avícola', { resultado: 'Horários livres', slots_raw: oferecidos }, 'toolu_followup_1'),
      { role: 'assistant', content: [{ type: 'text', text: 'Ana, pra sua conversa com o monitor tenho hoje às 16h ou amanhã às 9h30. qual fica melhor pra vc?' }] },
    ];
    expect(opcoesDeAgenda(historico)?.map((o) => `${o.data} ${o.horario} ${o.vendedor_id}`)).toEqual([`${HOJE} 16:00 v1`, '2026-12-05 09:30 v1']);
    expect(escolheuHorarioOfertado(historico, 'pode ser às 16h', AGORA)).toBe(true);
    expect(escolheuHorarioOfertado(historico, 'pode ser às 11h', AGORA)).toBe(false);
  });
});

describe('perguntas do mapa já feitas na conversa', () => {
  it('a pergunta que a IA já fez não volta no toque', () => {
    const mapa = { grupo: 'bovinos', ramos: [], perguntas: [
      { ramo: '*', etapa: 'divide' as const, ordem: 1, texto: 'Hoje você trabalha de forma autônoma, com a sua consultoria, ou é contratado de uma cooperativa ou empresa?' },
      { ramo: 'contratado', etapa: 'carreira' as const, ordem: 1, texto: 'A empresa valoriza quem estuda? Quem busca conhecimento cresce mais rápido aí dentro?' },
    ] };
    const historico: Msg[] = [
      { role: 'user', content: 'Nunca aconteceu' },
      { role: 'assistant', content: 'beleza, bom saber. e hoje vc trabalha de forma autônoma, com a sua consultoria, ou é contratada de uma cooperativa ou empresa?' },
    ];
    expect(perguntasJaFeitas(mapa, historico)).toEqual(['*:divide:1']);
  });
});

describe('o portão', () => {
  it('lê a decisão do modelo; resposta ilegível não envia', () => {
    expect(lerPortao('{"enviar": true, "motivo": "ok"}')).toEqual({ enviar: true, motivo: 'ok' });
    expect(lerPortao('```json\n{"enviar": false, "motivo": "recusou_conversa"}\n```')).toEqual({ enviar: false, motivo: 'recusou_conversa' });
    expect(lerPortao('pode enviar')).toEqual({ enviar: false, motivo: 'resposta_ilegivel' });
    expect(lerPortao('{"enviar": "sim"}')).toEqual({ enviar: false, motivo: 'resposta_ilegivel' });
  });
});

describe('os toques dentro do gerador do follow-up', () => {
  const provedor = { nome: 'openai', formato: 'openai' as const, modelo: 'gpt-5.6-luna', esforco: 'high', base: 'https://api.openai.com', chave: 'simulada' };
  const tel = { rodadaId: 'rodada', registrar: vi.fn() };
  // Banco de mentira: toda consulta devolve vazio (chaves desligadas, pós sem mapa).
  const banco: any = { rpc: vi.fn(async () => ({ data: null, error: null })), from: () => {
    const q: any = new Proxy({}, { get: (_alvo, nome) => nome === 'then'
      ? (ok: any) => Promise.resolve({ data: [], error: null }).then(ok) : () => q });
    return q;
  } };
  const portao = (enviar: boolean, motivo = 'ok') => ({ content: [{ type: 'text', text: JSON.stringify({ enviar, motivo }) }], stop_reason: 'end_turn' });
  const emDuasHoras = () => {
    const quando = new Date(Date.now() + 2 * 3_600_000 - 3 * 3_600_000);
    return horarioDeSlot({ data: quando.toISOString().slice(0, 10), horario: `${String(quando.getUTCHours()).padStart(2, '0')}:00`, vendedor_id: 'v1', vendedor_nome: 'Monitor' });
  };
  // O caso de 04/12: a IA perguntou, o lead não respondeu, e o toque de 15 min repetiu a pergunta.
  const conversa: Msg[] = [
    { role: 'user', content: 'Nunca aconteceu' },
    { role: 'assistant', content: 'beleza, bom saber. e hoje vc trabalha de forma autônoma, com a sua consultoria, ou é contratada de uma cooperativa ou empresa?' },
  ];
  let lead: any;
  beforeEach(() => {
    vi.clearAllMocks();
    lead = { remotejid: '5546988166051@s.whatsapp.net', nome: 'Karina', curso_interesse_original: 'Pós | Clínica Médica e Cirúrgica de Bovinos',
      timestamp_mensagem: new Date(Date.now() - 20 * 60_000).toISOString(), jornada: { coleta: {} } };
    vi.mocked(dadosDisponibilidade).mockResolvedValue({ situacao: 'ok', hoje: { iso: '', display: '' }, data_pedida: '', horarios: [emDuasHoras()], formacao_checada: false } as any);
    vi.mocked(chamarAnthropic).mockResolvedValue(portao(true) as any);
  });
  const gerar = (historico: Msg[] = conversa) => gerarFollowup(banco, lead, 1, tel as any, historico, '', { provedor, contexto: '', toques: true } as any);

  it('o 1º toque é o convite com horário da agenda, e não a pergunta repetida', async () => {
    const gerada = await gerar();
    expect(gerada.final_answer).toBe('toque_horario');
    expect(gerada.message).toMatch(/^Karina, consigo te apresentar a pós em clínica médica e cirúrgica de bovinos numa conversa rápida no meet com o monitor\. tenho .+ às \d{1,2}h/);
    expect(gerada.message).not.toContain('autônoma');
    expect(gerada.message).not.toContain('valor de 2026');
    expect(gerada.perguntaCarreira).toEqual({ escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_HORARIO });
    // O horário oferecido vai registrado como consulta de agenda, para o agente principal aceitar a escolha.
    expect(opcoesDeAgenda(gerada.consultaAgenda ?? [])).toHaveLength(1);
    // O modelo recebe a mensagem pronta e só decide se sai.
    const pedido = JSON.stringify(vi.mocked(chamarAnthropic).mock.calls[0][0]);
    expect(pedido).toContain('MENSAGEM PREPARADA PARA ESTE TOQUE');
    expect(pedido).toContain('Só decide se ela sai');
  });

  // 08/12/2026: "só me confirma a sua formação também." saiu 203 vezes no dia, a 149 leads, 54 repetidas ao mesmo
  // lead, inclusive a quem já tinha dito a formação. O toque não pede formação por conta própria: com a ficha vazia
  // ou cheia, a fala termina no horário.
  it('o toque de horário não pede formação por conta própria, com a ficha vazia ou cheia', async () => {
    expect((await gerar()).message).toMatch(/fica (?:bom|melhor) pra vc\?$/);
    lead.jornada.coleta = { graduacao: 'Medicina Veterinária' };
    expect((await gerar()).message).toMatch(/fica (?:bom|melhor) pra vc\?$/);
    expect(FOLLOWUP_TOQUE_SYSTEM + falaDoHorario({ horarios: [slot(HOJE, '16:00')], hojeIso: HOJE, nome: 'Ana', pos: '', conviteFeito: true }))
      .not.toContain('formação também');
  });

  it('quando o modelo lê uma recusa, nada sai e nenhum outro tipo é tentado', async () => {
    vi.mocked(chamarAnthropic).mockResolvedValue(portao(false, 'recusou_conversa') as any);
    const gerada = await gerar();
    expect(gerada).toMatchObject({ message: '', final_answer: 'toque_horario_retido:recusou_conversa' });
    expect(gerada.consultaAgenda).toBeUndefined();
    expect(vi.mocked(chamarAnthropic)).toHaveBeenCalledTimes(1);
  });

  it('formação reprovada não recebe toque nem consulta a agenda', async () => {
    const reprovada: Msg[] = [...conversa,
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'verifica_compatibilidade', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ compativel: false }) }] },
      { role: 'assistant', content: 'essa pós é para quem já concluiu a graduação.' }];
    const gerada = await gerar(reprovada);
    expect(gerada).toMatchObject({ message: '', final_answer: 'formacao_reprovada' });
    expect(vi.mocked(dadosDisponibilidade)).not.toHaveBeenCalled();
    expect(vi.mocked(chamarAnthropic)).not.toHaveBeenCalled();
  });

  it('sem horário na agenda, o toque vira a pergunta genérica', async () => {
    vi.mocked(dadosDisponibilidade).mockResolvedValue({ situacao: 'sem_horario', hoje: { iso: '', display: '' }, data_pedida: '', horarios: [], formacao_checada: false } as any);
    const gerada = await gerar();
    expect(gerada.message).toBe(`Karina, ${PERGUNTA_TEM_POS}`);
    expect(gerada.perguntaCarreira).toEqual({ escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_TEM_POS });
  });

  it('depois de um toque de horário, o seguinte é a pergunta genérica, sem consultar a agenda', async () => {
    lead.jornada.followup_carreira = [{ escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_HORARIO, enviado_em: new Date().toISOString() }];
    const historico: Msg[] = [...conversa, { role: 'user', content: MARCADOR_FOLLOWUP }, { role: 'assistant', content: 'Karina, consigo te apresentar a pós…' }];
    const gerada = await gerar(historico);
    expect(gerada.message).toBe(`Karina, ${PERGUNTA_TEM_POS}`);
    expect(vi.mocked(dadosDisponibilidade)).not.toHaveBeenCalled();
  });

  it('sem a chave, o follow-up segue como era: nenhuma consulta de agenda', async () => {
    vi.mocked(chamarAnthropic).mockResolvedValue({ content: [{ type: 'text', text: '{"message":"","final_answer":"silencio","pergunta_id":""}' }], stop_reason: 'end_turn' } as any);
    const gerada = await gerarFollowup(banco, lead, 1, tel as any, conversa, '', { provedor, contexto: '' } as any);
    expect(vi.mocked(dadosDisponibilidade)).not.toHaveBeenCalled();
    expect(gerada.consultaAgenda).toBeUndefined();
  });
});

// Trava do caso de 10/12/2026: o lead disse "só consigo às 17h", a IA consultou a agenda a partir das 17h e
// ofereceu 18h ou 18h30; 17 minutos depois o toque mandou "tenho hoje às 14h30 ou 18h" (o 14h30 era de um
// toque anterior, tirado da conversa).
describe('toque de horário pela agenda', () => {
  const consultaDaIa = (input: Record<string, unknown>, slots: ReturnType<typeof slot>[], id = 'toolu_ia') => [
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'consulta_disponibilidade', input }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: JSON.stringify({ slots_raw: slots }) }] },
  ] as any[];
  const base = { agora: AGORA, temPos: true, nome: 'Ana', pos: 'a pós', conviteFeito: true, ofertasNoCiclo: 0 };

  it('lê a restrição da última consulta que a IA fez, e não das consultas do próprio toque', () => {
    expect(restricaoDoLead(consultaDaIa({ data_desejada: HOJE, horario_inicio_desejado: '17:00' }, []))).toEqual({ aPartirDe: '17:00' });
    expect(restricaoDoLead(consultaDaIa({ data_desejada: HOJE, periodo_desejado: 'manhã' }, []))).toEqual({ periodo: 'manha' });
    expect(restricaoDoLead(consultaDaIa({ data_desejada: HOJE, periodo_desejado: 'qualquer' }, []))).toBeNull();
    expect(restricaoDoLead([])).toBeNull();
    // O toque registra a consulta dele sem recorte: ela não apaga o que o lead pediu.
    const comToque = [...consultaDaIa({ horario_inicio_desejado: '17:00' }, []), ...parDaConsulta('Sanidade Avícola', { slots_raw: [] }, 'toolu_followup_1')];
    expect(restricaoDoLead(comToque)).toEqual({ aPartirDe: '17:00' });
    // A IA consultou de novo sem recorte (o lead abriu a agenda): a restrição deixa de valer.
    expect(restricaoDoLead([...comToque, ...consultaDaIa({ data_desejada: HOJE }, [], 'toolu_ia2')])).toBeNull();
  });

  // 28/12/2026: o lead pediu "amanhã", a IA consultou e ofereceu amanhã às 15h, e o toque voltou com "tenho hoje às
  // 17h30 ou 18h". O dia estava na consulta da IA e o toque só lia a hora e o período.
  it('com a data de hoje, lê o dia que o lead pediu; hoje ou passado não restringe', () => {
    const AMANHA = '2026-12-05';
    expect(restricaoDoLead(consultaDaIa({ data_desejada: AMANHA, periodo_desejado: 'qualquer' }, []), HOJE)).toEqual({ dia: AMANHA });
    expect(restricaoDoLead(consultaDaIa({ data_desejada: AMANHA, horario_inicio_desejado: '11:30' }, []), HOJE)).toEqual({ aPartirDe: '11:30', dia: AMANHA });
    expect(restricaoDoLead(consultaDaIa({ data_desejada: AMANHA, periodo_desejado: 'noite' }, []), HOJE)).toEqual({ periodo: 'noite', dia: AMANHA });
    // No dia seguinte, o "amanhã" virou hoje.
    expect(restricaoDoLead(consultaDaIa({ data_desejada: AMANHA }, []), AMANHA)).toBeNull();
    expect(restricaoDoLead(consultaDaIa({ data_desejada: HOJE }, []), HOJE)).toBeNull();
    // Dois dias consultados na mesma mensagem: vale o mais próximo.
    const dois = [{ role: 'assistant', content: ['2026-12-08', '2026-12-07'].map((data_desejada, i) => (
      { type: 'tool_use', id: `toolu_${i}`, name: 'consulta_disponibilidade', input: { data_desejada } })) }] as any;
    expect(restricaoDoLead(dois, HOJE)).toEqual({ dia: '2026-12-07' });
    // Sem a chave (sem a data de hoje), como era.
    expect(restricaoDoLead(consultaDaIa({ data_desejada: AMANHA }, []))).toBeNull();
  });

  it('quem pediu amanhã não recebe horário de hoje', async () => {
    const AMANHA = '2026-12-05';
    const pedidos: PedidoDeAgenda[] = [];
    const consultar = async (pedido: PedidoDeAgenda) => {
      pedidos.push(pedido);
      return { situacao: 'ok', horarios: [slot(HOJE, '17:30'), slot(HOJE, '18:00'), slot(AMANHA, '15:00'), slot(AMANHA, '15:30')] };
    };
    const so = await prepararToqueNaAgenda({ ...base, historico: [], restricao: { dia: AMANHA }, consultar });
    expect(pedidos).toEqual([{ data_desejada: AMANHA }]);
    expect(so?.horarios.map((h) => `${h.data} ${h.horario}`)).toEqual([`${AMANHA} 15:00`, `${AMANHA} 15:30`]);
    expect(so?.fala).not.toContain('hoje');
    const comHora = await prepararToqueNaAgenda({ ...base, historico: [], restricao: { dia: AMANHA, aPartirDe: '15:30' }, consultar });
    expect(pedidos[1]).toEqual({ data_desejada: AMANHA, horario_inicio_desejado: '15:30' });
    expect(comHora?.horarios.map((h) => `${h.data} ${h.horario}`)).toEqual([`${AMANHA} 15:30`]);
  });

  it('o horário cabe ou não cabe no que o lead pediu', () => {
    expect(cabeNaRestricao('14:30', { aPartirDe: '17:00' })).toBe(false);
    expect(cabeNaRestricao('17:00', { aPartirDe: '17:00' })).toBe(true);
    expect(cabeNaRestricao('11:30', { periodo: 'manha' })).toBe(true);
    expect(cabeNaRestricao('12:00', { periodo: 'manha' })).toBe(false);
    // 14/12/2026: a noite começa às 18h (periodosDaAgenda.ts).
    expect(cabeNaRestricao('17:30', { periodo: 'tarde' })).toBe(true);
    expect(cabeNaRestricao('18:30', { periodo: 'tarde' })).toBe(false);
    expect(cabeNaRestricao('18:00', { periodo: 'noite' })).toBe(true);
    expect(cabeNaRestricao('08:00', null)).toBe(true);
  });

  it('caso de 10/12: com "só a partir das 17h", o 14h30 não é oferecido nem quando a agenda o devolve', async () => {
    const historico = [
      ...parDaConsulta('Sanidade Avícola', { slots_raw: [slot(HOJE, '16:30')] }, 'toolu_followup_1'),
      ...consultaDaIa({ data_desejada: HOJE, horario_inicio_desejado: '17:00' }, [slot(HOJE, '18:00'), slot(HOJE, '18:30')]),
    ];
    const pedidos: PedidoDeAgenda[] = [];
    const consultar = async (pedido: PedidoDeAgenda) => {
      pedidos.push(pedido);
      return { situacao: 'ok', horarios: [slot(HOJE, '16:30'), slot(HOJE, '18:00'), slot(HOJE, '18:30')] };
    };
    const toque = await prepararToqueNaAgenda({ ...base, historico, ofertasNoCiclo: 1, restricao: restricaoDoLead(historico), consultar });
    expect(pedidos).toEqual([{ data_desejada: HOJE, horario_inicio_desejado: '17:00' }]);
    expect(toque?.horarios.map((h) => h.horario)).toEqual(['18:00', '18:30']);
    expect(toque?.fala).not.toContain('16h30');
    // A IA já tinha oferecido estes mesmos horários: sai como reoferta, e na terceira vez não sai.
    expect(toque?.fala).toBe('Ana, ainda tenho hoje às 18h ou 18h30 pra sua conversa com o monitor. consegue em algum desses?');
    expect(await prepararToqueNaAgenda({ ...base, historico, ofertasNoCiclo: 2, restricao: restricaoDoLead(historico), consultar })).toBeNull();
  });

  it('sem horário que caiba hoje, oferece o primeiro dia que tem; sem nenhum, não oferece fora da restrição', async () => {
    const dias: string[] = [];
    const consultar = async (pedido: PedidoDeAgenda) => {
      dias.push(String(pedido.data_desejada));
      // Hoje a agenda avança sozinha e devolve horário de outro período: não vale.
      if (pedido.data_desejada === HOJE) return { situacao: 'ok', horarios: [slot(HOJE, '15:30')] };
      if (pedido.data_desejada === '2026-12-05') return { situacao: 'sem_horario', horarios: [] };
      return { situacao: 'ok', horarios: [slot('2026-12-06', '09:00'), slot('2026-12-06', '17:30')] };
    };
    const toque = await prepararToqueNaAgenda({ ...base, historico: [], restricao: { aPartirDe: '17:00' }, consultar });
    expect(dias).toEqual([HOJE, '2026-12-05', '2026-12-06']);
    expect(toque?.horarios.map((h) => `${h.data} ${h.horario}`)).toEqual(['2026-12-06 17:30']);

    const soFora = async () => ({ situacao: 'ok', horarios: [slot(HOJE, '15:30')] });
    expect(await prepararToqueNaAgenda({ ...base, historico: [], restricao: { aPartirDe: '17:00' }, consultar: soFora })).toBeNull();
  });

  it('sem restrição consulta a agenda mesmo com horário antigo na conversa, e agenda fora não derruba', async () => {
    const historico = parDaConsulta('Sanidade Avícola', { slots_raw: [slot(HOJE, '16:30')] }, 'toolu_followup_1');
    const consultar = vi.fn(async () => ({ situacao: 'ok', horarios: [slot(HOJE, '17:00'), slot('2026-12-07', '10:00')] }));
    const toque = await prepararToqueNaAgenda({ ...base, historico, restricao: null, consultar });
    expect(consultar).toHaveBeenCalledTimes(1);
    expect(toque?.daAgenda).toBe(true);
    expect(toque?.fala).toBe('Ana, pra sua conversa com o monitor tenho hoje às 17h ou segunda-feira, dia 07/12, às 10h. qual fica melhor pra vc?');
    expect(await prepararToqueNaAgenda({ ...base, historico, restricao: null, consultar: async () => null })).toBeNull();
    expect(await prepararToqueNaAgenda({ ...base, historico, restricao: { periodo: 'manha' }, consultar: async () => null })).toBeNull();
  });
});
