// Trava de 08/12/2026 (lead final 7872): o CRM sabia que ele era médico veterinário, mas a resposta do
// formulário estava em `leads.area_interesse` (leads antigos), com `leads.profissao` vazia. A ficha saiu
// "sem cadastro" e a IA perguntou "qual é a sua graduação?" em vez de só confirmar a conclusão.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { avaliarFicha, cadastroDoLead, grupoDoCadastro } from './fichaAtendimento.ts';

describe('cadastro do lead: profissão ou, nos leads antigos, área de interesse', () => {
  it('profissão preenchida continua valendo', () => {
    expect(cadastroDoLead({ profissao: 'Zootecnista', area_interesse: 'Médico Veterinário (a)' })).toBe('Zootecnista');
  });

  it('profissão vazia: vale a resposta de formulário guardada em área de interesse', () => {
    for (const [area, grupo] of [
      ['Médico Veterinário (a)', 'profissao'], ['Zootecnista', 'profissao'], ['Engenheiro Agrônomo', 'profissao'],
      ['Biólogo', 'profissao'], ['Engenheiro de Alimentos', 'profissao'], ['Advogado (a)', 'profissao'],
      ['Estudante da área', 'estudante'], ['Na faculdade do 1º ao 8º período', 'estudante'],
      ['estou_cursando_medicina_veterinária', 'estudante'],
      ['Não possuo formação', 'vago'], ['Sou formado em outra área', 'vago'],
    ] as const) {
      const cadastro = cadastroDoLead({ profissao: null, area_interesse: area });
      expect(cadastro, area).toBe(area);
      expect(grupoDoCadastro(cadastro).grupo, area).toBe(grupo);
    }
  });

  it('área de interesse com nome de curso, prazo ou lixo não vira cadastro', () => {
    for (const area of [
      'Clínica Médica de Bovinos T2', 'Cirurgia de Bovinos', 'Nutrição e Formulação de Dietas',
      'Reprodução, Nutrição e Gestão de Bovinos T6', 'Cooperativismo e Crédito Rural T3',
      'SANIDADE AVÍCOLA ONLINE/SEMI T4', 'De 1 à 3 Anos', 'Menos de 1 Ano', 'Mais de 3 anos',
      'Não informado', 'Não identificado', '...', '{contactfield=eu_sou}', 'Administrador / Contador', '',
    ]) {
      expect(cadastroDoLead({ profissao: '', area_interesse: area }), area).toBeNull();
    }
  });

  it('profissão respondida vale, mesmo que a ficha não a reconheça: a resposta antiga não volta (22/12/2026)', () => {
    for (const profissao of ['Administrador / Contador', 'Gestão de Pessoas', 'Não possuo formação']) {
      expect(cadastroDoLead({ profissao, area_interesse: 'Médico Veterinário (a)' })).toBe(profissao);
    }
  });

  it('"Não informado" não é resposta: vale a área de interesse reconhecida', () => {
    expect(cadastroDoLead({ profissao: 'Não informado', area_interesse: 'Médico Veterinário (a)' })).toBe('Médico Veterinário (a)');
    expect(cadastroDoLead({ profissao: 'Não informado', area_interesse: 'Cirurgia de Bovinos' })).toBe('Não informado');
  });

  it('sem lead, sem cadastro', () => {
    expect(cadastroDoLead(null)).toBeNull();
    expect(cadastroDoLead({})).toBeNull();
  });

  it('o caso do print: a ficha pede só a confirmação da conclusão', () => {
    const cadastro = cadastroDoLead({ profissao: null, area_interesse: 'Médico Veterinário (a)' });
    const a = avaliarFicha({ cadastro, jornada: {} });
    expect(a.grupo).toBe('profissao');
    expect(a.perguntaConfirmacaoFormacao).toBe('só me confirma, sua graduação em Medicina Veterinária está concluída?');
  });

  it('a leitura do CRM pede as duas colunas e passa pelo cadastroDoLead', () => {
    const fonte = readFileSync(fileURLToPath(new URL('./fichaAtendimento.ts', import.meta.url)), 'utf8');
    expect(fonte.match(/select\('profissao, area_interesse/g)?.length).toBe(2);
    expect(fonte).not.toMatch(/select\('profissao'\)/);
  });
});
