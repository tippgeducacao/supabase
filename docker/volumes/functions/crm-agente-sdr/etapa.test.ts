import { describe, expect, it, vi } from 'vitest';
import { etapaDosFatos, formacaoNaConversa, lerEtapa } from './etapa';
import { criarTelemetria } from './eventos';
import type { Msg } from './historico';

const lead = (t: string): Msg => ({ role: 'user', content: t });
const ia = (t: string): Msg => ({ role: 'assistant', content: t });
const vendedor = (t: string): Msg => ({ role: 'assistant', content: `[ATENDIMENTO_HUMANO] Vendedor · 03/12\n${t}` });
const ferramenta = (saida: Record<string, unknown>): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: JSON.stringify(saida) }] });
const pedeCriar = (): Msg => ({ role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'confirmar_agendamento', input: {} }] });

const CONVITE = 'faz sentido uma conversa rápida no meet com um monitor especialista?';
const semReuniao = { reuniaoMarcada: false };

describe('etapa = primeiro fato que falta', () => {
  it('ordem dos fatos', () => {
    expect(etapaDosFatos({ convite: false, leadQuerHorario: false, reuniaoMarcada: false })).toBe('abordagem');
    expect(etapaDosFatos({ convite: true, leadQuerHorario: false, reuniaoMarcada: false })).toBe('convite');
    expect(etapaDosFatos({ convite: true, leadQuerHorario: true, reuniaoMarcada: false })).toBe('agendamento');
    expect(etapaDosFatos({ convite: true, leadQuerHorario: true, reuniaoMarcada: true })).toBe('reuniao_marcada');
  });
  it('lead que pede horário sem convite já está em agendamento; reunião de pé vence tudo', () => {
    expect(etapaDosFatos({ convite: false, leadQuerHorario: true, reuniaoMarcada: false })).toBe('agendamento');
    expect(etapaDosFatos({ convite: false, leadQuerHorario: false, reuniaoMarcada: true })).toBe('reuniao_marcada');
  });
});

