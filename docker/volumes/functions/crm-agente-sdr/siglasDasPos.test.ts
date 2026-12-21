import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { consultarCatalogo } from './catalogoCursos';
import { buscarPorPalavras, falaEntendi, falaQualDelas, FALA_NAO_TEMOS, INSTRUCAO_PELO_ASSUNTO, instrucaoNaoAchei, semPrefixoDePos } from './catalogoPorPalavras';
import { consultarCursosLivresVenda } from './cursosLivresVenda';

// Trava das siglas das pós (21/12/2026). Os nomes são os do catálogo de 21/12; "a de poa", "mkt e vendas", "bea de
// produção", "mba de leite" e "mba de ia no agro" são as que a IA respondeu com "não temos" no teste do Gustavo.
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
const CATALOGO = NOMES.map((nome, i) => ({ id: `c${i}`, nome }));
const buscar = (pedido: string) => buscarPorPalavras(CATALOGO, semPrefixoDePos(pedido) || pedido);
const achou = (pedido: string) => { const b = buscar(pedido); return b.tipo === 'uma' ? b.curso.nome : b.tipo === 'varias' ? b.opcoes.map((c) => c.nome) : 'nenhuma'; };

describe('sigla ou forma curta de uma pós só: acha a pós', () => {
  it.each([
    ['a de poa', 'QUALIDADE E SEGURANÇA'], ['pós em POA', 'QUALIDADE E SEGURANÇA'], ['aoa', 'QUALIDADE E SEGURANÇA'], ['qualidade de alimentos', 'QUALIDADE E SEGURANÇA'],
    ['qualidade e segurança em produtos de origem animal', 'QUALIDADE E SEGURANÇA'], ['segurança alimentar', 'QUALIDADE E SEGURANÇA'],
    ['mkt e vendas', 'MARKETING'], ['mkt', 'MARKETING'], ['marketing no agro', 'MARKETING'], ['vendas e marketing na produção animal', 'MARKETING'],
    ['mba de ia no agro', 'LIDERANÇA E INTELIGÊNCIA'], ['inteligencia artificial e agro negócio', 'LIDERANÇA E INTELIGÊNCIA'],
    ['mba de leite', 'PECUÁRIA LEITERA'], ['pecuária leiteira', 'PECUÁRIA LEITERA'], ['gestão em gado de leite', 'PECUÁRIA LEITERA'], ['gado leiteiro', 'PECUÁRIA LEITERA'],
    ['mba de rh em cooperativa', 'RH EM COOPERATIVAS'], ['rh coop', 'RH EM COOPERATIVAS'],
    ['bea de produção', 'ANIMAIS DE PRODUÇÃO'], ['bem estar de animais de produção', 'ANIMAIS DE PRODUÇÃO'],
    ['comportamento', 'COMPANHIA E SILVESTRES'], ['bea', 'COMPANHIA E SILVESTRES'], ['comportamento e bea', 'COMPANHIA E SILVESTRES'],
    ['bem estar animal', 'COMPANHIA E SILVESTRES'], ['comportamento animal', 'COMPANHIA E SILVESTRES'], ['comportamento de animais de produção', 'ANIMAIS DE PRODUÇÃO'],
    ['bea silvestres', 'COMPANHIA E SILVESTRES'], ['comportamento de pets', 'COMPANHIA E SILVESTRES'], ['comportamento de cães e gatos', 'COMPANHIA E SILVESTRES'],
    ['a 3 em 1', '3EM1'], ['3x1', '3EM1'], ['repro', '3EM1'], ['reprodução bovina', '3EM1'], ['iatf', '3EM1'],
    ['suinocultura', 'SUÍNOS'], ['mba de ovos', 'POSTURA'], ['galinha poedeira', 'POSTURA'], ['aves de postura', 'POSTURA'],
    ['psicultura', 'PISCICULTURA'], ['tilápia', 'PISCICULTURA'], ['canabis', 'CANNABIS'], ['cbd', 'CANNABIS'],
    ['med integrativa', 'MEDICINA INTEGRATIVA'], ['medicina veterinária integrativa', 'MEDICINA INTEGRATIVA'], ['med vet integrativa', 'MEDICINA INTEGRATIVA'], ['saude unica e zoonozes', 'SAÚDE ÚNICA'],
    ['clinica e cirurgia de bovinos', 'CLÍNICA MÉDICA'], ['clínica bovina', 'CLÍNICA MÉDICA'], ['credito rural', 'CRÉDITO RURAL'], ['extensão rural', 'EXTENSÃO RURAL'],
    ['ia na indústria de alimentos', 'INDÚSTRIA DE ALIMENTOS'],
    ['medicina integrativa e fitoterapia veterinária', 'MEDICINA INTEGRATIVA'], ['cannabis medicinal na medicina veterinária', 'CANNABIS'],
    ['aquicultura', 'PISCICULTURA'], ['manejo de piscicultura', 'PISCICULTURA'], ['gestão de fazenda leiteira', 'PECUÁRIA LEITERA'], ['criação de ovo', 'POSTURA'],
    ['saúde pública e zoonose', 'SAÚDE ÚNICA'], ['sanidade de frangos de corte', 'SANIDADE AVÍCOLA'], ['indústria alimentícia', 'INDÚSTRIA DE ALIMENTOS'],
  ])('%s', (pedido, trecho) => { expect(achou(pedido)).toContain(trecho); });
});

