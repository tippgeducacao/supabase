// Trava (09/12/2026): quem já compareceu a uma reunião de uma pós tem a formação conferida para essa pós.
// Medido em 10 dias: 64 leads que voltaram depois de comparecer foram perguntados da formação de novo, e nenhum
// tinha registro de elegibilidade anterior à reunião. O registro mora em crm_agente_elegibilidade
// (motivo COMPARECEU_REUNIAO); a ficha, a verificação e a situação do prompt leem o mesmo fato.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { avaliarFicha, elegibilidadeDoCurso, MOTIVO_COMPARECEU_REUNIAO, type EntradaFicha } from './fichaAtendimento';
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

describe('ficha: de onde vem o registro', () => {
  it('sem verificação desta pós, pergunta ao banco se ele compareceu, com o telefone, a pós e a versão da regra', async () => {
    const b = banco(null, { criada: true });
    expect(await elegibilidadeDoCurso(b, '5511999990000', 'Pós A')).toEqual(CONFERIDA);
    expect(pediuComparecimento(b)).toEqual([{ nome: 'crm_agente_elegibilidade_por_comparecimento',
      params: { p_telefone: '5511999990000', p_curso: 'Pós A', p_regra_versao: '2026-08-28:v1' } }]);
  });

  it('chave desligada ou sem reunião comparecida: segue sem verificação', async () => {
    for (const code of ['chave_desligada', 'sem_comparecimento']) {
      expect(await elegibilidadeDoCurso(banco(null, { criada: false, code }), '5511999990000', 'Pós A')).toBeNull();
    }
  });

  it('verificação que já existe nunca é trocada: reprovação, pendência e aprovação ficam como estão', async () => {
    for (const decisao of ['reprovado', 'pendente', 'aprovado']) {
      const b = banco({ decisao, motivo: 'X' }, { criada: true });
      expect(await elegibilidadeDoCurso(b, '5511999990000', 'Pós A')).toEqual({ decisao, motivo: 'X' });
      expect(pediuComparecimento(b)).toHaveLength(0);
    }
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
  const sql = readFileSync(new URL('../../migrations/20261209200000_sdr_formacao_conferida_por_comparecimento.sql', import.meta.url), 'utf8');
  it('só o serviço executa', () => {
    expect(sql).toContain('revoke execute on function public.crm_agente_elegibilidade_por_comparecimento(text, text, text) from anon, public, authenticated');
  });
  it('nasce desligada, não sobrescreve registro e não conta reunião B2B nem de outra pós', () => {
    expect(sql).toContain('comparecimento_confere_formacao boolean not null default false');
    expect(sql.indexOf("'ja_existe'")).toBeLessThan(sql.indexOf('insert into public.crm_agente_elegibilidade'));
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
