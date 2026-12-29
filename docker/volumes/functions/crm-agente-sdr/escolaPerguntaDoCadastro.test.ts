// As perguntas prontas da Escola e o "não" a cada uma (29/12/2026, chave escola_pergunta_do_cadastro).
import { describe, expect, it } from 'vitest';
import { avaliarFicha } from './fichaAtendimento';
import { LINHA_NAO_A_PERGUNTA_DO_CADASTRO, LINHA_NAO_SEM_DATA, perguntaProntaDaFicha, voltaPorEtapa } from './promptPorEtapa';

const pergunta = (cadastro: string | null, coleta: object = {}) => perguntaProntaDaFicha(avaliarFicha({ cadastro, jornada: { coleta } } as any))?.pergunta ?? null;

describe('cada opção de "Eu sou" do formulário da Escola', () => {
  it('marcou uma profissão: confirma a conclusão daquela graduação', () => {
    expect(pergunta('Médico Veterinário (a)')).toBe('só me confirma, sua graduação em Medicina Veterinária está concluída?');
    for (const v of ['Zootecnista', 'Engenheiro Agrônomo', 'Engenheiro de produção', 'Engenheiro de Alimentos', 'Advogado (a)', 'Biólogo']) {
      expect(pergunta(v), v).toMatch(/^só me confirma, sua graduação em .+ está concluída\?$/);
    }
  });
  it('marcou que estuda ou que não tem formação: a pergunta aprovada em 22/12', () => {
    for (const v of ['Na faculdade entre o 9º e 10º Período', 'Na faculdade do 1º ao 8º período']) expect(pergunta(v), v).toBe('Vi que vc ainda está na faculdade. Qual curso vc faz e quando se forma?');
    expect(pergunta('Não possuo formação')).toBe('Vi que vc ainda não tem graduação. Está cursando alguma?');
  });
  it('não diz qual é a graduação: fica a pergunta de sempre', () => {
    for (const v of ['Sou formado em outra área', 'Administrador / Contador', null]) expect(pergunta(v), String(v)).toBeNull();
  });
});

it('o "não" à pergunta do formulário só muda com a chave', () => {
  const escola = { reuniaoMarcada: false, cursoComArtigo: 'da pós', leadDaEscola: true, fluxoDoLink: true, fluxoContinuo: true, perguntaQuandoSeForma: true };
  const h = [{ role: 'user' as const, content: 'Ainda não' }];
  expect(voltaPorEtapa(h, escola).bloco).not.toContain(LINHA_NAO_A_PERGUNTA_DO_CADASTRO);
  expect(voltaPorEtapa(h, { ...escola, perguntaDoCadastro: true }).bloco).toContain(`${LINHA_NAO_SEM_DATA}\n${LINHA_NAO_A_PERGUNTA_DO_CADASTRO}`);
});