describe('forma curta que cabe em mais de uma pós: volta com as opções', () => {
  it.each([
    ['pequenos animais', 2], ['pós para pequenos animais', 2], ['avicultura', 2], ['aves', 2], ['fito', 2], ['coop', 2], ['nutri', 2], ['rh', 3], ['gado de corte', 3], ['gestão de pessoas', 3],
    ['avicultura e suinocultura', 3], ['medicina integrativa e plantas medicinais', 2], ['criação de galinha', 2],
  ])('%s', (pedido, quantas) => { expect(achou(pedido as string)).toHaveLength(quantas as number); });
});

describe('o que não é nosso continua não sendo achado', () => {
  it.each(['equinos', 'pós para equinos', 'fisioterapia veterinária', 'clínica de pequenos animais', 'clínica médica de cães e gatos', 'nutrição animal', 'nutrição de aves',
    'nutrição de cães e gatos', 'segurança do trabalho', 'saúde mental no trabalho', 'psicologia', 'oncologia veterinária', 'vigilância sanitária', 'direito agrário',
    'personal trainer', 'didática do ensino superior', 'gestão pública', 'gastroenterologia', 'clínica e cirurgia de equinos', 'clínica e cirurgia de pequenos', 'clínica veterinária', 'marketing veterinário', 'medicina integrativa para equinos',
    'medicina veterinária', 'pós em medicina veterinária', 'saúde pública', 'inspeção', 'inspeção de alimentos', 'cannabis para humanos', 'agro', 'vet', 'med vet'])('%s', (pedido) => {
    expect(achou(pedido)).toBe('nenhuma');
  });
});

