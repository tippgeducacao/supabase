// Trava (09/12/2026): quem já compareceu a uma reunião de uma pós tem a formação conferida para essa pós.
// Medido em 10 dias: 64 leads que voltaram depois de comparecer foram perguntados da formação de novo, e nenhum
// tinha registro de elegibilidade anterior à reunião. O registro mora em crm_agente_elegibilidade
// (motivo COMPARECEU_REUNIAO); a ficha, a verificação e a situação do prompt leem o mesmo fato.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { oQueFalta, prepararAvaliacao } from './avaliacaoPelaFicha';
import { avaliarFicha, comparecimentoDoLead, elegibilidadeDoCurso, graduacaoSalvaDoLead, montarBlocoFicha, MOTIVO_COMPARECEU_REUNIAO, type EntradaFicha } from './fichaAtendimento';
import type { Msg } from './historico';
import { voltaPorEtapa } from './promptPorEtapa';

const CONFERIDA = { decisao: 'aprovado', motivo: MOTIVO_COMPARECEU_REUNIAO };
const ficha = (extra: Partial<EntradaFicha>): EntradaFicha => ({ cadastro: 'Médico Veterinário (a)', jornada: {}, ...extra });

describe('ficha: formação conferida pelo comparecimento', () => {
  it('cadastro com a profissão: não sobra pergunta de conclusão nem nada a coletar', () => {
    const a = avaliarFicha(ficha({ elegibilidade: CONFERIDA }));
    expect(a.formacaoConferidaNaReuniao).toBe(true);
    expect(a.graduacaoConcluida).toBe(true);
    expect(a.perguntaConfirmacaoFormacao).toBeNull();
    expect(a.faltaParaCronograma).toEqual([]);
    expect(a.liberaCronograma).toBe(true);
  });

  it('cadastro vago ou vazio: também não pergunta qual é a graduação', () => {
    for (const cadastro of ['Outra área', null, 'Estudante']) {
      const a = avaliarFicha(ficha({ cadastro, elegibilidade: CONFERIDA }));
      expect(a.faltaParaCronograma).toEqual([]);
      expect(a.graduacaoConcluida).toBe(true);
    }
  });

  it('sem o registro, a pergunta de sempre continua', () => {
    for (const elegibilidade of [null, { decisao: 'pendente', motivo: MOTIVO_COMPARECEU_REUNIAO }, { decisao: 'reprovado', motivo: 'REPROVADO' }]) {
      const a = avaliarFicha(ficha({ elegibilidade }));
      expect(a.formacaoConferidaNaReuniao).toBe(false);
      expect(a.perguntaConfirmacaoFormacao).toBeTruthy();
      expect(a.faltaParaCronograma).toHaveLength(1);
    }
  });

  it('o que o lead disser depois vale mais que a reunião: sem graduação ou ainda cursando', () => {
    const sem = avaliarFicha(ficha({ elegibilidade: CONFERIDA, jornada: { coleta: { graduacao_concluida: 'nao' } } }));
    expect(sem.formacaoConferidaNaReuniao).toBe(false);
    expect(sem.semGraduacao).toBe(true);
    expect(sem.liberaCronograma).toBe(false);
    const cursando = avaliarFicha(ficha({ elegibilidade: CONFERIDA, jornada: { coleta: { graduacao_concluida: 'cursando' } } }));
    expect(cursando.formacaoConferidaNaReuniao).toBe(false);
    expect(cursando.graduacaoConcluida).toBe(false);
    expect(cursando.faltaParaCronograma).toEqual(['quando ele conclui a graduação (mês e ano)']);
  });
});

