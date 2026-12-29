import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Banco e Anthropic falsos: o turno inteiro roda aqui, sem rede e sem WhatsApp.
// A conta vem da RPC onb_agente_conta; o banco falso devolve este marcador.
const CONTA = '<CONTA>';
const OP = '00000000-0000-4000-8000-000000000001';
const FONE = '554699112233';
/**
 * Uma QUARTA-FEIRA às 15:00 de Ampére (UTC-3), com o relógio congelado. Desde que o horário
 * passou a depender do dia da semana (sábado até meio-dia, domingo fechado), um teste que usasse
 * o relógio de verdade passaria de segunda a sexta e quebraria no fim de semana.
 */
const AGORA = new Date('2026-09-09T18:00:00Z');
/** O carimbo que a onb_agente_registrar_perfil devolve ao marcar a pergunta. */
const MARCADA_EM = '2026-09-09T18:03:00.000Z';

type Linha = Record<string, unknown>;
type Consulta = {
  tabela: string; op: string; filtros: [string, string, unknown][]; dados?: unknown;
  /** As colunas pedidas no select: é por elas que se sabe se a edge pediu o horário da semana. */
  colunas?: string;
};

const estado = vi.hoisted(() => ({
  consultas: [] as { tabela: string; op: string; filtros: [string, string, unknown][]; dados?: unknown }[],
  rpcs: [] as { nome: string; args: Record<string, unknown> }[],
  /** Tudo que bateu no banco, em ORDEM: é o que prova o que veio antes do quê. */
  ordem: [] as string[],
  anthropic: [] as Record<string, unknown>[],
  respostasModelo: [] as unknown[],
  origem: null as Record<string, unknown> | null,
  historico: [] as Record<string, unknown>[],
  saidas: [] as Record<string, unknown>[],
  aluno: null as Record<string, unknown> | null,
  contexto: null as Record<string, unknown> | null,
  config: null as Record<string, unknown> | null,
  /** A migration 20260912120000 ainda não aplicada: o select com as colunas novas falha. */
  configSemSemana: false,
  /** Inbound que chegou depois do que o turno leu (a busca da retomada). */
  novas: [] as Record<string, unknown>[],
  /** wa_message_id já marcados em onb_agente_processadas. */
  feitas: [] as string[],
  /** A marca `manha:disparada` que o tick das 8h grava antes de chamar. */
  marcaManha: null as Record<string, unknown> | null,
  /** Uma passagem de `onb_agente_transferencias` ainda sem `resolvida_em`. */
  transferenciaAberta: null as Record<string, unknown> | null,
  /** O trigger da fila cancelando a linha na entrada. */
  filaCancela: null as string | null,
  /** Ids das pendentes que esta resposta substituiu (o UPDATE ... returning id da fila). */
  filaCanceladas: [] as string[],
  /** Eventos `perfil:pergunta_marcada` que o desfazer encontra por fila_id. */
  marcasPergunta: [] as Record<string, unknown>[],
  /** O que `onb_acelerada_agendar` devolve: 'agendada', 'ja_havia_oferta_viva', etc. */
  aceleradaAgendar: 'agendada' as string,
  /** O que `onb_acelerada_roteiro` devolve (null = nada a oferecer, como era o padrão). */
  roteiro: null as Record<string, unknown> | null,
  tcc: null as Record<string, unknown> | null,
  /** Erro que a onb_agente_registrar_perfil devolve (null = gravou). */
  perfilErro: null as string | null,
  /** A RPC do perfil devolvendo NULO sem erro (oportunidade que o banco não acha). */
  perfilNulo: false,
  /** Quantas chamadas de `onb_agente_mensagens` ainda voltam com erro (o timeout de 8 s do banco). */
  mensagensFalham: 0,
  /** Só falha a leitura desta direção ('todas' = o histórico, sem direção; 'qualquer' = toda leitura). */
  mensagensFalhamEm: 'todas' as 'todas' | 'inbound' | 'outbound' | 'qualquer',
}));

function responder(c: Consulta): { data: unknown; error: unknown } {
  const f = (col: string) => c.filtros.find(([k]) => k === col)?.[2];
  if (c.tabela === 'crm_whatsapp_messages') {
    if (f('wa_message_id')) return { data: estado.origem, error: null };
    if (f('direcao') === 'outbound') return { data: estado.saidas, error: null };
    if (f('direcao') === 'inbound') return { data: estado.novas, error: null }; // retomada
    return { data: estado.historico, error: null };
  }
  if (c.tabela === 'onb_agente_config') {
    // A migration do horário da semana pode não estar aplicada: aí o PostgREST recusa o select
    // com as colunas novas, e a edge tenta de novo sem elas (o teste da reserva usa isto).
    const pediuSemana = String((c as { colunas?: string }).colunas ?? '').includes('horario_fim_sabado');
    if (pediuSemana && estado.configSemSemana) {
      return { data: null, error: { message: 'column onb_agente_config.horario_fim_sabado does not exist' } };
    }
    return { data: estado.config, error: null };
  }
  if (c.tabela === 'onb_agente_eventos' && c.op === 'select') {
    return f('tipo') === 'perfil:pergunta_marcada'
      ? { data: estado.marcasPergunta, error: null }
      : { data: estado.marcaManha, error: null };
  }
  if (c.tabela === 'onb_agente_processadas') {
    if (c.op === 'insert') {
      const id = String((c.dados as Linha).wa_message_id);
      if (estado.feitas.includes(id)) return { data: null, error: { message: 'duplicate key' } };
      estado.feitas.push(id);
      return { data: null, error: null };
    }
    if (c.op === 'select') {
      const ids = (f('wa_message_id') as string[] | undefined) ?? [];
      return { data: estado.feitas.filter((id) => ids.includes(id)).map((id) => ({ wa_message_id: id })), error: null };
    }
  }
  if (c.tabela === 'crm_mensagens_agendadas' && c.op === 'insert') {
    return {
      data: estado.filaCancela
        ? { id: 'fila-nova', status: 'cancelado', erro_detalhe: estado.filaCancela }
        : { id: 'fila-nova', status: 'agendado', erro_detalhe: null },
      error: null,
    };
  }
  // O UPDATE que substitui a pendente devolve as linhas canceladas (returning id).
  if (c.tabela === 'crm_mensagens_agendadas' && c.op === 'update') {
    return { data: estado.filaCanceladas.map((id) => ({ id })), error: null };
  }
  // A passagem já aberta que a retomada fora da janela consulta antes de abrir outra.
  if (c.tabela === 'onb_agente_transferencias') return { data: estado.transferenciaAberta, error: null };
  if (c.tabela === 'ai_api_keys') return { data: { api_key: 'chave-do-banco' }, error: null };
  return { data: null, error: null };
}

function construtor(tabela: string) {
  const c: Consulta = { tabela, op: 'select', filtros: [] };
  estado.consultas.push(c);
  const q: Record<string, unknown> = {};
  const encadeia = (nome: string, fn?: (...a: unknown[]) => void) => {
    q[nome] = (...a: unknown[]) => { fn?.(...a); return q; };
  };
  encadeia('select', (cols) => { if (typeof cols === 'string' && !c.colunas) c.colunas = cols; });
  encadeia('eq', (k, v) => c.filtros.push([String(k), 'eq', v]));
  encadeia('ilike', (k, v) => c.filtros.push([String(k), 'ilike', v]));
  encadeia('gt', (k, v) => c.filtros.push([String(k), 'gt', v]));
  encadeia('gte', (k, v) => c.filtros.push([String(k), 'gte', v]));
  encadeia('in', (k, v) => c.filtros.push([String(k), 'in', v]));
  encadeia('is', (k, v) => c.filtros.push([String(k), 'is', v]));
  encadeia('order');
  encadeia('limit');
  encadeia('insert', (d) => { c.op = 'insert'; c.dados = d; });
  encadeia('update', (d) => { c.op = 'update'; c.dados = d; });
  encadeia('delete', () => { c.op = 'delete'; });
  const registrar = () => { estado.ordem.push(`${c.op}:${c.tabela}`); return responder(c); };
  q.maybeSingle = async () => registrar();
  q.then = (ok: (v: unknown) => unknown, erro?: (e: unknown) => unknown) => Promise.resolve(registrar()).then(ok, erro);
  return q;
}

vi.mock('https://esm.sh/@supabase/supabase-js@2.50.3', () => ({
  createClient: () => ({
    from: (tabela: string) => construtor(tabela),
    rpc: async (nome: string, args: Record<string, unknown>) => {
      estado.rpcs.push({ nome, args });
      estado.ordem.push(`rpc:${nome}`);
      switch (nome) {
        case 'onb_agente_conta': return { data: '<CONTA>', error: null };
        case 'onb_agente_lock_claim': return { data: true, error: null };
        case 'onb_agente_aluno_por_telefone': return { data: estado.aluno ? [estado.aluno] : [], error: null };
        case 'onb_agente_contexto': return { data: estado.contexto, error: null };
        case 'onb_agente_registrar_transferencia': return { data: 'transf-nova', error: null };
        case 'onb_agente_proximas_aulas':
          return { data: [{ data: '2026-09-15', dow: 2, horario: '19:00 - 22:00', titulo: 'Pré-abertura \u2014 Boas-vindas' }], error: null };
        case 'onb_agente_tcc_status': return { data: estado.tcc ? [estado.tcc] : [], error: null };
        case 'onb_agente_registrar_perfil': {
          if (estado.perfilErro) return { data: null, error: { message: estado.perfilErro } };
          if (estado.perfilNulo) return { data: null, error: null };
          const qual = String(args.p_perguntou ?? '');
          return {
            data: {
              meta_pessoal_perguntas: qual === 'meta_pessoal' ? 1 : 0,
              meta_pessoal_perguntada_em: qual === 'meta_pessoal' ? MARCADA_EM : null,
              como_conheceu_perguntas: qual === 'como_conheceu' ? 1 : 0,
              como_conheceu_perguntada_em: qual === 'como_conheceu' ? MARCADA_EM : null,
            },
            error: null,
          };
        }
        case 'onb_acelerada_agendar': return { data: estado.aceleradaAgendar, error: null };
        case 'onb_acelerada_roteiro': return { data: estado.roteiro, error: null };
        case 'onb_agente_desmarcar_pergunta': return { data: true, error: null };
        case 'onb_agente_mensagens': {
          const direcao = (args.p_direcao ?? null) as string | null;
          const falhaAqui = estado.mensagensFalhamEm === 'qualquer' || (direcao ?? 'todas') === estado.mensagensFalhamEm;
          if (estado.mensagensFalham > 0 && falhaAqui) {
            estado.mensagensFalham -= 1;
            return { data: null, error: { message: 'canceling statement due to statement timeout' } };
          }
          if (direcao === 'outbound') return { data: estado.saidas, error: null };
          if (direcao === 'inbound') return { data: estado.novas, error: null }; // retomada
          return { data: estado.historico, error: null };
        }
        default: return { data: true, error: null };
      }
    },
  }),
}));

let handler: (req: Request) => Promise<Response>;

/** A fala ao aluno pelo canal (`responder_ao_aluno`): desde 15/10/2026, a única que sai. */
let falaSeq = 0;
function fala(mensagem: string) {
  falaSeq += 1;
  return { type: 'tool_use', id: `fala-${falaSeq}`, name: 'responder_ao_aluno', input: { mensagem } };
}

