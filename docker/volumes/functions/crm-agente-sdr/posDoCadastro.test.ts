// Trava de 22/12/2026: nome curto que cabe em mais de uma pós, sendo uma delas a do cadastro, é a do cadastro.
import { describe, expect, it, vi } from 'vitest';
import type { Msg } from './historico';
import { falaEntendi } from './catalogoPorPalavras';
import { desempatarPeloCadastro, opcaoDoCadastro } from './posDoCadastro';

const NGB = { nome: 'NUTRIÇÃO E GESTÃO DE BOVINOS' };
const TRES = { nome: 'REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)' };
const MBA = { nome: 'MBA GESTÃO DE PESSOAS E RH EM COOPERATIVAS DE CRÉDITO', nome_oficial: 'GESTÃO DE PESSOAS E RH EM COOPERATIVAS DE CRÉDITO' };
const ia = (t: string) => ({ role: 'assistant', content: t }) as Msg;
const lead = (t: string) => ({ role: 'user', content: t }) as Msg;

describe('a opção que é a pós do cadastro', () => {
  it('acha pelo nome, sem ligar para acento, caixa e o "MBA"/"Pós" da frente', () => {
    expect(opcaoDoCadastro([NGB, TRES], 'Nutrição e Gestão de Bovinos', [])).toBe(NGB);
    expect(opcaoDoCadastro([NGB, TRES], 'Pós em Nutrição e Gestão de Bovinos', [])).toBe(NGB);
    expect(opcaoDoCadastro([{ nome: 'MBA OUTRO' }, MBA], 'Gestão de Pessoas e RH em Cooperativas de Crédito', [])).toBe(MBA);
  });
  it('pós do cadastro fora das opções, ou cadastro sem pós: continua perguntando', () => {
    expect(opcaoDoCadastro([NGB, TRES], 'Sanidade Avícola', [])).toBeNull();
    expect(opcaoDoCadastro([NGB, TRES], '', [])).toBeNull();
    expect(opcaoDoCadastro([NGB, TRES], null, [])).toBeNull();
  });
  it('já dissemos que era essa e ele voltou ao nome curto: não insiste, pergunta', () => {
    const conversa = [lead('nutrição de bovinos'), ia(`${falaEntendi(NGB.nome)} qual a sua graduação?`), lead('não, a outra de bovinos')];
    expect(opcaoDoCadastro([NGB, TRES], 'Nutrição e Gestão de Bovinos', conversa)).toBeNull();
  });
});

describe('desempatarPeloCadastro', () => {
  const varias = { status: 'varias_correspondencias', opcoes: [NGB, TRES], instrucao: 'pergunte qual' };
  const base = { pedido: 'nutrição de bovinos', historico: [] as Msg[] };

  it('caso do teste de 22/12: confirma a do cadastro e diz de qual está falando', async () => {
    const consultar = vi.fn(async (nome: string) => ({ status: 'curso_confirmado', curso: { nome }, instrucao: '' }));
    const r: any = await desempatarPeloCadastro(varias as any, { ...base, lerCadastro: async () => 'Nutrição e Gestão de Bovinos', consultar } as any);
    expect(consultar).toHaveBeenCalledWith(NGB.nome);
    expect(r).toMatchObject({ status: 'curso_confirmado', curso: { nome: NGB.nome } });
    expect(r.instrucao).toContain(falaEntendi(NGB.nome));
  });
  it('resultado já decidido nem lê o cadastro', async () => {
    const lerCadastro = vi.fn(async () => 'x');
    const decidido = { status: 'curso_confirmado' };
    expect(await desempatarPeloCadastro(decidido, { ...base, lerCadastro, consultar: vi.fn() })).toBe(decidido);
    expect(lerCadastro).not.toHaveBeenCalled();
  });
  it('sem conseguir ler o cadastro, ou sem confirmar a pós, vale a pergunta de sempre', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await desempatarPeloCadastro(varias, { ...base, lerCadastro: async () => { throw new Error('banco fora'); }, consultar: vi.fn() })).toBe(varias);
    expect(await desempatarPeloCadastro(varias, { ...base, lerCadastro: async () => NGB.nome, consultar: async () => ({ ...varias, status: 'curso_nao_encontrado' }) })).toBe(varias);
  });
});