const ID = '11111111-1111-4111-8111-111111111111';
function banco(linha: Record<string, unknown> | null, retornoDaRpc: Record<string, unknown>) {
  const chamadas: { nome: string; params: Record<string, unknown> }[] = [];
  const consulta: any = { select: () => consulta, in: () => consulta, eq: () => consulta, order: () => consulta, limit: () => consulta, maybeSingle: async () => ({ data: linha }) };
  return {
    chamadas,
    from: () => consulta,
    rpc: async (nome: string, params: Record<string, unknown>) => {
      chamadas.push({ nome, params });
      return { data: nome === 'fn_sdr_api_resolver_pos_graduacao' ? { id: ID } : retornoDaRpc };
    },
  };
}
const pediuComparecimento = (b: ReturnType<typeof banco>) => b.chamadas.filter((c) => c.nome === 'crm_agente_elegibilidade_por_comparecimento');

describe('ficha: de onde vem o fato do comparecimento', () => {
  it('pergunta ao banco com o telefone, a pós e a versão da regra', async () => {
    const b = banco(null, { compareceu: true, criada: true });
    expect(await comparecimentoDoLead(b, '5511999990000', 'Pós A')).toEqual({ compareceu: true, criada: true, faltou: false });
    expect(pediuComparecimento(b)).toEqual([{ nome: 'crm_agente_elegibilidade_por_comparecimento',
      params: { p_telefone: '5511999990000', p_curso: 'Pós A', p_regra_versao: '2026-08-28:v1' } }]);
  });

  it('chave desligada ou sem reunião comparecida: nada muda', async () => {
    for (const code of ['chave_desligada', 'sem_comparecimento']) {
      expect(await comparecimentoDoLead(banco(null, { compareceu: false, criada: false, code }), '5511999990000', 'Pós A')).toEqual({ compareceu: false, criada: false, faltou: false });
    }
  });

  it('a leitura da verificação da pós não cria nada: quem grava é só a função do comparecimento', async () => {
    const b = banco(null, { compareceu: true, criada: true });
    expect(await elegibilidadeDoCurso(b, '5511999990000', 'Pós A')).toBeNull();
    expect(pediuComparecimento(b)).toHaveLength(0);
  });
});

// Decisão de 09/12 (tarde): o comparecimento vale para qualquer pós. Para outra pós, o que some é a pergunta de
// conclusão; a compatibilidade da graduação com a pós de agora continua com a matriz.
describe('ficha: compareceu a uma reunião de OUTRA pós', () => {
  it('cadastro com a profissão: não pergunta a conclusão, e a pós de agora não fica aprovada sem a matriz', () => {
    const a = avaliarFicha(ficha({ compareceuAReuniao: true }));
    expect(a.conclusaoConferidaNaReuniao).toBe(true);
    expect(a.formacaoConferidaNaReuniao).toBe(false);
    expect(a.graduacaoConcluida).toBe(true);
    expect(a.perguntaConfirmacaoFormacao).toBeNull();
    expect(a.faltaParaCronograma).toEqual([]);
  });

  it('cadastro que não diz a graduação: ainda pergunta QUAL é (a matriz precisa), nunca se concluiu', () => {
    const a = avaliarFicha(ficha({ cadastro: 'Outra área', compareceuAReuniao: true }));
    expect(a.faltaParaCronograma.join(' ')).toContain('qual é a graduação dele');
    expect(a.faltaParaCronograma.join(' ')).not.toContain('conclui');
    const estudante = avaliarFicha(ficha({ cadastro: 'Estudante', compareceuAReuniao: true }));
    expect(estudante.faltaParaCronograma).toEqual([]);
  });

  it('o que o lead disser depois vale mais: sem graduação ou cursando', () => {
    expect(avaliarFicha(ficha({ compareceuAReuniao: true, jornada: { coleta: { graduacao_concluida: 'cursando' } } })).conclusaoConferidaNaReuniao).toBe(false);
    expect(avaliarFicha(ficha({ compareceuAReuniao: true, jornada: { coleta: { graduacao_concluida: 'nao' } } })).semGraduacao).toBe(true);
  });

  it('a situação diz que a conclusão já foi conferida, sem aprovar a pós', () => {
    const v = voltaPorEtapa([{ role: 'user', content: 'oi' }], { reuniaoMarcada: false, cursoComArtigo: 'da pós', conclusaoConferida: true });
    expect(v.leitura.formacao).toBe('pendente');
    expect(v.checkpoint).toContain('A conclusão da graduação já foi conferida (ele já teve reunião com a equipe): não pergunte se ele concluiu');
  });
});

