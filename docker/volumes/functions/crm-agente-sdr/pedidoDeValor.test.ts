// Pedido de valor (pedidoDeValor.ts, 08/12/2026): o 1º pedido recebe a quebra, o 2º recebe o cronograma.
// As frases dos pedidos são as que os leads escreveram em produção nos 10 dias antes da mudança.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { avaliarFicha, montarBlocoFicha, type EntradaFicha, type FichaCarregada, type Jornada } from './fichaAtendimento';
import type { HorarioDaAgenda } from './horarioNoEnvio';
import {
  classificarPedidoDaRodada, decidirPedidoDeValor, detectarPedidoDeValor, FALA_QUEBRA_DO_VALOR, falaDaQuebra, falaDoEnvioComFormacao,
  falaProntaDoRetorno, fechoDaQuebra, horariosDaQuebra, leadDescartouHoje, levaTemMaisQueOPedido, PERGUNTA_DATA_DE_CONCLUSAO, PERGUNTA_DO_PERIODO, perguntaDeFormacaoQueFalta,
  registrarLiberacaoNaJornada, registrarQuebraNaJornada, responderComAQuebra, retornoDaQuebra, SAIDA_QUEBRA_DO_VALOR,
} from './pedidoDeValor';
import { opcoesDeAgenda } from './travasDeterministicas';
import type { CtxConversa } from './tools';

const lote = (...falas: string[]) => falas.map((mensagem) => ({ tipo: 'text', mensagem }));
const INICIO = '2026-12-08T13:00:00.000Z';
const ANTES = '2026-12-08T12:00:00.000Z';
const DEPOIS = '2026-12-08T13:00:05.000Z';
const entrada = (jornada: Jornada = {}, extra: Partial<EntradaFicha> = {}): EntradaFicha => ({ cadastro: 'Médico Veterinário (a)', jornada, inicioRodada: INICIO, ...extra });
const ficha = (e: EntradaFicha): FichaCarregada => ({ entrada: e, avaliacao: avaliarFicha(e), texto: '' });
const slot = (data: string, horario: string): HorarioDaAgenda => {
  const [h, m] = horario.split(':');
  return { data, dia_semana: 'terça-feira', horario, display: `${Number(h)}h${m === '00' ? '' : m}`, vendedor_id: 'v1', vendedor_nome: 'Monitor' };
};