/** O instante mais recente, no passado, em que Ampére marcava `hora`:00 (UTC-3 fixo). */
function ultimaVez(hora: number): string {
  const agora = new Date();
  const d = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), agora.getUTCDate(), hora + 3, 0, 0));
  if (d.getTime() > agora.getTime()) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString();
}

function mensagem(extra: Linha = {}): Linha {
  return {
    telefone: FONE, tipo: 'text', conteudo: 'onde fica o material?', metadata: {},
    created_at: ultimaVez(15), direcao: 'inbound', ...extra,
  };
}

async function chamar(payload: Linha = {}) {
  const corpo = { wa_account_id: CONTA, agente_ia_persona: 'aluno', direcao: 'inbound', from_me: false, id: 'wamid.TESTE', ...payload };
  const p = handler(new Request('https://edge.invalid/crm-agente-aluno', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  }));
  await vi.runAllTimersAsync();
  return await p;
}

const eventos = () => estado.consultas.filter((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert')
  .map((c) => (c.dados as Linha).tipo);
const fila = () => estado.consultas.filter((c) => c.tabela === 'crm_mensagens_agendadas' && c.op === 'insert')
  .map((c) => c.dados as Linha);

beforeAll(async () => {
  // O relógio também é falso: o horário do assistente depende do DIA da semana, e o teste não
  // pode passar na quarta e quebrar no domingo.
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
  vi.setSystemTime(AGORA);
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => ({ SUPABASE_URL: 'https://supabase.invalid', AGENTE_ALUNO_ANTHROPIC_KEY: 'chave-teste' } as Record<string, string>)[k] },
    serve: (fn: typeof handler) => { handler = fn; },
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) throw new Error(`rede não autorizada: ${url}`);
    estado.anthropic.push(JSON.parse(init.body));
    const r: any = estado.respostasModelo.shift() ?? { content: [fala('ok')] };
    // `__status` simula a API recusando a chamada (ex.: 400 da escolha forçada de ferramenta).
    if (r?.__status) return new Response(JSON.stringify({ error: { message: 'recusado' } }), { status: r.__status });
    return new Response(JSON.stringify(r), { status: 200 });
  }));
  await import('./index');
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

beforeEach(() => {
  vi.setSystemTime(AGORA); // cada turno avança o relógio falso alguns segundos
  estado.consultas = [];
  estado.rpcs = [];
  estado.aceleradaAgendar = 'agendada';
  estado.roteiro = null;
  estado.ordem = [];
  estado.anthropic = [];
  estado.respostasModelo = [];
  estado.origem = mensagem();
  estado.historico = [
    mensagem(),
    { direcao: 'outbound', tipo: 'template', conteudo: 'Oi! Aqui é o vídeo do cronograma.', telefone: FONE, created_at: new Date(Date.parse(ultimaVez(15)) - 3_600_000).toISOString(), metadata: { origem: 'automacao' } },
  ];
  estado.saidas = [{ telefone: FONE, created_at: new Date(Date.parse(ultimaVez(15)) - 3_600_000).toISOString(), metadata: { origem: 'automacao' } }];
  estado.aluno = {
    oportunidade_id: OP, via: 'card', lead_id: 'lead-1', lead_nome: 'Ana Souza', etapa_id: 'e1',
    etapa_nome: 'D+3 · CRONOGRAMA', papel: 'conversa', entrou_na_etapa_em: ultimaVez(9), total_em_integracao: 1,
  };
  estado.contexto = {
    lead_nome: 'Ana Souza', marca: 'PPGVET Educação', pos_nome: 'Bovinos', pos_tcc: 'obrigatorio', turma_id: 'turma-1',
    turma_nome: '02/26 #01', dias_semana: [2], horario_inicio: '19:00:00', horario_fim: '22:00:00',
    grupo_url: 'https://chat.whatsapp.com/grupo-da-turma', no_grupo: null, transferencia_aberta: null,
  };
  estado.config = {
    modelo: 'claude-sonnet-5', horario_inicio: '08:00:00', horario_fim: '21:00:00',
    horario_fim_sabado: '12:00:00', atende_domingo: false, teste_telefones: [],
    liberado_para_todos: true,
    tcc_site_url: 'https://tcc.ppgeducacao.com.br', mentoria_tcc_quando: 'todo sábado, às 9h',
    mentoria_tcc_url: 'https://meet.google.com/cft-inax-tbw',
  };
  estado.configSemSemana = false;
  estado.novas = [];
  estado.mensagensFalham = 0;
  estado.mensagensFalhamEm = 'todas';
  estado.feitas = [];
  estado.marcaManha = null;
  estado.transferenciaAberta = null;
  estado.filaCancela = null;
  estado.filaCanceladas = [];
  estado.marcasPergunta = [];
  estado.tcc = null;
  estado.perfilErro = null;
  estado.perfilNulo = false;
});

const C = { wa_account_id: CONTA };

