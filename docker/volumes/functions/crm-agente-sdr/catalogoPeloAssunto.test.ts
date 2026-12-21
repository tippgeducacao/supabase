// Trava da chave `catalogo_pelo_assunto` (11/12/2026): sem achar a pós pelo nome, a busca procura no assunto.
// Os pedidos abaixo são os que voltaram "não temos essa pós" em produção, de 27/11 a 11/12.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { consultarCatalogo } from './catalogoCursos';
import { buscarPeloAssunto, INSTRUCAO_PELO_ASSUNTO } from './catalogoPorPalavras';

// O catálogo como está no banco: nomes e assuntos da migration.
const sql = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../migrations/20261212010000_cursos_pos_graduacao_assunto.sql'), 'utf8');
const CATALOGO = [...sql.matchAll(/^\s+\('((?:PÓS|MBA) \| [^']+)', '([^']+)'\)/gm)].map((m, i) => ({ id: `c${i}`, nome: m[1], assunto: m[2] }));
const nomes = (pedido: string) => buscarPeloAssunto(CATALOGO, pedido).map((c) => c.nome.replace(/^(PÓS|MBA) \| /, '')).sort();

describe('a busca pelo assunto', () => {
  it('o catálogo de teste tem as 24 pós', () => expect(CATALOGO).toHaveLength(24));

  it('"criação de galinha poedeira" é o MBA Postura Comercial', () => {
    expect(nomes('criação de galinha poedeira')).toEqual(['POSTURA COMERCIAL']);
  });

  it('"pós em avicultura" traz as três de aves (os nomes dizem "avícola")', () => {
    expect(nomes('pós em avicultura')).toEqual(['GESTÃO E PRODUÇÃO AVÍCOLA', 'POSTURA COMERCIAL', 'SANIDADE AVÍCOLA']);
  });

  it('"avicultura e suinocultura" traz as de aves e a de suínos', () => {
    expect(nomes('avicultura e suinocultura')).toEqual(['GESTÃO E PRODUÇÃO AVÍCOLA', 'POSTURA COMERCIAL', 'PRODUÇÃO DE SUÍNOS', 'SANIDADE AVÍCOLA']);
  });

  it('"vendas e marketing na produção animal" é Marketing e Vendas no Agronegócio, e não Postura Comercial', () => {
    expect(nomes('vendas e marketing na produção animal')).toEqual(['MARKETING E VENDAS NO AGRONEGÓCIO']);
  });

  it('"nutrição de bovinos leiteiros" e "produção de tilápia" acham a pós do tema', () => {
    expect(nomes('nutrição de bovinos leiteiros')).toContain('NUTRIÇÃO E GESTÃO DE BOVINOS');
    expect(nomes('produção de tilápia')).toEqual(['PISCICULTURA E PRODUÇÃO DE TILÁPIA']);
  });

  it('o que não vendemos continua sem resultado', () => {
    for (const pedido of ['fisioterapia veterinária', 'endocrinologia', 'cardiologia', 'segurança do trabalho', 'anestesiologia veterinária', 'personal trainer']) {
      expect(nomes(pedido), pedido).toEqual([]);
    }
  });

  it('"gestão comercial" não traz o MBA Postura Comercial: o nome da pós não entra nesta busca', () => {
    expect(nomes('especialização em gestão comercial')).toEqual([]);
    expect(nomes('postura do vendedor')).not.toContain('POSTURA COMERCIAL');
  });

  it('pedido só com palavra genérica, ou que cabe em pós demais, não devolve nada', () => {
    expect(nomes('gestão no agronegócio')).toEqual([]);
    expect(nomes('pós em veterinária')).toEqual([]);
    expect(nomes('gestão de pessoas na avicultura')).toEqual([]);
  });
});

describe('no catálogo', () => {
  const banco = {
    from: (tabela: string) => {
      const q: any = { select: () => q, eq: () => q,
        order: async () => tabela === 'cursos' ? { data: CATALOGO.map(({ id, nome }) => ({ id, nome })), error: null }
          : { data: CATALOGO.map((c) => ({ curso_id: c.id, assunto: c.assunto })), error: null } };
      return q;
    },
    rpc: async () => ({ data: null, error: null }),
  } as any;

  it('com a chave, o pedido sem nome de pós volta com as opções pelo assunto, sem adotar nenhuma', async () => {
    const r: any = await consultarCatalogo(banco, 'produção de galinha poedeira e ovos em granja', { porPalavras: true, peloAssunto: true });
    expect(r.status).toBe('pos_pelo_assunto');
    expect(r.opcoes).toHaveLength(1);
    expect(r.opcoes[0].assunto).toContain('produção de ovos');
    expect(r).not.toHaveProperty('curso');
    expect(r.instrucao.startsWith(INSTRUCAO_PELO_ASSUNTO)).toBe(true);
  });

  it('sem a chave, segue como antes: pós não encontrada', async () => {
    const r: any = await consultarCatalogo(banco, 'produção de galinha poedeira e ovos em granja', { porPalavras: true });
    expect(r.status).toBe('curso_nao_encontrado');
  });

  it('o nome da pós continua valendo antes do assunto', async () => {
    const r: any = await consultarCatalogo(banco, 'MBA em Postura Comercial', { porPalavras: true, peloAssunto: true });
    expect(r.status).toBe('curso_confirmado');
  });

  it('o que não vendemos continua "não encontrada"', async () => {
    const r: any = await consultarCatalogo(banco, 'fisioterapia veterinária', { porPalavras: true, peloAssunto: true });
    expect(r.status).toBe('curso_nao_encontrado');
  });
});
