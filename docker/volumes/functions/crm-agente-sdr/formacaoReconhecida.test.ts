import { describe, expect, it } from 'vitest';
import { encontrarFormacao, FORMACOES_OFICIAIS } from './formacaoReconhecida.ts';
import { grupoDoCadastro } from './fichaAtendimento.ts';

describe('a graduação do cadastro é reconhecida, nunca adivinhada (29/12/2026)', () => {
  it.each(['Médico (a)', 'médico_(a)', 'Médico', 'Medicina'])('%s é Medicina, não Medicina Veterinária', (nome) => {
    expect(grupoDoCadastro(nome)).toEqual({ grupo: 'profissao', profissao: 'Medicina' });
  });

  it.each([
    ['Médico Veterinário (a)', 'Medicina Veterinária'], ['médico_veterinário_(a)', 'Medicina Veterinária'],
    ['medico_veterinário(a)_formado(a)', 'Medicina Veterinária'], ['Bacharelado em Medicina Veterinária', 'Medicina Veterinária'],
    ['Zootecnista', 'Zootecnia'], ['Engenheiro Agrônomo', 'Agronomia'], ['Engenharia Agronômica', 'Agronomia'],
    ['Biólogo', 'Biologia'], ['Licenciatura em Ciências Biológicas', 'Biologia'], ['Advogado (a)', 'Direito'],
    ['Engenheiro de Alimentos', 'Engenharia de Alimentos'], ['engenheiro_de_produção', 'Engenharia de Produção'],
  ])('%s continua sendo %s', (nome, oficial) => {
    expect(encontrarFormacao(nome)).toBe(oficial);
  });

  it.each(['Engenheiro de Pesca', 'Engenharia Civil', 'Engenharia Ambiental', 'Engenharia', 'Tecnologia de Alimentos',
    'Auxiliar Veterinário', 'Técnico em Veterinária', 'Gestão da Qualidade', 'Medicina Veterinária e Zootecnia', 'Nutrição'])(
    '%s não vira a formação mais parecida: a IA pergunta', (nome) => {
      expect(FORMACOES_OFICIAIS).not.toContain(encontrarFormacao(nome));
      expect(grupoDoCadastro(nome).grupo).toBe('desconhecido');
    });

  it('estudante, outra área e sem formação seguem nos grupos deles', () => {
    expect(grupoDoCadastro('Na faculdade do 1º ao 8º período').grupo).toBe('estudante');
    expect(grupoDoCadastro('Estudante da área').grupo).toBe('estudante');
    expect(grupoDoCadastro('Sou formado em outra área').grupo).toBe('vago');
    expect(grupoDoCadastro('Não possuo formação').grupo).toBe('vago');
  });
});
