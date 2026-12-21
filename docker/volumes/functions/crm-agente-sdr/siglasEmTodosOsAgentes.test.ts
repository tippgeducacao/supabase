import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';

// "Esse match por sigla pode colocar em todos os agentes" (Gustavo, 21/12/2026). Todos procuram a pós pelas mesmas
// ferramentas; aqui cada um chama com a sigla e tem de receber a pós. O chat do site entra pelo canal 'webchat'.
let executarTool: typeof import('./tools').executarTool;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => '' } });
  ({ executarTool } = await import('./tools'));
}, 60_000);

const CURSOS = [
  { id: 'qsa', nome: 'PÓS | QUALIDADE E SEGURANÇA DE ALIMENTOS DE ORIGEM ANIMAL' },
  { id: 'mkt', nome: 'PÓS | MARKETING E VENDAS NO AGRONEGÓCIO' },
];
const banco = () => ({
  from: (tabela: string) => {
    const linha = tabela === 'crm_agente_sdr_config' ? { catalogo_por_palavras: true, catalogo_por_palavras_telefones: [] } : null;
    const q: any = {};
    for (const m of ['select', 'eq', 'in', 'is', 'not', 'ilike', 'gte', 'limit', 'update', 'insert', 'upsert']) q[m] = () => q;
    q.order = () => Object.assign(Promise.resolve({ data: tabela === 'cursos' ? CURSOS : [], error: null }), q);
    q.maybeSingle = q.single = async () => ({ data: linha, error: null });
    q.then = (ok: any, ruim: any) => Promise.resolve({ data: [], error: null }).then(ok, ruim);
    return q;
  },
  rpc: async () => ({ data: { id: null }, error: null }),
}) as any;
const CTX = { remotejid: '5500000000000', telefone: '5500000000000', waAccountId: null, leadId: null, oportunidadeId: null, nome: null, modoTeste: true };
const AGENTES: [string, Record<string, unknown>][] = [
  ['WhatsApp', {}], ['chat do site', { canal: 'webchat' }], ['aula', { soInformar: true }],
  ['Escola', { leadDaEscola: true }], ['indicação', { semPosDefinida: true }], ['cadastro próprio', { cadastroProprio: true }],
];

describe('a sigla vale em todos os agentes', () => {
  it.each(AGENTES)('%s: "a de poa" é a pós de alimentos', async (_nome, extra) => {
    const chamar = (name: string, input: Record<string, unknown>) => executarTool(banco(), { id: 't', name, input } as any, { ...CTX, ...extra } as any) as Promise<any>;
    expect(await chamar('consulta_pos_disponiveis', { curso_consulta: 'a de poa' })).toMatchObject({ status: 'curso_confirmado', curso: { id: 'qsa' } });
    expect(await chamar('consulta_pos_disponiveis', { trocar_para: 'mkt e vendas' })).toMatchObject({ curso: { id: 'mkt' } });
  });

  it('pergunta de modalidade com a sigla também acha', async () => {
    const r: any = await executarTool(banco(), { id: 't', name: 'consulta_objecoes', input: { mensagem_lead: 'a de poa é online?', tipo_objecao: 'pergunta_modalidade', curso_consulta: 'poa' } } as any, CTX as any);
    expect(r).toMatchObject({ status: 'curso_confirmado', curso: { id: 'qsa' } });
  });

  it('nenhuma ferramenta consulta o catálogo sem as siglas, e o chat do site usa as mesmas ferramentas', () => {
    const fonte = readFileSync(new URL('./tools.ts', import.meta.url), 'utf8').split('\n').filter((l) => /await consultarCatalogo\(/.test(l));
    expect(fonte.length).toBeGreaterThanOrEqual(3);
    for (const linha of fonte) expect(linha).toContain('porPalavras');
    expect(readFileSync(new URL('../crm-webchat/agente.ts', import.meta.url), 'utf8')).toMatch(/import \{[^}]*executarTool[^}]*\} from "\.\.\/crm-agente-sdr\/tools\.ts"/);
  });
});
