// Travas das três correções da verificação de compatibilidade (08/12/2026), achadas na conferência do
// primeiro dia do contrato novo (07/12 14:13 → 08/12 09:10, 34 chamadas):
//  1. a função devolveu "vc já se formou em Engenharia Civil e Ambiental?" e a IA escreveu o convite para a
//     conversa com o monitor: a pergunta não chegou ao lead;
//  2. o toque de horário do follow-up saía sem a pergunta que a verificação deixou pendente;
//  3. o contexto da rodada ainda ensinava o parâmetro antigo (contexto_qualificacao) e um modelo o enviou.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { falaComAPerguntaDaFuncao, PERGUNTA_GRADUACAO, PERGUNTA_GRADUACAO_E_CONCLUSAO, PERGUNTA_TER_GRADUACAO, perguntaSobreAGraduacao, retornoFaltaDado, FALTA_CONCLUSAO } from './avaliacaoPelaFicha';
import { perguntaPendenteDaFormacao } from './etapa';
import type { Msg } from './historico';

const ferramenta = (saida: Record<string, unknown>): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: JSON.stringify(saida) }] });
const PERGUNTA = 'vc já se formou em Engenharia Civil e Ambiental?';
// O que a IA escreveu em 07/12 no lugar da pergunta.
const CONVITE_DE_07_12 = 'a gente tá fechando o primeiro lote promocional da pós em qualidade e segurança de alimentos de origem animal, '
  + 'e eu queria te mostrar a condição, como funcionam as aulas, o cronograma e quem são os professores.\n'
  + 'é uma conversa rápida no meet com um monitor especialista, uns 10 minutos, e vc já tira suas dúvidas.\n'
  + 'procuro um encaixe pra ainda hoje?';

describe('1. a pergunta da função chega ao lead', () => {
  it('caso de 07/12: a IA escreveu o convite; sai a pergunta da função, sozinha', () => {
    expect(falaComAPerguntaDaFuncao(CONVITE_DE_07_12, PERGUNTA)).toEqual({ fala: PERGUNTA, trocada: true });
  });

  it('a IA não escreveu nada: sai a pergunta da função', () => {
    expect(falaComAPerguntaDaFuncao('', PERGUNTA)).toEqual({ fala: PERGUNTA, trocada: true });
  });

  it.each([
    PERGUNTA,
    'show, noite fica ótimo. só me confirma: vc já se formou em Engenharia Civil e Ambiental?',
    'e vc já concluiu a graduação?',
    'antes de ver os horários: vc já terminou a faculdade ou ainda tá cursando?',
    PERGUNTA_GRADUACAO, PERGUNTA_GRADUACAO_E_CONCLUSAO, PERGUNTA_TER_GRADUACAO,
  ])('a IA perguntou com as palavras dela: a fala dela é mantida (%s)', (fala) => {
    expect(falaComAPerguntaDaFuncao(fala, PERGUNTA)).toEqual({ fala, trocada: false });
  });

  it.each([
    'vc quer conhecer a pós-graduação ainda hoje?',
    'essa pós graduação faz sentido pra vc?',
    'vc já se formou, né. qual horário fica melhor?',
    'legal que vc é formado em engenharia. procuro um encaixe pra hoje?',
  ])('pergunta sobre outra coisa não conta como a da graduação (%s)', (fala) => {
    expect(perguntaSobreAGraduacao(fala)).toBe(false);
    expect(falaComAPerguntaDaFuncao(fala, PERGUNTA).trocada).toBe(true);
  });

  it('sem pergunta pendente a fala da IA não é tocada', () => {
    expect(falaComAPerguntaDaFuncao(CONVITE_DE_07_12, undefined)).toEqual({ fala: CONVITE_DE_07_12, trocada: false });
    expect(falaComAPerguntaDaFuncao(CONVITE_DE_07_12, '  ')).toEqual({ fala: CONVITE_DE_07_12, trocada: false });
  });
});

describe('2. a pergunta que a verificação deixou pendente', () => {
  const confirmar = ferramenta(retornoFaltaDado(FALTA_CONCLUSAO, PERGUNTA));

  it('a última verificação parou na pergunta: ela é a pendente', () => {
    expect(perguntaPendenteDaFormacao([{ role: 'user', content: 'engenharia civil e ambiental' }, confirmar])).toBe(PERGUNTA);
  });

  it('consulta de agenda depois não apaga a pendência', () => {
    expect(perguntaPendenteDaFormacao([confirmar, ferramenta({ success: true, slots_raw: [] })])).toBe(PERGUNTA);
  });

  it.each([
    { output: 'APROVADO', compativel: true, pode_cursar: true },
    { output: 'REPROVADO_PRAZO', compativel: false, pode_cursar: false },
    { output: 'PRECISA_DATA_CONCLUSAO', compativel: null, pode_cursar: null },
  ])('outra verificação depois encerra a pendência ($output)', (saida) => {
    expect(perguntaPendenteDaFormacao([confirmar, ferramenta(saida)])).toBe('');
  });

  it('conversa sem verificação, ou IA de aula (retorno sem a pergunta): nada pendente', () => {
    expect(perguntaPendenteDaFormacao([{ role: 'user', content: 'oi' }])).toBe('');
    expect(perguntaPendenteDaFormacao([ferramenta(retornoFaltaDado(FALTA_CONCLUSAO, PERGUNTA, true))])).toBe('');
  });
});

