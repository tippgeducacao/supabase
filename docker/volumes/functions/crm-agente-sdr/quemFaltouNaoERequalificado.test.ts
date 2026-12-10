// Trava (10/12/2026): quem já teve reunião marcada e faltou não é requalificado.
// Medido em 3 dias: a IA de recontato perguntou a graduação a 29 de 198 leads que não compareceram. Todos já
// tinham tido reunião e nenhum tinha verificação guardada (reunião marcada por pessoa não deixa registro).
// Decisão do usuário: a ferramenta pode conferir a compatibilidade de novo; o que não pode é perguntar ao lead
// outra vez, "porque senão vai ficar duas conversas".
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { oQueFalta, prepararAvaliacao } from './avaliacaoPelaFicha';
import { avaliarFicha, comparecimentoDoLead, montarBlocoFicha, type EntradaFicha } from './fichaAtendimento';

const ficha = (extra: Partial<EntradaFicha>): EntradaFicha => ({ cadastro: 'Médico Veterinário (a)', jornada: {}, faltouAReuniao: true, ...extra });

describe('quem faltou à reunião: a ficha não pede a formação de novo', () => {
  it('cadastro com a profissão: sem pergunta de conclusão e nada a coletar', () => {
    const a = avaliarFicha(ficha({}));
    expect(a.perguntaConfirmacaoFormacao).toBeNull();
    expect(a.faltaParaCronograma).toEqual([]);
    expect(a.graduacaoConcluida).toBe(true);
  });

  it('a pós não fica aprovada sozinha: a compatibilidade sai da ferramenta, com o dado guardado e sem pergunta', () => {
    const entrada = ficha({});
    const avaliacao = avaliarFicha(entrada);
    expect(avaliacao.formacaoConferidaNaReuniao).toBe(false);
    const dados = prepararAvaliacao({ entrada, avaliacao, texto: '' }, null, 'Pós A');
    expect(dados.input).toMatchObject({ curso_interesse: 'Pós A', formacao_academica: 'Medicina Veterinária', contexto_qualificacao: 'normal' });
    expect(oQueFalta(dados, null)).toBeNull();
  });

  it('cadastro que não diz a graduação: usa o nome já guardado; sem nome em lugar nenhum, só o nome é perguntado', () => {
    const comNome = ficha({ cadastro: 'Sou formado em outra área', graduacaoSalva: 'Zootecnia' });
    expect(avaliarFicha(comNome).faltaParaCronograma.join(' ')).not.toContain('qual é a graduação');
    const dados = prepararAvaliacao({ entrada: comNome, avaliacao: avaliarFicha(comNome), texto: '' }, null, 'Pós A');
    expect(dados.input).toMatchObject({ formacao_academica: 'Zootecnia', contexto_qualificacao: 'normal' });
    const semNome = ficha({ cadastro: null });
    const semDados = prepararAvaliacao({ entrada: semNome, avaliacao: avaliarFicha(semNome), texto: '' }, null, 'Pós A');
    expect(oQueFalta(semDados, null)).toEqual({ falta: ['qual é o curso de graduação dele'], pergunta: 'qual é a sua graduação?' });
  });

  it('o que o lead disser agora vale mais: sem graduação ou ainda cursando voltam para a conferência de sempre', () => {
    expect(avaliarFicha(ficha({ jornada: { coleta: { graduacao_concluida: 'nao' } } })).semGraduacao).toBe(true);
    const cursando = avaliarFicha(ficha({ jornada: { coleta: { graduacao_concluida: 'cursando' } } }));
    expect(cursando.graduacaoConcluida).toBe(false);
    expect(cursando.faltaParaCronograma).toEqual(['quando ele conclui a graduação (mês e ano)']);
  });

  it('a ficha diz à IA que a formação já foi conferida e não fala em comparecimento', () => {
    const entrada = ficha({});
    const bloco = montarBlocoFicha(entrada, avaliarFicha(entrada));
    expect(bloco).toContain('já conferida pela equipe quando a reunião anterior foi marcada (ele faltou a ela). Não pergunte de novo a formação dele');
    expect(bloco).not.toContain('compareceu a uma reunião');
    expect(bloco).not.toContain('Formação a confirmar');
  });

  it('sem o fato, a pergunta de sempre continua', () => {
    const a = avaliarFicha(ficha({ faltouAReuniao: false }));
    expect(a.perguntaConfirmacaoFormacao).toBeTruthy();
    expect(a.faltaParaCronograma).toHaveLength(1);
  });
});

describe('quem faltou à reunião: de onde vem o fato', () => {
  it('a ficha lê o fato da mesma função do comparecimento', async () => {
    const rpc = async () => ({ data: { compareceu: false, criada: false, faltou: true, code: 'faltou_a_reuniao' } });
    expect(await comparecimentoDoLead({ from: () => ({}), rpc }, '5511999990000', 'Pós A')).toEqual({ compareceu: false, criada: false, faltou: true });
    const sem = async () => ({ data: { compareceu: false, criada: false, code: 'sem_comparecimento' } });
    expect(await comparecimentoDoLead({ from: () => ({}), rpc: sem }, '5511999990000', 'Pós A')).toEqual({ compareceu: false, criada: false, faltou: false });
  });

  const sql = readFileSync(new URL('../../migrations/20261210140000_sdr_quem_faltou_nao_e_requalificado.sql', import.meta.url), 'utf8');
  it('a chave nasce desligada e só o serviço executa a função', () => {
    expect(sql).toContain('falta_confere_formacao boolean not null default false');
    expect(sql).toContain('revoke execute on function public.crm_agente_elegibilidade_por_comparecimento(text, text, text) from anon, public, authenticated');
  });
  it('a falta não grava aprovação, não conta reunião B2B nem cancelada', () => {
    const ramo = sql.slice(sql.indexOf('if v_ultima is null then'), sql.indexOf("'sem_comparecimento'"));
    expect(ramo).toContain("a.resultado_reuniao = 'nao_compareceu'");
    expect(ramo).toContain('not public.agendamento_eh_b2b(a.*)');
    expect(ramo).toContain("coalesce(a.status, '') <> 'cancelado'");
    expect(ramo).not.toContain('insert into');
    expect(sql.indexOf("'faltou_a_reuniao'")).toBeLessThan(sql.indexOf('insert into public.crm_agente_elegibilidade'));
  });
});
