// Trava da situação da formação lida de um lugar só (situacaoDaFormacao.ts, 15/12/2026).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Msg } from './historico';
import { situacaoDaFormacao } from './situacaoDaFormacao';
import { silencioViraChamada } from './followupFormacaoPendente';

const conferencia = (saida: Record<string, unknown>): Msg[] => [
  { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'verificar_compatibilidade_curso', input: {} }] } as any,
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify(saida) }] } as any,
];
const CONVERSA: Msg[] = [
  { role: 'assistant', content: 'Pra eu fechar o agendamento da reunião das 14h30 de hoje, só me confirma: qual é a sua graduação, e vc já se formou?' },
  { role: 'user', content: 'Não\nNunca nem comecei a faculdade' },
];

describe('situacaoDaFormacao', () => {
  it('caso de 15/12: a ficha diz que não tem graduação, mesmo sem conferência na conversa', () => {
    expect(situacaoDaFormacao({ historico: CONVERSA, coleta: { graduacao_concluida: 'nao' } })).toBe('sem_graduacao');
  });

  it('o que ele disse por último vale mais que aprovação antiga ou comparecimento', () => {
    const aprovada = [...CONVERSA, ...conferencia({ output: 'APROVADO', compativel: true, pode_cursar: true })];
    expect(situacaoDaFormacao({ historico: aprovada, coleta: { graduacao_concluida: 'nao' } })).toBe('sem_graduacao');
    expect(situacaoDaFormacao({ historico: [], coleta: { graduacao_concluida: 'nao' }, conferidaPorComparecimento: true })).toBe('sem_graduacao');
  });

  it('a conferência da conversa decide entre aprovada e não aceita', () => {
    expect(situacaoDaFormacao({ historico: conferencia({ output: 'APROVADO', compativel: true }), coleta: { graduacao_concluida: 'sim' } })).toBe('aprovada');
    expect(situacaoDaFormacao({ historico: conferencia({ output: 'REPROVADO', compativel: false }), coleta: { graduacao_concluida: 'sim' } })).toBe('nao_aceita');
    // Estudante aprovado pelo prazo de formatura segue aprovado.
    expect(situacaoDaFormacao({ historico: conferencia({ output: 'APROVADO', compativel: true }), coleta: { graduacao_concluida: 'cursando' } })).toBe('aprovada');
  });

  it('estudante sem conferência é estudante, com ou sem texto no campo da formatura', () => {
    expect(situacaoDaFormacao({ historico: [], coleta: { graduacao_concluida: 'cursando' } })).toBe('estudante');
    // Ensaio de 15/12: o campo da formatura veio com "tranquei a faculdade no 9 termo".
    expect(situacaoDaFormacao({ historico: [], coleta: { graduacao_concluida: 'cursando', tempo_formacao: 'Tranquei a faculdade no 9 termo' } as any })).toBe('estudante');
  });

  it('sem nada registrado: não conferida; quem compareceu à reunião desta pós: aprovada', () => {
    expect(situacaoDaFormacao({ historico: [], coleta: {} })).toBe('nao_conferida');
    expect(situacaoDaFormacao({ historico: [] })).toBe('nao_conferida');
    expect(situacaoDaFormacao({ historico: [], coleta: {}, conferidaPorComparecimento: true })).toBe('aprovada');
  });
});

describe('o follow-up lê a situação da formação', () => {
  const fonte = readFileSync(join(__dirname, 'followup.ts'), 'utf8');

  it('quem não tem graduação não recebe toque: a geração devolve silêncio antes de qualquer tipo, e a figurinha não sai', () => {
    expect(fonte).toMatch(/situacaoDaFormacao\(\{ historico: history, coleta: lead\.jornada\?\.coleta \}\) === 'sem_graduacao'/);
    const geracao = fonte.slice(fonte.indexOf('async function gerarFollowupDaVez('));
    const silencio = geracao.indexOf("return { message: '', final_answer: 'sem_graduacao'");
    expect(silencio).toBeGreaterThan(0);
    // Antes da sequência do robô, dos horários e de qualquer chamada ao modelo.
    expect(silencio).toBeLessThan(geracao.indexOf('soRoboRespondeu(history)'));
    expect(fonte).toMatch(/cabeFigurinhaNoToque\(\{[^\n]*\n\s*&& !\(await semGraduacaoSeguraOToque\(supabase, lead, history\)\)/);
  });

  it('o silêncio de quem não tem graduação não vira a chamada pelo nome', () => {
    expect(silencioViraChamada('sem_graduacao')).toBe(false);
  });

  it('estudante sem aprovação da conferência não recebe toque de horário', () => {
    expect(fonte).toMatch(/const semHorario = situacaoDaFormacao\(\{ historico: history, coleta: lead\.jornada\?\.coleta \}\) === 'estudante'/);
    expect(fonte).toMatch(/if \(semHorario && tipo === 'horario'\) \{/);
    expect(fonte).toContain("motivo: 'estudante_sem_aprovacao'");
  });
});
