// Trava do assunto no catálogo (11/12/2026): a IA não deduz do que uma pós trata pelo nome.
// Caso de 10/12: veterinário pediu vendas e marketing e ouviu "o mais próximo que temos de vendas é o MBA em
// postura comercial". Postura comercial é produção de ovos.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { consultarCatalogo, dadosDoCurso, SOBRE_O_ASSUNTO } from './catalogoCursos';

const CURSOS = [
  { id: 'ebe24d54-52b0-4fce-a30b-128dc820b676', nome: 'MBA | POSTURA COMERCIAL' },
  { id: '267aac29-05b2-43b9-9afa-4125dead0fde', nome: 'PÓS | MARKETING E VENDAS NO AGRONEGÓCIO' },
  { id: 'sem-assunto', nome: 'PÓS | PRODUÇÃO DE SUÍNOS' },
];
const ASSUNTOS = [
  { curso_id: 'ebe24d54-52b0-4fce-a30b-128dc820b676', assunto: 'avicultura de postura: produção comercial de ovos. NÃO é curso de vendas.' },
  { curso_id: '267aac29-05b2-43b9-9afa-4125dead0fde', assunto: 'marketing e vendas no agronegócio.' },
];
const banco = (assuntos: unknown, erroDosAssuntos: unknown = null) => ({
  from: (tabela: string) => {
    const q: any = { select: () => q, eq: () => q, order: async () => tabela === 'cursos' ? { data: CURSOS, error: null } : { data: assuntos, error: erroDosAssuntos } };
    return q;
  },
  rpc: async () => ({ data: null, error: null }),
}) as any;

describe('o catálogo diz do que cada pós trata', () => {
  it('cada pós sai com o assunto cadastrado', async () => {
    const r: any = await consultarCatalogo(banco(ASSUNTOS), '');
    const postura = r.cursos.find((c: any) => c.nome === 'MBA POSTURA COMERCIAL');
    expect(postura.assunto).toContain('produção comercial de ovos');
    expect(r.cursos.find((c: any) => c.nome === 'MARKETING E VENDAS NO AGRONEGÓCIO').assunto).toBe('marketing e vendas no agronegócio.');
    expect(r.instrucao).toContain(SOBRE_O_ASSUNTO);
  });

  it('pós pedida que não existe: as alternativas levam o assunto e a instrução manda escolher por ele', async () => {
    const r: any = await consultarCatalogo(banco(ASSUNTOS), 'Marketing e Vendas na Produção Animal xyz');
    expect(r.status).toBe('curso_nao_encontrado');
    expect(r.alternativas_disponiveis.find((c: any) => c.nome === 'MBA POSTURA COMERCIAL').assunto).toContain('NÃO é curso de vendas');
    expect(r.instrucao.startsWith(SOBRE_O_ASSUNTO)).toBe(true);
  });

  it('pós sem assunto cadastrado sai sem o campo; falha na leitura dos assuntos não derruba o catálogo', async () => {
    expect(dadosDoCurso(CURSOS[2])).not.toHaveProperty('assunto');
    const r: any = await consultarCatalogo(banco(null, { message: 'fora' }), '');
    expect(r.status).toBe('catalogo_disponivel');
    expect(r.cursos).toHaveLength(3);
    expect(r.cursos[0]).not.toHaveProperty('assunto');
  });

  it('a instrução explica que o nome pode enganar', () => {
    expect(SOBRE_O_ASSUNTO).toContain('"Postura Comercial" é produção de ovos, não vendas');
    expect(SOBRE_O_ASSUNTO).toContain('diga que não temos pós nesse tema');
  });

  it('a migration dá assunto às 24 pós e MBAs do catálogo', () => {
    const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../migrations/20261212010000_cursos_pos_graduacao_assunto.sql'), 'utf8');
    expect((sql.match(/^\s+\('(PÓS|MBA) \| /gm) ?? []).length).toBe(24);
  });
});
