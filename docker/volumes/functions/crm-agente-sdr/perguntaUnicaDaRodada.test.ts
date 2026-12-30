import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { criarPerguntaUnica, INSTRUCAO_OBJECAO_COM_HORARIO } from './perguntaUnicaDaRodada';

const PERGUNTA = 'Qual período fica melhor pra vc, de manhã ou no fim do dia?';
const objecao = () => ({ id: 'o', resposta_objecao: `entendo a correria. são uns 10 minutos. ${PERGUNTA}`, pergunta_final: PERGUNTA, origem_cta: 'da_objecao', instrucao: 'termine na pergunta' });
const agenda = (slots: unknown[] = [{ data: '2026-12-31', horario: '09:00' }]) => ({ id: 'a', resultado: 'Horários: 9h', slots_raw: slots });

describe('uma pergunta por resposta: objeção e agenda na mesma rodada', () => {
  it('agenda depois (caso real, final 3655): o retorno da agenda diz qual pergunta sai', () => {
    const f = criarPerguntaUnica();
    expect(f(objecao())).toEqual(objecao());
    expect(String(f(agenda()).resultado)).toMatch(/única pergunta[\s\S]*sem a pergunta "Qual período fica melhor/);
  });
  it('agenda antes: o argumento chega sem a pergunta dele', () => {
    const f = criarPerguntaUnica();
    expect(f(agenda())).toEqual(agenda());
    const r = f(objecao());
    expect(r.resposta_objecao).toBe('entendo a correria. são uns 10 minutos.');
    expect(r.instrucao).toBe(INSTRUCAO_OBJECAO_COM_HORARIO);
    expect(r).not.toHaveProperty('pergunta_final');
  });
  it('sem horário na agenda, só uma das duas, ou objeção sem pergunta: nada muda', () => {
    const vazia = criarPerguntaUnica(); vazia(objecao());
    expect(vazia(agenda([]))).toEqual(agenda([]));
    expect(criarPerguntaUnica()(agenda())).toEqual(agenda());
    const f = criarPerguntaUnica(); const despedida = { resposta_objecao: 'sucesso na sua pós!', origem_cta: 'despedida' };
    expect(f(despedida)).toEqual(despedida);
    expect(f(agenda())).toEqual(agenda());
  });
  it('objeção que já fecha nos horários da agenda fica inteira', () => {
    const f = criarPerguntaUnica(); f(agenda());
    const r = { ...objecao(), origem_cta: 'horario_da_agenda', slots_raw: [{}] };
    expect(f(r)).toEqual(r);
  });
  it('a rodada do agente passa cada retorno por aqui, e a objeção diz qual é a pergunta dela', () => {
    const ler = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
    expect(ler('./index.ts')).toContain('comPerguntaUnica(await executarFerramenta(tu, ctx)');
    expect(ler('./tools.ts')).toContain('pergunta_final: comNomeDoLead(r.cta, ctx.nome)');
  });
});