describe('o pedido de valor, lido da mensagem do lead', () => {
  it.each([
    'Qual o valor ???', 'Qual valor ?', 'Valor?', 'Valor ?', 'Quais os valores ?', 'Os valores', 'E valores', 'E valor curso',
    'Qual o valor da pos?', 'Qual o valor da bolsa?', 'Qual o valor dela ?', 'Mas qual o valor', 'Tem algum valor',
    'Gostaria de saber os valores', 'Quero saber o valor?', 'Eu só gostaria de saber qual o valor da pós',
    'Quanto fica o curso', 'Quanto a mensalidade?', 'Quero saber o valor da mensalidade', 'QUAL O VALO DAS MENSALIDADES',
    'Qual seria o valor do meu investimento?', 'Apenas quero saber valor e formas de pagamento.',
    'Me manda os valores não estou podendo falar agora', 'M passa tb os valores, por gentileza?',
    'Oii tudo bem? Hoje não consigo mesmo, queria saber dos valores e condições de pagamentos',
    'Tá bem, mas tem como me passar mais ou menos o valor antes? Se for possível pra mim ai marcamos direitinhos',
    'Sim. Mas, antes de gostaria de saber o valor da mensalidade, pra ver se vou conseguir participar.',
    'Pode ser agora. Eu preciso saber quanto seria o valor da mensalidade.', 'mas só para eu ter uma ideia qual seria o valor?',
    'quanto custa?', 'qual o preço?', 'como funciona o parcelamento?',
  ])('é pedido de valor: %s', (fala) => {
    expect(detectarPedidoDeValor(lote(fala))).toBe(true);
    expect(classificarPedidoDaRodada(lote(fala), null)).toBe('valor');
  });

  it.each([
    'Sim', 'Isso', 'Sou médica veterinária', 'Já sim, me formei no início do ano', 'Pode ser', 'Quanto tempo?', 'É grátis?',
    'Como são feitas as aulas ?', 'Receber Cronograma', 'Vê se está dentro do meu orçamento', 'Prefiro que me passe por aqui mesmo',
    // objeção de preço não é pedido de valor: segue para a base de objeções
    'achei caro', 'o valor tá muito alto pra mim', 'esse valor é caro demais', 'não tenho condições de pagar esse valor agora',
    'o valor ficou fora do meu orçamento', 'tô apertado, qual o valor?',
    // valor em outro sentido, ou que ele já tem
    'dou muito valor a isso', 'já vi o valor no cronograma', 'o certificado tem valor do diploma?'.replace('valor do', 'valor de'),
  ])('não é pedido de valor: %s', (fala) => {
    expect(detectarPedidoDeValor(lote(fala))).toBe(false);
  });

  it('mensagem longa (áudio transcrito, relato) fica com a IA', () => {
    expect(detectarPedidoDeValor(lote(`${'eu trabalho na prefeitura já faz muitos anos e queria entender melhor como funciona tudo isso. '.repeat(3)}qual o valor?`))).toBe(false);
  });

  it('preço junto de pedido explícito do material vale como cronograma, como sempre', () => {
    for (const fala of ['Quais sao as disciplinas e qual valor do curso?', 'poderia me mandar a grade curricular e o valor da mensalidade?',
      'Quais os conteúdos e tempo da pós e valor', 'Entao preciso saber programação, valores, a cidade que acontece', 'Programação e investimento',
      'Olá bom dia Gostaria de saber o valor da pos e o que aborda', 'me manda o cronograma e o valor']) {
      expect(classificarPedidoDaRodada(lote(fala), null)).toBe('material');
    }
  });

  it('preço com "informações" ou "manda por aqui" vale como valor; o botão do cronograma vale como cronograma', () => {
    expect(classificarPedidoDaRodada(lote('Bom dia! Poderia me dar mais informações sobre turmas e valores?'), 'texto')).toBe('valor');
    expect(classificarPedidoDaRodada(lote('me manda os valores por aqui'), 'texto')).toBe('valor');
    expect(classificarPedidoDaRodada([{ tipo: 'button', mensagem: 'Receber Cronograma' }], 'botao')).toBe('material');
    expect(classificarPedidoDaRodada(lote('manda as informações por aqui'), 'texto')).toBe('material');
    expect(classificarPedidoDaRodada(lote('Sim'), null)).toBeNull();
  });

  it('a citação embutida pelo webhook não conta: o template citado fala em valor, o lead só disse sim', () => {
    expect(detectarPedidoDeValor(lote('[Em resposta à mensagem: condição com valor promocional do lote] Sim'))).toBe(false);
  });

  // 08/12/2026, conversa real: "Qual valor?" e, na mesma leva, a pergunta sobre o conteúdo da pós. Com a fala
  // fixa a pergunta ficaria sem resposta. A leva com mais do que o pedido é escrita pela IA.
  it('a leva com outra pergunta junto do valor tem mais do que o pedido', () => {
    expect(classificarPedidoDaRodada(lote('Qual valor?', 'É voltada para grandes ou pequenos animais?', 'Ou engloba os dois'), null)).toBe('valor');
    expect(levaTemMaisQueOPedido(lote('Qual valor?', 'É voltada para grandes ou pequenos animais?', 'Ou engloba os dois'))).toBe(true);
    for (const fala of ['Qual o valor e como funciona?', 'qual o valor? é presencial?', 'Qual o valor da pós de clínica médica?',
      'Me manda os valores não estou podendo falar agora', 'Pode ser agora. Eu preciso saber quanto seria o valor da mensalidade.',
      'Oii tudo bem? Hoje não consigo mesmo, queria saber dos valores e condições de pagamentos', 'como funciona o parcelamento?',
      'Bom dia! Poderia me dar mais informações sobre turmas e valores?']) {
      expect(levaTemMaisQueOPedido(lote(fala)), fala).toBe(true);
    }
  });

  it.each([
    'Qual o valor ???', 'Qual valor ?', 'Valor?', 'Quais os valores ?', 'Os valores', 'E valor curso', 'Qual o valor da pos?', 'Qual o valor da bolsa?',
    'Mas qual o valor', 'Tem algum valor', 'Gostaria de saber os valores', 'Eu só gostaria de saber qual o valor da pós', 'Quanto fica o curso',
    'Quero saber o valor da mensalidade', 'QUAL O VALO DAS MENSALIDADES', 'Qual seria o valor do meu investimento?',
    'Apenas quero saber valor e formas de pagamento.', 'M passa tb os valores, por gentileza?', 'quanto custa?', 'qual o preço?',
    'me manda os valores por aqui', 'pode me mandar o cronograma então?', 'Receber Cronograma',
  ])('a leva é só o pedido, e a fala sai pronta: %s', (fala) => {
    expect(levaTemMaisQueOPedido(lote(fala))).toBe(false);
  });

  it('saudação em mensagem separada e a citação do webhook não contam como outro assunto', () => {
    expect(levaTemMaisQueOPedido(lote('Oi, boa tarde', 'qual o valor?'))).toBe(false);
    expect(levaTemMaisQueOPedido(lote('[Em resposta à mensagem: condição especial do primeiro lote] Qual o valor?'))).toBe(false);
  });

  it('"hoje não consigo" tira os horários de hoje da quebra', () => {
    expect(leadDescartouHoje(lote('Oii tudo bem? Hoje não consigo mesmo, queria saber dos valores'))).toBe(true);
    expect(leadDescartouHoje(lote('não consigo hoje, qual o valor?'))).toBe(true);
    expect(leadDescartouHoje(lote('qual o valor? pode ser hoje'))).toBe(false);
  });
});