describe('leitura da etapa no histórico', () => {
  it('"me liga agora": a consulta de agenda com periodo_desejado=agora já é querer horário (28/12/2026)', () => {
    const consulta = (input: Record<string, unknown>): Msg => ({ role: 'assistant', content: [{ type: 'tool_use', id: 'a', name: 'consulta_disponibilidade', input }] });
    const conversa = (input: Record<string, unknown>) => [lead('oi'), ia(CONVITE), lead('Pode me ligar agora?'), consulta(input),
      ferramenta({ resultado: '- 11h30 de segunda-feira' }), ia('O mais próximo é hoje às 11h30. Qual é a sua graduação?'), lead('Veterinária, formado em 2020')];
    expect(lerEtapa(conversa({ periodo_desejado: 'agora' }), semReuniao)).toMatchObject({ etapa: 'agendamento', lead_quer_horario: true });
    // A IA consultar a agenda por conta própria (para oferecer) não é pedido do lead.
    expect(lerEtapa(conversa({ periodo_desejado: 'qualquer' }), semReuniao).etapa).toBe('convite');
  });

  it('abordagem: conversa sem convite', () => {
    const r = lerEtapa([lead('oi, quero saber da pós'), ia('legal, vc já é formado em quê?'), lead('veterinária')], semReuniao);
    expect(r).toMatchObject({ etapa: 'abordagem', convite: false, convite_de: [], lead_quer_horario: false, ciclo: 1 });
  });

  it('convite da IA em resposta ao lead', () => {
    const r = lerEtapa([lead('sou veterinária'), ia(CONVITE)], semReuniao);
    expect(r).toMatchObject({ etapa: 'convite', convite_de: ['conversa'] });
  });

  it('as frases de convite que o sistema entrega à IA contam, mesmo sem falar em meet ou monitor', () => {
    for (const frase of ['procuro um encaixe pra ainda hoje?', 'consigo te encaixar ainda hoje, pode ser?', 'consegue conversar amanhã, logo no primeiro horário?',
      'hoje fica melhor de manhã ou à tarde?', 'amanhã cedo fica bom pra vc?', 'vejo um horário pra vc no próximo dia de atendimento, pode ser?']) {
      expect(lerEtapa([lead('sou veterinária'), ia(frase)], semReuniao).etapa, frase).toBe('convite');
    }
    // Pergunta comum da abordagem não é convite.
    expect(lerEtapa([lead('oi'), ia('com o que vc trabalha hoje?')], semReuniao).etapa).toBe('abordagem');
  });

  it('disparo antes de o lead falar não é convite da conversa: o lead segue em abordagem', () => {
    const r = lerEtapa([ia('Oi! Podemos conversar 16h30 ou às 19h30 sobre a pós?'), lead('oi, do que se trata?')], semReuniao);
    expect(r).toMatchObject({ etapa: 'abordagem', convite: false, convite_de: ['disparo'] });
    // Mesmo com uma frase de convite do sistema dentro do template.
    expect(lerEtapa([ia('consigo te encaixar ainda hoje, pode ser?'), lead('quem é?')], semReuniao).etapa).toBe('abordagem');
    // Respondeu ao disparo escolhendo um horário: vai direto para agendamento.
    expect(lerEtapa([ia('Podemos conversar 16h30 ou às 19h30?'), lead('pode ser às 19h30')], semReuniao)).toMatchObject({ etapa: 'agendamento', convite: false });
    // Depois que a IA convida na conversa, aí é convite.
    expect(lerEtapa([ia('Podemos conversar 16h30 ou às 19h30?'), lead('do que se trata?'), ia(CONVITE)], semReuniao)).toMatchObject({ etapa: 'convite', convite_de: ['disparo', 'conversa'] });
  });

  it('convite feito NESTA rodada entra pela fala enviada, que ainda não está no histórico', () => {
    const historico = [lead('sou veterinária')];
    expect(lerEtapa(historico, semReuniao).etapa).toBe('abordagem');
    expect(lerEtapa(historico, { ...semReuniao, falasDaRodada: ['bacana', CONVITE] })).toMatchObject({ etapa: 'convite', convite_de: ['conversa'] });
  });

  it('separa quem convidou: disparo antes de o lead falar, vendedor e IA', () => {
    const r = lerEtapa([ia('Podemos conversar 16h30 ou às 19h30?'), lead('oi'), vendedor('consegue falar no meet hoje?'), lead('quem é?'), ia(CONVITE)], semReuniao);
    expect(r.convite_de).toEqual(['disparo', 'vendedor', 'conversa']);
    expect(r.etapa).toBe('convite');
  });

  it('agendamento: hora dita, período do dia ou pedido para marcar depois do convite', () => {
    for (const fala of ['pode ser às 10', 'prefiro de manhã', 'só consigo à noite', 'quero agendar', 'tem horário amanhã?']) {
      expect(lerEtapa([lead('oi'), ia(CONVITE), lead(fala)], semReuniao).etapa, fala).toBe('agendamento');
    }
  });

  it('cumprimento e hora dita antes de qualquer convite não são pedido de horário', () => {
    expect(lerEtapa([lead('oi'), ia(CONVITE), lead('boa tarde')], semReuniao).etapa).toBe('convite');
    expect(lerEtapa([lead('boa noite, trabalho das 8 às 18'), ia('entendi, e vc é formado em quê?')], semReuniao).etapa).toBe('abordagem');
  });

  it('pedido para marcar vale mesmo sem convite; tentativa de criar a reunião também', () => {
    expect(lerEtapa([lead('quero marcar uma conversa')], semReuniao)).toMatchObject({ etapa: 'agendamento', convite: false });
    expect(lerEtapa([lead('oi'), pedeCriar(), ferramenta({ status: 'erro' })], semReuniao).etapa).toBe('agendamento');
  });

  it('correção interna e resposta automática não são fala do lead', () => {
    const r = lerEtapa([lead('oi'), ia(CONVITE), lead('[CORRECAO_INTERNA_AUTO_IGNORE] ofereça às 10h'), lead('[RESPOSTA AUTOMÁTICA] retorno às 14 horas')], semReuniao);
    expect(r.etapa).toBe('convite');
  });

  it('reunião de pé, ou criada nesta rodada, é reunião marcada', () => {
    expect(lerEtapa([lead('oi')], { reuniaoMarcada: true }).etapa).toBe('reuniao_marcada');
  });

  it('agenda que não pôde ser lida fica registrada como null e não vira reunião marcada', () => {
    const r = lerEtapa([lead('oi'), ia(CONVITE)], { reuniaoMarcada: null });
    expect(r).toMatchObject({ etapa: 'convite', reuniao_marcada: null });
  });

  it('ciclo novo: o que veio antes de uma reunião que não está mais de pé não conta', () => {
    const antes = [lead('oi'), ia(CONVITE), lead('pode ser às 10'), pedeCriar(), ferramenta({ agendamento_id: 'a1' }), ia('fechado, te espero')];
    expect(lerEtapa(antes, { reuniaoMarcada: true })).toMatchObject({ etapa: 'reuniao_marcada', ciclo: 1 });
    expect(lerEtapa([...antes, lead('não consegui entrar')], semReuniao)).toMatchObject({ etapa: 'abordagem', ciclo: 2, convite: false });
    expect(lerEtapa([...antes, lead('não consegui entrar'), ia(CONVITE), lead('amanhã às 15')], semReuniao)).toMatchObject({ etapa: 'agendamento', ciclo: 2 });
  });
});

