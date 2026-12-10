import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let saida: typeof import('./saida');
const transporte = vi.fn();
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  vi.stubGlobal('fetch', transporte);
  saida = await import('./saida');
});
beforeEach(() => { transporte.mockReset(); });
afterAll(() => vi.unstubAllGlobals());

const analiseDoIncidente = 'O lead pediu pra retirar o cadastro. Já foi feita a pergunta de retenção antes '
  + '("hoje você teria interesse em uma pós-graduação? posso manter seu cadastro ou prefere que retiro do sistema?") '
  + 'e ele confirmou o "retirar". Isso conta como retenção explícita e reiteração do não. '
  + 'Vou encerrar com respeito e mandar o presente da biblioteca.';

describe('barreira de bastidor na saída', () => {
  it('descarta a análise inteira do incidente, inclusive as citações com interrogação', () => {
    expect(saida.contemMeta(analiseDoIncidente)).toBe(true);
    expect(saida.humanizarTexto(analiseDoIncidente)).toBe('');
    expect(saida.humanizarTexto(analiseDoIncidente + '\ntranquilo, fico à disposição.')).toBe('');
  });

  it.each([
    'Já é a segunda vez que ela diz que não tem interesse, preciso fazer a pergunta de retenção explícita antes de pausar.\nsem problema, não quero te incomodar.',
    'Precisa fazer a pergunta de retenção antes de pausar por opt-out.',
    'Não é retenção ainda registrada no histórico, então preciso perguntar antes de pausar.',
    'Preciso perguntar.',
    'I need to follow the instructions. tudo bem?',
  ])('bloqueia família de análise sem tags: %s', (texto) => {
    expect(saida.humanizarTexto(texto)).toBe('');
  });

  it.each([
    'sem problema, não quero te incomodar à toa. vc não tem interesse mesmo, ou prefere que eu te chame quando abrir a próxima turma?',
    'não receberá mais nenhuma mensagem nossa.',
    'posso te chamar quando abrir a próxima turma, sem mensagens no meio tempo?',
    'fico te aguardando.',
    'o monitor já está te aguardando.',
    '**14h, 14h30 ou 15h**',
    'vou confirmar com o time e já te retorno.',
    'ela já te passa tudo na hora.',
    'a retenção de alunos é um tema desse material.',
  ])('preserva a fala legítima: %s', (texto) => {
    expect(saida.humanizarTexto(texto)).toBe(texto);
  });

  it.each(['thinking', 'reasoning', 'analysis', 'antml:thinking', 'scratchpad'])('protege tags %s, inclusive truncadas', (tag) => {
    expect(saida.humanizarTexto(`<${tag}>análise privada</${tag}>olá.`)).toBe('olá.');
    expect(saida.humanizarTexto(`<${tag}>análise truncada`)).toBe('');
    expect(saida.humanizarTexto(`<${tag} atributo="incompleto`)).toBe('');
    expect(saida.humanizarTexto(`análise órfã</${tag}>olá.`)).toBe('olá.');
  });

  it('não fraciona nem envia bastidor, mesmo com link crítico anexado', async () => {
    const texto = analiseDoIncidente + '\nhttps://escoladeespecializacao.ppgvet.com.br';
    const registrar = vi.fn();
    await saida.enviarResposta({ telefone: '5511999990001' } as never, texto, vi.fn(), { registrar });
    expect(transporte).not.toHaveBeenCalled();
    expect(registrar).toHaveBeenCalledWith('meta_descartada', expect.objectContaining({ restou_vazio: true }));
    expect(await saida.fracionarResposta(texto)).toEqual([]);
  });
});

// Trava de 10/12/2026: um fracionador só, por código. Nenhuma fala passa por outro modelo.
describe('fracionador único, sem chamada de modelo', () => {
  it('pergunta curta não é cortada na vírgula (caso real do follow-up)', async () => {
    const texto = 'paula, hoje você é contratado de uma clínica, tem a sua própria clínica ou faz atendimento a domicílio?';
    expect(await saida.fracionarResposta(texto)).toEqual([texto]);
    expect(transporte).not.toHaveBeenCalled();
  });
  it('reação curta vai junto da pergunta que ela introduz', async () => {
    expect(await saida.fracionarResposta('claro, posso te ajudar. qual curso vc quer conhecer?'))
      .toEqual(['claro, posso te ajudar. qual curso vc quer conhecer?']);
  });
  it('mensagem com link crítico continua inteira', async () => {
    const texto = 'seu acesso: https://escoladeespecializacao.ppgvet.com.br';
    expect(await saida.fracionarResposta(texto)).toEqual([texto]);
    expect(transporte).not.toHaveBeenCalled();
  });
  it('o código de saída não fala com a OpenAI nem guarda o prompt de chunking', async () => {
    const { readFileSync } = await import('node:fs');
    const fonte = readFileSync(new URL('./saida.ts', import.meta.url), 'utf8');
    expect(fonte).not.toMatch(/api\.openai\.com|CHUNKING_SYSTEM|gpt-4o-mini-2024/);
    expect(readFileSync(new URL('./prompts.ts', import.meta.url), 'utf8')).not.toContain('CHUNKING_SYSTEM');
  });
});

