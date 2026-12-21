import { describe, expect, it, vi } from 'vitest';
import { consultarCatalogo, type ConsultaCatalogo } from './catalogoCursos';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buscarPorPalavras, GENERICAS, palavrasDoNome, semPrefixoDePos, VAZIAS } from './catalogoPorPalavras';

// Trava da busca da pós pelas palavras do lead (08/12/2026). O catálogo é o real de 08/12 (24 pós) e os pedidos
// são os que a ferramenta não achou em 7 dias (174 respostas de "não achei" ou "não confirmei", 155 leads).
const NOMES = [
  'MBA | CRÉDITO RURAL, COOPERATIVISMO E VENDAS', 'MBA | GESTÃO DA PECUÁRIA LEITERA', 'MBA | GESTÃO DE COOPERATIVAS DE CRÉDITO',
  'MBA | GESTÃO DE PESSOAS E EXTENSÃO RURAL', 'MBA | GESTÃO DE PESSOAS E RH EM COOPERATIVAS DE CRÉDITO',
  'MBA | LIDERANÇA E INTELIGÊNCIA ARTIFICIAL NO AGRONEGÓCIO', 'MBA | POSTURA COMERCIAL', 'PÓS | CANNABIS MEDICINAL VETERINÁRIA',
  'PÓS | CLÍNICA MÉDICA E CIRÚRGICA DE BOVINOS', 'PÓS | COMPORTAMENTO E BEM-ESTAR DE ANIMAIS DE COMPANHIA E SILVESTRES',
  'PÓS | COMPORTAMENTO E BEM-ESTAR DE ANIMAIS DE PRODUÇÃO', 'PÓS | FITOTERAPIA VETERINÁRIA COM ÊNFASE EM PLANTAS MEDICINAIS',
  'PÓS | GESTÃO DA INDÚSTRIA DE ALIMENTOS - ÊNFASE EM TECNOLOGIA E INTELIGÊNCIA ARTIFICIAL',
  'PÓS | GESTÃO DE PESSOAS E DESENVOLVIMENTO DE CARREIRA NO AGRONEGÓCIO', 'PÓS | GESTÃO E PRODUÇÃO AVÍCOLA',
  'PÓS | MARKETING E VENDAS NO AGRONEGÓCIO', 'PÓS | MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS',
  'PÓS | NUTRIÇÃO E GESTÃO DE BOVINOS', 'PÓS | PISCICULTURA E PRODUÇÃO DE TILÁPIA', 'PÓS | PRODUÇÃO DE SUÍNOS',
  'PÓS | QUALIDADE E SEGURANÇA DE ALIMENTOS DE ORIGEM ANIMAL', 'PÓS | REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)',
  'PÓS | SANIDADE AVÍCOLA', 'PÓS | SAÚDE ÚNICA E ZOONOSES',
];
const CATALOGO = NOMES.map((nome, i) => ({ id: `c${i}`, nome: nome.replace(/^(PÓS|MBA) \| /, '') }));
const buscar = (pedido: string) => buscarPorPalavras(CATALOGO, semPrefixoDePos(pedido));
const uma = (pedido: string) => { const b = buscar(pedido); return b.tipo === 'uma' ? b.curso.nome : b.tipo; };
const varias = (pedido: string) => { const b = buscar(pedido); return b.tipo === 'varias' ? b.opcoes.map((c) => c.nome) : b.tipo; };

describe('nome curto de uma pós só: é ela', () => {
  it.each([
    // O caso do print: 23 vezes em 7 dias, e a ferramenta respondia "não temos essa pós no catálogo".
    ['Medicina Integrativa', 'MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS'],
    ['Pós em Medicina Integrativa', 'MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS'],
    ['pós-graduação em medicina integrativa', 'MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS'],
    ['integrativa', 'MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS'],
    // O nome certo com "Pós em" na frente (era "não confirmei").
    ['Pós em Cannabis Medicinal Veterinária', 'CANNABIS MEDICINAL VETERINÁRIA'],
    ['Pós em Comportamento e Bem-Estar de Animais de Companhia e Silvestres', 'COMPORTAMENTO E BEM-ESTAR DE ANIMAIS DE COMPANHIA E SILVESTRES'],
    ['MBA em Postura Comercial', 'POSTURA COMERCIAL'],
    ['pós graduação postura comercial', 'POSTURA COMERCIAL'],
    ['Pós em Sanidade Avícola', 'SANIDADE AVÍCOLA'],
    ['Pós em Produção de Suínos', 'PRODUÇÃO DE SUÍNOS'],
    // Plural, "IA" e pedaço do nome.
    ['Pós-graduação em Piscicultura e Produção de Tilápias', 'PISCICULTURA E PRODUÇÃO DE TILÁPIA'],
    ['piscicultura', 'PISCICULTURA E PRODUÇÃO DE TILÁPIA'],
    ['curso de piscicultura', 'PISCICULTURA E PRODUÇÃO DE TILÁPIA'],
    ['Gestão da Indústria de Alimentos com ênfase em Tecnologia e IA', 'GESTÃO DA INDÚSTRIA DE ALIMENTOS - ÊNFASE EM TECNOLOGIA E INTELIGÊNCIA ARTIFICIAL'],
    ['indústria de alimentos', 'GESTÃO DA INDÚSTRIA DE ALIMENTOS - ÊNFASE EM TECNOLOGIA E INTELIGÊNCIA ARTIFICIAL'],
    ['zoonoses', 'SAÚDE ÚNICA E ZOONOSES'],
    ['cannabis', 'CANNABIS MEDICINAL VETERINÁRIA'],
    ['clínica de bovinos', 'CLÍNICA MÉDICA E CIRÚRGICA DE BOVINOS'],
    ['extensão rural', 'GESTÃO DE PESSOAS E EXTENSÃO RURAL'],
    ['crédito rural', 'CRÉDITO RURAL, COOPERATIVISMO E VENDAS'],
    ['fitoterapia veterinária', 'FITOTERAPIA VETERINÁRIA COM ÊNFASE EM PLANTAS MEDICINAIS'],
    ['plantas medicinais', 'FITOTERAPIA VETERINÁRIA COM ÊNFASE EM PLANTAS MEDICINAIS'],
    // A 3 em 1 é a pós que cobre reprodução (Gustavo, 08/12/2026): quem pede reprodução chega nela.
    ['reprodução', 'REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)'],
    ['reprodução de bovinos', 'REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)'],
    ['pós em reprodução', 'REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)'],
  ])('%s', (pedido, pos) => {
    expect(uma(pedido)).toBe(pos);
  });
});

