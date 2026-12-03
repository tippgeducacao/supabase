import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Msg } from './historico';
import { conferirFala, TRAVAS_DA_FALA, TRAVAS_SO_DA_V2, type SituacaoDaFala } from './travasDaFala';

const lead = (t: string): Msg => ({ role: 'user', content: t });
const ia = (t: string): Msg => ({ role: 'assistant', content: t });
const ferramenta = (saida: Record<string, unknown>): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: JSON.stringify(saida) }] });

const situacao = (texto: string, extra: Partial<SituacaoDaFala> = {}): SituacaoDaFala => ({
  texto, messages: [lead('oi')], comFicha: true, v2: true, leadAgendado: false, marcadaNaAgenda: false,
  agendouNestaRodada: false, horarioDaAula: null, ...extra,
});
const nada = new Set<string>();

describe('lista única das travas da fala', () => {
  it('a ordem da conferência é parte da regra', () => {
    expect(TRAVAS_DA_FALA.map((t) => t.nome)).toEqual(['horario', 'valor', 'reuniao', 'abertura', 'espera', 'sem_horario', 'agenda_sem_oferta']);
  });

  it('fala limpa passa', async () => {
    expect(await conferirFala(situacao('legal, e vc já é formado em quê?'), nada)).toEqual({ acao: 'passa' });
  });

  it('horário que não veio da agenda: 1ª vez volta para a IA, com o texto barrado na correção', async () => {
    const v = await conferirFala(situacao('consigo hoje às 17h, pode ser?'), nada);
    expect(v).toMatchObject({ acao: 'reinstruir', trava: 'horario', cota: 'horario' });
    if (v.acao === 'passa') throw new Error('devia barrar');
    expect(v.evento).toMatchObject({ tipo: 'horario_inventado', dados: { horarios: ['17:00'], acao: 'reinstruido' } });
    expect(v.correcao).toContain('consigo hoje às 17h, pode ser?');
    expect(v.correcao).toContain('[CORRECAO_INTERNA_AUTO_IGNORE]');
  });

  it('horário inventado de novo, com a cota gasta: a fala não sai', async () => {
    const v = await conferirFala(situacao('consigo hoje às 17h, pode ser?'), new Set(['horario']));
    expect(v).toMatchObject({ acao: 'descartar', trava: 'horario', evento: { tipo: 'horario_inventado', dados: { acao: 'descartado' } } });
  });

  it('horário que a agenda devolveu passa', async () => {
    const messages = [lead('oi'), ferramenta({ slots_raw: [{ data: '2026-12-04', horario: '17:00', vendedor_id: '7' }] })];
    expect(await conferirFala(situacao('consigo amanhã às 17h, pode ser?', { messages, v2: false }), nada)).toEqual({ acao: 'passa' });
  });

  it('reunião afirmada sem ter sido criada: evento trava_fala com o motivo', async () => {
    const v = await conferirFala(situacao('sua reunião está confirmada, te mando o link', { v2: false }), nada);
    expect(v).toMatchObject({ acao: 'reinstruir', trava: 'reuniao', evento: { tipo: 'trava_fala', dados: { motivo: 'reuniao', acao: 'reinstruido', valores: [] } } });
    expect(await conferirFala(situacao('sua reunião está confirmada, te mando o link', { v2: false, agendouNestaRodada: true }), nada)).toEqual({ acao: 'passa' });
  });

  it('valor e reunião só valem com ficha', async () => {
    expect(await conferirFala(situacao('sua reunião está confirmada, te mando o link', { comFicha: false, v2: false }), nada)).toEqual({ acao: 'passa' });
  });

  it('abertura só existe quando o motor informa, e a chave só é consultada se o resto barrou', async () => {
    let consultas = 0;
    const abertura = { cabe: true, ligada: () => { consultas++; return Promise.resolve(true); }, curso: () => 'Pós em Clínica' };
    const convite = 'faz sentido uma conversa rápida com o monitor?';
    expect(await conferirFala(situacao(convite, { v2: false }), nada)).toEqual({ acao: 'passa' });
    expect(await conferirFala(situacao('legal, e vc já é formado?', { v2: false, abertura }), nada)).toEqual({ acao: 'passa' });
    expect(consultas).toBe(0);
    const v = await conferirFala(situacao(convite, { v2: false, abertura }), nada);
    expect(v).toMatchObject({ acao: 'reinstruir', trava: 'abertura', cota: 'abertura' });
    expect(consultas).toBe(1);
    // Na reincidência a fala sai como está: melhor que silêncio.
    expect(await conferirFala(situacao(convite, { v2: false, abertura }), new Set(['abertura']))).toEqual({ acao: 'passa' });
  });

  it('regras v2: fala que só espera o lead volta uma vez e depois passa', async () => {
    const espera = 'fico no aguardo, qualquer coisa me chama';
    expect(await conferirFala(situacao(espera), nada)).toMatchObject({ acao: 'reinstruir', trava: 'espera', evento: { dados: { motivo: 'espera' } } });
    expect(await conferirFala(situacao(espera), new Set(['espera']))).toEqual({ acao: 'passa' });
    expect(await conferirFala(situacao(espera, { v2: false }), nada)).toEqual({ acao: 'passa' });
    expect(await conferirFala(situacao(espera, { leadAgendado: true }), nada)).toEqual({ acao: 'passa' });
  });

  it('agenda devolveu horário e a fala saiu sem horário: divide a cota com o rebate sem horário', async () => {
    const messages = [lead('sou veterinária'), ferramenta({ output: 'APROVADO' }), lead('pode ser'),
      ferramenta({ slots_raw: [{ data: '2026-12-04', horario: '10:00', vendedor_id: '7' }] })];
    const fala = 'quer conversar com o monitor?';
    const v = await conferirFala(situacao(fala, { messages }), nada);
    expect(v).toMatchObject({ acao: 'reinstruir', trava: 'agenda_sem_oferta', cota: 'sem_horario', evento: { dados: { motivo: 'agenda_sem_oferta' } } });
    expect(await conferirFala(situacao(fala, { messages }), new Set(['sem_horario']))).toEqual({ acao: 'passa' });
    expect(await conferirFala(situacao(fala, { messages, marcadaNaAgenda: true }), nada)).toEqual({ acao: 'passa' });
  });

  it('simulador: só as travas da v2, mesmo com horário inventado na fala', async () => {
    expect(await conferirFala(situacao('consigo hoje às 17h, pode ser?'), nada, TRAVAS_SO_DA_V2)).toEqual({ acao: 'passa' });
    expect(await conferirFala(situacao('fico no aguardo, qualquer coisa me chama'), nada, TRAVAS_SO_DA_V2)).toMatchObject({ trava: 'espera' });
  });
});

// Trava contra a volta das cópias: os três motores perguntam `conferirFala` e não conferem por conta própria.
describe('nenhum motor escreve trava da fala fora da lista', () => {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const motores = ['index.ts', 'passosRodada.ts', join('..', 'crm-agente-sdr-simular', 'simulacao.ts')];
  const DETECTORES = ['horariosNaoOfertados', 'horariosInventados', 'valoresInventados', 'afirmaReuniaoSemCriar', 'conviteSemAbertura',
    'soEsperaOLead', 'rebateSemHorario', 'agendaSemOferta', 'correcaoDaFala', 'correcaoDaEspera', 'correcaoDoRebateSemHorario',
    'correcaoDaAgendaSemOferta', 'correcaoDaAbertura', "'trava_fala'", "'horario_inventado'"];

  for (const motor of motores) {
    it(motor, () => {
      const codigo = readFileSync(join(aqui, motor), 'utf8');
      expect(codigo).toContain('conferirFala(');
      expect(DETECTORES.filter((d) => codigo.includes(d)), 'trava nova entra em travasDaFala.ts, não aqui').toEqual([]);
    });
  }
});
