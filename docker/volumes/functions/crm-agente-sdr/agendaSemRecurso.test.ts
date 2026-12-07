// Trava de 07/12/2026: sem recurso para a conversa com o monitor (pós sem vendedor ou agenda sem vaga), a IA
// não pede "outro dia" ao lead. A consulta de agenda pausa a IA, declara a saída e o motor manda a frase fixa.
// Em 14 dias, 16 leads de 5 pós sem vendedor no cadastro ouviram "agenda cheia"; a equipe marcou 4 em 48 h.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { alguemDoTimeAssume, ehDespedidaDeVerdade, encerramentoDeclarado, motivoDoEncerramento, respostaDoEncerramento } from './encerramento';

describe('agenda sem recurso: a IA pausa e o lead fica com o time', () => {
  let T: typeof import('./tools');
  let R: typeof import('./regrasDaRodada');
  beforeAll(async () => {
    vi.stubGlobal('Deno', { env: { get: () => '' } });
    T = await import('./tools');
    R = await import('./regrasDaRodada');
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.stubGlobal('Deno', { env: { get: () => '' } }); });

  const rpc = vi.fn(async (_nome: string, _args?: unknown) => ({ data: [], error: null }));
  const atualizacoes: unknown[] = [];
  const banco = {
    rpc,
    from: () => {
      const q: any = {
        select: () => q, eq: () => q, in: () => q, order: () => q, limit: () => q,
        update: (v: unknown) => { atualizacoes.push(v); return q; },
        maybeSingle: async () => ({ data: { formacao_academica: 'Medicina Veterinária' }, error: null }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
      };
      return q;
    },
  };
  const ctx: any = { remotejid: '5511999999999@s.whatsapp.net', telefone: '5511999999999', waAccountId: null, leadId: null, oportunidadeId: null };
  const chamadas: URLSearchParams[] = [];
  const agenda = (corpo: (p: URLSearchParams) => Record<string, unknown>) => vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    const url = new URL(u, 'http://sdr-api.teste');
    chamadas.push(url.searchParams);
    return { ok: true, status: 200, json: async () => ({ data: corpo(url.searchParams) }) };
  }));
  const consultar = (input: Record<string, unknown> = {}, contexto: any = ctx) =>
    T.executarTool(banco, { id: 'c1', name: 'consulta_disponibilidade', input: { curso_escolhido: 'medicina integrativa', ...input } }, contexto) as Promise<any>;
  const pausas = () => rpc.mock.calls.filter((c) => c[0] === 'crm_set_pausa_ia');
  beforeEach(() => {
    chamadas.length = 0; atualizacoes.length = 0; rpc.mockClear();
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-07T18:00:00Z'));
  });

  const semVendedor = () => agenda(() => ({ slots: [], escopo: 'sem_vendedor', curso: { id: 'x', nome: 'Medicina Integrativa e Fitoterapia' } }));

  it('pós sem vendedor: uma consulta só, a IA pausa com o motivo e declara a saída', async () => {
    semVendedor();
    const r = await consultar();
    // Não há dia seguinte a conferir quando ninguém atende a pós.
    expect(chamadas).toHaveLength(1);
    const motivo = 'Sem horário para oferecer para Medicina Integrativa e Fitoterapia: nenhum vendedor atende esta pós na agenda da IA';
    expect(pausas()).toEqual([['crm_set_pausa_ia', { p_telefone: '5511999999999', p_pausa: true, p_motivo: motivo }]]);
    expect(atualizacoes).toContainEqual({ followup_ativado: false, followup_desligado_motivo: 'pausa_ia' });
    expect(r.status).toBe('pausado');
    expect(r.sem_recurso).toBe('sem_vendedor');
    expect(r.slots_raw).toEqual([]);
    expect(r.encerramento).toEqual({ tool: 'pausa_ia', input: { tipo: 'sem_agenda', motivo } });
    // O retorno é fato: nenhuma ordem de perguntar outro dia.
    expect(r.resultado).not.toMatch(/outro dia|consulte de novo|Pergunte/i);
  });

  it('agenda sem vaga no pedido e nos dias seguintes: pausa com o motivo de agenda cheia', async () => {
    agenda(() => ({ slots: [], escopo: 'pool', curso: { id: 'x', nome: 'Cannabis Medicinal' } }));
    const r = await consultar({ data_desejada: '2026-12-08' });
    expect(chamadas.length).toBeGreaterThan(1); // o pedido e os 8 dias seguintes foram conferidos
    expect(r.sem_recurso).toBe('agenda_cheia');
    expect(pausas()).toHaveLength(1);
    expect((pausas()[0][1] as any).p_motivo).toBe('Sem horário para oferecer para Cannabis Medicinal: agenda sem vaga no período consultado e nos 8 dias seguintes');
    expect(r.encerramento.input.tipo).toBe('sem_agenda');
  });

  it('o motor lê a saída declarada como pausa e manda a frase fixa, sem despedida', async () => {
    semVendedor();
    const r = await consultar();
    const declarado = encerramentoDeclarado(r);
    expect(declarado?.tool).toBe('pausa_ia');
    expect(R.TOOLS_QUE_ENCERRAM.has(declarado!.tool) && R.TOOLS_QUE_PAUSAM.has(declarado!.tool)).toBe(true);
    expect(motivoDoEncerramento(declarado!)).toBe('sem_agenda');
    expect(respostaDoEncerramento(declarado, { regrasV2: true, formacao: 'aprovada' })).toBe('só um momento, por favor.');
    // O time assume: não é adeus (não leva presente da Escola nem "nos procure futuramente").
    expect(alguemDoTimeAssume(declarado)).toBe(true);
    expect(ehDespedidaDeVerdade(declarado)).toBe(false);
  });

  it('o motivo da pausa nunca vira outra despedida pelo texto livre', () => {
    // "pós" e "vendedor" no motivo não podem cair em aluno/incompatível: o tipo manda.
    for (const falta of ['sem_vendedor', 'agenda_cheia'] as const) {
      const e = { tool: 'pausa_ia', input: { tipo: 'sem_agenda', motivo: T.motivoSemAgenda(falta, 'Formação de Alunos e Matriculados') } };
      expect(motivoDoEncerramento(e)).toBe('sem_agenda');
    }
  });

  it('ensaio (modoTeste): nada é gravado, e o retorno declara a saída que a produção executaria', async () => {
    semVendedor();
    const r = await consultar({}, { ...ctx, modoTeste: true });
    expect(pausas()).toHaveLength(0);
    expect(atualizacoes).toHaveLength(0);
    expect(r.simulado).toBe(true);
    expect(r.encerramento.input.tipo).toBe('sem_agenda');
  });

  it('chat do site: não pausa (não há equipe na conversa) e o texto segue o de sempre', async () => {
    semVendedor();
    const r = await consultar({}, { ...ctx, canal: 'webchat' });
    expect(pausas()).toHaveLength(0);
    expect(r.encerramento).toBeUndefined();
    expect(r.resultado).toContain('Nenhum horário disponível');
  });

  it('falha técnica não é falta de recurso: não pausa', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: 'caiu' }) })));
    const r = await consultar();
    expect(pausas()).toHaveLength(0);
    expect(r.encerramento).toBeUndefined();
    expect(r.resultado).toContain('falha técnica, NÃO é falta de horário');
  });

  it('dias seguintes não conferidos (a consulta deles falhou): não pausa', async () => {
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      n++;
      if (n === 1) return { ok: true, status: 200, json: async () => ({ data: { slots: [], escopo: 'pool' } }) };
      return { ok: false, status: 500, json: async () => ({ error: 'caiu' }) };
    }));
    const r = await consultar({ data_desejada: '2026-12-08' });
    expect(pausas()).toHaveLength(0);
    expect(r.encerramento).toBeUndefined();
    expect(r.resultado).toContain('Os dias seguintes NÃO foram conferidos');
  });

  it('com horário livre nada muda: sem pausa e sem saída declarada', async () => {
    agenda(() => ({ slots: [{ inicio: '2026-12-08T17:00:00Z', vendedor_id: 'v1', vendedor_nome: 'Ana' }], escopo: 'pool' }));
    const r = await consultar();
    expect(pausas()).toHaveLength(0);
    expect(r.encerramento).toBeUndefined();
    expect(r.slots_raw).toHaveLength(1);
  });

  it('o follow-up e o horário junto do material leem os dados sem pausar ninguém', async () => {
    semVendedor();
    const d = await T.dadosDisponibilidade(banco, { curso_escolhido: 'medicina integrativa' }, ctx);
    expect(d.situacao).toBe('sem_horario');
    expect(d.sem_vendedor).toBe(true);
    expect(T.faltaDeAgenda(d)).toBe('sem_vendedor');
    expect(pausas()).toHaveLength(0);
  });

  it('faltaDeAgenda: só agenda conferida e vazia', () => {
    const base = { hoje: { iso: '2026-12-07', display: 'segunda-feira, 07/12/2026' }, data_pedida: '', horarios: [], formacao_checada: true };
    expect(T.faltaDeAgenda({ ...base, situacao: 'sem_horario' })).toBe('agenda_cheia');
    expect(T.faltaDeAgenda({ ...base, situacao: 'sem_horario', sem_vendedor: true })).toBe('sem_vendedor');
    expect(T.faltaDeAgenda({ ...base, situacao: 'sem_horario', avanco_falhou: true })).toBeNull();
    expect(T.faltaDeAgenda({ ...base, situacao: 'erro_tecnico' })).toBeNull();
    expect(T.faltaDeAgenda({ ...base, situacao: 'data_passada' })).toBeNull();
    expect(T.faltaDeAgenda({ ...base, situacao: 'ok' })).toBeNull();
  });
});
