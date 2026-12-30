import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { comPlataformasNaDespedida } from './despedidaComPlataformas';
import { encerramentoDeclarado, respostaDoEncerramento, toolConcluida } from './encerramento';
import { DESPEDIDA_RETORNO_COM_DATA, DESPEDIDA_RETORNO_SEM_DATA, DIAS_SEM_DATA, jaPerguntamosOFim, passoDaOutraPos, PERGUNTA_FIM_DA_OUTRA_POS, TIPO_OUTRA_POS_DEPOIS } from './outraPosEmAndamento';

let executarTool: typeof import('./tools').executarTool;
let regras: typeof import('./regrasDaRodada');
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  executarTool = (await import('./tools')).executarTool;
  regras = await import('./regrasDaRodada');
});

const AGORA = new Date('2026-12-30T13:00:00Z');
const PERGUNTOU = [{ role: 'assistant', content: 'Entendi. E quando vc termina essa pós?' }] as any;
const passo = (tipo: string, vezesCursando: number, termino?: string, historico: any = []) =>
  passoDaOutraPos({ tipo, vezesCursando, termino, historico, agora: AGORA });

describe('outra pós em andamento: o próximo passo', () => {
  it('"já faço outra": argumento na 1ª vez; repetiu, pergunta quando termina (não é mais a despedida de quem fechou)', () => {
    expect(passo('outra_pos_cursando', 1)).toEqual({ passo: 'argumento' });
    expect(passo('outra_pos_cursando', 2)).toEqual({ passo: 'pergunta' });
  });
  it('caso real (final 1362): "quando eu tiver finalizando eu vejo" pergunta já na 1ª vez', () => {
    expect(passo(TIPO_OUTRA_POS_DEPOIS, 0)).toEqual({ passo: 'pergunta' });
  });
  it('disse quando: retorno no fim daquele mês, mesmo sem a pergunta e além de 12 meses', () => {
    expect(passo(TIPO_OUTRA_POS_DEPOIS, 0, '07/2027')).toEqual({ passo: 'retorno', dias: 213, semData: false });
    expect(passo('outra_pos_cursando', 1, '12/2028')).toMatchObject({ passo: 'retorno', dias: 732 });
  });
  it('não sabe, data que já passou ou pergunta sem resposta: 6 meses, sem perguntar de novo', () => {
    const seis = { passo: 'retorno', dias: DIAS_SEM_DATA, semData: true };
    expect(passo(TIPO_OUTRA_POS_DEPOIS, 0, 'nao_sabe')).toEqual(seis);
    expect(passo(TIPO_OUTRA_POS_DEPOIS, 0, '', PERGUNTOU)).toEqual(seis);
    expect(passo(TIPO_OUTRA_POS_DEPOIS, 0, '03/2026')).toEqual({ passo: 'pergunta' });
    expect(passo(TIPO_OUTRA_POS_DEPOIS, 0, '03/2026', PERGUNTOU)).toEqual(seis);
  });
  it('fechou em outra encerra; já concluiu segue como antes', () => {
    expect(passo('outra_pos_fechou_em_outra', 0)).toEqual({ passo: 'despedida' });
    expect(passo('outra_pos_ja_concluiu', 0)).toBeNull();
  });
  it('a pergunta aprovada é reconhecida no histórico; a da graduação não', () => {
    expect(jaPerguntamosOFim([{ role: 'assistant', content: PERGUNTA_FIM_DA_OUTRA_POS }] as any)).toBe(true);
    expect(jaPerguntamosOFim([{ role: 'assistant', content: 'em que mês e ano vc termina a graduação, mais ou menos?' }] as any)).toBe(false);
    expect(jaPerguntamosOFim([{ role: 'user', content: 'quando vc termina essa pós?' }] as any)).toBe(false);
  });
});