describe('formação é condição, não etapa', () => {
  it('vale o último veredito', () => {
    expect(formacaoNaConversa([lead('oi')])).toBe('pendente');
    expect(formacaoNaConversa([ferramenta({ output: 'APROVADO' })])).toBe('aprovada');
    expect(formacaoNaConversa([ferramenta({ compativel: true })])).toBe('aprovada');
    expect(formacaoNaConversa([ferramenta({ output: 'REPROVADO_PRAZO' })])).toBe('reprovada');
    expect(formacaoNaConversa([ferramenta({ pode_cursar: false }), ferramenta({ output: 'APROVADO' })])).toBe('aprovada');
    expect(formacaoNaConversa([ferramenta({ output: 'FALHA_TECNICA' })])).toBe('pendente');
  });
  it('aprovada ou pendente não muda a etapa', () => {
    const base = [lead('oi'), ia(CONVITE)];
    expect(lerEtapa(base, semReuniao)).toMatchObject({ etapa: 'convite', formacao: 'pendente' });
    expect(lerEtapa([...base, ferramenta({ output: 'APROVADO' })], semReuniao)).toMatchObject({ etapa: 'convite', formacao: 'aprovada' });
  });
});

// Trava: a etapa entra em TODO rodada_fim por um ponto só (eventos.ts), sem cada saída da rodada lembrar.
describe('rodada_fim leva a etapa', () => {
  const banco = () => {
    const insert = vi.fn(() => Promise.resolve({ error: null }));
    return { insert, supabase: { from: () => ({ insert }) } };
  };
  const dadosDe = (insert: ReturnType<typeof vi.fn>, tipo: string) => (insert.mock.calls as any[]).map((c) => c[0]).find((l) => l.tipo === tipo)?.dados;

  it('acrescenta o que a rodada informa e recebe só as falas entregues', () => {
    const { insert, supabase } = banco();
    const tel = criarTelemetria(supabase, '5511@s');
    const visto: string[][] = [];
    tel.aoFecharRodada = (falas) => { visto.push([...falas]); return { etapa: 'convite' }; };
    tel.registrar('chunk_enviado', { texto: 'entregue', ok: true });
    tel.registrar('chunk_enviado', { texto: 'falhou', ok: false });
    tel.registrar('rodada_fim', { voltas_llm: 1, respondeu: true });
    expect(visto).toEqual([['entregue']]);
    expect(dadosDe(insert, 'rodada_fim')).toEqual({ voltas_llm: 1, respondeu: true, etapa: 'convite' });
    expect(dadosDe(insert, 'chunk_enviado')).toEqual({ texto: 'entregue', ok: true });
  });

  it('sem acréscimo, ou com a leitura quebrada, o rodada_fim sai como sempre', () => {
    const a = banco();
    criarTelemetria(a.supabase, '5511@s').registrar('rodada_fim', { respondeu: false });
    expect(dadosDe(a.insert, 'rodada_fim')).toEqual({ respondeu: false });
    const b = banco();
    const tel = criarTelemetria(b.supabase, '5511@s');
    tel.aoFecharRodada = () => { throw new Error('quebrou'); };
    tel.registrar('rodada_fim', { respondeu: true });
    expect(dadosDe(b.insert, 'rodada_fim')).toEqual({ respondeu: true });
  });
});