describe('a decisão pela ficha: 1º pedido quebra, 2º libera', () => {
  it('1º pedido de valor: a quebra', () => {
    expect(decidirPedidoDeValor(entrada(), { pedido: 'valor' })).toEqual({ estado: 'quebra', motivo: 'primeiro_pedido' });
  });

  it('2º pedido, em outra mensagem: libera, seja de valor, de material ou chamada da IA', () => {
    const e = entrada({ valor: { pedidos: 1, pedido_em: ANTES, quebra_em: ANTES } });
    expect(decidirPedidoDeValor(e, { pedido: 'valor' })).toEqual({ estado: 'liberado', motivo: 'segundo_pedido' });
    expect(decidirPedidoDeValor(e, { pedido: 'material' }).estado).toBe('liberado');
    expect(decidirPedidoDeValor(e, { pedido: null, conteudo: 'cronograma' }).estado).toBe('liberado');
  });

  it('a mesma mensagem não vale como insistência: a quebra desta rodada continua quebra', () => {
    const e = entrada({ valor: { pedidos: 1, pedido_em: DEPOIS, quebra_em: DEPOIS } });
    expect(decidirPedidoDeValor(e, { pedido: 'valor' })).toEqual({ estado: 'quebra', motivo: 'mesma_mensagem' });
  });

  it('quem já tinha o cronograma e nunca recebeu a quebra: o pedido de valor escrito por ele recebe a quebra (caso de 08/12)', () => {
    const e = entrada({ cronograma: { enviado_em: '2026-10-22T15:37:25.708Z' }, coleta: { graduacao_concluida: 'sim' } });
    expect(decidirPedidoDeValor(e, { pedido: 'valor' })).toEqual({ estado: 'quebra', motivo: 'primeiro_pedido_com_cronograma_antigo' });
    // reenvio pedido por ele, ou decidido pela IA, continua reenvio
    expect(decidirPedidoDeValor(e, { pedido: 'material' })).toEqual({ estado: 'fora', motivo: 'cronograma_ja_enviado' });
    expect(decidirPedidoDeValor(e, { pedido: null, conteudo: 'valor' })).toEqual({ estado: 'fora', motivo: 'cronograma_ja_enviado' });
    // depois da quebra, o novo pedido reenvia o cronograma
    const comQuebra = entrada({ cronograma: { enviado_em: '2026-10-22T15:37:25.708Z' }, valor: { quebra_em: ANTES } });
    expect(decidirPedidoDeValor(comQuebra, { pedido: 'valor' }).estado).toBe('liberado');
  });

  it('a quebra é uma só: depois dela e do envio, pedido de valor é reenvio', () => {
    const e = entrada({ valor: { quebra_em: ANTES, liberado_em: '2026-12-08T12:10:00.000Z' }, cronograma: { enviado_em: '2026-12-08T12:10:01.000Z' } });
    expect(decidirPedidoDeValor(e, { pedido: 'valor' })).toEqual({ estado: 'fora', motivo: 'cronograma_ja_enviado' });
  });

  it('"me manda de novo, perdi a mensagem" é pedido de reenvio, não de valor', () => {
    expect(classificarPedidoDaRodada(lote('Poderia me enviar os valores novamente?  Pois perdi a mensagem'), null)).toBe('material');
    expect(classificarPedidoDaRodada(lote('qual o valor? não consegui abrir o arquivo'), null)).toBe('material');
  });

  it('fica como era: reunião marcada, sem graduação, formação reprovada', () => {
    expect(decidirPedidoDeValor(entrada({}, { agendado: true }), { pedido: 'valor' }).motivo).toBe('reuniao_marcada');
    expect(decidirPedidoDeValor(entrada({ coleta: { graduacao_concluida: 'nao' } }), { pedido: 'valor' }).motivo).toBe('sem_graduacao');
    expect(decidirPedidoDeValor(entrada({}, { elegibilidade: { decisao: 'reprovado' } }), { pedido: 'valor' }).motivo).toBe('formacao_reprovada');
  });

  it('pedido direto de cronograma, sem quebra antes, fica como era', () => {
    expect(decidirPedidoDeValor(entrada(), { pedido: 'material', conteudo: 'cronograma_e_valor' })).toEqual({ estado: 'fora', motivo: 'pediu_cronograma' });
  });

  it('a IA chamou a ferramenta por conta dela: vale o conteúdo, e cronograma já pedido não vira quebra', () => {
    expect(decidirPedidoDeValor(entrada(), { pedido: null, conteudo: 'valor' })).toEqual({ estado: 'quebra', motivo: 'primeiro_pedido_pela_ia' });
    expect(decidirPedidoDeValor(entrada(), { pedido: null, conteudo: 'cronograma_e_valor' }).estado).toBe('quebra');
    expect(decidirPedidoDeValor(entrada(), { pedido: null, conteudo: 'cronograma' })).toEqual({ estado: 'fora', motivo: 'conteudo_cronograma' });
    expect(decidirPedidoDeValor(entrada(), { pedido: null, conteudo: 'cronograma_e_valor', pedidoPendente: true })).toEqual({ estado: 'fora', motivo: 'cronograma_ja_pedido' });
  });

  it('as marcas na ficha: a quebra e a liberação contam os pedidos e guardam o primeiro', () => {
    const um = registrarQuebraNaJornada({}, new Date(ANTES));
    expect(um.valor).toEqual({ pedidos: 1, pedido_em: ANTES, quebra_em: ANTES });
    const dois = registrarLiberacaoNaJornada(um, new Date(DEPOIS));
    expect(dois.valor).toEqual({ pedidos: 2, pedido_em: ANTES, quebra_em: ANTES, liberado_em: DEPOIS });
  });

  it('a ficha que a IA lê mostra o estado depois da quebra, e deixa de mostrar depois do envio', () => {
    const comQuebra = entrada({ valor: { pedidos: 1, pedido_em: ANTES, quebra_em: ANTES } });
    expect(montarBlocoFicha(comQuebra, avaliarFicha(comQuebra))).toContain('Valor: pediu o valor');
    const enviado = entrada({ valor: { quebra_em: ANTES, liberado_em: DEPOIS }, cronograma: { enviado_em: DEPOIS } });
    expect(montarBlocoFicha(enviado, avaliarFicha(enviado))).not.toContain('Valor:');
    expect(montarBlocoFicha(entrada(), avaliarFicha(entrada()))).not.toContain('Valor:');
  });
});

