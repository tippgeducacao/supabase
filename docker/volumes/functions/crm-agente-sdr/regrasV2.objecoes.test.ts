import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CtxConversa } from './tools';
import { INSTRUCAO_RESPOSTA_APROVADA_V2, RESPOSTA_ROTINA_ESTUDO, RESPOSTA_SEM_DINHEIRO, RESPOSTA_VIU_VALOR_V2 } from './objecoesAprovadas';
import { INSTRUCAO_BASE_FORA_V2, INSTRUCAO_CONDICAO_V2, INSTRUCAO_TEMPO_V2 } from './regrasV2';

// Regras v2 (P3): a tool real consulta_objecoes devolve a resposta aprovada SEM as chaves objecoes_novas e
// objecoes_novas_ensaio, e não a troca por "acolha e pergunte". Banco, Voyage e modelo são fronteiras simuladas.
const fronteiras = vi.hoisted(() => ({ fetch: vi.fn(), modelo: vi.fn() }));
vi.mock('./agente.ts', () => ({ chamarAnthropic: fronteiras.modelo }));

const V2: CtxConversa = {
  telefone: '5500000000000', remotejid: '5500000000000@s.whatsapp.net', waAccountId: null, leadId: null, oportunidadeId: null,
  nome: 'Gustavo Silva', regrasV2: true,
};
let executarTool: typeof import('./tools').executarTool;
let consultasDaChave = 0;
let colunasLidas: string[] = [];
const banco = (tipoDaBase: string) => ({
  rpc: vi.fn(async () => ({ data: [{ metadata: { tipo_objecao: tipoDaBase, resposta: 'Resposta da base.' }, similarity: 0.9 }], error: null })),
  // Chaves de objeção DESLIGADAS: a v2 não depende delas.
  from: vi.fn(() => {
    consultasDaChave++;
    return { select: (colunas: string) => { colunasLidas.push(colunas); return { eq: () => ({ maybeSingle: async () => ({ data: { objecoes_novas: false, objecoes_novas_ensaio: false }, error: null }) }) }; } };
  }),
});
const objecao = (mensagem: string, tipo: string, ctx: CtxConversa = V2, base = tipo) =>
  executarTool(banco(base), { id: 't', name: 'consulta_objecoes', input: { mensagem_lead: mensagem, tipo_objecao: tipo } }, ctx);

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (k: string) => ({ SUPABASE_URL: 'https://supabase.invalid', AGENTE_SDR_VOYAGE_KEY: 'sintetica' } as Record<string, string>)[k] } });
  vi.stubGlobal('fetch', fronteiras.fetch);
  ({ executarTool } = await import('./tools'));
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  consultasDaChave = 0;
  colunasLidas = [];
  fronteiras.fetch.mockImplementation(async () => new Response(JSON.stringify({ data: [{ embedding: [1] }] }), { status: 200 }));
});

describe('consulta_objecoes na v2', () => {
  it('achou caro, sem dinheiro e outra pós: a resposta aprovada, sem chave, sem base e sem troca', async () => {
    for (const [mensagem, tipo, esperada] of [
      ['achei o valor muito salgado', 'objecao_financeira', RESPOSTA_VIU_VALOR_V2],
      ['tô desempregado, sem condições agora', 'objecao_financeira', RESPOSTA_SEM_DINHEIRO],
      ['já estou fazendo outra pós, fica puxado', 'objecao_duvida', RESPOSTA_ROTINA_ESTUDO],
    ] as const) {
      const r = await objecao(mensagem, tipo);
      expect(r.resposta_objecao, mensagem).toBe(esperada.replace('{{nome}}', 'Gustavo'));
      expect(r.instrucao).toBe(INSTRUCAO_RESPOSTA_APROVADA_V2);
    }
    // As chaves objecoes_novas não são lidas. A única leitura é a da chave de ensaio objecoes_por_tipo (desligada aqui).
    expect(colunasLidas.every((c) => c === 'objecoes_por_tipo, objecoes_por_tipo_telefones')).toBe(true);
    expect(consultasDaChave).toBe(3);
    expect(fronteiras.fetch).not.toHaveBeenCalled();
  });

  it('sem resposta aprovada, tempo e condição trazem rebate + horários (não "acolha e pergunte")', async () => {
    expect((await objecao('não tenho tempo essa semana', 'objecao_tempo')).resposta_objecao).toBe(INSTRUCAO_TEMPO_V2);
    expect((await objecao('tem algum desconto?', 'pergunta_condicao')).resposta_objecao).toBe(INSTRUCAO_CONDICAO_V2);
    expect(INSTRUCAO_CONDICAO_V2).not.toMatch(/acolha|condição especial/i);
  });

  it('base fora do ar: sem "condição especial"', async () => {
    fronteiras.fetch.mockResolvedValue(new Response('x', { status: 400 }));
    const r = await objecao('prefiro por aqui', 'objecao_canal');
    expect(r.resposta_objecao).toBe('INDISPONIVEL');
    expect(r.instrucao).toBe(INSTRUCAO_BASE_FORA_V2);
    expect(String(r.instrucao)).not.toMatch(/condição especial/);
  });

  it('v1 (sem regrasV2) segue igual: chave desligada, dor de dinheiro vira a orientação de antes', async () => {
    const r = await objecao('tô sem condições agora', 'objecao_financeira', { ...V2, regrasV2: undefined }, 'pergunta_condicao');
    expect(r.resposta_objecao).toContain('As condições comerciais são apresentadas');
    expect(consultasDaChave).toBe(1);
  });
});