describe('consulta_objecoes com a chave outra_pos_retorno', () => {
  const LINHAS: Record<string, unknown> = {
    objecao_rotina_estudo: { argumento: '{{nome}}, dá pra encaixar na rotina.', sobre_a_reuniao: null, cta: 'quer que o monitor te mostre?', fecho: 'convite' },
    outra_pos_fechou_em_outra: { argumento: '{{nome}}, entendi, sem problema. sucesso na sua pós!', sobre_a_reuniao: null, cta: 'é só me chamar por aqui.', fecho: 'despedida' },
  };
  const banco = (ligada = true, extra: Record<string, unknown> = {}, falhaNoRetorno = false) => {
    const gravadas: any[] = [];
    return {
      gravadas,
      rpc: vi.fn(async (nome: string) => nome === 'crm_agente_timer_retorno'
        ? (falhaNoRetorno ? { data: null, error: { message: 'fora' } } : { data: { ok: true, retorno_em: '31/07/2099' }, error: null }) : { data: [], error: null }),
      from: vi.fn((tabela: string) => {
        let chave = '';
        const dado = () => tabela === 'crm_agente_sdr_config'
          ? { objecoes_por_tipo: true, objecao_outra_pos: true, outra_pos_retorno: ligada, outra_pos_retorno_telefones: [] }
          : tabela === 'sdr_objecoes' ? (LINHAS[chave] ? { chave, ...(LINHAS[chave] as object) } : null)
          : tabela === 'cliente_ppg_leads_sdr' ? { id: 1, jornada: {}, agendado: false, ...extra } : null;
        const cadeia: any = {
          select: () => cadeia, in: () => cadeia, order: () => cadeia, limit: () => cadeia,
          eq: (c: string, v: string) => { if (c === 'chave') chave = v; return cadeia; },
          update: (linha: unknown) => { gravadas.push(linha); return { eq: async () => ({ error: null }) }; },
          maybeSingle: async () => ({ data: dado(), error: null }),
        };
        return cadeia;
      }),
    };
  };
  const ctx = { remotejid: '5599999999999@s.whatsapp.net', telefone: '5599999999999', nome: 'Gustavo', regrasV2: true, ficha: true, historicoConversa: [] } as any;
  const pedir = (db: any, tipo: string, termino?: string, mais: any = {}) => executarTool(db,
    { id: 't', name: 'consulta_objecoes', input: { mensagem_lead: 'x', tipo_objecao: tipo, ...(termino ? { termino_outra_pos: termino } : {}) } }, { ...ctx, ...mais }) as Promise<any>;
  const chamou = (db: any, nome: string) => db.rpc.mock.calls.filter((c: any[]) => c[0] === nome);

  it('só depois de terminar: a pergunta, sem agendar nem pausar', async () => {
    const db = banco();
    const r = await pedir(db, TIPO_OUTRA_POS_DEPOIS);
    expect(r.resposta_objecao).toBe(PERGUNTA_FIM_DA_OUTRA_POS);
    expect(r.encerramento).toBeUndefined();
    expect(chamou(db, 'crm_set_pausa_ia')).toHaveLength(0);
  });
  it('com data: agenda com tipo próprio, pausa com prazo e a fala do retorno sai pronta', async () => {
    const db = banco();
    const r = await pedir(db, TIPO_OUTRA_POS_DEPOIS, '07/2027');
    expect(chamou(db, 'crm_agente_timer_retorno')[0][1]).toMatchObject({ p_tipo: 'outra_pos', p_meses: null });
    expect(chamou(db, 'crm_set_pausa_ia')[0][1].p_minutos).toBeGreaterThan(0);
    const fim = encerramentoDeclarado(r)!;
    expect(toolConcluida(r) && r.ia_pausada && regras.TOOLS_QUE_ENCERRAM.has(fim.tool)).toBe(true);
    expect(respostaDoEncerramento(fim, { regrasV2: true })).toBe(DESPEDIDA_RETORNO_COM_DATA);
    expect(comPlataformasNaDespedida(DESPEDIDA_RETORNO_COM_DATA, fim, '', true)).toMatchObject({ anexou: true });
  });
  it('não sabe quando: 6 meses, com a outra fala', async () => {
    const db = banco();
    const r = await pedir(db, TIPO_OUTRA_POS_DEPOIS, 'nao_sabe');
    expect(chamou(db, 'crm_agente_timer_retorno')[0][1].p_dias).toBe(DIAS_SEM_DATA);
    expect(respostaDoEncerramento(encerramentoDeclarado(r))).toBe(DESPEDIDA_RETORNO_SEM_DATA);
  });
  it('fechou em outra: a fala da tabela, pausa sem prazo, follow-up desligado e nenhum retorno', async () => {
    const db = banco();
    const r = await pedir(db, 'outra_pos_fechou_em_outra');
    const fim = encerramentoDeclarado(r)!;
    expect(regras.TOOLS_QUE_PAUSAM.has(fim.tool)).toBe(true);
    expect(respostaDoEncerramento(fim, { formacao: 'aprovada' })).toContain('sucesso na sua pós!');
    expect(chamou(db, 'crm_set_pausa_ia')[0][1].p_minutos).toBeUndefined();
    expect(chamou(db, 'crm_agente_timer_retorno')).toHaveLength(0);
    expect(db.gravadas).toContainEqual(expect.objectContaining({ followup_ativado: false }));
  });
  it('chave desligada, chat do site, reunião marcada ou falha ao agendar: nada é pausado e o lead tem resposta', async () => {
    for (const [db, mais] of [[banco(false), {}], [banco(), { canal: 'webchat' }], [banco(true, { agendado: true }), {}], [banco(true, {}, true), {}]] as const) {
      const r = await pedir(db, TIPO_OUTRA_POS_DEPOIS, '07/2027', mais);
      expect(String(r.resposta_objecao)).toContain('encaixar na rotina');
      expect(chamou(db, 'crm_set_pausa_ia')).toHaveLength(0);
    }
  });
});

describe('outra pós em andamento: contratos', () => {
  const ler = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
  it('as 5 cópias da ferramenta e a v2 têm o tipo e o campo do término', () => {
    expect(ler('./tools-luna.ts').split('"termino_outra_pos": {').length - 1).toBe(5);
    expect(ler('./tools-luna-v2.ts')).toContain('termino_outra_pos:');
    expect(ler('./tools-luna-v2.ts')).not.toContain('a ferramenta devolve a despedida');
  });
  it('a migration não marca o retorno como formatura (o funil 2.5 não pega este lead) e fecha a função', () => {
    const sql = ler('../../migrations/20261230235000_sdr_outra_pos_em_andamento.sql');
    expect(sql).toContain("when v_tipo='outra_pos' then ' [outra pós]'");
    expect(sql).toMatch(/revoke execute on function public\.crm_agente_timer_retorno[^;]+from anon, authenticated, public/);
    expect(sql).not.toMatch(/outra_pos_retorno = true/);
  });
});