describe('a fala', () => {
  it('diz o nome inteiro da pós, como se fala', () => {
    expect(falaEntendi('SANIDADE AVÍCOLA')).toBe('ah, vc tá falando da pós em sanidade avícola, né?');
    expect(falaEntendi('MBA GESTÃO DA PECUÁRIA LEITERA')).toBe('ah, vc tá falando do MBA em gestão da pecuária leiteira, né?');
    expect(falaQualDelas(['GESTÃO E PRODUÇÃO AVÍCOLA', 'SANIDADE AVÍCOLA'])).toBe('vc tá falando da pós em gestão e produção avícola ou da pós em sanidade avícola?');
  });
  const banco = (resolvido: unknown = { id: null }) => {
    const q: any = { select: () => q, eq: () => q, order: async () => ({ data: CATALOGO, error: null }) };
    return { from: vi.fn(() => q), rpc: vi.fn(async () => ({ data: resolvido, error: null })) } as any;
  };
  it.each([
    ['a de poa', 'da pós em qualidade e segurança de alimentos de origem animal'], ['mkt e vendas', 'da pós em marketing e vendas no agronegócio'],
    ['mba de leite', 'do MBA em gestão da pecuária leiteira'], ['mba de ia no agro', 'do MBA em liderança e inteligência artificial no agronegócio'],
    ['bea de produção', 'da pós em comportamento e bem-estar de animais de produção'],
  ])('%s: confirmada, com a fala pronta', async (pedido, nome) => {
    const r: any = await consultarCatalogo(banco(), pedido, { porPalavras: true });
    expect(r.status).toBe('curso_confirmado');
    expect(r.instrucao).toContain(`"ah, vc tá falando ${nome}, né?"`);
  });
  it('quem escreveu o nome quase inteiro não ouve "vc tá falando de…"', async () => {
    const r: any = await consultarCatalogo(banco(), 'Reprodução, Nutrição e Gestão de Bovinos', { porPalavras: true });
    expect(r.status).toBe('curso_confirmado');
    expect(r.instrucao).not.toContain('vc tá falando');
  });
  it('"comportamento" é a de companhia e silvestres, sem perguntar qual das duas', async () => {
    for (const p of ['comportamento', 'BEA']) {
      const r: any = await consultarCatalogo(banco(), p, { porPalavras: true });
      expect(r.status, p).toBe('curso_confirmado');
      expect(r.instrucao, p).toContain('"ah, vc tá falando da pós em comportamento e bem-estar de animais de companhia e silvestres, né?"');
    }
  });
  it('a fala é para o que o lead escreveu: a IA também consulta com o nome do cadastro', async () => {
    const r: any = await consultarCatalogo(banco(), 'Comportamento e BEA', { porPalavras: true });
    expect(r.instrucao).toContain('Se foi assim que o lead escreveu agora');
  });
  it('nenhum retorno manda dizer "não temos essa pós no catálogo"; tema que não é nosso continua com resposta honesta', async () => {
    const r: any = await consultarCatalogo(banco(), 'equinos', { porPalavras: true });
    expect(r.status).toBe('curso_nao_encontrado');
    expect(r.instrucao).toContain(instrucaoNaoAchei(false));
    expect(instrucaoNaoAchei(false)).toContain('de <tema> a gente não tem pós');
    expect(instrucaoNaoAchei(false)).not.toContain('portfólio');
    for (const arq of ['./catalogoCursos.ts', './catalogoPorPalavras.ts', './tools-luna-v2.ts']) {
      const fonte = readFileSync(new URL(arq, import.meta.url), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      expect(fonte, arq).not.toMatch(/não temos essa pós no catálogo|diga que não temos e ofereça|diga que com esse nome não temos/i);
    }
    expect(INSTRUCAO_PELO_ASSUNTO).toContain('Não diga que não temos com esse nome');
  });
  it('tema que não é nosso, com o portfólio já enviado: a frase do Gustavo, sem perguntar a área de um tema que não temos', async () => {
    expect(FALA_NAO_TEMOS).toBe('De <tema> a gente não tem pós. Das que te mandei no portfólio, alguma é do seu interesse?');
    for (const pedido of ['fisioterapia', 'equinos', 'clínica de pequenos animais']) {
      const com: any = await consultarCatalogo(banco(), pedido, { porPalavras: true, portfolioEnviado: true });
      expect(com.status, pedido).toBe('curso_nao_encontrado');
      expect(com.instrucao, pedido).toContain(FALA_NAO_TEMOS);
      const sem: any = await consultarCatalogo(banco(), pedido, { porPalavras: true });
      expect(sem.instrucao, pedido).not.toContain('portfólio');
      for (const r of [com, sem]) expect(r.instrucao, pedido).not.toMatch(/pergunte o foco/);
    }
  });
  it('"canabis" segue a mesma regra de "cannabis" (curso livre ou pós)', () => {
    expect(consultarCursosLivresVenda('canabis')).toMatchObject({ status: 'produto_ambiguo' });
    expect(consultarCursosLivresVenda('pós de canabis')).toBeNull();
  });
});
