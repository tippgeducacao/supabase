// Trava de 22/12/2026: quem marcou no formulário que está na faculdade, ou que não tem formação, não ouve "qual é a
// sua graduação e vc já concluiu?". Texto aprovado pelo Gustavo.
import { describe, expect, it } from 'vitest';
import { FALTA_CONCLUSAO, FALTA_GRADUACAO, FALTA_TER_GRADUACAO, oQueFalta, perguntaDeGraduacaoNaFala, prepararAvaliacao } from './avaliacaoPelaFicha';
import { avaliarFicha, type FichaCarregada, type Jornada } from './fichaAtendimento';
import type { Msg } from './historico';
import { PERGUNTA_CURSO_E_DATA, PERGUNTA_ESTUDANTE_DO_CADASTRO, PERGUNTA_SEM_FORMACAO_DO_CADASTRO, perguntaSemAbertura } from './perguntaDeConclusao';
import { checkpoint, perguntaProntaDaFicha } from './promptPorEtapa';
import { graduacaoConhecida, proximoPassoDaColeta } from './proximoPassoColeta';
import { DESCRICOES_V2 } from './tools-luna-v2';
import { V2_ELEGIBILIDADE } from './prompts-luna-v2';
import { respondeAPerguntaDeGraduacao } from './situacaoDaFormacao';

const FACULDADE = 'Na faculdade - 9º e 10º Período';
const SEM = 'Não possuo formação';
const ficha = (cadastro: string | null, coleta: Jornada['coleta'] = {}): FichaCarregada => {
  const entrada = { cadastro, jornada: { coleta } };
  return { entrada, avaliacao: avaliarFicha(entrada), texto: '' };
};
const falta = (cadastro: string | null, coleta: Jornada['coleta'] = {}, doCrm: string | null = null) =>
  oQueFalta(prepararAvaliacao(ficha(cadastro, coleta), doCrm, 'X'), coleta?.graduacao ?? '');

describe('a pergunta leva em conta o que ele marcou no formulário', () => {
  it('os textos são os aprovados', () => {
    expect(PERGUNTA_ESTUDANTE_DO_CADASTRO).toBe('Vi que vc ainda está na faculdade. Qual curso vc faz e quando se forma?');
    expect(PERGUNTA_SEM_FORMACAO_DO_CADASTRO).toBe('Vi que vc ainda não tem graduação. Está cursando alguma?');
  });
  it('a verificação de compatibilidade devolve a pergunta do formulário', () => {
    expect(falta(FACULDADE)).toEqual({ falta: [FALTA_GRADUACAO, FALTA_CONCLUSAO], pergunta: PERGUNTA_ESTUDANTE_DO_CADASTRO });
    expect(falta(SEM)).toEqual({ falta: [FALTA_TER_GRADUACAO], pergunta: PERGUNTA_SEM_FORMACAO_DO_CADASTRO });
  });
  it('disse que cursa e falta o resto: curso e data numa pergunta só, sem repetir o "vi que"', () => {
    expect(falta(SEM, { graduacao_concluida: 'cursando' })?.pergunta).toBe(PERGUNTA_CURSO_E_DATA);
    expect(falta(FACULDADE, { graduacao_concluida: 'cursando' })?.pergunta).toBe(PERGUNTA_CURSO_E_DATA);
  });
  it('o que ele disse na conversa vale mais que o formulário', () => {
    for (const cadastro of [FACULDADE, SEM]) {
      expect(ficha(cadastro, { graduacao: 'Zootecnia' }).avaliacao.perguntaDoCadastro).toBeNull();
      expect(ficha(cadastro, { graduacao_concluida: 'sim' }).avaliacao.perguntaDoCadastro).toBeNull();
    }
  });
  it('os outros cadastros seguem com a pergunta de sempre', () => {
    for (const cadastro of [null, 'Não informado', 'Médico Veterinário (a)', 'Administrador / contador']) {
      expect(ficha(cadastro).avaliacao.perguntaDoCadastro, String(cadastro)).toBeNull();
    }
  });
});

describe('a pergunta chega à IA e a resposta vale', () => {
  const leitura = { etapa: 'qualificacao', convite: false, convite_de: [], lead_quer_horario: false, formacao: 'pendente', reuniao_marcada: false } as never;
  it.each([[FACULDADE, PERGUNTA_ESTUDANTE_DO_CADASTRO], [SEM, PERGUNTA_SEM_FORMACAO_DO_CADASTRO]])('%s: vai pronta na SITUAÇÃO', (cadastro, pergunta) => {
    const s = checkpoint(leitura, null, perguntaProntaDaFicha(ficha(cadastro).avaliacao));
    expect(s).toContain(`Pergunta pronta: "${pergunta}"`);
    expect(s).toContain('em parte no formulário');
    expect(s).not.toContain('null');
  });
  it('a regra da formação manda usar a pergunta pronta, seja qual for', () => {
    expect(V2_ELEGIBILIDADE).toContain('Se a SITUAÇÃO traz a pergunta pronta, faça essa.');
  });
  it('o "não" que responde vale como sem graduação', () => {
    const conversa = [{ role: 'assistant', content: PERGUNTA_SEM_FORMACAO_DO_CADASTRO }, { role: 'user', content: 'não' }] as Msg[];
    expect(respondeAPerguntaDeGraduacao(conversa)).toBe(true);
  });
  it('emendada noutra fala, e repetida no follow-up, vira uma frase só', () => {
    expect(perguntaSemAbertura(PERGUNTA_ESTUDANTE_DO_CADASTRO)).toBe('vi que vc ainda está na faculdade, qual curso vc faz e quando se forma?');
    expect(perguntaDeGraduacaoNaFala(PERGUNTA_ESTUDANTE_DO_CADASTRO)).toBe('Qual curso vc faz e quando se forma?');
    expect(perguntaDeGraduacaoNaFala(PERGUNTA_SEM_FORMACAO_DO_CADASTRO)).toBe('vi que vc ainda não tem graduação, está cursando alguma?');
  });
  it('"não" fecha: a regra não exige mais que ele diga que nunca cursou', () => {
    expect(V2_ELEGIBILIDADE).toContain('não tem graduação nem está cursando uma');
    expect(`${V2_ELEGIBILIDADE}${DESCRICOES_V2.pausa_ia.descricao}`).not.toMatch(/nunca (?:ter )?curs/);
  });
  it('"sim, estou cursando" sem dizer o curso: o passo pede curso e data juntos; com o curso conhecido, só a data', () => {
    const agora = new Date('2026-12-22T15:00:00Z');
    const cursa = { graduacao_concluida: 'cursando' };
    expect(proximoPassoDaColeta(cursa, agora, false, true)).toContain(PERGUNTA_CURSO_E_DATA);
    expect(proximoPassoDaColeta({ ...cursa, tempo_formacao: '5º período' }, agora, false, true)).toContain(PERGUNTA_CURSO_E_DATA);
    expect(proximoPassoDaColeta(cursa, agora)).not.toContain(PERGUNTA_CURSO_E_DATA);
    expect(graduacaoConhecida(ficha(SEM))).toBe(false);
    expect(graduacaoConhecida(ficha(FACULDADE))).toBe(false);
    expect(graduacaoConhecida(ficha('Médico Veterinário (a)'))).toBe(true);
    expect(graduacaoConhecida(ficha(SEM, { graduacao: 'Biologia' }))).toBe(true);
    expect(graduacaoConhecida(null)).toBe(true);
  });
});