describe('2. o toque de horário leva a pergunta pendente', () => {
  let falaDoHorario: typeof import('./followupToques').falaDoHorario;
  beforeAll(async () => {
    vi.stubGlobal('Deno', { env: { get: () => '' } });
    ({ falaDoHorario } = await import('./followupToques'));
  });
  const HOJE = '2026-12-08';
  const slot = (data: string, horario: string) => ({ data, horario, display: horario.replace(':00', 'h').replace(':', 'h') });
  const base = { horarios: [slot(HOJE, '16:00'), slot(HOJE, '17:30')], hojeIso: HOJE, nome: 'Ana', pos: 'a pós em sanidade avícola' };

  it.each([[true, false], [false, false], [true, true]])('conviteFeito=%s reoferta=%s: a fala termina na pergunta da função', (conviteFeito, reoferta) => {
    const fala = falaDoHorario({ ...base, conviteFeito, pedirFormacao: false, perguntaFormacao: PERGUNTA, reoferta });
    expect(fala.endsWith(` e só me confirma: ${PERGUNTA}`)).toBe(true);
    expect(fala).toMatch(/16h/);
  });

  it('a pergunta da função vale mais que o pedido genérico de formação', () => {
    const fala = falaDoHorario({ ...base, conviteFeito: true, pedirFormacao: true, perguntaFormacao: PERGUNTA });
    expect(fala).toContain(PERGUNTA);
    expect(fala).not.toContain('sua formação também');
  });

  it('sem pergunta pendente a fala é a de sempre', () => {
    expect(falaDoHorario({ ...base, conviteFeito: true, pedirFormacao: true, perguntaFormacao: '' })).toMatch(/só me confirma a sua formação também\.$/);
    expect(falaDoHorario({ ...base, conviteFeito: true, pedirFormacao: false })).not.toMatch(/confirma/);
  });
});

describe('3. nenhum texto que o agente do WhatsApp lê fala do parâmetro antigo', () => {
  const ANTIGO = /contexto_qualificacao|estudante_apto|estudante_fora_do_prazo/;
  let textos: Record<string, string>;
  beforeAll(async () => {
    vi.stubGlobal('Deno', { env: { get: () => '' } });
    const { blocosDoPrompt } = await import('./conjuntoPrompt');
    const { montarContextoTemporal } = await import('./contexto');
    const { blocoElegibilidadeFormatura } = await import('./elegibilidadeFormatura');
    const { AGENTE_AULA } = await import('./prompts-aula');
    const { AGENTE_RECONTATO } = await import('./prompts-recontato');
    const { AGENTE_CAMPANHA_DIRETA } = await import('./prompts-campanha-direta');
    const { INSTRUCAO_AULA_PILOTO } = await import('./contextoAulaPiloto');
    const { FERRAMENTAS } = await import('./tools-luna');
    const { DESCRICOES_V2 } = await import('./tools-luna-v2');
    textos = {
      // O WhatsApp só usa os conjuntos 'luna' e 'luna-v2' (regrasV2.ts, conjuntoDaRodada).
      'blocos luna': JSON.stringify(blocosDoPrompt('luna')),
      'blocos luna-v2': JSON.stringify(blocosDoPrompt('luna-v2')),
      'contexto temporal': montarContextoTemporal(),
      'régua de formatura': blocoElegibilidadeFormatura(),
      'persona aula': AGENTE_AULA, 'persona recontato': AGENTE_RECONTATO, 'persona campanha': AGENTE_CAMPANHA_DIRETA,
      'instrução da aula': INSTRUCAO_AULA_PILOTO,
      'ferramentas': JSON.stringify(FERRAMENTAS), 'descrições v2': JSON.stringify(DESCRICOES_V2),
    };
  });

  it('régua de formatura, personas, blocos e ferramentas', () => {
    for (const [nome, texto] of Object.entries(textos)) {
      expect(texto.length, nome).toBeGreaterThan(50);
      expect(ANTIGO.test(texto), nome).toBe(false);
    }
  });

  it('a régua segue dizendo quem decide o prazo', () => {
    expect(textos['régua de formatura']).toContain('o código interpreta a data e decide o prazo');
  });
});