describe('as falas', () => {
  const hoje = '2026-12-08';
  const agora = Date.parse('2026-12-08T13:00:00-03:00');

  it('a quebra: a condição com o valor de 2026 e dois horários reais', () => {
    const horarios = horariosDaQuebra([slot(hoje, '15:30'), slot(hoje, '16:30'), slot(hoje, '17:00')], agora, hoje);
    expect(falaDaQuebra(horarios, hoje)).toBe(`${FALA_QUEBRA_DO_VALOR}\n\ntenho hoje às 15h30 ou 16h30. qual fica melhor pra vc?`);
    expect(FALA_QUEBRA_DO_VALOR).toBe('o valor integral não é o que vc veria no meet hoje. nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro, mais em conta e com parcelamento mais leve, e quem apresenta essa condição é o monitor, numa conversa de 10 minutos.');
  });

  it('a quebra não escreve valor em número nem promete enviar o cronograma', () => {
    const fala = falaDaQuebra([slot(hoje, '15:30')], hoje);
    expect(fala).not.toMatch(/R\$|\d+\s*x\b|reais|te envi|cronograma/i);
    expect(fala).toMatch(/tenho hoje às 15h30\. esse horário fica bom pra vc\?$/);
  });

  it('sem horário na agenda, fecha com a pergunta do período', () => {
    expect(falaDaQuebra([], hoje)).toBe(`${FALA_QUEBRA_DO_VALOR}\n\nqual período fica melhor pra vc, manhã, tarde ou noite?`);
  });

  it('lead que disse que hoje não consegue recebe horários a partir de amanhã', () => {
    const horarios = horariosDaQuebra([slot(hoje, '15:30'), slot('2026-12-09', '09:00'), slot('2026-12-09', '14:00')], agora, hoje, true);
    expect(horarios.map((h) => h.data)).toEqual(['2026-12-09', '2026-12-09']);
    expect(falaDaQuebra(horarios, hoje)).toContain('tenho amanhã às 9h ou 14h.');
  });

  it('horário que começa em menos de 20 minutos fica de fora', () => {
    expect(horariosDaQuebra([slot(hoje, '13:10'), slot(hoje, '14:00')], agora, hoje).map((h) => h.horario)).toEqual(['14:00']);
  });

  it('o envio com a formação por confirmar leva a pergunta na mesma mensagem', () => {
    expect(falaDoEnvioComFormacao('só me confirma, sua graduação em Medicina Veterinária está concluída?')).toBe(
      'te enviei o cronograma da pós por aqui, com os professores, os módulos e o valor integral.\n\npra eu ver um horário com o monitor, só me confirma: sua graduação em Medicina Veterinária está concluída?');
    // Pergunta sem a abertura (as de graduação desconhecida) passa inteira.
    expect(falaDoEnvioComFormacao('qual é a sua graduação, e vc já se formou?')).toContain('só me confirma: qual é a sua graduação, e vc já se formou?');
  });
});