describe('crm-agente-aluno: gates antes do modelo', () => {
  it('outra conta ou outra persona nem entram', async () => {
    expect(await (await chamar({ wa_account_id: 'outra' })).json()).toEqual({ ok: true, pulado: 'numero' });
    expect(await (await chamar({ ...C, agente_ia_persona: 'qualificador' })).json()).toEqual({ ok: true, pulado: 'numero' });
    expect(estado.anthropic).toHaveLength(0);
  });

  it('mensagem que o banco não conhece nesta conta é ignorada (endpoint público)', async () => {
    estado.origem = null;
    await chamar(C);
    expect(estado.anthropic).toHaveLength(0);
    expect(eventos()).toEqual([]);
  });

  it('uma PESSOA falou por último: cala', async () => {
    estado.saidas = [{ telefone: FONE, created_at: ultimaVez(15), metadata: { origem: 'humano', enviado_por_nome: 'Suporte' } }];
    await chamar(C);
    expect(eventos()).toContain('pulado:humano_no_comando');
    expect(estado.anthropic).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('fora do horário: registra o adiamento e não chama o modelo nem enfileira', async () => {
    estado.origem = mensagem({ created_at: ultimaVez(23) });
    await chamar(C);
    expect(eventos()).toContain('adiado:fora_do_horario');
    expect(estado.anthropic).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('etapa sem papel (saída do funil): cala', async () => {
    estado.aluno = { ...estado.aluno, papel: null, etapa_nome: 'INTEGRADO' };
    await chamar(C);
    expect(eventos()).toContain('pulado:etapa');
    expect(estado.anthropic).toHaveLength(0);
  });

  it('allowlist de teste preenchida sem o número: cala', async () => {
    estado.config = { ...estado.config, teste_telefones: ['46 99999-0000'] };
    await chamar(C);
    expect(eventos()).toContain('pulado:fora_da_allowlist');
    expect(estado.anthropic).toHaveLength(0);
  });

  it('passagem aberta de antes: cala até alguém da equipe responder', async () => {
    estado.contexto = { ...estado.contexto, transferencia_aberta: { id: 'transf-velha', assunto: 'financeiro' } };
    await chamar(C);
    expect(eventos()).toContain('pulado:transferencia_aberta');
    expect(estado.anthropic).toHaveLength(0);
  });

  it('reação não acorda o modelo', async () => {
    estado.origem = mensagem({ tipo: 'reaction', conteudo: '[reacao]👍' });
    await chamar(C);
    expect(eventos()).toContain('pulado:reacao');
    expect(estado.anthropic).toHaveLength(0);
  });
});

describe('crm-agente-aluno: o horário da semana', () => {
  /**
   * Põe o relógio falso e a conversa inteira num instante. O gate do horário olha o dia da
   * semana da mensagem, e a janela das 24h olha a idade dela: os dois precisam do mesmo instante.
   */
  const em = (utc: string) => {
    const quando = new Date(utc);
    vi.setSystemTime(quando);
    const iso = quando.toISOString();
    estado.origem = mensagem({ created_at: iso });
    estado.historico = [mensagem({ created_at: iso })];
    estado.saidas = [{
      telefone: FONE, created_at: new Date(quando.getTime() - 3_600_000).toISOString(),
      metadata: { origem: 'automacao' },
    }];
  };

  it('sábado de manhã responde', async () => {
    em('2026-09-12T14:00:00Z'); // sábado, 11:00 em Ampére
    await chamar(C);
    expect(eventos()).toContain('respondido');
    expect(fila()).toHaveLength(1);
  });

  it('sábado depois do meio-dia fica para a segunda', async () => {
    em('2026-09-12T15:30:00Z'); // sábado, 12:30 em Ampére
    await chamar(C);
    expect(eventos()).toContain('adiado:fora_do_horario');
    expect(estado.anthropic).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('domingo é fechado o dia inteiro, e só abre por configuração', async () => {
    em('2026-09-13T13:00:00Z'); // domingo, 10:00 em Ampére
    await chamar(C);
    expect(eventos()).toContain('adiado:fora_do_horario');
    expect(fila()).toHaveLength(0);

    estado.consultas = [];
    estado.config = { ...estado.config, atende_domingo: true };
    em('2026-09-13T13:00:00Z');
    await chamar({ ...C, id: 'wamid.DOMINGO' });
    expect(eventos()).toContain('respondido');
  });

  /**
   * A edge sobe sozinha no push e a migration do horário da semana é aplicada à mão. Enquanto ela
   * não for aplicada, o `onb_agente_manha_tick` vivo é o de 12 h, que não conhece dia da semana:
   * adiar o sábado à tarde ali seria adiar para uma retomada que NUNCA chega (segunda de manhã
   * está a 41 h do adiamento). Então, sem as colunas, vale a janela única de antes, todo dia, e o
   * aluno é respondido na hora, como era. A ausência das colunas é o sinal de que o tick é o
   * antigo: as duas coisas nascem da mesma migration.
   */
  it('config sem as colunas da semana (migration ainda não aplicada): volta à janela única, sem adiar o fim de semana', async () => {
    estado.configSemSemana = true;
    em('2026-09-12T15:30:00Z'); // sábado, 12:30 em Ampére
    await chamar(C);
    const daConfig = estado.consultas.filter((c) => c.tabela === 'onb_agente_config');
    expect(daConfig).toHaveLength(2); // a tentativa com as colunas novas e a leitura antiga
    expect(String(daConfig[1].colunas)).not.toContain('horario_fim_sabado');
    expect(eventos()).not.toContain('adiado:fora_do_horario');
    expect(eventos()).toContain('respondido');

    // E o domingo também: sem as colunas, ninguém retomaria a mensagem na segunda.
    estado.consultas = [];
    em('2026-09-13T13:00:00Z'); // domingo, 10:00 em Ampére
    await chamar({ ...C, id: 'wamid.DOMINGO-VELHO' });
    expect(eventos()).toContain('respondido');
  });
});

/**
 * O fim de semana criou um par novo: a edge adia o que chega sábado à tarde, e o tick da manhã vai
 * buscar até 48 h atrás para retomar na segunda. Só que a janela das 24 h da edge não conhece
 * exceção, e a Meta também não deixa responder texto livre depois dela. Como o tick grava
 * `manha:disparada` ANTES de chamar, nenhuma rodada seguinte busca essa pessoa de novo: sair
 * calado aqui é a mensagem do aluno morrer sem ninguém saber. Então vira passagem para a equipe.
 */
describe('crm-agente-aluno: a retomada que chega depois das 24 h', () => {
  /** Segunda-feira 8h05 de Ampére, retomando o que ele escreveu sábado às 13h (43 h antes). */
  const segundaDeManha = () => {
    vi.setSystemTime(new Date('2026-09-14T11:05:00Z'));
    const sabado = '2026-09-12T16:00:00Z';
    estado.historico = [mensagem({ created_at: sabado })];
    estado.saidas = [{
      telefone: FONE, created_at: '2026-09-11T14:00:00Z', metadata: { origem: 'automacao' },
    }];
    estado.marcaManha = { telefone: FONE };
  };

  it('passa para a equipe em vez de calar, e não chama o modelo', async () => {
    segundaDeManha();
    await chamar({ ...C, id: 'manha-fim-de-semana', motivo: 'manha', telefone: FONE });
    const transf = estado.rpcs.find((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf?.args).toMatchObject({ p_assunto: 'outro' });
    expect(String(transf?.args.p_motivo)).toContain('24 horas');
    expect(eventos()).toContain('pulado:janela');
    expect(estado.anthropic).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('não incomoda quem já está com a conversa: passagem aberta ou pessoa no comando', async () => {
    segundaDeManha();
    estado.transferenciaAberta = { id: 'transf-velha' };
    await chamar({ ...C, id: 'manha-com-passagem', motivo: 'manha', telefone: FONE });
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_registrar_transferencia');
    expect(eventos()).toContain('pulado:janela');

    estado.consultas = [];
    estado.rpcs = [];
    segundaDeManha();
    // O histórico chega do banco da mais nova para a mais velha: a pessoa falou depois dele.
    estado.historico = [
      { direcao: 'outbound', tipo: 'text', conteudo: 'Oi, eu respondo', telefone: FONE, created_at: '2026-09-12T17:00:00Z', metadata: { origem: 'humano' } },
      mensagem({ created_at: '2026-09-12T16:00:00Z' }),
    ];
    await chamar({ ...C, id: 'manha-com-humano', motivo: 'manha', telefone: FONE });
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_registrar_transferencia');
  });

  it('quem escreveu dentro das 24 h segue respondido normalmente', async () => {
    vi.setSystemTime(new Date('2026-09-14T11:05:00Z'));
    const ontemANoite = '2026-09-14T01:00:00Z'; // domingo 22h em Ampére, 10 h antes
    estado.historico = [mensagem({ created_at: ontemANoite })];
    estado.saidas = [{ telefone: FONE, created_at: '2026-09-13T14:00:00Z', metadata: { origem: 'automacao' } }];
    estado.marcaManha = { telefone: FONE };
    await chamar({ ...C, id: 'manha-dentro-da-janela', motivo: 'manha', telefone: FONE });
    expect(eventos()).not.toContain('pulado:janela');
    expect(eventos()).toContain('respondido');
  });
});

/**
 * 17/12/2026: a leitura do histórico estourava os 8 s do banco, o erro era ignorado e a lista
 * vazia virava "a janela de 24 h fechou". A Herika tocou "Não estou" às 21h, a retomada das 8h
 * caiu nisso e o link do grupo só chegou pela mão de uma pessoa. Falha de leitura agora é falha.
 */
describe('crm-agente-aluno: a leitura da conversa que falha', () => {
  it('erro nas duas tentativas: chama a equipe dizendo que foi falha técnica, nunca "janela fechada"', async () => {
    estado.mensagensFalham = 2;
    await chamar({ ...C, id: 'wamid.HIST_FALHOU' });
    const transf = estado.rpcs.find((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf?.args).toMatchObject({ p_assunto: 'outro' });
    expect(String(transf?.args.p_motivo)).toContain('não conseguiu ler a conversa');
    expect(String(transf?.args.p_motivo)).not.toContain('24 horas');
    expect(eventos()).toContain('erro:historico');
    expect(eventos()).not.toContain('pulado:janela');
    expect(estado.anthropic).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('na retomada das 8h também: a marca já foi gravada, calar seria perder o aluno', async () => {
    vi.setSystemTime(new Date('2026-09-10T11:05:00Z')); // quinta 8h05, ele escreveu às 21h de quarta
    estado.historico = [mensagem({ created_at: '2026-09-10T00:03:00Z' })];
    estado.marcaManha = { telefone: FONE };
    estado.mensagensFalham = 2;
    await chamar({ ...C, id: 'manha-hist-falhou', motivo: 'manha', telefone: FONE });
    expect(estado.rpcs.map((r) => r.nome)).toContain('onb_agente_registrar_transferencia');
    expect(eventos()).toContain('erro:historico');
    expect(eventos()).not.toContain('pulado:janela');
  });

  it('não abre outra passagem se a equipe já foi chamada', async () => {
    estado.mensagensFalham = 2;
    estado.transferenciaAberta = { id: 'transf-velha' };
    await chamar({ ...C, id: 'wamid.HIST_FALHOU_ABERTA' });
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_registrar_transferencia');
    expect(eventos()).toContain('erro:historico');
    expect(estado.anthropic).toHaveLength(0);
  });

  it('com uma pessoa conduzindo a conversa, não chama a equipe (erro antes das portas não faz barulho)', async () => {
    estado.mensagensFalham = 2;
    estado.saidas = [{ telefone: FONE, created_at: ultimaVez(15), metadata: { origem: 'humano', enviado_por_nome: 'Suporte' } }];
    await chamar({ ...C, id: 'wamid.HIST_FALHOU_HUMANO' });
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_registrar_transferencia');
    expect(eventos()).toContain('erro:historico');
    expect(estado.anthropic).toHaveLength(0);
  });

  it('se nem a leitura curta das saídas funcionar, chama a equipe mesmo assim', async () => {
    // Duas tentativas do histórico + duas da leitura curta. O banco "diria" que há uma pessoa, mas
    // o turno não consegue saber: sem saber, silêncio é pior que uma passagem a mais.
    estado.saidas = [{ telefone: FONE, created_at: ultimaVez(15), metadata: { origem: 'humano' } }];
    estado.mensagensFalham = 4;
    estado.mensagensFalhamEm = 'qualquer';
    await chamar({ ...C, id: 'wamid.HIST_E_SAIDAS_FALHARAM' });
    // (a retomada do `finally` lê só as de entrada: não entra na conta)
    expect(estado.rpcs.filter((r) => r.nome === 'onb_agente_mensagens' && r.args.p_direcao !== 'inbound')).toHaveLength(4);
    expect(estado.rpcs.map((r) => r.nome)).toContain('onb_agente_registrar_transferencia');
    expect(estado.anthropic).toHaveLength(0);
  });

  it('erro só na primeira tentativa: a segunda lê e o aluno é respondido', async () => {
    estado.mensagensFalham = 1;
    await chamar({ ...C, id: 'wamid.HIST_UMA_FALHA' });
    expect(estado.rpcs.filter((r) => r.nome === 'onb_agente_mensagens' && !r.args.p_direcao)).toHaveLength(2);
    expect(eventos()).not.toContain('erro:historico');
    expect(eventos()).toContain('respondido');
  });

  it('a busca vai pelos 8 dígitos e pela conta, não por ilike', async () => {
    await chamar({ ...C, id: 'wamid.HIST_ARGS' });
    const h = estado.rpcs.find((r) => r.nome === 'onb_agente_mensagens' && !r.args.p_direcao);
    expect(h?.args).toMatchObject({ p_conta: CONTA, p_fone8: FONE.slice(-8), p_limite: 120 });
    expect(estado.consultas.some((c) => c.tabela === 'crm_whatsapp_messages' && c.filtros.some(([, op]) => op === 'ilike')))
      .toBe(false);
  });

  it('se só a leitura das saídas falhar, a porta do humano usa o histórico e não fala por cima', async () => {
    estado.historico = [
      { direcao: 'outbound', tipo: 'text', conteudo: 'Oi, eu respondo', telefone: FONE, created_at: ultimaVez(15), metadata: { origem: 'humano', enviado_por_nome: 'Suporte' } },
      mensagem({ created_at: new Date(Date.parse(ultimaVez(15)) - 60_000).toISOString() }),
    ];
    estado.mensagensFalham = 2;
    estado.mensagensFalhamEm = 'outbound';
    await chamar({ ...C, id: 'wamid.SAIDAS_FALHARAM' });
    expect(eventos()).toContain('pulado:humano_no_comando');
    expect(estado.anthropic).toHaveLength(0);
  });
});

describe('crm-agente-aluno: o turno', () => {
  it('responde pela fila, como assistente, sem criado_por, pela conta do aluno', async () => {
    estado.respostasModelo = [{ content: [fala('Fica na plataforma \u2014 no **material didático do curso**.')] }];
    await chamar(C);
    const [linha] = fila();
    expect(linha).toMatchObject({ criado_por_nome: 'Assistente pedagógico', wa_account_id: '<CONTA>', tipo_mensagem: 'texto', status: 'agendado', oportunidade_id: OP });
    expect(linha).not.toHaveProperty('criado_por');
    // Saneado na saída: sem travessão e com o negrito do WhatsApp.
    expect(linha.conteudo).toBe('Fica na plataforma, no *material didático do curso*.');
    expect(eventos()).toContain('respondido');
  });

  it('system em dois blocos, cache só no prompt fixo, primeira mensagem do usuário', async () => {
    await chamar(C);
    const [corpo] = estado.anthropic as { system: Linha[]; messages: Linha[]; tools: Linha[]; thinking: Linha; model: string }[];
    expect(corpo.model).toBe('claude-sonnet-5');
    expect(corpo.thinking).toEqual({ type: 'disabled' });
    expect(corpo.system).toHaveLength(2);
    expect(corpo.system[0].cache_control).toEqual({ type: 'ephemeral' });
    expect(corpo.system[1].cache_control).toBeUndefined();
    expect(String(corpo.system[1].text)).toContain('CONTEXTO DESTE ALUNO');
    expect(corpo.messages[0].role).toBe('user');
    expect(corpo.messages[corpo.messages.length - 1].role).toBe('user');
    // Lista FECHADA e na ordem, de propósito: é o que impede alguém de dar uma ferramenta nova
    // ao assistente sem ninguém perceber. As duas últimas são da integração acelerada.
    expect(corpo.tools.map((t) => t.name)).toEqual([
      'nao_responder', 'passar_para_atendente', 'consultar_proximas_aulas',
      'registrar_grupo_da_turma', 'registrar_preferencia_ligacao', 'consultar_tcc',
      'registrar_perfil_do_aluno', 'marcar_passo_concluido', 'entregar_proximo_passo',
      // 15/10/2026: o canal da fala. Por último, para o prefixo do cache mudar uma vez só.
      'responder_ao_aluno',
    ]);
    // O canal com o campo garantido pela API.
    const canal = (corpo.tools as Linha[]).find((t) => t.name === 'responder_ao_aluno')!;
    expect(canal.strict).toBe(true);
    // A chamada normal NÃO força ferramenta: a escolha forçada é só da reescrita.
    expect((corpo as Linha).tool_choice).toBeUndefined();
  });

  it('a ferramenta do perfil não tem campo de sexo, e as listas são fechadas', async () => {
    await chamar(C);
    const [corpo] = estado.anthropic as { tools: { name: string; input_schema: { properties: Record<string, Linha> } }[] }[];
    const perfil = corpo.tools.find((t) => t.name === 'registrar_perfil_do_aluno')!;
    expect(Object.keys(perfil.input_schema.properties).sort()).toEqual(
      ['acabei_de_perguntar', 'como_conheceu', 'como_conheceu_detalhe', 'meta_pessoal', 'meta_pessoal_categoria'],
    );
    expect(JSON.stringify(perfil)).not.toMatch(/sexo/i);
    expect(perfil.input_schema.properties.acabei_de_perguntar.enum).toEqual(['meta_pessoal', 'como_conheceu']);
    expect(perfil.input_schema.properties.como_conheceu.enum).toEqual(
      ['redes_sociais', 'indicacao', 'google_site', 'curso_evento_ppg', 'youtube', 'outro'],
    );
  });

  it('botão "Não estou": grava o grupo e o link vai mesmo se o modelo esquecer', async () => {
    estado.origem = mensagem({
      tipo: 'button', conteudo: 'Não estou',
      metadata: { interactive_reply: { tipo: 'template_button', id: 'Não estou', title: 'Não estou' } },
    });
    estado.respostasModelo = [{ content: [fala('Te mando o link agora!')] }];
    await chamar(C);
    expect(estado.rpcs).toContainEqual({ nome: 'onb_agente_registrar_grupo', args: { p_oportunidade_id: OP, p_no_grupo: false } });
    const [linha] = fila();
    expect(String(linha.conteudo)).toContain('https://chat.whatsapp.com/grupo-da-turma');
  });

  it('botão "Não estou" fora do horário: grava mesmo assim, e deixa a resposta para as 8h', async () => {
    estado.origem = mensagem({
      tipo: 'button', conteudo: 'Não estou', created_at: ultimaVez(23),
      metadata: { interactive_reply: { tipo: 'template_button', id: 'ONB_GRUPO_NAO', title: 'Não estou' } },
    });
    await chamar(C);
    expect(estado.rpcs.map((r) => r.nome)).toContain('onb_agente_registrar_grupo');
    expect(eventos()).toContain('adiado:fora_do_horario');
    expect(fila()).toHaveLength(0);
  });

  it('passar_para_atendente: registra a passagem e manda só a frase curta', async () => {
    estado.origem = mensagem({ conteudo: 'meu boleto veio com valor errado' });
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'passar_para_atendente', input: { assunto: 'financeiro', motivo: 'boleto com valor errado' } }] },
      { content: [fala('Deixa eu confirmar isso certinho aqui e já te retorno.')] },
    ];
    await chamar(C);
    const transf = estado.rpcs.find((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf?.args).toMatchObject({ p_oportunidade_id: OP, p_assunto: 'financeiro', p_wa_account_id: '<CONTA>' });
    expect(eventos()).toContain('transferido:financeiro');
    expect(fila()[0].conteudo).toBe('Deixa eu confirmar isso certinho aqui e já te retorno.');
    // No histórico da 2ª chamada entra só o bloco de ferramenta, nunca o texto que veio junto.
    const segunda = estado.anthropic[1] as { messages: { role: string; content: unknown }[] };
    const doAssistente = segunda.messages[segunda.messages.length - 2];
    expect(doAssistente.role).toBe('assistant');
    expect((doAssistente.content as Linha[]).every((b) => b.type === 'tool_use')).toBe(true);
  });

  it('nao_responder: silêncio, nada na fila', async () => {
    estado.origem = mensagem({ conteudo: 'obrigado!' });
    estado.respostasModelo = [{ content: [{ type: 'tool_use', id: 't1', name: 'nao_responder', input: { motivo: 'agradecimento' } }] }];
    await chamar(C);
    expect(eventos()).toContain('silencio');
    expect(fila()).toHaveLength(0);
  });

  it('texto antes da ferramenta nunca vira resposta, nem quando a rodada seguinte e a reescrita ficam vazias', async () => {
    estado.respostasModelo = [
      { content: [
        { type: 'text', text: 'Preciso analisar a turma e decidir o que responder.' },
        { type: 'tool_use', id: 't1', name: 'consultar_proximas_aulas', input: {} },
      ] },
      { content: [] },
      { content: [] }, // a reescrita também volta sem fala
    ];
    await chamar(C);
    expect(estado.anthropic).toHaveLength(3);
    expect(fila()).toHaveLength(0);
    expect(eventos()).toContain('canal:corrigir');
    // Falha não é silêncio: o aluno escreveu e ninguém respondeu, então vai para a equipe.
    expect(eventos()).toContain('transferido_sem_aviso');
    expect(estado.rpcs.find((r) => r.nome === 'onb_agente_registrar_transferencia')?.args).toMatchObject({ p_assunto: 'outro' });
    expect(eventos()).not.toContain('respondido');
  });

  it('não recupera texto intermediário quando esgota as quatro rodadas de ferramentas', async () => {
    estado.respostasModelo = Array.from({ length: 4 }, (_, i) => ({ content: [
      { type: 'text', text: 'Preciso analisar a turma e decidir o que responder.' },
      { type: 'tool_use', id: `t${i}`, name: 'consultar_proximas_aulas', input: {} },
    ] }));
    await chamar(C);
    expect(estado.anthropic).toHaveLength(4);
    expect(fila()).toHaveLength(0);
    expect(eventos()).not.toContain('respondido');
    // Esgotar as rodadas também vai para a equipe, em vez de calar.
    expect(eventos()).toContain('transferido_sem_aviso');
  });

  it('transfere sem aviso se só recebeu análise junto da ferramenta', async () => {
    estado.respostasModelo = [
      { content: [
        { type: 'text', text: 'Vou passar o caso ao financeiro e interromper a resposta.' },
        { type: 'tool_use', id: 't1', name: 'passar_para_atendente', input: { assunto: 'financeiro' } },
      ] },
      { content: [{ type: 'text', text: '<thinking>Preciso formular uma frase curta.' }] },
      // A reescrita insiste em texto solto: nada sai, e a passagem já aberta fica sem aviso.
      { content: [{ type: 'text', text: 'Deixa eu confirmar isso certinho aqui e já te retorno.' }] },
    ];
    await chamar(C);
    expect(fila()).toHaveLength(0);
    expect(eventos()).toContain('transferido_sem_aviso');
    expect(estado.rpcs.map((r) => r.nome)).toContain('onb_agente_registrar_transferencia');
  });

  it('consultar_proximas_aulas devolve a linha saneada ao modelo', async () => {
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'consultar_proximas_aulas', input: { quantidade: 1 } }] },
      { content: [fala('A próxima é terça, 15/09, das 19:00 às 22:00.')] },
    ];
    await chamar(C);
    expect(estado.rpcs).toContainEqual({ nome: 'onb_agente_proximas_aulas', args: { p_turma_id: 'turma-1', p_qtd: 1 } });
    const segunda = estado.anthropic[1] as { messages: { content: Linha[] }[] };
    const resultado = segunda.messages[segunda.messages.length - 1].content[0];
    expect(resultado.content).toBe('terça-feira, 15/09/2026, das 19:00 às 22:00: Pré-abertura, Boas-vindas');
  });

  it('turma desconhecida: a consulta de aulas manda passar, sem chamar a RPC', async () => {
    estado.contexto = { ...estado.contexto, turma_id: null, turma_nome: null };
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'consultar_proximas_aulas', input: {} }] },
      { content: [fala('Deixa eu confirmar sua turma e já te retorno.')] },
    ];
    await chamar(C);
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_proximas_aulas');
  });

  it('lista de teste vazia sem liberado_para_todos: cala (produção é decisão explícita)', async () => {
    estado.config = { ...estado.config, teste_telefones: [], liberado_para_todos: false };
    await chamar(C);
    expect(eventos()).toContain('pulado:nao_liberado');
    expect(estado.anthropic).toHaveLength(0);
    expect(fila()).toHaveLength(0);
  });

  it('o que uma PESSOA da equipe escreveu não chega ao modelo, só o aviso de que respondeu', async () => {
    const antes = (h: number) => new Date(Date.parse(ultimaVez(15)) - h * 3_600_000).toISOString();
    estado.origem = mensagem({ conteudo: 'se eu pagar dia 15 tem juros? me manda de novo' });
    estado.historico = [
      mensagem({ conteudo: 'se eu pagar dia 15 tem juros? me manda de novo' }),
      { direcao: 'outbound', tipo: 'template', conteudo: 'Reta final da integração!', telefone: FONE, created_at: antes(1), metadata: { origem: 'automacao' } },
      { direcao: 'outbound', tipo: 'text', conteudo: 'Sua parcela é R$ 389,90, vence 10/10: https://boleto.exemplo/abc', telefone: FONE, created_at: antes(30), metadata: { origem: 'humano' } },
    ];
    await chamar(C);
    const enviado = JSON.stringify((estado.anthropic[0] as { messages: unknown }).messages);
    expect(enviado).not.toContain('389');
    expect(enviado).not.toContain('boleto.exemplo');
    expect(enviado).toContain('(aqui um atendente da equipe respondeu ao aluno)');
    expect(enviado).toContain('Reta final da integração!');
  });

  it('fila que cancela a resposta na entrada vira erro:fila_bloqueou, não respondido', async () => {
    estado.filaCancela = 'bloqueado: lead arquivado (não recebe disparo)';
    await chamar(C);
    expect(fila()).toHaveLength(1);
    expect(eventos()).toContain('erro:fila_bloqueou');
    expect(eventos()).not.toContain('respondido');
  });

  it('fila que barra a resposta passa para a equipe (falha não é silêncio, 29/12/2026)', async () => {
    // Maileide: o bloqueio permanente da fase de lead cancelou três respostas, e o card ficou na
    // coluna da IA com ela esperando. Agora a passagem leva o card para PAUSADO com o motivo.
    estado.filaCancela = 'bloqueado: bloqueio_permanente';
    await chamar(C);
    const transf = estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf).toHaveLength(1);
    expect(transf[0].args).toMatchObject({ p_assunto: 'outro' });
    expect(String(transf[0].args.p_motivo)).toContain('barrada na fila');
    expect(String(transf[0].args.p_motivo)).toContain('bloqueio_permanente');
    expect(eventos()).toContain('transferido:outro');
    expect(eventos()).toContain('erro:fila_bloqueou');
  });

  it('fila que barra a DESPEDIDA de uma passagem não abre uma segunda', async () => {
    estado.filaCancela = 'bloqueado: bloqueio_permanente';
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'passar_para_atendente', input: { assunto: 'financeiro', motivo: 'boleto' } }] },
      { content: [fala('Deixa eu confirmar isso certinho aqui e já te retorno.')] },
    ];
    await chamar(C);
    const transf = estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf).toHaveLength(1);
    expect(transf[0].args).toMatchObject({ p_assunto: 'financeiro' });
  });

  it('consultar_tcc com o de-para indisponível manda passar, e não diz que não achou', async () => {
    estado.tcc = { encontrados: null, rotulo: null, transferir: true };
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'consultar_tcc', input: {} }] },
      { content: [fala('Deixa eu confirmar isso certinho aqui e já te retorno.')] },
    ];
    await chamar(C);
    const segunda = estado.anthropic[1] as { messages: { content: Linha[] }[] };
    const resultado = String(segunda.messages[segunda.messages.length - 1].content[0].content);
    expect(resultado).toContain('precisa de uma pessoa da equipe');
    expect(resultado).not.toContain('Não achei');
  });

  it('o link do grupo NÃO vai de novo se ele já recebeu (caso David, 21/09)', async () => {
    // Ele tocou "Não estou" e recebeu o link. Meia hora depois perguntou "é um vídeo?" e o modelo
    // chamou registrar_grupo_da_turma sem motivo — o código colava o link outra vez no fim.
    const LINK = 'https://chat.whatsapp.com/grupo-da-turma';
    estado.origem = mensagem({ tipo: 'text', conteudo: 'É um vídeo?' });
    estado.historico = [
      estado.origem,
      mensagem({ direcao: 'outbound', conteudo: `Segue o link do grupo da sua turma:\n${LINK}` }),
    ];
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'registrar_grupo_da_turma', input: { esta_no_grupo: false } }] },
      { content: [fala('É vídeo sim, já te mando.')] },
    ];
    await chamar(C);
    // O que importa é o que SAI: o link não pode aparecer na mensagem. (O evento sozinho não
    // provava nada — apagando a correção e mantendo o evento, o teste continuava passando.)
    expect(fila()[0].conteudo).not.toContain(LINK);
    expect(eventos()).toContain('link_do_grupo:ja_foi');
  });

  it('mas se o envio do link FALHOU, ele vai de novo: no aparelho dele não chegou nada', async () => {
    // 17% das saídas da casa em 30 dias voltam `failed`. Se um envio que não chegou desarmasse a
    // rede, o aluno ficaria sem link nenhum justamente quando pergunta por ele.
    const LINK = 'https://chat.whatsapp.com/grupo-da-turma';
    estado.origem = mensagem({ tipo: 'text', conteudo: 'E o grupo da turma?' });
    estado.historico = [
      estado.origem,
      mensagem({
        direcao: 'outbound', status_entrega: 'failed',
        conteudo: `Segue o link do grupo da sua turma:\n${LINK}`,
      }),
    ];
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'registrar_grupo_da_turma', input: { esta_no_grupo: false } }] },
      { content: [fala('Segue o link do grupo da sua turma.')] },
    ];
    await chamar(C);
    expect(eventos()).not.toContain('link_do_grupo:ja_foi');
    expect(fila()[0].conteudo).toContain(LINK);
  });

  it('oferta viva + ele aceita: o resultado EMPURRA para entregar (caso Paola, 29/09)', async () => {
    // A oferta do material didático saiu às 08:45, ela respondeu "Simm" às 08:50, e o modelo
    // chamou marcar_passo_concluido. O banco recusou certo (`ja_havia_oferta_viva`), mas o
    // texto que voltava era "siga a conversa normalmente" — então ele explicou onde ficava o
    // material em vez de mandar o vídeo. Quem disse SIM não recebeu nada.
    estado.aceleradaAgendar = 'ja_havia_oferta_viva';
    estado.origem = mensagem({ tipo: 'text', conteudo: 'Simm' });
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'marcar_passo_concluido', input: { como_ele_disse: 'Simm' } }] },
      { content: [fala('Segue o vídeo do material didático.')] },
    ];
    await chamar(C);
    const segunda = estado.anthropic[1] as { messages: { content: Linha[] }[] };
    const resultado = String(segunda.messages[segunda.messages.length - 1].content[0].content);
    expect(resultado).toContain('entregar_proximo_passo');
    expect(resultado).not.toMatch(/siga a conversa normalmente/i);
  });

  it('sem oferta viva, marcar_passo_concluido segue mudo como sempre foi', async () => {
    estado.aceleradaAgendar = 'agendada';
    estado.origem = mensagem({ tipo: 'text', conteudo: 'consegui entrar, obrigada' });
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'marcar_passo_concluido', input: { como_ele_disse: 'consegui entrar' } }] },
      { content: [fala('Que bom que deu certo.')] },
    ];
    await chamar(C);
    const segunda = estado.anthropic[1] as { messages: { content: Linha[] }[] };
    const resultado = String(segunda.messages[segunda.messages.length - 1].content[0].content);
    expect(resultado).toMatch(/siga a conversa normalmente/i);
    expect(resultado).not.toContain('entregar_proximo_passo');
  });

  it('recusa por outro motivo (teto do dia) não manda entregar nada', async () => {
    estado.aceleradaAgendar = 'teto_do_dia';
    estado.origem = mensagem({ tipo: 'text', conteudo: 'vi o vídeo' });
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'marcar_passo_concluido', input: { como_ele_disse: 'vi o vídeo' } }] },
      { content: [fala('Boa.')] },
    ];
    await chamar(C);
    const segunda = estado.anthropic[1] as { messages: { content: Linha[] }[] };
    const resultado = String(segunda.messages[segunda.messages.length - 1].content[0].content);
    expect(resultado).not.toContain('entregar_proximo_passo');
  });

  it('"Não estou" sem link e depois "parem de me mandar": uma passagem por assunto', async () => {
    estado.contexto = { ...estado.contexto, grupo_url: null };
    estado.origem = mensagem({
      tipo: 'button', conteudo: 'Não estou',
      metadata: { interactive_reply: { tipo: 'template_button', id: 'ONB_GRUPO_NAO', title: 'Não estou' } },
    });
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'passar_para_atendente', input: { assunto: 'nao_quer_mensagens', motivo: 'parem de me mandar mensagem' } }] },
      { content: [fala('Entendi, vou ajustar isso por aqui.')] },
    ];
    await chamar(C);
    const assuntos = estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_transferencia').map((r) => r.args.p_assunto);
    expect(assuntos).toEqual(['grupo_sem_link', 'nao_quer_mensagens']);
    // O resultado da ferramenta não promete que as mensagens param (nenhuma automação lê a pausa).
    const segunda = estado.anthropic[1] as { messages: { content: Linha[] }[] };
    expect(String(segunda.messages[segunda.messages.length - 1].content[0].content)).not.toMatch(/mensagens autom.ticas param/);
  });

  it('botão de ligação de madrugada: grava sem abrir passagem, e às 8h abre e pergunta', async () => {
    const botao = mensagem({
      tipo: 'button', conteudo: 'Fim da tarde', created_at: ultimaVez(23),
      metadata: { interactive_reply: { tipo: 'template_button', id: 'ONB_LIGAR_TARDE', title: 'Fim da tarde' } },
    });
    estado.origem = botao;
    await chamar(C);
    expect(estado.rpcs.map((r) => r.nome)).toContain('onb_agente_registrar_ligacao');
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_registrar_transferencia');
    expect(eventos()).toContain('adiado:fora_do_horario');

    // 8h: o tick grava a marca e chama de novo, sem wamid do aluno.
    estado.consultas = [];
    estado.rpcs = [];
    const convite = new Date(Date.parse(ultimaVez(23)) - 3_600_000).toISOString();
    estado.historico = [botao, { direcao: 'outbound', tipo: 'template', conteudo: 'Podemos te ligar?', telefone: FONE, created_at: convite, metadata: { origem: 'automacao' } }];
    estado.saidas = [{ telefone: FONE, created_at: convite, metadata: { origem: 'automacao' } }];
    estado.marcaManha = { telefone: FONE };
    estado.respostasModelo = [{ content: [fala('Combinado! Prefere ligação ou videochamada?')] }];
    await chamar({ ...C, id: 'manha-teste-1', motivo: 'manha', telefone: FONE });
    const transf = estado.rpcs.find((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf?.args).toMatchObject({ p_assunto: 'ligacao' });
    expect(eventos()).not.toContain('pulado:transferencia_aberta');
    expect(eventos()).toContain('respondido');
    expect(String(fila()[0].conteudo)).toContain('videochamada');
  });
});