// Objeções por tipo (04/12/2026, chave objecoes_por_tipo): a resposta vem da linha de sdr_objecoes, sem Voyage, e fecha com CTA.
describe('consulta_objecoes com a chave objecoes_por_tipo', () => {
  const LINHA = { chave: 'objecao_canal', argumento: '{{nome}}, a condição eu não consigo te mandar pelo whatsapp.',
    sobre_a_reuniao: 'ela é somente com o monitor no meet, são 10 minutos.', cta: 'quer acessar essa condição ou não?' };
  const bancoPorTipo = (linha: unknown, agendado = false) => ({
    rpc: vi.fn(async () => ({ data: [{ metadata: { tipo_objecao: 'objecao_canal', resposta: 'Resposta da base.' } }], error: null })),
    from: vi.fn((tabela: string) => {
      const dado = tabela === 'crm_agente_sdr_config' ? { objecoes_por_tipo: true, objecoes_por_tipo_telefones: [] }
        : tabela === 'sdr_objecoes' ? linha : tabela === 'cliente_ppg_leads_sdr' ? { id: 1, jornada: {}, agendado } : null;
      const fim = { maybeSingle: async () => ({ data: dado, error: null }) };
      const cadeia: any = { select: () => cadeia, eq: () => cadeia, in: () => cadeia, order: () => cadeia, limit: () => cadeia, ...fim };
      return cadeia;
    }),
  });
  const pedir = (db: any, historico: any[] = []) => executarTool(db,
    { id: 't', name: 'consulta_objecoes', input: { mensagem_lead: 'me manda por aqui mesmo', tipo_objecao: 'objecao_canal' } },
    { ...V2, historicoConversa: historico });

  it('devolve o argumento da linha com a explicação e o CTA, sem chamar o Voyage', async () => {
    const r = await pedir(bancoPorTipo(LINHA));
    expect(r.resposta_objecao).toBe('Gustavo, a condição eu não consigo te mandar pelo whatsapp. ela é somente com o monitor no meet, são 10 minutos. quer acessar essa condição ou não?');
    expect(r).toMatchObject({ objecao: 'objecao_canal', origem_cta: 'da_objecao', explicou_reuniao: true });
    expect(fronteiras.fetch).not.toHaveBeenCalled();
  });

  it('sem linha para a objeção, segue pelo caminho de antes', async () => {
    const r = await pedir(bancoPorTipo(null));
    expect(r.resposta_objecao).toBe('Resposta da base.');
  });
});