describe('a pergunta de formação que ainda falta', () => {
  const curso = 'Clínica Médica de Pequenos Animais';
  it('formulário nomeia a graduação e a conclusão não foi dita: pergunta a conclusão', () => {
    expect(perguntaDeFormacaoQueFalta(ficha(entrada()), curso)).toBe('só me confirma, sua graduação em Medicina Veterinária está concluída?');
  });
  it('sem graduação no cadastro: pergunta a graduação e a conclusão juntas', () => {
    expect(perguntaDeFormacaoQueFalta(ficha(entrada({}, { cadastro: null })), curso)).toBe('qual é a sua graduação, e vc já se formou?');
  });
  it('estudante sem a data: pergunta a data', () => {
    expect(perguntaDeFormacaoQueFalta(ficha(entrada({ coleta: { graduacao_concluida: 'cursando' } })), curso)).toBe(PERGUNTA_DATA_DE_CONCLUSAO);
  });
  it('formação confirmada, estudante com data e sem graduação: nada a perguntar', () => {
    expect(perguntaDeFormacaoQueFalta(ficha(entrada({ coleta: { graduacao_concluida: 'sim' } })), curso)).toBeNull();
    expect(perguntaDeFormacaoQueFalta(ficha(entrada({ coleta: { graduacao_concluida: 'cursando', tempo_formacao: 'julho de 2027' } })), curso)).toBeNull();
    expect(perguntaDeFormacaoQueFalta(ficha(entrada({ coleta: { graduacao_concluida: 'nao' } })), curso)).toBeNull();
  });
});

describe('o retorno da quebra', () => {
  const hoje = '2026-12-08';
  it('diz que nada foi enviado, traz a fala pronta e os horários no campo que a trava de horário lê', () => {
    const horarios = [slot(hoje, '15:30'), slot(hoje, '17:00')];
    const r = retornoDaQuebra('t1', horarios, hoje, 1);
    expect(r).toMatchObject({ id: 't1', status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false, pedido_de_valor: { estado: 'quebra', pedidos: 1 } });
    expect(falaProntaDoRetorno(r)).toBe(falaDaQuebra(horarios, hoje));
    const historico = [
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'envia_informacoes', input: { conteudo: 'valor' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify(r) }] },
    ];
    expect(opcoesDeAgenda(historico as never)?.map((o) => `${o.data} ${o.horario}`)).toEqual([`${hoje} 15:30`, `${hoje} 17:00`]);
  });

  // 08/12/2026, teste real: mensagem longa com o preço no meio. O motor não lê, a IA chama a ferramenta.
  it('pedido que só a IA leu: sem fala pronta, com o texto aprovado inteiro e os horários para ela fechar', () => {
    const horarios = [slot(hoje, '15:30'), slot(hoje, '17:00')];
    const r = retornoDaQuebra('t1', horarios, hoje, 1, true);
    expect(r).toMatchObject({ status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false, pedido_de_valor: { estado: 'quebra', pedidos: 1 } });
    expect(falaProntaDoRetorno(r)).toBe('');
    expect(r.resultado).toBe(`Primeiro pedido de valor: o cronograma NÃO foi enviado. Texto aprovado, use inteiro: "${FALA_QUEBRA_DO_VALOR}"`);
    expect(r.instrucao).toContain('Antes dele, responda em uma frase o que mais o lead trouxe na mensagem.');
    expect(r.instrucao).toContain(`Feche com os horários abaixo, conferidos agora na agenda: "${fechoDaQuebra(horarios, hoje)}"`);
    expect((r.slots_raw as unknown[]).length).toBe(2);
    // sem horário na agenda, o fecho é a pergunta do período
    const semHorario = retornoDaQuebra('t1', [], hoje, 1, true);
    expect(semHorario.instrucao).toContain(PERGUNTA_DO_PERIODO);
    expect(semHorario.slots_raw).toBeUndefined();
  });

  it('agenda fora do ar não segura a quebra, e a marca na ficha que falha também não', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await responderComAQuebra({ id: 't1', hojeIso: hoje, semHoje: false, pedidosAntes: 0,
      consultarAgenda: async () => { throw new Error('agenda fora'); }, marcar: async () => { throw new Error('banco fora'); } });
    expect(falaProntaDoRetorno(r)).toContain('qual período fica melhor pra vc');
    expect(r.slots_raw).toBeUndefined();
    vi.restoreAllMocks();
  });
});

