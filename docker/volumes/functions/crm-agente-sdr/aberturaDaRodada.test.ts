import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('./followupMapa.ts', async (original) => ({ ...await original<typeof import('./followupMapa')>(), mapaDoLead: vi.fn() }));
import { mapaDoLead } from './followupMapa';
import { aberturaDaRodada, blocoDaAbertura, comPassoDoMapa, faseDaAbertura } from './aberturaMapa';
import { LUNA_PERSONA_ABERTURA } from './prompts-luna';

// A abertura pelo mapa tem um lugar só (04/12/2026): a produção e o simulador chamam aberturaDaRodada. O simulador
// montava a rodada sem o mapa e os ensaios mediam um comportamento que a produção não tem.
const MAPA = {
  grupo: 'comportamento',
  ramos: [{ ramo: 'contratado', nome: 'Veterinário contratado', vinculos: ['clt'], sinais: null, argumento: null, ponte_convite: 'como a pós muda a sua rotina', ordem: 1 }],
  perguntas: [
    { ramo: '*', etapa: 'divide', texto: 'Hoje você é contratado de uma clínica ou tem a sua própria?', ordem: 1 },
    { ramo: 'contratado', etapa: 'carreira', texto: 'Você quer sair do plantão?', ordem: 1 },
  ],
} as any;
const banco = { from: () => ({}) };
const conversa = (...m: [string, string][]) => m.map(([role, content]) => ({ role, content })) as any;

describe('abertura pelo mapa da pós, a mesma para a produção e o simulador', () => {
  beforeEach(() => vi.mocked(mapaDoLead).mockReset());

  it('com mapa e a conversa antes do convite: o prompt ganha o passo do mapa e o contexto ganha o bloco', async () => {
    vi.mocked(mapaDoLead).mockResolvedValue({ mapa: MAPA, pos: 'Comportamento' });
    const hist = conversa(['assistant', 'Oii, tudo bem? Consegue me retornar?'], ['user', 'oi, quero saber da pós']);
    const historico = vi.fn(() => hist);
    const r = await aberturaDaRodada(banco, { prompt: LUNA_PERSONA_ABERTURA, curso: 'Comportamento', lead: { jornada: {} }, historico });
    const fase = faseDaAbertura(MAPA, hist, { jornada: {} })!;
    expect(r).toMatchObject({ aplicado: true, grupo: 'comportamento', fase: { fase: 'perguntar', feitas: 0 } });
    expect(r.prompt).toBe(comPassoDoMapa(LUNA_PERSONA_ABERTURA).prompt);
    expect(r.bloco).toBe(blocoDaAbertura(MAPA, fase, hist));
    expect(r.bloco).toContain('MAPA DA PÓS');
    expect(historico).toHaveBeenCalledTimes(1);
  });

  it('pós sem mapa: nada muda e o histórico nem é lido', async () => {
    vi.mocked(mapaDoLead).mockResolvedValue(null);
    const historico = vi.fn(() => []);
    const r = await aberturaDaRodada(banco, { prompt: LUNA_PERSONA_ABERTURA, curso: 'Outra', lead: null, historico });
    expect(r).toEqual({ prompt: LUNA_PERSONA_ABERTURA, bloco: '', aplicado: false, grupo: null, fase: null });
    expect(historico).not.toHaveBeenCalled();
  });

  it('prompt sem o passo da abertura: o mapa não entra pela metade', async () => {
    vi.mocked(mapaDoLead).mockResolvedValue({ mapa: MAPA, pos: 'Comportamento' });
    const hist = conversa(['assistant', 'Oii, tudo bem?'], ['user', 'oi']);
    const r = await aberturaDaRodada(banco, { prompt: 'prompt sem o passo', curso: 'Comportamento', lead: null, historico: () => hist });
    expect(r).toMatchObject({ prompt: 'prompt sem o passo', bloco: '', aplicado: false, grupo: 'comportamento' });
  });

  // Como está hoje: sem nenhuma mensagem nossa na conversa (o lead escreveu primeiro, sem template), não há fase,
  // então não há mapa no contexto e o texto manda ir à abertura da oferta.
  it('lead que escreve primeiro, sem mensagem nossa antes: hoje não recebe o mapa', async () => {
    vi.mocked(mapaDoLead).mockResolvedValue({ mapa: MAPA, pos: 'Comportamento' });
    const r = await aberturaDaRodada(banco, { prompt: LUNA_PERSONA_ABERTURA, curso: 'Comportamento', lead: null,
      historico: () => conversa(['user', 'oi, quero saber mais sobre a pós']) });
    expect(r).toMatchObject({ aplicado: false, fase: null, bloco: '' });
  });
});
