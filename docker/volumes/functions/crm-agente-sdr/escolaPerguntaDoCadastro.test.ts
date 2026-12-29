// As perguntas prontas da Escola e o "não" a cada uma (29/12/2026, chave escola_pergunta_do_cadastro).
import { describe, expect, it, vi } from 'vitest';
import { perguntaPeloCadastro } from './escolaNaRodada';
import { avaliarFicha } from './fichaAtendimento';
import { formacaoPendente } from './followupFormacaoPendente';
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
  it('não diz qual é a graduação: o cadastro não monta a confirmação', () => {
    for (const v of ['Sou formado em outra área', 'Administrador / Contador', null]) expect(pergunta(v), String(v)).toBeNull();
  });
});

it('o "não" à pergunta do formulário só muda com a chave', () => {
  const escola = { reuniaoMarcada: false, cursoComArtigo: 'da pós', leadDaEscola: true, fluxoDoLink: true, fluxoContinuo: true, perguntaQuandoSeForma: true };
  const h = [{ role: 'user' as const, content: 'Ainda não' }];
  expect(voltaPorEtapa(h, escola).bloco).not.toContain(LINHA_NAO_A_PERGUNTA_DO_CADASTRO);
  expect(voltaPorEtapa(h, { ...escola, perguntaDoCadastro: true }).bloco).toContain(`${LINHA_NAO_SEM_DATA}\n${LINHA_NAO_A_PERGUNTA_DO_CADASTRO}`);
});

describe('formado em outra área: a graduação e a conclusão numa pergunta só', () => {
  const JUNTAS = 'Me conta uma coisa: qual é a sua graduação, e vc já se formou?';
  const banco = (ligada: boolean, profissao: string) => {
    const q: any = new Proxy({}, { get: (_t, k) => k === 'then' ? undefined
      : k === 'maybeSingle' || k === 'single' ? async () => ({ data: { escola_pergunta_do_cadastro: ligada, formacao_academica: profissao, jornada: {} }, error: null }) : () => q });
    return { from: () => q, rpc: async () => ({ data: null, error: null }) };
  };
  it('com a chave, junta; sem a chave, a pergunta de sempre', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const v of ['Sou formado em outra área', 'Administrador / Contador']) {
      expect(await perguntaPeloCadastro(banco(true, v), { telefone: '5546999990000' }), v).toBe(JUNTAS);
      expect(await perguntaPeloCadastro(banco(false, v), { telefone: '5546999990000' }), v).toBeNull();
    }
  });
  it('sem resposta, o follow-up repete as duas, sem falar em horário', () => {
    expect(formacaoPendente({ historico: [{ role: 'user', content: 'Receber meu link' }, { role: 'assistant', content: JUNTAS }] as any, agora: Date.now(), nome: 'Ana', jaRetomada: false, daEscola: true }))
      .toEqual({ situacao: 'perguntar', comHorario: false, fala: 'Ana, me conta uma coisa: qual é a sua graduação, e vc já se formou?' });
  });
});