// ── A ferramenta de ponta a ponta (tools.ts), com o banco e a sdr-api de mentira ──────────────────
const mocks = vi.hoisted(() => ({ fetch: vi.fn(), modelo: vi.fn() }));
vi.mock('./agente.ts', () => ({ chamarAnthropic: mocks.modelo }));

describe('ferramenta envia_informacoes com a regra do valor', () => {
  let executarTool: typeof import('./tools').executarTool;
  const estado = { jornada: {} as Jornada, formacao: 'Médico Veterinário (a)' as string | null, agendado: false };
  const supabase = {
    from: vi.fn((tabela: string) => {
      if (tabela !== 'cliente_ppg_leads_sdr') throw new Error(`Consulta não prevista: ${tabela}`);
      const leitura = { in: () => leitura, order: () => leitura, limit: () => leitura,
        maybeSingle: async () => ({ data: { id: 7, jornada: estado.jornada, formacao_academica: estado.formacao, agendado: estado.agendado, curso_interesse_original: 'Sanidade Avícola' }, error: null }) };
      return {
        select: () => leitura,
        update: (campos: { jornada: Jornada }) => ({ eq: async () => { estado.jornada = campos.jornada; return { error: null }; } }),
      };
    }),
  };
  const amanha = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(Date.now() + 86_400_000));
  const enviosDoPdf = () => mocks.fetch.mock.calls.filter(([url]) => !String(url).includes('disponibilidade')).length;
  // `falaFixa`: a leva é só o pedido (padrão dos casos abaixo). Pedido que só a IA leu nunca tem fala fixa.
  const ctxBase = (pedido: 'valor' | 'material' | null, inicioRodada = new Date().toISOString(), falaFixa = pedido !== null): CtxConversa => ({
    telefone: '5500000000000', remotejid: '5500000000000@s.whatsapp.net', waAccountId: 'conta-teste', leadId: null, oportunidadeId: null,
    ficha: { inicioRodada }, horarioNoEnvio: true, fluxoDoValor: { pedido, semHoje: false, falaFixa },
  });
  const chamar = (ctx: CtxConversa, conteudo = 'valor') => executarTool(supabase, {
    id: 'tool-valor', name: 'envia_informacoes', input: { curso_escolhido: 'Sanidade Avícola', conteudo },
  }, ctx);

  beforeAll(async () => {
    vi.stubGlobal('Deno', { env: { get: (chave: string) => chave === 'SUPABASE_URL' ? 'https://supabase.invalid' : undefined } });
    vi.stubGlobal('fetch', mocks.fetch);
    ({ executarTool } = await import('./tools'));
  });
  afterAll(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    estado.jornada = {};
    estado.formacao = 'Médico Veterinário (a)';
    estado.agendado = false;
    mocks.fetch.mockImplementation(async (url: unknown) => String(url).includes('disponibilidade')
      ? Response.json({ data: { slots: [
        { inicio: `${amanha}T09:00:00-03:00`, vendedor_id: 'v1', vendedor_nome: 'Monitor' },
        { inicio: `${amanha}T15:00:00-03:00`, vendedor_id: 'v1', vendedor_nome: 'Monitor' },
      ] } })
      : Response.json({ data: { cronograma_enviado: true } }));
  });

  it('1º pedido: o PDF não sai, a fala da quebra vem pronta com os horários e a ficha fica marcada', async () => {
    const r = await chamar(ctxBase('valor'));
    expect(enviosDoPdf()).toBe(0);
    expect(r).toMatchObject({ status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false,
      pedido_de_valor: { estado: 'quebra', pedidos: 1, motivo: 'primeiro_pedido' } });
    expect(falaProntaDoRetorno(r)).toBe(`${FALA_QUEBRA_DO_VALOR}\n\ntenho amanhã às 9h ou 15h. qual fica melhor pra vc?`);
    expect((r.slots_raw as unknown[]).length).toBe(2);
    expect(estado.jornada.valor).toMatchObject({ pedidos: 1 });
    expect(estado.jornada.valor?.quebra_em).toBeTruthy();
    // o pedido de valor não vira pedido de cronograma nem conta como recusa da coleta
    expect(estado.jornada.cronograma).toBeUndefined();
  });

  // O achado do teste real: a IA respondia a mensagem longa por conta dela e a ficha não ficava marcada.
  it('1º pedido que só a IA leu (mensagem longa): a ficha fica marcada do mesmo jeito e quem escreve é a IA', async () => {
    const r = await chamar(ctxBase(null));
    expect(enviosDoPdf()).toBe(0);
    expect(r).toMatchObject({ status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false,
      pedido_de_valor: { estado: 'quebra', pedidos: 1, motivo: 'primeiro_pedido_pela_ia' } });
    expect(falaProntaDoRetorno(r)).toBe('');
    expect(String(r.resultado)).toContain(FALA_QUEBRA_DO_VALOR);
    expect(String(r.instrucao)).toContain('tenho amanhã às 9h ou 15h. qual fica melhor pra vc?');
    expect((r.slots_raw as unknown[]).length).toBe(2);
    expect(estado.jornada.valor).toMatchObject({ pedidos: 1 });
    expect(estado.jornada.valor?.quebra_em).toBeTruthy();
    // o pedido curto seguinte já é o 2º: o cronograma sai, em vez de outra quebra
    const depois = await chamar(ctxBase('valor', new Date(Date.now() + 1000).toISOString()));
    expect(depois).toMatchObject({ cronograma_enviado: true, pedido_de_valor: { estado: 'liberado', pedidos: 2 } });
    expect(enviosDoPdf()).toBe(1);
  });

  // 08/12/2026, conversa real: "Qual valor?" + "É voltada para grandes ou pequenos animais?" na mesma leva.
  it('1º pedido com outra pergunta na leva: a decisão e a marca são as mesmas, e quem escreve é a IA, com o texto aprovado', async () => {
    const r = await chamar(ctxBase('valor', undefined, false));
    expect(enviosDoPdf()).toBe(0);
    expect(r).toMatchObject({ status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false,
      pedido_de_valor: { estado: 'quebra', pedidos: 1, motivo: 'primeiro_pedido' } });
    expect(falaProntaDoRetorno(r)).toBe('');
    expect(String(r.resultado)).toContain(FALA_QUEBRA_DO_VALOR);
    expect(String(r.instrucao)).toContain('Antes dele, responda em uma frase o que mais o lead trouxe na mensagem.');
    expect(String(r.instrucao)).toContain('tenho amanhã às 9h ou 15h. qual fica melhor pra vc?');
    expect((r.slots_raw as unknown[]).length).toBe(2);
    expect(estado.jornada.valor?.quebra_em).toBeTruthy();
  });

  it('2º pedido com outra pergunta na leva e a formação por confirmar: o PDF sai e a IA escreve, com a fala do envio e a pergunta', async () => {
    await chamar(ctxBase('valor', '2026-12-08T10:00:00.000Z'));
    const r = await chamar(ctxBase('valor', new Date(Date.now() + 1000).toISOString(), false));
    expect(enviosDoPdf()).toBe(1);
    expect(r).toMatchObject({ cronograma_enviado: true, pedido_de_valor: { estado: 'liberado', pedidos: 2, falta_formacao: true } });
    expect(falaProntaDoRetorno(r)).toBe('');
    expect(String(r.instrucao)).toContain('Responda em uma frase o que mais o lead trouxe na mensagem.');
    expect(String(r.instrucao)).toContain('te enviei o cronograma da pós por aqui, com os professores, os módulos e o valor integral.');
    expect(String(r.instrucao)).toContain('só me confirma: sua graduação em Medicina Veterinária está concluída?');
    expect(r.slots_raw).toBeUndefined();
    expect(estado.jornada.valor?.liberado_em).toBeTruthy();
  });

  it('a mesma chamada de novo na mesma rodada devolve a mesma quebra, sem contar outro pedido', async () => {
    const ctx = ctxBase('valor');
    await chamar(ctx);
    const r = await chamar(ctx);
    expect(r).toMatchObject({ output: SAIDA_QUEBRA_DO_VALOR, reutilizado_nesta_rodada: true });
    expect(estado.jornada.valor?.pedidos).toBe(1);
    expect(enviosDoPdf()).toBe(0);
  });

  it('2º pedido com a formação por confirmar: o PDF sai assim mesmo e a fala leva a pergunta, sem oferta de horário', async () => {
    await chamar(ctxBase('valor', '2026-12-08T10:00:00.000Z'));
    const r = await chamar(ctxBase('valor', new Date(Date.now() + 1000).toISOString()));
    expect(enviosDoPdf()).toBe(1);
    expect(r).toMatchObject({ cronograma_enviado: true, pedido_de_valor: { estado: 'liberado', pedidos: 2, falta_formacao: true } });
    expect(falaProntaDoRetorno(r)).toBe(falaDoEnvioComFormacao('só me confirma, sua graduação em Medicina Veterinária está concluída?'));
    expect(r.slots_raw).toBeUndefined();
    expect(estado.jornada.valor?.liberado_em).toBeTruthy();
    expect(estado.jornada.cronograma?.enviado_em).toBeTruthy();
    // a formação não segurou o envio: nenhuma recusa por coleta foi registrada
    expect(estado.jornada.cronograma?.bloqueios).toBeUndefined();
  });

  it('2º pedido com a formação confirmada: segue como era, com o horário no envio e a fala escrita pela IA', async () => {
    estado.jornada = { coleta: { graduacao_concluida: 'sim' } };
    await chamar(ctxBase('valor', '2026-12-08T10:00:00.000Z'));
    const r = await chamar(ctxBase('valor', new Date(Date.now() + 1000).toISOString()));
    expect(enviosDoPdf()).toBe(1);
    expect(r).toMatchObject({ cronograma_enviado: true, horario_no_envio: 'horario_a_oferecer', pedido_de_valor: { estado: 'liberado', falta_formacao: false } });
    expect(falaProntaDoRetorno(r)).toBe('');
    expect((r.slots_raw as unknown[]).length).toBe(1);
  });

  it('depois da quebra, o pedido de cronograma (botão ou texto) também libera', async () => {
    await chamar(ctxBase('valor', '2026-12-08T10:00:00.000Z'));
    const r = await chamar(ctxBase('material', new Date(Date.now() + 1000).toISOString()), 'cronograma');
    expect(enviosDoPdf()).toBe(1);
    expect(r).toMatchObject({ cronograma_enviado: true, pedido_de_valor: { estado: 'liberado' } });
  });

  it('pedido direto de cronograma, sem quebra antes, fica como era: a coleta da formação segura o envio', async () => {
    const r = await chamar(ctxBase('material'), 'cronograma');
    expect(r).toMatchObject({ status: 'bloqueado', output: 'PRECISA_COLETAR' });
    expect(enviosDoPdf()).toBe(0);
    expect(estado.jornada.valor).toBeUndefined();
  });

  it('reunião marcada: o pedido de valor segue como era (o PDF sai, sem quebra)', async () => {
    estado.agendado = true;
    estado.jornada = { coleta: { graduacao_concluida: 'sim' } };
    const r = await chamar(ctxBase('valor'));
    expect(r).toMatchObject({ cronograma_enviado: true });
    expect(r.output).not.toBe(SAIDA_QUEBRA_DO_VALOR);
    expect(estado.jornada.valor).toBeUndefined();
  });

  // Lead da Escola (fluxoDaEscola.ts, 23/12/2026): formação aprovada nesta rodada = o cronograma sai com os horários.
  it('entrega da Escola: o cronograma sai na hora, com o convite e dois horários, sem passar pela quebra do valor', async () => {
    const escola = (extra: object = {}): CtxConversa => ({ ...ctxBase('valor'),
      fluxoDaEscola: { modelo_id: 'm', modelo_em: '2026-12-23T12:00:00Z', pergunta: 'x', aprovadaPara: 'Sanidade Avícola', ...extra } });
    const r = await chamar(escola(), 'cronograma');
    expect(enviosDoPdf()).toBe(1);
    expect(r).toMatchObject({ cronograma_enviado: true, entrega_da_escola: true });
    expect(falaProntaDoRetorno(r)).toMatch(/tenho amanhã às 9h ou 15h\. qual fica melhor pra vc\?$/);
    expect(estado.jornada.cronograma?.enviado_em).toBeTruthy();
    // sem a aprovação nesta rodada, a regra de sempre
    estado.jornada = {};
    expect(await chamar(escola({ aprovadaPara: undefined }))).toMatchObject({ output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false });
    // com reunião marcada, o convite não volta
    estado.jornada = {};
    estado.agendado = true;
    expect((await chamar(escola(), 'cronograma')).entrega_da_escola).toBeUndefined();
  });

  it('sem a regra ligada na rodada (chat do site, IA de aula, chave desligada), nada muda', async () => {
    const semRegra: CtxConversa = { ...ctxBase('valor'), fluxoDoValor: undefined };
    const r = await chamar(semRegra);
    expect(r).toMatchObject({ status: 'bloqueado', output: 'PRECISA_COLETAR' });
    expect(estado.jornada.valor).toBeUndefined();
    const soInformar: CtxConversa = { ...ctxBase('valor'), soInformar: true };
    expect((await chamar(soInformar)).output).not.toBe(SAIDA_QUEBRA_DO_VALOR);
  });
});