// "Outra pós" (09/12/2026, chave objecao_outra_pos): a situação vem lida pela IA e escolhe a linha. Em 48h a linha
// de dúvida ("vou ser sincero…") saiu 26 vezes, as 26 para quem já fazia, já tinha feito ou já tinha fechado outra pós.
describe('consulta_objecoes: outra pós pela situação do lead', () => {
  const LINHAS: Record<string, unknown> = {
    objecao_rotina_estudo: { chave: 'objecao_rotina_estudo', argumento: '{{nome}}, dá pra encaixar na rotina.', sobre_a_reuniao: null, cta: 'quer que o monitor te mostre?', fecho: 'convite' },
    outra_pos_fechou_em_outra: { chave: 'outra_pos_fechou_em_outra', argumento: '{{nome}}, entendi, sem problema. sucesso na sua pós!', sobre_a_reuniao: null, cta: 'se mais pra frente quiser conhecer outra área, é só me chamar por aqui.', fecho: 'despedida' },
    outra_pos_ja_concluiu: { chave: 'outra_pos_ja_concluiu', argumento: '{{nome}}, que bom que vc já tem uma pós.', sobre_a_reuniao: null, cta: 'vc tá buscando se especializar em outra área agora?', fecho: 'pergunta' },
    objecao_duvida: { chave: 'objecao_duvida', argumento: '{{nome}}, vou ser sincero: o quanto vale depende.', sobre_a_reuniao: null, cta: 'bora tirar essa dúvida?', fecho: 'convite' },
  };
  const bancoOutraPos = (ligada: boolean, jornada: Record<string, unknown> = {}) => {
    const gravadas: unknown[] = [];
    const db = {
      gravadas,
      rpc: vi.fn(async () => ({ data: [], error: null })),
      from: vi.fn((tabela: string) => {
        let chave = '';
        const dado = () => tabela === 'crm_agente_sdr_config' ? { objecoes_por_tipo: true, objecoes_por_tipo_telefones: [], objecao_outra_pos: ligada, objecao_outra_pos_telefones: [] }
          : tabela === 'sdr_objecoes' ? (LINHAS[chave] ?? null) : tabela === 'cliente_ppg_leads_sdr' ? { id: 1, jornada, agendado: false } : null;
        const cadeia: any = {
          select: () => cadeia, in: () => cadeia, order: () => cadeia, limit: () => cadeia,
          eq: (coluna: string, valor: string) => { if (coluna === 'chave') chave = valor; return cadeia; },
          update: (linha: unknown) => { gravadas.push(linha); return { eq: async () => ({ error: null }) }; },
          maybeSingle: async () => ({ data: dado(), error: null }),
        };
        return cadeia;
      }),
    };
    return db;
  };
  const pedir = (db: any, mensagem: string, tipo: string) => executarTool(db,
    { id: 't', name: 'consulta_objecoes', input: { mensagem_lead: mensagem, tipo_objecao: tipo } }, { ...V2, historicoConversa: [] });

  it('fechou a mesma pós em outro lugar: despedida, sem argumento e sem convite (caso real)', async () => {
    const r = await pedir(bancoOutraPos(true), 'Bom dia Já assinei com outra instituição Obrigado', 'outra_pos_fechou_em_outra');
    expect(r.resposta_objecao).toBe('Gustavo, entendi, sem problema. sucesso na sua pós! se mais pra frente quiser conhecer outra área, é só me chamar por aqui.');
    expect(r).toMatchObject({ objecao: 'outra_pos_fechou_em_outra', origem_cta: 'despedida', situacao: 'outra_pos_fechou_em_outra' });
    expect(String(r.instrucao)).toMatch(/sem argumento, sem pergunta e sem oferecer horário/);
    expect(String(r.resposta_objecao)).not.toMatch(/vou ser sincero|\?/);
  });

  it('já concluiu uma pós: pergunta se busca outra área (decisão do Gustavo)', async () => {
    const r = await pedir(bancoOutraPos(true), 'Eu já fiz pós de avicultura moderna Obrigada', 'outra_pos_ja_concluiu');
    expect(r.resposta_objecao).toBe('Gustavo, que bom que vc já tem uma pós. vc tá buscando se especializar em outra área agora?');
    expect(r).toMatchObject({ objecao: 'outra_pos_ja_concluiu', origem_cta: 'pergunta_da_linha' });
  });

  it('cursando outra pós: na 1ª vez o argumento da rotina, e a contagem fica na jornada', async () => {
    const db = bancoOutraPos(true);
    const r = await pedir(db, 'Já estou fazendo no Ifope, obrigada', 'outra_pos_cursando');
    expect(r).toMatchObject({ objecao: 'objecao_rotina_estudo', origem_cta: 'da_objecao' });
    expect(db.gravadas).toEqual([{ jornada: { objecoes: { outra_pos_cursando: 1 } } }]);
  });

  it('cursando outra pós, e já ouviu o argumento: despedida, não repete', async () => {
    const r = await pedir(bancoOutraPos(true, { objecoes: { outra_pos_cursando: 1 } }), 'Já disse acima que estou fazendo', 'outra_pos_cursando');
    expect(r).toMatchObject({ objecao: 'outra_pos_fechou_em_outra', origem_cta: 'despedida' });
  });

  it('chave desligada: as três situações seguem como antes (dúvida, com a troca por palavras)', async () => {
    const r = await pedir(bancoOutraPos(false), 'Bom dia Já assinei com outra instituição Obrigado', 'outra_pos_fechou_em_outra');
    expect(r).toMatchObject({ objecao: 'objecao_duvida' });
    const rotina = await pedir(bancoOutraPos(false), 'já estou fazendo outra pós', 'outra_pos_cursando');
    expect(rotina).toMatchObject({ objecao: 'objecao_rotina_estudo' });
  });
});
