import { beforeAll, describe, expect, it, vi } from 'vitest';
import { consultarCursosLivresVenda } from './cursosLivresVenda';
import { portfolioJaEnviado } from './indicacaoPortfolio';
import { linhaDoCurso } from './linhaDaMatriz';
import { CANNABIS_MULTIPROFISSIONAL, CANNABIS_VETERINARIA, formacaoConhecida, opcoesDeCannabis, trocarPelaMultiprofissional } from './posDoMesmoTema';

let alternativasPelaTabela: typeof import('./compatibilidadeCurso').alternativasPelaTabela;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => '' } });
  ({ alternativasPelaTabela } = await import('./compatibilidadeCurso'));
});

const TABELA = [
  { pos_graduacao: 'Cannabis Medicinal', pode_fazer: 'Medicina Veterinária', parcialmente_aceitas: '—' },
  { pos_graduacao: CANNABIS_MULTIPROFISSIONAL.nome, pode_fazer: 'Farmácia; Enfermagem; Biomedicina; Biologia; Odontologia; Nutrição; Fisioterapia; Psicologia; Direito; Engenharia Agronômica; Agronomia; Medicina; Medicina Veterinária', parcialmente_aceitas: 'Outras graduações (a elegibilidade é confirmada com a Secretaria)' },
  { pos_graduacao: 'Produção de Suínos', pode_fazer: 'Zootecnia; Biologia', parcialmente_aceitas: null },
];
const reprovado = (formacao: string) => ({
  formacao_identificada: formacao, e_medico_veterinario: false, curso_solicitado: 'Cannabis Medicinal Veterinária',
  pode_cursar: false, compativel: false, curso_alternativo: null, curso_alternativo_recomendado: false,
});

describe('Cannabis: a formação define qual das duas pós (biólogo dispensado em 30/12/2026)', () => {
  it('quem disse só o tema e não é veterinário vai para a multiprofissional', () => {
    expect(trocarPelaMultiprofissional(CANNABIS_VETERINARIA.id, 'cannabis', 'Biologia')).toBe(true);
    expect(trocarPelaMultiprofissional(CANNABIS_VETERINARIA.id, 'cannabis', 'Medicina Veterinária')).toBe(false);
    expect(trocarPelaMultiprofissional(CANNABIS_VETERINARIA.id, 'cannabis', '')).toBe(false);
    expect(trocarPelaMultiprofissional(CANNABIS_VETERINARIA.id, 'cannabis veterinária', 'Biologia')).toBe(false);
    expect(trocarPelaMultiprofissional('outra', 'cannabis', 'Biologia')).toBe(false);
  });

  it('lê a formação da ficha antes do cadastro, e "formado" não é formação', () => {
    expect(formacaoConhecida({ formacao_academica: 'Zootecnia', jornada: { coleta: { graduacao: 'Biologia' } } })).toBe('Biologia');
    expect(formacaoConhecida({ formacao_academica: 'Farmácia', jornada: { coleta: { graduacao: 'formado' } } })).toBe('Farmácia');
    expect(formacaoConhecida({ formacao_academica: 'Formado' })).toBe('');
    expect(formacaoConhecida(null)).toBe('');
  });

  it('a pergunta "curso livre ou pós?" traz só a pós que serve a ele', () => {
    expect(opcoesDeCannabis('Biologia').opcoes).toEqual(['Curso de Cannabis Medicinal (curso livre)', `Pós em ${CANNABIS_MULTIPROFISSIONAL.nome}`]);
    expect(opcoesDeCannabis('Médica Veterinária').opcoes[1]).toBe('Pós em Cannabis Medicinal Veterinária');
    expect(consultarCursosLivresVenda('cannabis')).toMatchObject({ status: 'produto_ambiguo', opcoes: expect.arrayContaining([expect.stringContaining('Multiprofissional')]) });
  });

  it('o nome acha a linha certa da tabela', () => {
    const nome = (c: string) => linhaDoCurso(TABELA, c)?.pos_graduacao;
    for (const c of ['cannabis', 'Cannabis Medicinal', 'PÓS | CANNABIS MEDICINAL VETERINÁRIA']) expect(nome(c)).toBe('Cannabis Medicinal');
    for (const c of ['Cannabis Medicinal Multiprofissional', 'CANNABIS MEDICINAL PARA ATUAÇÃO MULTIPROFISSIONAL']) {
      expect(nome(c) ?? CANNABIS_MULTIPROFISSIONAL.nome).toBe(CANNABIS_MULTIPROFISSIONAL.nome);
    }
    expect(nome('Suínos')).toBe('Produção de Suínos');
  });

  it('pediu a veterinária sem ser veterinário: oferece a multiprofissional em vez de encerrar', () => {
    const r = alternativasPelaTabela(reprovado('Biologia'), TABELA);
    expect(r).toMatchObject({ pode_cursar: false, curso_alternativo: CANNABIS_MULTIPROFISSIONAL.nome, curso_alternativo_recomendado: true });
    expect(r.instrucao).toContain('NÃO encerre nem pause');
    expect(alternativasPelaTabela(reprovado('Administração'), TABELA).curso_alternativo).toBe(CANNABIS_MULTIPROFISSIONAL.nome);
  });

  it('sem graduação que valha (curso técnico): segue a despedida de sempre', () => {
    expect(alternativasPelaTabela(reprovado('Pedagogia'), TABELA).curso_alternativo).toBe(CANNABIS_MULTIPROFISSIONAL.nome);
    const r = alternativasPelaTabela(reprovado('Técnico em Agropecuária'), TABELA);
    expect(r.curso_alternativo).toBeNull();
    expect(r.instrucao).toContain('exclusiva para médicos veterinários');
  });

  it('portfólio que o sistema mandou para quem veio do Instagram conta como enviado', () => {
    const nota = '[INSTAGRAM] Esta pessoa veio do direct. O sistema está enviando agora o portfólio em PDF ("x.pdf").';
    expect(portfolioJaEnviado([{ role: 'assistant', content: nota }])).toBe(true);
    expect(portfolioJaEnviado([{ role: 'user', content: nota }])).toBe(false);
  });
});
