import { describe, expect, it } from 'vitest';
import { nomeDaPosParaProfessor } from './nomeDaPos';

// Nomes de ped_pos_graduacoes em 30/12/2026 (os 12 que mudam estão aqui, por família) e casos de borda
// inventados, separados abaixo. A função SQL public.ped_pos_nome_para_professor foi conferida com os
// mesmos casos no banco.
describe('nome da pós para o professor', () => {
  it.each([
    ['MBA em Postura Comercial', 'Postura Comercial'],
    ['MBA em Gestão de Pessoas e RH em Cooperativas', 'Gestão de Pessoas e RH em Cooperativas'],
    ['MBA em Liderança e Inteligência Artificial no Agronegócio', 'Liderança e Inteligência Artificial no Agronegócio'],
    ['Comportamento e Bem-Estar de Animais de Produção 2026.03', 'Comportamento e Bem-Estar de Animais de Produção'],
    ['Comportamento e Bem-Estar de Animais de Companhia e Silvestres 2027', 'Comportamento e Bem-Estar de Animais de Companhia e Silvestres'],
    ['Clínica Médica e Cirúrgica de Bovinos 2027', 'Clínica Médica e Cirúrgica de Bovinos'],
  ])('nome real: %s → %s', (entrada, esperado) => {
    expect(nomeDaPosParaProfessor(entrada)).toBe(esperado);
  });

  it.each([
    ['Pós-Graduação em Medicina Felina', 'Medicina Felina'],
    ['PÓS-GRADUAÇÃO EM MEDICINA FELINA 2026.1', 'MEDICINA FELINA'],
    ['Medicina Felina — 2026.03', 'Medicina Felina'],
    ['Medicina Felina - 2027', 'Medicina Felina'],
    ['Gestão da Qualidade ISO 9001', 'Gestão da Qualidade ISO 9001'],
  ])('borda (inventado): %s → %s', (entrada, esperado) => {
    expect(nomeDaPosParaProfessor(entrada)).toBe(esperado);
  });

  it('deixa como está o nome que não tem prefixo nem edição', () => {
    expect(nomeDaPosParaProfessor('PISCICULTURA E PRODUÇÃO DE TILÁPIA')).toBe('PISCICULTURA E PRODUÇÃO DE TILÁPIA');
    expect(nomeDaPosParaProfessor('Gestão na Pecuária Leiteira')).toBe('Gestão na Pecuária Leiteira');
    expect(nomeDaPosParaProfessor('GESTÃO DA INDÚSTRIA DE ALIMENTOS - ÊNFASE EM TECNOLOGIA E INTELIGÊNCIA ARTIFICIAL'))
      .toBe('GESTÃO DA INDÚSTRIA DE ALIMENTOS - ÊNFASE EM TECNOLOGIA E INTELIGÊNCIA ARTIFICIAL');
  });

  it('não devolve vazio: sobrando nada, fica o original', () => {
    expect(nomeDaPosParaProfessor('2027')).toBe('2027');
    expect(nomeDaPosParaProfessor('')).toBe('');
    expect(nomeDaPosParaProfessor(null)).toBe('');
    expect(nomeDaPosParaProfessor(undefined)).toBe('');
  });
});