describe('nome curto que cabe em mais de uma pós: devolve as opções, para a IA perguntar qual', () => {
  it('cooperativas (9 vezes em 7 dias, com "não temos")', () => {
    expect(varias('Cooperativas')).toEqual(['GESTÃO DE COOPERATIVAS DE CRÉDITO', 'GESTÃO DE PESSOAS E RH EM COOPERATIVAS DE CRÉDITO']);
  });
  it('nutrição de bovinos, comportamento, fitoterapia, bovinos', () => {
    expect(varias('Nutrição de Bovinos')).toEqual(['NUTRIÇÃO E GESTÃO DE BOVINOS', 'REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)']);
    expect(varias('comportamento')).toEqual(['COMPORTAMENTO E BEM-ESTAR DE ANIMAIS DE COMPANHIA E SILVESTRES', 'COMPORTAMENTO E BEM-ESTAR DE ANIMAIS DE PRODUÇÃO']);
    expect(varias('Fitoterapia')).toEqual(['FITOTERAPIA VETERINÁRIA COM ÊNFASE EM PLANTAS MEDICINAIS', 'MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS']);
    expect(varias('bovinos')).toHaveLength(3);
    expect(varias('gestão de pessoas')).toHaveLength(3);
  });
});

describe('não é pós nossa, ou o termo é genérico: a busca por palavras não decide', () => {
  it.each([
    'Fisioterapia Veterinária', 'vigilância sanitária', 'saúde mental no trabalho', 'didática do ensino superior', 'cardiologia',
    'equinos', 'especialização em equinos', 'oncologia veterinária', 'ultrassonografia', 'apicultura e meliponicultura',
    'nutrição de bovinos leiteiros', 'pós para pequenos animais', 'NR 01', 'QGIS',
    // Todas as palavras têm de estar no nome: pequenos animais não vira Bovinos.
    'clínica médica de pequenos animais', 'clínica e cirurgia de pequenos animais',
    // Genérico: sozinho não diz qual pós é.
    'gestão', 'veterinária', 'medicina veterinária', 'produção animal', 'pós-graduações ppgvet', '',
  ])('%s', (pedido) => {
    expect(buscar(pedido).tipo).toBe('nenhuma');
  });

  it('erro de digitação que não está nas formas curtas não casa por palavra (fica para a semelhança, que pergunta)', () => {
    expect(buscar('pissicultura').tipo).toBe('nenhuma');
  });
});

describe('as peças', () => {
  it('tira o que vem na frente do nome', () => {
    expect(semPrefixoDePos('Pós em Cannabis Medicinal')).toBe('Cannabis Medicinal');
    expect(semPrefixoDePos('Pós-graduação em Sanidade Avícola')).toBe('Sanidade Avícola');
    expect(semPrefixoDePos('PÓS | SANIDADE AVÍCOLA')).toBe('SANIDADE AVÍCOLA');
    expect(semPrefixoDePos('MBA em Postura Comercial')).toBe('Postura Comercial');
    expect(semPrefixoDePos('Postura Comercial')).toBe('Postura Comercial');
  });
  it('palavras que contam: sem acento, sem plural, sem "de/em/com", e "ia" vale inteligência artificial', () => {
    expect(palavrasDoNome('Produção de Tilápias')).toEqual(['producao', 'tilapia']);
    expect(palavrasDoNome('Tecnologia e IA')).toEqual(['tecnologia', 'inteligencia', 'artificial']);
  });
});