describe('situação do prompt: formação conferida pelo comparecimento', () => {
  const lead = (t: string): Msg => ({ role: 'user', content: t });
  const base = { reuniaoMarcada: false, cursoComArtigo: 'da pós' };

  it('a situação diz que a formação já foi conferida na reunião', () => {
    const v = voltaPorEtapa([lead('oi, quero o cronograma')], { ...base, formacaoConferida: true });
    expect(v.leitura.formacao).toBe('aprovada');
    expect(v.checkpoint).toContain('Formação: aprovada para esta pós (já conferida: ele participou de uma reunião desta pós)');
  });

  it('sem o registro, segue "ainda não conferida"', () => {
    expect(voltaPorEtapa([lead('oi')], base).checkpoint).toContain('Formação: ainda não conferida');
  });

  it('reprovação nesta conversa não é apagada pelo registro', () => {
    const conversa: Msg[] = [lead('oi'),
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'verificar_compatibilidade_curso', input: {} }] } as Msg,
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({ output: 'REPROVADO', compativel: false, pode_cursar: false }) }] } as Msg];
    const v = voltaPorEtapa(conversa, { ...base, formacaoConferida: true });
    expect(v.leitura.formacao).toBe('reprovada');
    expect(v.checkpoint).toContain('Formação: reprovada');
  });
});

describe('migration do registro por comparecimento', () => {
  const ler = (nome: string) => readFileSync(new URL('../../migrations/' + nome, import.meta.url), 'utf8');
  const chave = ler('20261209200000_sdr_formacao_conferida_por_comparecimento.sql');
  const sql = ler('20261209210000_sdr_comparecimento_vale_para_qualquer_pos.sql');
  it('só o serviço executa e a chave nasce desligada', () => {
    expect(sql).toContain('revoke execute on function public.crm_agente_elegibilidade_por_comparecimento(text, text, text) from anon, public, authenticated');
    expect(chave).toContain('comparecimento_confere_formacao boolean not null default false');
  });
  it('não sobrescreve registro, não conta reunião B2B e só grava aprovação para a mesma pós', () => {
    expect(sql.indexOf("'ja_existe'")).toBeLessThan(sql.indexOf('insert into public.crm_agente_elegibilidade'));
    expect(sql.indexOf("'compareceu_outra_pos'")).toBeLessThan(sql.indexOf('insert into public.crm_agente_elegibilidade'));
    expect(sql).toContain("a.resultado_reuniao in ('comprou', 'compareceu_nao_comprou')");
    expect(sql).toContain('not public.agendamento_eh_b2b(a.*)');
    expect(sql).toContain("fn_sdr_api_resolver_pos_graduacao(a.pos_graduacao_interesse)->>'id', '')::uuid = v_curso_id");
  });
});