describe('crm-agente-aluno: o perfil do aluno (a meta e como conheceu)', () => {
  const ontem = () => new Date(Date.now() - 36 * 3_600_000).toISOString();
  /** O perfil como o contexto devolve depois da 20260911235100. */
  const perfil = (extra: Linha = {}) => ({
    meta_pessoal_respondida: false, meta_pessoal_perguntas: 0, meta_pessoal_perguntada_em: null,
    como_conheceu_respondido: false, como_conheceu_perguntas: 0, como_conheceu_perguntada_em: null,
    ...extra,
  });
  const ferramenta = (id: string, input: Linha) => ({ type: 'tool_use', id, name: 'registrar_perfil_do_aluno', input });
  const doPerfil = () => estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_perfil');
  /** Os tool_result que a edge devolveu ao modelo na rodada seguinte. */
  const resultados = (rodada = 1) => {
    const corpo = estado.anthropic[rodada] as { messages: { content: Linha[] }[] };
    return corpo.messages[corpo.messages.length - 1].content;
  };

  beforeEach(() => {
    estado.contexto = { ...estado.contexto, ...perfil() };
  });

  it('a resposta dele: chama a RPC com a oportunidade, as palavras dele e a categoria', async () => {
    estado.origem = mensagem({ conteudo: 'quero abrir minha própria clínica' });
    estado.respostasModelo = [
      { content: [ferramenta('t1', { meta_pessoal: 'quero abrir minha própria clínica', meta_pessoal_categoria: 'empreender' })] },
      { content: [fala('Que bacana, Ana. A pós vai te dar base pra isso.')] },
    ];
    await chamar(C);
    expect(doPerfil()).toEqual([{
      nome: 'onb_agente_registrar_perfil',
      args: {
        p_oportunidade_id: OP, p_meta_pessoal: 'quero abrir minha própria clínica', p_meta_categoria: 'empreender',
        p_como_conheceu: null, p_como_detalhe: null, p_perguntou: null,
      },
    }]);
    expect(eventos()).toContain('perfil:registrado');
    expect(String(resultados()[0].content)).toContain('Registrado');
    expect(fila()).toHaveLength(1);
  });

  it('como conheceu, com o detalhe', async () => {
    estado.origem = mensagem({ conteudo: 'foi a colega Júlia que me falou de vocês' });
    estado.respostasModelo = [
      { content: [ferramenta('t1', { como_conheceu: 'indicacao', como_conheceu_detalhe: 'a colega Júlia' })] },
      { content: [fala('Que bom que ela te indicou!')] },
    ];
    await chamar(C);
    expect(doPerfil()[0].args).toMatchObject({ p_oportunidade_id: OP, p_como_conheceu: 'indicacao', p_como_detalhe: 'a colega Júlia', p_perguntou: null });
  });

  it('o que ele não disse não é gravado: o texto livre tem de estar na mensagem dele', async () => {
    estado.origem = mensagem({ conteudo: 'oi, tudo bem?' });
    estado.respostasModelo = [
      { content: [ferramenta('t1', { meta_pessoal: 'quer crescer na carreira', meta_pessoal_categoria: 'crescer_na_carreira' })] },
      { content: [fala('Tudo ótimo!')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(0);
    const [r] = resultados();
    expect(r.is_error).toBe(true);
    expect(String(r.content)).toContain('copiado da mensagem dele');
    expect(eventos()).toContain('perfil:recusado');
  });

  /**
   * O modelo não lê a mensagem crua: `sanearParaModelo` troca "5–10" por "5 a 10" e o travessão
   * por vírgula antes. Conferindo só contra a crua, o aluno que escreve com meia-risca tem a meta
   * recusada por "não ser dele", justamente quando o modelo copiou certinho o que leu, e as
   * rodadas seguintes se gastam tentando de novo.
   */
  it('a meta copiada do texto que o modelo LEU é aceita, mesmo saneada', async () => {
    estado.origem = mensagem({ conteudo: 'minha meta é sair de 5–10 mil por mês' });
    estado.historico = [estado.origem as Linha];
    estado.respostasModelo = [
      { content: [ferramenta('t1', { meta_pessoal: 'sair de 5 a 10 mil por mês', meta_pessoal_categoria: 'aumentar_renda' })] },
      { content: [fala('Anotado, Ana.')] },
    ];
    await chamar(C);
    expect(doPerfil()[0].args).toMatchObject({ p_meta_pessoal: 'sair de 5 a 10 mil por mês', p_meta_categoria: 'aumentar_renda' });
    expect(eventos()).not.toContain('perfil:recusado');
  });

  it('acabei_de_perguntar: a pergunta só conta DEPOIS de a resposta entrar na fila', async () => {
    estado.respostasModelo = [
      { content: [{ type: 'text', text: 'Fica na plataforma. E me conta: qual é a sua maior meta com essa pós?' }, ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' })] },
      { content: [fala('Fica na plataforma. E me conta: qual é a sua maior meta com essa pós?')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(1);
    expect(doPerfil()[0].args).toMatchObject({ p_oportunidade_id: OP, p_perguntou: 'meta_pessoal', p_meta_pessoal: null, p_como_conheceu: null });
    // a resposta com a pergunta entrou na fila ANTES de a pergunta ser contada
    expect(estado.ordem.indexOf('insert:crm_mensagens_agendadas'))
      .toBeLessThan(estado.ordem.indexOf('rpc:onb_agente_registrar_perfil'));
    expect(String(resultados()[0].content)).toContain('Anotado');
    expect(String(fila()[0].conteudo)).toContain('maior meta');
    const marca = estado.consultas.find((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert'
      && (c.dados as Linha).tipo === 'perfil:pergunta_marcada');
    expect((marca?.dados as Linha).detalhe).toMatchObject({ pergunta: 'meta_pessoal', fila_id: 'fila-nova', marcada_em: MARCADA_EM, erro: null });
  });

  it('turno que acaba sem enviar nada: a pergunta não conta', async () => {
    // o modelo faz a pergunta, e em seguida decide ficar quieto: nada foi para o aluno
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' })] },
      { content: [{ type: 'tool_use', id: 't2', name: 'nao_responder', input: { motivo: 'ele só agradeceu' } }] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(0);
    expect(fila()).toHaveLength(0);
    expect(eventos()).toContain('silencio');
    expect(eventos()).not.toContain('perfil:pergunta_marcada');
  });

  it('fila que cancela a resposta na entrada: a pergunta também não conta', async () => {
    estado.filaCancela = 'Telefone arquivado.';
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' })] },
      { content: [fala('E me conta: qual é a sua maior meta com essa pós?')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(0);
    expect(eventos()).toContain('erro:fila_bloqueou');
  });

  it('a resposta pendente foi substituída: a pergunta que ia nela deixa de contar', async () => {
    estado.filaCanceladas = ['fila-velha'];
    estado.marcasPergunta = [{
      detalhe: { pergunta: 'meta_pessoal', fila_id: 'fila-velha', marcada_em: MARCADA_EM, antes: null },
    }];
    estado.respostasModelo = [{ content: [fala('Fica na plataforma.')] }];
    await chamar(C);
    expect(estado.rpcs.filter((r) => r.nome === 'onb_agente_desmarcar_pergunta')).toEqual([{
      nome: 'onb_agente_desmarcar_pergunta',
      args: { p_oportunidade_id: OP, p_pergunta: 'meta_pessoal', p_marcada_em: MARCADA_EM, p_anterior: null },
    }]);
    expect(eventos()).toContain('perfil:pergunta_desfeita');
  });

  it('categoria fora da lista: recusada, sem RPC, e o modelo é avisado com a lista', async () => {
    estado.respostasModelo = [
      { content: [ferramenta('t1', { meta_pessoal: 'ficar rico', meta_pessoal_categoria: 'ficar_rico' })] },
      { content: [fala('Entendi!')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(0);
    const [r] = resultados();
    expect(r.is_error).toBe(true);
    expect(String(r.content)).toContain('crescer_na_carreira');
    expect(eventos()).toContain('perfil:recusado');
  });

  it('nunca envia sexo, nem se o modelo inventar de mandar', async () => {
    estado.origem = mensagem({ conteudo: 'vi vocês no Instagram' });
    estado.respostasModelo = [
      { content: [ferramenta('t1', { como_conheceu: 'redes_sociais', como_conheceu_detalhe: 'Instagram', sexo: 'F' })] },
      { content: [fala('Legal!')] },
    ];
    await chamar(C);
    const [{ args }] = doPerfil();
    expect(Object.keys(args).filter((k) => /sexo/i.test(k))).toEqual([]);
    expect(Object.values(args)).not.toContain('F');
  });

  it('o contexto leva a linha do perfil e nunca o sexo, nem se o banco mandar', async () => {
    estado.contexto = { ...estado.contexto, sexo: 'F', sexo_origem: 'nome', sexo_confianca: 0.98 };
    await chamar(C);
    const [corpo] = estado.anthropic as { system: Linha[] }[];
    const ctx = String(corpo.system[1].text);
    expect(ctx).toContain('- Perfil do aluno: meta pessoal com a pós ainda não respondida, nunca perguntada');
    expect(ctx).toContain('você pode perguntar a meta pessoal dele com a pós.');
    expect(ctx).not.toMatch(/sexo|feminin|masculin/i);
  });

  it('pergunta já feita hoje: não marca de novo e manda tirar a pergunta da mensagem', async () => {
    estado.contexto = { ...estado.contexto, ...perfil({ meta_pessoal_perguntas: 1, meta_pessoal_perguntada_em: new Date().toISOString() }) };
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' })] },
      { content: [fala('Fica na plataforma.')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(0);
    expect(String(resultados()[0].content)).toContain('Hoje você já fez uma pergunta do perfil');
    expect(eventos()).toContain('perfil:recusado');
  });

  it('como conheceu antes da meta: vetada, a meta vem primeiro', async () => {
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'como_conheceu' })] },
      { content: [fala('Fica na plataforma.')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(0);
    expect(String(resultados()[0].content)).toContain('a meta pessoal dele com a pós');
  });

  it('as duas perguntas no mesmo turno: só a primeira fica marcada', async () => {
    estado.contexto = { ...estado.contexto, ...perfil({ meta_pessoal_perguntas: 1, meta_pessoal_perguntada_em: ontem() }) };
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' }), ferramenta('t2', { acabei_de_perguntar: 'como_conheceu' })] },
      { content: [fala('Me conta: qual é a sua maior meta com essa pós?')] },
    ];
    await chamar(C);
    expect(doPerfil().map((r) => r.args.p_perguntou)).toEqual(['meta_pessoal']);
    expect(String(resultados()[1].content)).toContain('Nunca as duas');
  });

  it('passou para a equipe no mesmo turno: a pergunta não vai, mas a resposta dele fica', async () => {
    estado.origem = mensagem({ conteudo: 'ninguém me respondeu ainda. achei vocês no google' });
    estado.respostasModelo = [
      {
        content: [
          { type: 'tool_use', id: 't1', name: 'passar_para_atendente', input: { assunto: 'reclamacao', motivo: 'ninguém respondeu' } },
          ferramenta('t2', { como_conheceu: 'google_site' }),
          ferramenta('t3', { acabei_de_perguntar: 'meta_pessoal' }),
        ],
      },
      { content: [fala('Deixa eu confirmar isso certinho aqui e já te retorno.')] },
    ];
    await chamar(C);
    expect(doPerfil()).toHaveLength(1);
    expect(doPerfil()[0].args).toMatchObject({ p_como_conheceu: 'google_site', p_perguntou: null });
    expect(String(resultados()[2].content)).toContain('passada para a equipe');
  });

  it('a RPC falhou ao contar a pergunta: a resposta já saiu, e fica o rastro', async () => {
    estado.perfilErro = 'function onb_agente_registrar_perfil does not exist';
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' })] },
      { content: [fala('E me conta: qual é a sua maior meta com essa pós?')] },
    ];
    await chamar(C);
    expect(fila()).toHaveLength(1);
    const marca = estado.consultas.find((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert'
      && (c.dados as Linha).tipo === 'perfil:pergunta_marcada');
    expect(((marca?.dados as Linha).detalhe as Linha).erro).toContain('does not exist');
  });

  it('a RPC devolveu nulo sem erro (oportunidade não encontrada): também é falha', async () => {
    estado.perfilNulo = true;
    estado.origem = mensagem({ conteudo: 'quero passar em concurso' });
    estado.respostasModelo = [
      { content: [ferramenta('t1', { meta_pessoal: 'passar em concurso', meta_pessoal_categoria: 'concurso' })] },
      { content: [fala('Boa!')] },
    ];
    await chamar(C);
    expect(String(resultados()[0].content)).toContain('Não deu para registrar agora');
    const registro = estado.consultas.find((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert' && (c.dados as Linha).tipo === 'perfil:registrado');
    expect(((registro?.dados as Linha).detalhe as Linha).erro).toContain('oportunidade não encontrada');
  });

  it('contexto sem os campos do perfil (migration ainda não aplicada): não pergunta', async () => {
    const semPerfil = { ...estado.contexto };
    for (const k of Object.keys(perfil())) delete semPerfil[k];
    estado.contexto = semPerfil;
    estado.respostasModelo = [
      { content: [ferramenta('t1', { acabei_de_perguntar: 'meta_pessoal' })] },
      { content: [fala('Fica na plataforma.')] },
    ];
    await chamar(C);
    const [corpo] = estado.anthropic as { system: Linha[] }[];
    expect(String(corpo.system[1].text)).toContain('Perfil do aluno: não disponível agora');
    expect(doPerfil()).toHaveLength(0);
  });

  it('sem a oportunidade do aluno: nem chega ao modelo, nem à RPC do perfil', async () => {
    estado.aluno = { ...estado.aluno, oportunidade_id: null };
    await chamar(C);
    expect(eventos()).toContain('pulado:sem_card');
    expect(estado.anthropic).toHaveLength(0);
    expect(doPerfil()).toHaveLength(0);
  });
});

/**
 * ÁUDIO (12/09/2026). Quem transcreve é a fila do banco (`onb_agente_audio_fila`, migration
 * 20260912160000); a edge só espera o texto aparecer na `metadata` da mensagem. O banco falso
 * devolve `estado.origem` na consulta por wa_message_id, que é exatamente o que a espera lê.
 */
describe('crm-agente-aluno: áudio do aluno', () => {
  const audio = (metadata: Linha = {}) =>
    mensagem({ tipo: 'audio', conteudo: '[áudio]', metadata });
  const renovacoes = () => estado.rpcs.filter((r) => r.nome === 'onb_agente_lock_renovar').length;

  it('com a transcrição pronta, o modelo recebe o que ele FALOU e não espera nada', async () => {
    estado.origem = audio({ audio_transcricao: 'Oi, queria saber quando começa a minha turma.' });
    estado.historico = [estado.origem];
    await chamar(C);
    const enviado = JSON.stringify((estado.anthropic[0] as { messages: unknown }).messages);
    expect(enviado).toContain('Oi, queria saber quando começa a minha turma.');
    expect(enviado).toContain('esta é a transcrição do que ele falou');
    expect(enviado).not.toContain('não consegue ouvir');
    expect(eventos()).toContain('audio:transcrito');
    expect(renovacoes()).toBe(0);
  });

  it('sem transcrição no prazo, o turno SAI CALADO e deixa a marca — não fala nem transfere', async () => {
    // ⚠️ 18/09/2026: antes o turno seguia sem o texto e o modelo respondia "não consegui escutar",
    // transferindo para a equipe. O áudio da Cristiane levou 38,2 s contra os 20 s de espera, e o
    // sistema transcreveu doze segundos DEPOIS de ele desistir. Agora desistir da espera não é
    // desistir do aluno: o gatilho `onb_agente_audio_acorda` devolve o turno com o texto na mão.
    estado.origem = audio();
    estado.historico = [estado.origem];
    await chamar(C);
    expect(eventos()).toContain('audio:aguardando_transcricao');
    // não chamou o modelo: sem o texto ele não tem o que dizer, e dizer "não consegui ouvir" é
    // exatamente o que não pode mais acontecer
    expect(estado.anthropic.length).toBe(0);
    expect(eventos()).not.toContain('respondido');
    // Esperou de verdade, renovando a trava a cada volta: sem isso a espera comeria a trava.
    expect(renovacoes()).toBeGreaterThan(0);
  });

  it('com a transcrição pronta, o turno roda normal e o modelo LÊ o que ele falou', async () => {
    estado.origem = { ...audio(), metadata: { audio_transcricao: 'oi, consegui entrar na plataforma sim' } };
    estado.historico = [estado.origem];
    await chamar(C);
    expect(eventos()).toContain('audio:transcrito');
    expect(eventos()).not.toContain('audio:aguardando_transcricao');
    const enviado = JSON.stringify((estado.anthropic[0] as { messages: unknown }).messages);
    expect(enviado).toContain('consegui entrar na plataforma');
  });

  it('áudio de quem o assistente não atende não segura turno nenhum', async () => {
    // Fora do horário a mensagem é adiada ANTES da espera: a transcrição do áudio de madrugada
    // continua acontecendo na fila, mas o turno não fica parado esperando por ela.
    estado.origem = audio();
    estado.origem = { ...estado.origem, created_at: ultimaVez(23) };
    await chamar(C);
    expect(eventos()).toContain('adiado:fora_do_horario');
    expect(eventos()).not.toContain('audio:sem_transcricao');
    expect(renovacoes()).toBe(0);
  });
});

describe('crm-agente-aluno: o que chegou no meio do turno', () => {
  const b = { wa_message_id: 'wamid.B', telefone: FONE, created_at: new Date().toISOString() };

  it('turno que termina em nao_responder ainda vai buscar a mensagem que bateu no lock', async () => {
    estado.origem = mensagem({ conteudo: 'obrigado!' });
    estado.novas = [b];
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'nao_responder', input: { motivo: 'agradecimento' } }] },
      { content: [fala('A próxima é terça, 15/09, das 19:00 às 22:00.')] },
    ];
    await chamar(C);
    expect(eventos()).toContain('silencio');
    expect(eventos()).toContain('retomando:chegou_no_meio');
    expect(eventos()).toContain('respondido');
    expect(fila()).toHaveLength(1);
  });

  it('turno barrado por uma porta também passa pela retomada', async () => {
    estado.aluno = { ...estado.aluno, papel: null, etapa_nome: 'INTEGRADO' };
    estado.novas = [b];
    await chamar(C);
    expect(eventos().filter((t) => t === 'retomando:chegou_no_meio')).toHaveLength(1);
  });

  it('figurinha já marcada no meio não esconde a pergunta que veio depois dela', async () => {
    estado.novas = [{ ...b, wa_message_id: 'wamid.FIGURINHA' }, b];
    estado.feitas = ['wamid.FIGURINHA'];
    estado.respostasModelo = [
      { content: [fala('Fica na plataforma.')] },
      { content: [fala('A próxima é terça.')] },
    ];
    await chamar(C);
    const retomadas = estado.consultas
      .filter((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert' && (c.dados as Linha).tipo === 'retomando:chegou_no_meio')
      .map((c) => ((c.dados as Linha).detalhe as Linha).msgId);
    expect(retomadas).toEqual(['wamid.B']);
  });
});

describe('crm-agente-aluno: o canal da fala (Gustavo, 15/10/2026)', () => {
  // O que o aluno recebeu de verdade às 14:45, antes da resposta.
  const ANALISE = 'Ele disse "não precisa", recusando a oferta de mostrar a plataforma, não é aceite, é recusa. ' +
    'Não devo chamar entregar_proximo_passo aqui. Vou apenas seguir para a pergunta de perfil.';
  const RESPOSTA = 'Que bom, Gustavo! Fico tranquilo sabendo que já está se virando bem por aí.';
  const motivoDe = (tipo: string) => estado.consultas
    .filter((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert' && (c.dados as Linha).tipo === tipo)
    .map((c) => ((c.dados as Linha).detalhe as Linha).motivo);

  it('texto solto com a análise NUNCA sai: o que vai é a reescrita pelo canal', async () => {
    estado.origem = mensagem({ conteudo: 'Eu dei uma olhada já, acho que não precisa. Obrigado' });
    estado.respostasModelo = [
      { content: [{ type: 'text', text: `${ANALISE}\n\n${RESPOSTA}` }] },
      { content: [fala(RESPOSTA)] },
    ];
    await chamar(C);
    expect(estado.anthropic).toHaveLength(2);
    const [primeira, reescrita] = estado.anthropic as Linha[];
    expect(reescrita.tool_choice).toEqual({ type: 'tool', name: 'responder_ao_aluno', disable_parallel_tool_use: true });
    expect(String((reescrita.system as Linha[]).at(-1)!.text)).toContain('CORREÇÃO INTERNA');
    // Mesmas ferramentas e o mesmo bloco com cache: a reescrita não regrava o prefixo.
    expect(reescrita.tools).toEqual(primeira.tools);
    expect((reescrita.system as Linha[])[0]).toEqual((primeira.system as Linha[])[0]);
    expect(fila().map((l) => l.conteudo)).toEqual([RESPOSTA]);
    expect(motivoDe('canal:corrigir')).toEqual(['texto_solto']);
    expect(eventos()).toContain('respondido');
  });

  it('análise DENTRO do campo da fala também não sai: vai para a reescrita', async () => {
    estado.respostasModelo = [
      { content: [fala(`${ANALISE}\n\n${RESPOSTA}`)] },
      { content: [fala(RESPOSTA)] },
    ];
    await chamar(C);
    expect(fila().map((l) => l.conteudo)).toEqual([RESPOSTA]);
    expect(motivoDe('canal:corrigir')).toEqual(['bastidor']);
  });

  it('se a reescrita repetir a análise, o aluno não recebe nada, e fica o rastro', async () => {
    estado.respostasModelo = [
      { content: [fala(`${ANALISE}\n\n${RESPOSTA}`)] },
      { content: [fala(`${ANALISE}\n\n${RESPOSTA}`)] },
    ];
    await chamar(C);
    expect(estado.anthropic).toHaveLength(2);
    expect(fila()).toHaveLength(0);
    expect(motivoDe('transferido_sem_aviso')).toEqual(['canal:correcao_bastidor:identificador']);
    expect(eventos()).toContain('transferido:outro');
    expect(eventos()).not.toContain('respondido');
  });

  it('a API recusando a escolha forçada (modelo que não a aceita) também cala', async () => {
    estado.respostasModelo = [
      { content: [{ type: 'text', text: `${ANALISE}\n\n${RESPOSTA}` }] },
      { __status: 400 },
    ];
    await chamar(C);
    expect(fila()).toHaveLength(0);
    expect(String(motivoDe('transferido_sem_aviso')[0])).toMatch(/^canal:falha_na_correcao/);
  });

  it('fala junto de uma ação é descartada: vale a escrita depois do resultado', async () => {
    estado.respostasModelo = [
      { content: [fala('A próxima é amanhã.'), { type: 'tool_use', id: 't1', name: 'consultar_proximas_aulas', input: {} }] },
      { content: [fala('A próxima é terça, 15/09, das 19:00 às 22:00.')] },
    ];
    await chamar(C);
    expect(fila().map((l) => l.conteudo)).toEqual(['A próxima é terça, 15/09, das 19:00 às 22:00.']);
    // No histórico da 2ª chamada vai só a ação: a fala descartada não entra (e nem pede tool_result).
    const segunda = estado.anthropic[1] as { messages: { role: string; content: Linha[] }[] };
    const doAssistente = segunda.messages[segunda.messages.length - 2];
    expect(doAssistente.content.map((b) => b.name)).toEqual(['consultar_proximas_aulas']);
    expect(eventos()).toContain('canal:fala_descartada');
  });

  // 13/11/2026: em 09/11 a conta da Anthropic ficou sem crédito e o turno caía no `catch` calado.
  it('a API caindo (sem crédito) passa para a equipe em vez de calar', async () => {
    estado.respostasModelo = [{ __status: 400 }];
    await chamar(C);
    expect(fila()).toHaveLength(0);
    expect(eventos()).toContain('transferido:outro');
    expect(eventos()).toContain('erro');
    expect(eventos()).not.toContain('respondido');
    const transf = estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_transferencia');
    expect(transf).toHaveLength(1);
    expect(transf[0].args).toMatchObject({ p_assunto: 'outro' });
    expect(String((transf[0].args as Linha).p_motivo)).toMatch(/falha técnica/);
    const erro = estado.consultas.find((c) => c.tabela === 'onb_agente_eventos' && c.op === 'insert' &&
      (c.dados as Linha).tipo === 'erro');
    expect(((erro?.dados as Linha).detalhe as Linha).passou_para_equipe).toBe(true);
  });

  it('a API caindo depois de já ter chamado a equipe no turno não abre uma segunda passagem', async () => {
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 't1', name: 'passar_para_atendente', input: { assunto: 'financeiro', motivo: 'boleto' } }] },
      { __status: 400 },
    ];
    await chamar(C);
    const assuntos = estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_transferencia')
      .map((r) => (r.args as Linha).p_assunto);
    expect(assuntos).toEqual(['financeiro']);
    expect(eventos()).toContain('erro');
  });

  it('erro antes das portas (sem saber se alguém já está na conversa) não abre passagem', async () => {
    estado.contexto = null;
    await chamar(C);
    expect(eventos()).toContain('erro');
    expect(estado.rpcs.filter((r) => r.nome === 'onb_agente_registrar_transferencia')).toHaveLength(0);
  });

  it('fala vazia pelo canal é silêncio escolhido, não erro', async () => {
    estado.respostasModelo = [{ content: [fala('')] }];
    await chamar(C);
    expect(fila()).toHaveLength(0);
    expect(eventos()).toContain('silencio');
    expect(eventos()).not.toContain('erro');
  });

  it('geração cortada no max_tokens não sai, nem reescrita', async () => {
    estado.respostasModelo = [{ stop_reason: 'max_tokens', content: [fala('Fica na plataforma, na tela de en')] }];
    await chamar(C);
    expect(estado.anthropic).toHaveLength(1);
    expect(fila()).toHaveLength(0);
    expect(motivoDe('transferido_sem_aviso')).toEqual(['canal:geracao_max_tokens']);
  });

  // ── Achados da revisão adversarial de 16/10/2026 ──────────────────────────────
  it('fala vazia depois do "Não estou": o link do grupo vai mesmo assim', async () => {
    estado.origem = mensagem({
      tipo: 'button', conteudo: 'Não estou',
      metadata: { interactive_reply: { tipo: 'template_button', id: 'Não estou', title: 'Não estou' } },
    });
    estado.historico = [estado.origem, ...estado.historico.slice(1)];
    estado.respostasModelo = [{ content: [fala('')] }];
    await chamar(C);
    expect(fila().map((l) => l.conteudo)).toEqual(['Segue o link do grupo da sua turma: https://chat.whatsapp.com/grupo-da-turma']);
    expect(eventos()).toContain('canal:link_sem_fala');
    expect(eventos()).not.toContain('silencio');
  });

  it('reescrita que falha depois do "Não estou": o link vai, e não abre passagem', async () => {
    estado.origem = mensagem({
      tipo: 'button', conteudo: 'Não estou',
      metadata: { interactive_reply: { tipo: 'template_button', id: 'Não estou', title: 'Não estou' } },
    });
    estado.historico = [estado.origem, ...estado.historico.slice(1)];
    estado.respostasModelo = [
      { content: [{ type: 'text', text: `${ANALISE}` }] },
      { content: [{ type: 'text', text: `${ANALISE}` }] },
    ];
    await chamar(C);
    expect(fila().map((l) => l.conteudo)).toEqual(['Segue o link do grupo da sua turma: https://chat.whatsapp.com/grupo-da-turma']);
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_agente_registrar_transferencia');
  });

  it('a tag </mensagem> colada no fim do link sai antes de ir ao aluno (lição do João)', async () => {
    estado.respostasModelo = [{ content: [fala('Segue o link do grupo da sua turma: https://chat.whatsapp.com/grupo-da-turma</mensagem>')] }];
    await chamar(C);
    expect(fila().map((l) => l.conteudo)).toEqual(['Segue o link do grupo da sua turma: https://chat.whatsapp.com/grupo-da-turma']);
  });

  it('ferramenta escrita como texto: nada sai, sem reescrita, e vai para a equipe (28/09/2026)', async () => {
    estado.respostasModelo = [{ content: [{ type: 'text', text:
      '<invoke name="passar_para_atendente">\n<parameter name="assunto">financeiro</parameter>\n</invoke>' }] }];
    await chamar(C);
    expect(estado.anthropic).toHaveLength(1);
    expect(fila()).toHaveLength(0);
    expect(motivoDe('transferido_sem_aviso')).toEqual(['canal:ferramenta_como_texto']);
    expect(estado.rpcs.find((r) => r.nome === 'onb_agente_registrar_transferencia')?.args).toMatchObject({ p_assunto: 'outro' });
  });
});

describe('crm-agente-aluno: imagem e figurinha (Gustavo, 15/10/2026)', () => {
  it('figurinha que chegou junto de um texto não chega ao modelo', async () => {
    estado.origem = mensagem({ conteudo: 'Tentar dominar o mundo' });
    const texto = mensagem({ conteudo: 'Tentar dominar o mundo', created_at: new Date(Date.parse(ultimaVez(15)) - 5_000).toISOString() });
    estado.historico = [
      { direcao: 'inbound', tipo: 'sticker', conteudo: '[sticker]', telefone: FONE, created_at: ultimaVez(15), metadata: {} },
      texto,
      ...estado.historico.slice(1),
    ];
    await chamar(C);
    const lido = JSON.stringify((estado.anthropic[0] as Linha).messages);
    expect(lido).toContain('Tentar dominar o mundo');
    expect(lido).not.toMatch(/figurinha|sticker/i);
  });

  it('imagem sem legenda chega dita com todas as letras: "sem legenda"', async () => {
    estado.origem = mensagem({ tipo: 'image', conteudo: '[imagem]' });
    estado.historico = [mensagem({ tipo: 'image', conteudo: '[imagem]' }), ...estado.historico.slice(1)];
    await chamar(C);
    const lido = JSON.stringify((estado.anthropic[0] as Linha).messages);
    expect(lido).toContain('(ele mandou uma imagem sem legenda, que você não consegue ver)');
  });
});

describe('crm-agente-aluno: a oferta do próximo passo (29/12/2026)', () => {
  const CONVITE = 'pergunte se ele quer já ver como entrar na plataforma';
  const turnoDaOferta = () => {
    estado.marcaManha = { telefone: FONE }; // a marca `acelerada:oferta_disparada` do tick
    estado.roteiro = { ok: true, convite: CONVITE, assunto: 'Plataforma', pontos: ['o endereço'] };
  };
  const ofertar = () => chamar({ ...C, id: 'oferta-teste-1', motivo: 'oferta', telefone: FONE });
  const sistemaDe = (i = 0) => String(((estado.anthropic[i] as any).system as any[])[1].text);
  const ultimaDe = (i = 0) => {
    const ms = (estado.anthropic[i] as any).messages as any[];
    return ms[ms.length - 1];
  };

  it('última mensagem DELE: o convite vai no AGORA do contexto, e a fala dele fica como a última', async () => {
    // O "Ok, entendido" que fechou o passo ficou sem resposta de propósito, e era a última linha
    // da conversa. A nota do convite só entrava quando a última era nossa.
    turnoDaOferta();
    estado.historico = [
      mensagem({ conteudo: 'Ok, entendido', created_at: new Date(Date.parse(ultimaVez(15)) - 600_000).toISOString() }),
      { direcao: 'outbound', tipo: 'template', conteudo: 'Oi! Aqui é o vídeo do cronograma.', telefone: FONE, created_at: new Date(Date.parse(ultimaVez(15)) - 3_600_000).toISOString(), metadata: { origem: 'automacao' } },
    ];
    estado.respostasModelo = [{ content: [fala('Quer que eu já te mostre como entrar na plataforma?')] }];
    await ofertar();
    expect(estado.anthropic).toHaveLength(1);
    const sistema = sistemaDe();
    expect(sistema).toContain('AGORA: Não há mensagem nova dele');
    expect(sistema).toContain(CONVITE);
    expect(ultimaDe()).toMatchObject({ role: 'user', content: 'Ok, entendido' });
    expect(fila()).toHaveLength(1);
    expect(eventos()).toContain('respondido');
  });

  it('última mensagem NOSSA: segue a nota no fim, e o pedido não aparece duas vezes', async () => {
    turnoDaOferta();
    estado.historico = [
      { direcao: 'outbound', tipo: 'text', conteudo: 'Segue o link do grupo da sua turma.', telefone: FONE, created_at: new Date(Date.parse(ultimaVez(15)) - 600_000).toISOString(), metadata: {} },
      mensagem({ conteudo: 'me manda o link do grupo?', created_at: new Date(Date.parse(ultimaVez(15)) - 900_000).toISOString() }),
    ];
    estado.respostasModelo = [{ content: [fala('Quer que eu já te mostre como entrar na plataforma?')] }];
    await ofertar();
    expect(estado.anthropic).toHaveLength(1);
    const ultima = ultimaDe();
    expect(ultima.role).toBe('user');
    expect(String(ultima.content)).toContain('(sem mensagem nova: ele terminou o passo de hoje');
    expect(String(ultima.content)).toContain(CONVITE);
    expect(sistemaDe()).not.toContain('AGORA:');
    expect(sistemaDe()).not.toContain(CONVITE);
  });

  it('entregar sem ter convidado é recusado: o turno da oferta não tem "sim" (Laura, 28/12)', async () => {
    turnoDaOferta();
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 'ent-1', name: 'entregar_proximo_passo', input: {} }] },
      { content: [fala('Quer que eu já te mostre como entrar na plataforma?')] },
    ];
    await ofertar();
    expect(estado.anthropic).toHaveLength(2);
    const resultado = ((estado.anthropic[1] as any).messages as any[]).at(-1).content[0];
    expect(resultado).toMatchObject({ type: 'tool_result', tool_use_id: 'ent-1' });
    expect(String(resultado.content)).toContain('Ainda não');
    // Só a porta do convite leu o roteiro: a entrega nem chegou a pedi-lo.
    expect(estado.rpcs.filter((r) => r.nome === 'onb_acelerada_roteiro')).toHaveLength(1);
    expect(eventos()).toContain('acelerada:entrega_sem_convite');
    const saiu = fila();
    expect(saiu).toHaveLength(1);
    expect(saiu[0].entrega_de_passo).toBeFalsy();
    expect(saiu[0].tipo_mensagem).not.toBe('video');
    // A pergunta saiu: a oferta fica de pé esperando o sim, e não é solta como expirada.
    const soltou = estado.consultas.filter((c) => c.tabela === 'onb_acelerada_ofertas' && c.op === 'update' &&
      (c.dados as Linha).status === 'expirada');
    expect(soltou).toHaveLength(0);
  });

  it('marcar no turno da oferta não vai ao banco nem manda entregar: aponta para o convite (a causa das 43)', async () => {
    // Produção, nov-dez: 273 das 360 ofertas chamaram marcar_passo_concluido, o banco devolveu
    // `ja_havia_oferta_viva` (o tick já gravou 'oferecida'), e o resultado dizia "chame
    // entregar_proximo_passo AGORA". Todas as 43 entregas sem convite vieram daí.
    turnoDaOferta();
    estado.aceleradaAgendar = 'ja_havia_oferta_viva';
    estado.respostasModelo = [
      { content: [{ type: 'tool_use', id: 'mk-1', name: 'marcar_passo_concluido', input: { como_ele_disse: 'Ok, entendido' } }] },
      { content: [fala('Quer que eu já te mostre como entrar na plataforma?')] },
    ];
    await ofertar();
    expect(estado.rpcs.map((r) => r.nome)).not.toContain('onb_acelerada_agendar');
    const resultado = ((estado.anthropic[1] as any).messages as any[]).at(-1).content[0];
    expect(resultado).toMatchObject({ type: 'tool_result', tool_use_id: 'mk-1' });
    expect(String(resultado.content)).toContain('pergunta do convite');
    expect(String(resultado.content)).not.toContain('entregar_proximo_passo');
    expect(eventos()).toContain('acelerada:marcar_na_oferta');
    expect(fila()).toHaveLength(1);
    expect(fila()[0].entrega_de_passo).toBeFalsy();
  });

  it('o contexto da oferta diz que o passo já fechou, em vez de pedir para marcar de novo', async () => {
    estado.contexto = { ...estado.contexto, passo_fechou_quando: 'ele confirmar que entendeu' };
    turnoDaOferta();
    await ofertar();
    expect(sistemaDe()).toContain('neste turno não use marcar_passo_concluido');
    expect(sistemaDe()).not.toContain('Se foi isso que aconteceu');

    // Fora da oferta, o critério continua lá.
    estado.anthropic = [];
    estado.marcaManha = null;
    await chamar({ ...C, id: 'wamid.OUTRA' });
    expect(sistemaDe()).toContain('Se foi isso que aconteceu, use marcar_passo_concluido');
  });

  it('oferta que sai horas depois não diz "há pouco" e pode cumprimentar', async () => {
    // O tick pula o horário fechado: o passo fechado às 21h é oferecido às 8h do dia seguinte.
    turnoDaOferta();
    const onzeHorasAntes = new Date(Date.parse(ultimaVez(15)) - 11 * 3_600_000).toISOString();
    estado.historico = [mensagem({ conteudo: 'Ok, entendido', created_at: onzeHorasAntes })];
    estado.saidas = [];
    await ofertar();
    expect(estado.anthropic).toHaveLength(1);
    expect(sistemaDe()).toContain('há algumas horas');
    expect(sistemaDe()).toContain('cumprimento curto');
    expect(sistemaDe()).not.toContain('há pouco');
  });
});