describe('dentro do catálogo (consultarCatalogo)', () => {
  const linhas = NOMES.map((nome, i) => ({ id: `c${i}`, nome }));
  function banco(resolvido: unknown = { id: null }) {
    const query = { select: vi.fn<ConsultaCatalogo['select']>(), eq: vi.fn<ConsultaCatalogo['eq']>(), order: vi.fn(async () => ({ data: linhas, error: null })) };
    query.select.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    return { from: vi.fn(() => query), rpc: vi.fn(async () => ({ data: resolvido, error: null })) };
  }

  it('com a chave: "Medicina Integrativa" é confirmada, com o nome completo e a nota do nome curto', async () => {
    const r: any = await consultarCatalogo(banco(), 'Medicina Integrativa', { porPalavras: true });
    expect(r.status).toBe('curso_confirmado');
    expect(r.curso.nome).toBe('MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS');
    expect(r.instrucao).toContain('O lead disse "Medicina Integrativa": é esta pós.');
    expect(r.instrucao).toContain('"ah, vc tá falando da pós em medicina integrativa e fitoterapia com ênfase em cães e gatos, né?"');
    expect(r.instrucao).toContain('Depois pode chamá-la pelo nome curto que ele usou');
  });

  it('sem a chave: não acha pelo nome curto', async () => {
    const r: any = await consultarCatalogo(banco(), 'Medicina Integrativa');
    expect(r.status).toBe('curso_nao_encontrado');
  });

  it('com a chave: "Cooperativas" devolve as duas opções e manda perguntar qual, sem dizer que não temos', async () => {
    const r: any = await consultarCatalogo(banco(), 'Cooperativas', { porPalavras: true });
    expect(r.status).toBe('varias_correspondencias');
    // No catálogo o MBA aparece com 'MBA' na frente do nome.
    expect(r.opcoes.map((c: any) => c.nome)).toEqual(['MBA GESTÃO DE COOPERATIVAS DE CRÉDITO', 'MBA GESTÃO DE PESSOAS E RH EM COOPERATIVAS DE CRÉDITO']);
    expect(r.instrucao).toContain('Não diga que não temos.');
    expect(r.instrucao).toContain('"vc tá falando do MBA em gestão de cooperativas de crédito ou do MBA em gestão de pessoas e RH em cooperativas de crédito?"');
  });

  it('com a chave: "Pós em Cannabis Medicinal Veterinária" casa com o nome exato (era "não confirmei")', async () => {
    const db = banco();
    const r: any = await consultarCatalogo(db, 'Pós em Cannabis Medicinal Veterinária', { porPalavras: true });
    expect(r.status).toBe('curso_confirmado');
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('com a chave: o apelido cadastrado continua valendo antes das palavras', async () => {
    const r: any = await consultarCatalogo(banco({ id: 'c21', via: 'alias' }), '3 em 1', { porPalavras: true });
    expect(r).toMatchObject({ status: 'curso_confirmado', curso: { id: 'c21' } });
    expect(r.instrucao).toContain('"ah, vc tá falando da pós em reprodução, nutrição e gestão de bovinos (3 em 1), né?"');
  });

  it('com a chave: a semelhança apontava uma pós e as palavras dizem outra: valem as palavras', async () => {
    const r: any = await consultarCatalogo(banco({ id: 'c8', via: 'fuzzy' }), 'medicina integrativa', { porPalavras: true });
    expect(r.curso.nome).toBe('MEDICINA INTEGRATIVA E FITOTERAPIA COM ÊNFASE EM CÃES E GATOS');
  });

  it('com a chave: pedido que não é nosso não é achado; semelhança sem palavra pergunta "vc tá falando de…, né?"', async () => {
    expect((await consultarCatalogo(banco(), 'Fisioterapia Veterinária', { porPalavras: true }) as any).status).toBe('curso_nao_encontrado');
    expect((await consultarCatalogo(banco({ id: 'c18', via: 'fuzzy' }), 'pissicultura', { porPalavras: true }) as any).status).toBe('curso_nao_confirmado');
  });
});

// 09/12/2026: a mesma regra vive no banco (resolvedor único da pós). As listas de palavras não podem se separar.
describe('o resolvedor único do banco usa as mesmas listas de palavras', () => {
  const sql = readFileSync(fileURLToPath(new URL('../../migrations/20261209110000_sdr_resolvedor_por_palavras.sql', import.meta.url)), 'utf8');
  const lista = (trecho: string) => [...trecho.matchAll(/'([a-z0-9]+)'/g)].map((m) => m[1]).sort();
  it('palavras vazias', () => {
    const trecho = sql.split('w <> all (array[')[1].split('])')[0];
    expect(lista(trecho)).toEqual([...VAZIAS].sort());
  });
  it('palavras genéricas', () => {
    const trecho = sql.split('NOT (palavras <@ array[')[1].split('])')[0];
    expect(lista(trecho)).toEqual([...GENERICAS].sort());
  });
});