describe('agenda: o aviso de graduação não verificada', () => {
  // Teste real de 09/12: com a formação conferida pela reunião, a agenda ainda devolvia "a graduação deste lead
  // ainda NÃO foi verificada", porque olhava só o campo formacao_academica (vazio em quem o vendedor agendou).
  it('lê a ficha antes de avisar', () => {
    const fonte = readFileSync(new URL('./tools.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('formacaoChecada = ctx.modoTeste ? false : (await carregarFicha(supabase, ctx))?.avaliacao.formacaoConferidaNaReuniao === true;');
  });
});

// Decisão de 09/12 (noite): "a formação tem que passar pela verificação de compatibilidade de novo, mas a gente
// não precisa pedir para a pessoa, porque eu já tenho salvo. Só confiro novamente, verificando a tool."
// Medido em 10 dias: 381 leads que compareceram voltaram a falar; em 297 o cadastro ou a conversa já nomeava a
// graduação, em 18 o nome estava guardado onde a ficha não lia e em 66 não havia nome guardado em lugar nenhum.
describe('compareceu a uma reunião de OUTRA pós: a verificação usa a graduação já guardada', () => {
  const aprovacoes = (linhas: Record<string, unknown>[]) => {
    const consulta: any = { select: () => consulta, in: () => consulta, eq: () => consulta, order: () => consulta, limit: () => consulta,
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: linhas }).then(ok) };
    return { from: () => consulta };
  };

  it('o nome vem da verificação que já aprovou o lead em qualquer pós', async () => {
    expect(await graduacaoSalvaDoLead(aprovacoes([{ dados: { formacao_academica: 'Relações Públicas' } }]), '5511999990000', null)).toBe('Relações Públicas');
    expect(await graduacaoSalvaDoLead(aprovacoes([{ dados: { origem: 'comparecimento' } }, { dados: { formacao_academica: 'medicina veterinária' } }]), '5511999990000', null)).toBe('Medicina Veterinária');
  });

  it('senão, da formação que o agente gravou, só quando ela nomeia uma graduação', async () => {
    expect(await graduacaoSalvaDoLead(aprovacoes([]), '5511999990000', 'Medicina Veterinária')).toBe('Medicina Veterinária');
    for (const vago of ['Sou formado em outra área', 'Na faculdade entre o 9º e 10º período', 'Não informado', 'Administrador / Contador', '', null]) {
      expect(await graduacaoSalvaDoLead(aprovacoes([]), '5511999990000', vago)).toBeNull();
    }
    expect(await graduacaoSalvaDoLead(aprovacoes([{ dados: { formacao_academica: 'Sou formado em outra área' } }]), '5511999990000', null)).toBeNull();
  });

  it('com o nome guardado, nada falta e a verificação roda sem pergunta, como formado', () => {
    const entrada = ficha({ cadastro: 'Sou formado em outra área', compareceuAReuniao: true, graduacaoSalva: 'Relações Públicas' });
    const avaliacao = avaliarFicha(entrada);
    expect(avaliacao.faltaParaCronograma.join(' ')).not.toContain('qual é a graduação');
    const dados = prepararAvaliacao({ entrada, avaliacao, texto: '' }, null, 'Pós B');
    expect(dados.input).toMatchObject({ curso_interesse: 'Pós B', formacao_academica: 'Relações Públicas', contexto_qualificacao: 'normal' });
    expect(oQueFalta(dados, entrada.graduacaoSalva)).toBeNull();
    expect(montarBlocoFicha(entrada, avaliacao)).toContain('Graduação já guardada de um atendimento anterior: Relações Públicas. Não pergunte qual é a graduação');
  });

  it('sem nome guardado em lugar nenhum, a pergunta é só QUAL é a graduação', () => {
    const entrada = ficha({ cadastro: 'Sou formado em outra área', compareceuAReuniao: true, graduacaoSalva: null });
    const dados = prepararAvaliacao({ entrada, avaliacao: avaliarFicha(entrada), texto: '' }, null, 'Pós B');
    expect(oQueFalta(dados, null)).toEqual({ falta: ['qual é o curso de graduação dele'], pergunta: 'qual é a sua graduação?' });
  });

  it('a situação diz que a graduação já está guardada', () => {
    const v = voltaPorEtapa([{ role: 'user', content: 'oi' }], { reuniaoMarcada: false, cursoComArtigo: 'da pós', conclusaoConferida: true, graduacaoGuardada: 'Zootecnia' });
    expect(v.checkpoint).toContain('A graduação dele já está guardada (Zootecnia): não pergunte qual é, a verificação de compatibilidade usa esse dado');
  });

  it('o nome guardado só é lido para quem compareceu ou faltou a uma reunião', () => {
    const fonte = readFileSync(new URL('./fichaAtendimento.ts', import.meta.url), 'utf8');
    expect(fonte).toContain("if ((compareceuAReuniao || faltouAReuniao) && !texto(jornada.coleta?.graduacao) && grupoDoCadastro(cadastro).grupo !== 'profissao')");
  });
});
