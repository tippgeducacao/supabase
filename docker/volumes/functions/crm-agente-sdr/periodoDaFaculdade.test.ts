// Trava de 29/12/2026: o estudante que marcou o período na LP ouve a pergunta com ele.
import { describe, expect, it, vi } from 'vitest';
import { avaliarFicha } from './fichaAtendimento';
import { perguntaSemAbertura } from './perguntaDeConclusao';
import { periodoDoEstudante, periodoQueVale } from './periodoDaFaculdade';
import { perguntaProntaDaFicha } from './promptPorEtapa';

const FINAL = 'Na faculdade entre o 9º e 10º período';
const COMECO = 'Na faculdade do 1º ao 8º período';
const pergunta = (cadastro: string, periodoFaculdade: string | null, coleta = {}) =>
  perguntaProntaDaFicha(avaliarFicha({ cadastro, periodoFaculdade, jornada: { coleta } }))?.pergunta ?? null;

describe('a pergunta do estudante', () => {
  it('cita o período; sem ele, a de sempre', () => {
    expect(pergunta(FINAL, '10º período')).toBe('Vi que vc está no 10º período. Qual curso vc faz e quando se forma?');
    expect(pergunta(COMECO, '3º período')).toBe('Vi que vc está no 3º período. Qual curso vc faz e quando se forma?');
    expect(pergunta(FINAL, null)).toBe('Vi que vc ainda está na faculdade. Qual curso vc faz e quando se forma?');
  });
  it('só para estudante, e só até ele responder', () => {
    expect(pergunta('Médico Veterinário (a)', '10º período')).toBe('só me confirma, sua graduação em Medicina Veterinária está concluída?');
    expect(pergunta('Sou formado em outra área', '10º período')).toBeNull();
    expect(pergunta(FINAL, '10º período', { graduacao: 'Zootecnia' })).toBeNull();
  });
  it('emendada noutra fala, vira uma frase só', () => {
    expect(perguntaSemAbertura(pergunta(FINAL, '10º período')!)).toBe('vi que vc está no 10º período, qual curso vc faz e quando se forma?');
  });
});

describe('a resposta do formulário', () => {
  it('não vale quando não combina com o "Eu sou" mais novo, nem quando não é um período', () => {
    expect(periodoQueVale('10º período', FINAL)).toBe('10º período');
    expect(periodoQueVale('8º período', COMECO)).toBe('8º período');
    expect(periodoQueVale('5º período', 'Estudante da área')).toBe('5º período');
    expect(periodoQueVale('8º período', FINAL)).toBeNull();
    expect(periodoQueVale('10º período', COMECO)).toBeNull();
    for (const v of [null, '', 'último', '0º período']) expect(periodoQueVale(v, FINAL), String(v)).toBeNull();
  });
  it('chave desligada ou leitura com erro: segue sem o período', async () => {
    const banco = (ligada: boolean, falha = false) => {
      const de = (t: string): any => { const q: any = { select: () => q, eq: () => q, gte: () => q, in: () => q, order: () => q, limit: () => q,
        maybeSingle: async () => t === 'crm_campo_valores' ? (falha ? { data: null, error: { message: 'fora' } } : { data: { value_text: '10º período' }, error: null })
          : { data: { pergunta_com_periodo: ligada }, error: null } }; q.single = q.maybeSingle; return q; };
      return { from: de };
    };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = { telefone: '5546999990000', leadId: 'l1' };
    expect(await periodoDoEstudante(banco(true), ctx, FINAL)).toBe('10º período');
    expect(await periodoDoEstudante(banco(false), ctx, FINAL)).toBeNull();
    expect(await periodoDoEstudante(banco(true, true), ctx, FINAL)).toBeNull();
  });
});
