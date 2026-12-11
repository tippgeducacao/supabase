import { describe, expect, it } from 'vitest';
import { instrucaoDaObjecao, respostaDaObjecao, type LinhaDaObjecao } from './objecoesPorTipo';
import { descricoesPorEtapa } from './promptPorEtapa';
import { rebateSemHorario } from './regrasV2';

// Horário recusado não volta como CTA (11/12/2026, conversa real). A IA ofereceu 10h e 13h30; o lead respondeu
// "nenhum desses horários eu consigo hoje, trabalho das 12h até as 17h" e ouviu "hoje às 10h ou 13h30 ainda estão
// livres. qual fica melhor pra vc?". A agenda tinha 17h e 17h30 e não foi consultada: a resposta da objeção de
// tempo fechava sempre no horário já oferecido.
const AGORA = Date.parse('2026-12-11T11:39:00Z'); // sexta 11/12/2026, 8h39 em Brasília
const TEMPO: LinhaDaObjecao = {
  chave: 'objecao_tempo',
  argumento: '{{nome}}, entendo a correria. a conversa com o monitor é rápida, uns 10 minutos, e vc já decide se faz sentido ou não.',
  sobre_a_reuniao: null,
  cta: 'qual período fica melhor pra vc, de manhã ou no fim do dia?',
  fecho: 'convite',
};
const oferta = (horarios: string[]) => ({ role: 'user', content: [{ type: 'tool_result', content: JSON.stringify({
  slots_raw: horarios.map((horario) => ({ data: '2026-12-11', horario, vendedor_id: 'v1' })) }) }] });
const situacao = (historico: unknown[]) => ({ conviteFeito: true, reuniaoMarcada: false, historico: historico as any, agora: AGORA });

describe('objeção de tempo depois de uma oferta de horário', () => {
  it('não repete os horários que o lead acabou de recusar: fecha na pergunta do período', () => {
    const r = respostaDaObjecao(TEMPO, situacao([oferta(['10:00', '13:30'])]));
    expect(r.origem_cta).toBe('horario_recusado');
    expect(r.texto).not.toMatch(/10h|13h30/);
    expect(r.texto.endsWith(TEMPO.cta)).toBe(true);
    expect(r.texto.match(/\?/g)).toHaveLength(1);
  });

  it('a instrução manda consultar a agenda na janela que ele disse e proíbe repetir os recusados', () => {
    const instrucao = instrucaoDaObjecao('horario_recusado');
    expect(instrucao).toMatch(/não repita nenhum/);
    expect(instrucao).toMatch(/consulta_disponibilidade/);
    expect(instrucao).toMatch(/horario_inicio_desejado ou periodo_desejado/);
  });

  it('sem oferta anterior, a objeção de tempo segue como era: o CTA da linha', () => {
    expect(respostaDaObjecao(TEMPO, situacao([])).origem_cta).toBe('da_objecao');
  });

  it('as outras objeções continuam fechando no horário já oferecido', () => {
    const r = respostaDaObjecao({ ...TEMPO, chave: 'objecao_duvida' }, situacao([oferta(['10:00', '13:30'])]));
    expect(r.origem_cta).toBe('horario_oferecido');
    expect(r.texto).toMatch(/10h/);
  });

  it('a trava do rebate aceita a pergunta do período: não devolve a resposta pedindo horário', () => {
    const r = respostaDaObjecao(TEMPO, situacao([oferta(['10:00', '13:30'])]));
    expect(rebateSemHorario(r.texto, [])).toBe(false);
  });
});

describe('quem diz quando pode está escolhendo horário, não objetando', () => {
  const descricao = (nome: string) => descricoesPorEtapa([{ name: nome, description: '' }])[0].description ?? '';

  it('a descrição das objeções manda a janela do lead para a agenda', () => {
    expect(descricao('consulta_objecoes')).toMatch(/quando pode ou quando não pode[^.]*\)\s*não está sem tempo: está escolhendo horário/);
    expect(descricao('consulta_objecoes')).toMatch(/consulta_disponibilidade na janela que ele disse/);
  });

  it('a descrição da agenda manda consultar na janela e não repetir os recusados', () => {
    expect(descricao('consulta_disponibilidade')).toMatch(/consulte de novo nessa janela/);
    expect(descricao('consulta_disponibilidade')).toMatch(/nunca repita os horários que ele recusou/);
  });
});