describe('fracionamento determinístico no pipeline de saída', () => {
  it('divide o texto aprovado sem chamar API', async () => {
    const texto = 'primeira ideia.\n\nsegunda ideia.';
    expect(await saida.fracionarResposta(texto)).toEqual(['primeira ideia.', 'segunda ideia.']);
    expect(transporte).not.toHaveBeenCalled();
  });

  it('mantém as barreiras de bastidor antes de dividir em código', async () => {
    expect(await saida.fracionarResposta(analiseDoIncidente)).toEqual([]);
    expect(transporte).not.toHaveBeenCalled();
  });

  it('envia pelo transporte existente, sem chamar o fracionador LLM', async () => {
    transporte.mockResolvedValue(new Response('{}', { status: 200 }));
    const registrar = vi.fn();
    const resultado = await saida.enviarResposta({ telefone: '5511999990001' } as never,
      'claro, vc já trabalha nessa área?', vi.fn(), { registrar });
    expect(resultado).toEqual({ aceitos: 1, canal: 'texto', estado: 'aceito' });
    expect(transporte).toHaveBeenCalledTimes(1);
    expect(transporte.mock.calls[0][0]).toContain('crm-whatsapp-send');
    expect(JSON.parse(transporte.mock.calls[0][1].body).conteudo).toBe('claro, vc já trabalha nessa área?');
    expect(registrar).toHaveBeenCalledWith('resposta_chunks', expect.objectContaining({ metodo: 'codigo', total: 1 }));
  });

  it('captura opt-in preserva o texto integral sem alterar o transporte', async () => {
    transporte.mockResolvedValue(new Response('{}', { status: 200 }));
    const { capturarEtapa } = await import('./capturaModelo');
    const capturas = vi.fn();
    const texto = 'a'.repeat(410);
    const resultado = await saida.enviarResposta({ telefone: '5511999990001' } as never,
      texto, vi.fn(), { registrar: vi.fn(), capturarEtapa: (etapa, entrada, retorno) => capturarEtapa(capturas, etapa, entrada, retorno) }, undefined, 'codigo');
    expect(resultado.aceitos).toBe(1);
    expect(transporte).toHaveBeenCalledTimes(1);
    const envio = capturas.mock.calls.map(c => c[0]).find(c => c.enviado.etapa === 'envio_whatsapp');
    expect(envio.pedido.texto).toBe(texto);
    expect(envio.resposta.ok).toBe(true);
  });

  it('falha no armazenamento da captura não impede o envio', async () => {
    transporte.mockResolvedValue(new Response('{}', { status: 200 }));
    const { capturarEtapa } = await import('./capturaModelo');
    const falha = vi.fn().mockRejectedValue(new Error('captura fora'));
    const resultado = await saida.enviarResposta({ telefone: '5511999990001' } as never,
      'mensagem do teste', vi.fn(), { registrar: vi.fn(), capturarEtapa: (etapa, entrada, retorno) => capturarEtapa(falha, etapa, entrada, retorno) }, undefined, 'codigo');
    expect(resultado.aceitos).toBe(1);
    expect(transporte).toHaveBeenCalledTimes(1);
  });

  it('honra pausa antes do primeiro envio, mesmo sem a chamada de chunking', async () => {
    const resultado = await saida.enviarResposta({ telefone: '5511999990001' } as never,
      'claro, vc já trabalha nessa área?', vi.fn(), undefined, async () => true, 'codigo');
    expect(resultado).toEqual({ aceitos: 0, canal: 'texto', estado: 'cancelado' });
    expect(transporte).not.toHaveBeenCalled();
  });
});

describe('nome do curso na fala (21/09/2026)', () => {
  it('"pós em MBA" vira só MBA, com o artigo ajustado', () => {
    expect(saida.corrigirNomeDeCurso('o valor integral da pós em MBA GESTÃO DA PECUÁRIA LEITERA é X')).toBe('o valor integral do MBA GESTÃO DA PECUÁRIA LEITEIRA é X');
    expect(saida.corrigirNomeDeCurso('vc tem interesse na pós em MBA gestão?')).toBe('vc tem interesse no MBA gestão?');
    expect(saida.corrigirNomeDeCurso('a pós em MBA crédito rural é online')).toBe('o MBA crédito rural é online');
    expect(saida.corrigirNomeDeCurso('pós-graduação em MBA crédito rural')).toBe('MBA crédito rural');
  });
  it('corrige a grafia do catálogo só na fala, e não toca em quem não tem o erro', () => {
    expect(saida.humanizarTexto('o MBA em gestão da pecuária leitera tem aulas ao vivo')).toBe('o MBA em gestão da pecuária leiteira tem aulas ao vivo');
    expect(saida.corrigirNomeDeCurso('pós em clínica de bovinos leiteiros')).toBe('pós em clínica de bovinos leiteiros');
  });
});
