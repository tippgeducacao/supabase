import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('Deno', { env: { get: () => '' } });

import { FALA_AGORA_NAO } from './fluxoDaEscola';
import type { Msg } from './historico';
import {
  agenteDaEtapa, blocoDaEtapa, checkpoint, CONVITE_COM_HORARIOS, descricoesPorEtapa, LINHA_VOU_PENSAR_V2, PROMPT_FIXO, PROMPT_FIXO_VALOR_NA_FERRAMENTA, TROCAS,
  VALOR_NA_FERRAMENTA, voltaPorEtapa,
} from './promptPorEtapa';
import { V2_SAIDAS } from './prompts-luna-v2';
import { FERRAMENTAS, FERRAMENTAS_POR_AGENTE } from './tools-luna';
import { comDescricaoV2 } from './tools-luna-v2';
import { contextoTemporalV2, FRASE_AGENDA_V2 } from './regrasV2';

describe('fase 2: a etapa indica o agente no lugar do roteador', () => {
  it('quem quer horário ou já tem reunião está no fechamento; o resto, na abertura', () => {
    expect(agenteDaEtapa('abordagem')).toBe('agente_validacao');
    expect(agenteDaEtapa('convite')).toBe('agente_validacao');
    expect(agenteDaEtapa('agendamento')).toBe('agente_qualificador');
    expect(agenteDaEtapa('reuniao_marcada')).toBe('agente_qualificador');
  });
});

const lead = (t: string): Msg => ({ role: 'user', content: t });
const ia = (t: string): Msg => ({ role: 'assistant', content: t });
const CONVITE = 'faz sentido uma conversa rápida no meet com um monitor especialista?';
const dados = { reuniaoMarcada: false, cursoComArtigo: 'da pós em clínica' };

describe('lead da Escola: qualifica antes do convite (21/12/2026)', () => {
  const pergunta = { graduacao: 'Medicina Veterinária', pergunta: 'vc já concluiu a graduação em medicina veterinária?' };
  const escola = { ...dados, leadDaEscola: true, perguntaDeFormacao: pergunta };
  const conversa = [lead('oi'), ia('te enviei aqui o portfólio com todas as nossas pós. qual delas mais chama a sua atenção?'), lead('me interessei pela de sanidade avícola')];
  it('com a formação por conferir, a etapa é a qualificação, sem a abertura da oferta nem o convite', () => {
    const v = voltaPorEtapa(conversa, escola);
    expect(v.bloco).toContain('## ETAPA: QUALIFICAÇÃO');
    expect(v.bloco).not.toContain('chegar ao convite');
    expect(v.bloco).not.toContain('nessa reta final de ano');
    expect(v.checkpoint).toContain('ETAPA: qualificação.');
    expect(v.checkpoint).not.toContain('chegar ao convite');
    expect(v.checkpoint).toContain(pergunta.pergunta);
  });
  it('com a formação aprovada, segue a abordagem de sempre', () => {
    const v = voltaPorEtapa(conversa, { ...escola, formacaoConferida: true });
    expect(v.bloco).toContain('## ETAPA: ABORDAGEM');
    expect(v.checkpoint).toContain('ETAPA: abordagem.');
  });
  it('quem pede horário não é segurado, e o lead de venda continua como era', () => {
    expect(voltaPorEtapa([...conversa, ia(CONVITE), lead('pode ser às 10')], escola).bloco).toContain('## ETAPA: AGENDAMENTO');
    expect(voltaPorEtapa(conversa, { ...escola, leadDaEscola: false }).bloco).toContain('## ETAPA: ABORDAGEM');
  });
  it('no fluxo do link (23/12/2026) a qualificação é a do interesse e da formação', () => {
    const v = voltaPorEtapa([lead('Receber meu link'), ia('Me conta uma coisa: você já é formado(a)?'), lead('tenho sim')], { ...escola, fluxoDoLink: true });
    expect(v.bloco).toContain('## ETAPA: QUALIFICAÇÃO');
    expect(voltaPorEtapa(conversa, { ...escola, fluxoDoLink: true, fluxoContinuo: true }).bloco).toContain('academy.ppgvet.com.br/escola#entrar');
    expect(v.bloco).not.toContain('já recebeu um áudio, o portfólio com todas as pós');
    expect(v.checkpoint).toContain('saber se ele tem interesse na pós e se já é formado');
    expect(voltaPorEtapa(conversa, { ...escola, fluxoDoLink: true, formacaoConferida: true }).bloco).toContain('## ETAPA: ABORDAGEM');
  });
  // 24/12/2026, teste no número do Gustavo: "Não, só depois do recesso" recebeu "Quer que eu te chame quando abrir a próxima
  // turma?" (sdr_objecoes, adiamento_com_prazo) em vez da despedida que ele aprovou para a Escola.
  it('na Escola, quem deixa para depois recebe a despedida da Escola, e não a objeção geral de adiamento', () => {
    const { bloco } = voltaPorEtapa([lead('Não, só depois do recesso')], { ...escola, fluxoDoLink: true, fluxoContinuo: true, momento: 'sem_convite' });
    const linha = bloco.split('\n').find((l) => l.includes(FALA_AGORA_NAO));
    expect(linha).toContain('só mais pra frente');
    expect(linha).toContain('não a de adiamento_com_prazo');
  });
  it('disse "já sou formado" e a graduação está no cadastro: a IA recebe a graduação e não pergunta qual é', () => {
    const disse = { ...escola, perguntaDeFormacao: null, fluxoDoLink: true, conclusaoDita: true };
    const s = voltaPorEtapa(conversa, { ...disse, graduacaoGuardada: 'Medicina Veterinária' }).checkpoint;
    expect(s).toContain('a graduação está guardada (Medicina Veterinária): não pergunte qual é');
    // Sem a graduação guardada, ou sem ele ter dito que concluiu, a pergunta segue.
    expect(voltaPorEtapa(conversa, { ...disse, graduacaoGuardada: '' }).checkpoint).toContain('Formação: ainda não conferida\n');
    expect(voltaPorEtapa(conversa, { ...disse, conclusaoDita: false, graduacaoGuardada: 'Medicina Veterinária' }).checkpoint).toContain('Formação: ainda não conferida\n');
  });
  it('a rodada diz ao prompt que o lead é da Escola', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('conclusaoDita: ficha?.avaliacao.graduacaoConcluida === true,');
    expect(fonte).toContain('leadDaEscola: ctx.leadDaEscola === true,');
    expect(fonte).toContain('if (!ctx.leadDaEscola && await coletaFatoAntesDoConviteLigada(');
  });
});

describe('prompt por etapa', () => {
  it('o prompt fixo não traz o que é função de ferramenta de informação ou de argumento', () => {
    for (const nome of ['consulta_objecoes', 'envia_informacoes', 'verificar_compatibilidade_curso', 'pausa_ia', 'agendar_retorno']) {
      expect(PROMPT_FIXO, nome).not.toContain(nome);
    }
    // Decisões de 03/12: saíram do prompt a ordem de quem vence, os fatos sem ferramenta e a pergunta de escolha.
    expect(PROMPT_FIXO).not.toMatch(/vence nesta ordem|Pode dizer sem ferramenta|pergunta de escolha|zero venda/);
  });

  it('cada etapa abre com o seu objetivo e a IA lê só um bloco', () => {
    const casos: [Msg[], string, string][] = [
      [[lead('oi, quero saber da pós')], 'ABORDAGEM', 'chegar ao convite'],
      [[lead('oi'), ia(CONVITE)], 'CONVITE', 'o lead querer um horário'],
      [[lead('oi'), ia(CONVITE), lead('pode ser às 10')], 'AGENDAMENTO', 'a reunião criada'],
    ];
    for (const [messages, titulo, objetivo] of casos) {
      const v = voltaPorEtapa(messages, dados);
      expect(v.bloco).toContain(`## ETAPA: ${titulo}`);
      expect(v.bloco).toContain(`Objetivo desta resposta: ${objetivo}`);
      expect(v.bloco.match(/## ETAPA:/g)).toHaveLength(1);
      expect(v.checkpoint).toContain(`Objetivo desta resposta: ${objetivo}`);
      expect(v.promptAgente).toBe(PROMPT_FIXO);
    }
    expect(voltaPorEtapa([lead('oi')], { ...dados, reuniaoMarcada: true }).bloco).toContain('## ETAPA: REUNIÃO MARCADA');
  });

  it('a abertura da oferta só existe na abordagem, com a pós do lead', () => {
    expect(blocoDaEtapa('abordagem', 'da pós em clínica')).toContain('valor de 2026 da pós em clínica,');
    expect(blocoDaEtapa('abordagem', '')).toContain('valor de 2026 da pós,');
    for (const etapa of ['convite', 'agendamento', 'reuniao_marcada'] as const) {
      expect(blocoDaEtapa(etapa, 'x')).not.toContain('trabalhando com o valor de 2026');
    }
    expect(blocoDaEtapa('convite', 'x')).toContain('Não refaça a abertura da oferta');
  });

  it('horário antes da formação: o convite deixa mostrar; o agendamento exige aprovada só para criar', () => {
    expect(blocoDaEtapa('convite', 'x')).toContain('Não pergunte a formação antes de mostrar os horários');
    expect(blocoDaEtapa('agendamento', 'x')).toContain('Primeiro os horários');
    expect(blocoDaEtapa('agendamento', 'x')).toContain('criar a reunião exige formação aprovada');
    // 07/12/2026: a confirmação da reunião sai em código (confirmacaoAgendamento.ts); o bloco só conta o fato.
    for (const etapa of ['abordagem', 'convite', 'agendamento', 'reuniao_marcada'] as const) {
      expect(blocoDaEtapa(etapa, 'x')).not.toContain('Horário reservado pra você:');
      expect(blocoDaEtapa(etapa, 'x')).not.toContain('copiado linha por linha');
    }
    for (const etapa of ['agendamento', 'reuniao_marcada'] as const) {
      expect(blocoDaEtapa(etapa, 'x')).toContain('o sistema envia ao lead a confirmação com data, monitor e link');
    }
  });

  // 22/12/2026 (Gustavo, teste do lead da Escola): formação aprovada e a IA ainda perguntava "procuro um encaixe pra ainda hoje?".
  it('formação aprovada: o convite já sai com dois horários, na Escola e na venda', () => {
    const conversa = [lead('me interessei pela de sanidade avícola'), ia('só me confirma, sua graduação está concluída?'), lead('sim')];
    const convidado = [...conversa, ia(CONVITE), lead('é online?')];
    for (const leadDaEscola of [true, false]) {
      for (const c of [conversa, convidado]) {
        const { bloco } = voltaPorEtapa(c, { ...dados, leadDaEscola, formacaoConferida: true });
        expect(bloco).toContain('dois horários reais');
        expect(bloco).not.toMatch(/CONVITE DE AGENDA|ofereça um período|ofereça o período/);
      }
    }
    expect(voltaPorEtapa(conversa, { ...dados, formacaoConferida: true }).bloco).toContain('nessa reta final de ano');
  });
  it('formação por conferir, ou lead que recusou agora: o convite continua como era', () => {
    for (const etapa of ['abordagem', 'convite'] as const) {
      expect(blocoDaEtapa(etapa, 'x')).toContain('CONVITE DE AGENDA');
      expect(blocoDaEtapa(etapa, 'x', 'sem_convite', false, true)).toContain('CONVITE DE AGENDA');
      // As frases trocadas têm de existir no bloco: mudou o texto lá, a troca para de valer sem ninguém ver.
      for (const [de] of CONVITE_COM_HORARIOS[etapa]!) expect(blocoDaEtapa(etapa, 'x')).toContain(de);
    }
  });

  it('cancelar reunião passa para o time, como hoje', () => {
    expect(blocoDaEtapa('reuniao_marcada', 'x')).toContain('passe para o time; não diga que cancelou');
    // 03/12: "não vou poder participar" é objeção de tempo ou de canal, não cancelamento.
    expect(blocoDaEtapa('reuniao_marcada', 'x')).toContain('objeção de tempo ou de canal, não cancelamento');
    expect(blocoDaEtapa('agendamento', 'x')).toContain('resposta curta, sem ferramenta');
    // 03/12: emoji de positivo é um "sim", não uma mensagem sem pedido.
    expect(PROMPT_FIXO).toContain('Emoji de positivo (👍) é um "sim" à pergunta anterior');
    expect(blocoDaEtapa('agendamento', 'x')).not.toContain('👍');
  });

  it('checkpoint: só fatos, com quem convidou e o que falta', () => {
    const v = voltaPorEtapa([ia('Podemos conversar 16h30 ou às 19h30?'), lead('oi')], { ...dados, dadosColetados: { formacao: 'Medicina Veterinária' } });
    expect(v.checkpoint).toContain('ainda não feito na conversa (a campanha mandou uma mensagem antes de o lead falar');
    expect(v.checkpoint).toContain('Lead quer horário: ainda não');
    expect(v.checkpoint).toContain('Formação: ainda não conferida');
    expect(v.checkpoint).toContain('"formacao":"Medicina Veterinária"');
    expect(v.checkpoint).toContain('ETAPA: abordagem.');
    expect(checkpoint({ ...v.leitura, reuniao_marcada: null })).toContain('não foi possível ler a agenda agora');
  });
});

// 08/12/2026, teste real do pedido de valor: em mensagem longa com o preço no meio, a IA seguia a linha "Preço se
// fala sempre do mesmo jeito" do prompt, respondia por conta dela e a ficha não ficava marcada. Com o pedido de
// valor decidido em código, a resposta de preço mora só na ferramenta.
describe('pedido de valor decidido em código: o prompt não ensina outra resposta de preço', () => {
  const dados = { reuniaoMarcada: false, cursoComArtigo: 'da pós em clínica' };
  const lead = (t: string) => ({ role: 'user', content: t }) as never;

  it('com a regra, sai a linha que ensinava a responder preço sem ferramenta e o resto do prompt fica igual', () => {
    expect(PROMPT_FIXO).toContain('Preço se fala sempre do mesmo jeito');
    expect(PROMPT_FIXO_VALOR_NA_FERRAMENTA).not.toContain('Preço se fala sempre do mesmo jeito');
    expect(PROMPT_FIXO_VALOR_NA_FERRAMENTA).not.toContain('### Preço');
    expect(PROMPT_FIXO_VALOR_NA_FERRAMENTA).toContain('### Oferta\n- A oferta se chama "valor de 2026" (o preço deste ano, antes do reajuste de janeiro de 2027).\n- A reunião com o monitor apresenta a pós e a condição. Quem gosta da condição e vê que cabe no orçamento já faz a matrícula ali mesmo.\n- Urgência do reajuste');
    expect(PROMPT_FIXO_VALOR_NA_FERRAMENTA).toContain('Nunca escreva preço, parcela, desconto ou matrícula em número.');
    const linhas = (t: string) => t.split('\n').filter((l) => !/^### (Preço|Oferta)$/.test(l) && !l.includes('Preço se fala sempre do mesmo jeito'));
    expect(linhas(PROMPT_FIXO_VALOR_NA_FERRAMENTA)).toEqual(linhas(PROMPT_FIXO));
  });

  it('a volta entrega o prompt sem o desvio só quando a regra vale na rodada', () => {
    expect(voltaPorEtapa([lead('oi')], dados).promptAgente).toBe(PROMPT_FIXO);
    expect(voltaPorEtapa([lead('oi')], { ...dados, valorNaFerramenta: false }).promptAgente).toBe(PROMPT_FIXO);
    expect(voltaPorEtapa([lead('oi')], { ...dados, valorNaFerramenta: true }).promptAgente).toBe(PROMPT_FIXO_VALOR_NA_FERRAMENTA);
  });

  it('a descrição de envia_informacoes abre dizendo que pedido de valor é dela, só com a regra', () => {
    const tools = [{ name: 'envia_informacoes', description: 'descrição original' }, { name: 'consulta_objecoes', description: 'objeções' }];
    const sem = descricoesPorEtapa(tools);
    const com = descricoesPorEtapa(tools, { valorNaFerramenta: true });
    expect(sem[0].description).not.toContain(VALOR_NA_FERRAMENTA);
    expect(com[0].description!.startsWith(`${VALOR_NA_FERRAMENTA}\n\ndescrição original`)).toBe(true);
    expect(com[0].description).toBe(`${VALOR_NA_FERRAMENTA}\n\n${sem[0].description}`);
    expect(com[1].description).toBe(sem[1].description);
    expect(VALOR_NA_FERRAMENTA).toContain("chame esta ferramenta com conteudo 'valor' antes de responder");
  });

  it('a mesma abertura separa objeção de dinheiro de pergunta de valor (orçamento não libera o cronograma)', () => {
    expect(VALOR_NA_FERRAMENTA).toContain(
      'Falar de orçamento, achar caro ou dizer que não tem dinheiro não é pergunta de valor: é consulta_objecoes.',
    );
  });
});

describe('o que é função de ferramenta vai na descrição dela', () => {
  const tools = ['consulta_disponibilidade', 'verificar_compatibilidade_curso', 'envia_informacoes', 'consulta_objecoes', 'pausa_ia', 'confirmar_agendamento']
    .map((name) => ({ name, description: `descrição de ${name}` }));
  const novas = Object.fromEntries(descricoesPorEtapa(tools).map((t) => [t.name, t.description]));

  // Desde 08/12/2026 a ordem (horário antes da formação) está na FONTE da v2: a descrição da agenda já nasce sem
  // exigir APROVADO, e o prompt por etapa não a reescreve mais (só acrescenta a nota da objeção de tempo).
  it('a agenda não exige formação aprovada para mostrar horário, e isso vem da fonte', () => {
    const agenda = FERRAMENTAS_POR_AGENTE.agente_qualificador.map((a) => comDescricaoV2(FERRAMENTAS[a], 'agente_qualificador'))
      .find((t) => t.name === 'consulta_disponibilidade')!.description!;
    expect(agenda).not.toContain('Com compatibilidade APROVADA');
    expect(agenda).toContain('mesmo antes de conferir a formação');
    expect(novas.consulta_disponibilidade!.startsWith('descrição de consulta_disponibilidade\n\n')).toBe(true);
  });

  it('formação, material, objeção e saídas levam o texto que estava no prompt', () => {
    expect(novas.verificar_compatibilidade_curso).toContain('Autodeclaração profissional');
    expect(novas.verificar_compatibilidade_curso).toContain('Horário pode ser mostrado antes');
    expect(novas.verificar_compatibilidade_curso).not.toContain('a elegibilidade vem antes de horário');
    expect(novas.envia_informacoes).toContain('só sai com a formação conferida');
    expect(novas.consulta_objecoes).toContain('ANTES de oferecer horário');
    expect(novas.consulta_objecoes).toContain('é objeção de tempo ou de canal');
    expect(novas.pausa_ia).toContain('passa antes por consulta_objecoes');
    expect(novas.pausa_ia).toContain('Uma objeção não é recusa');
    expect(novas.confirmar_agendamento).toBe('descrição de confirmar_agendamento');
    // Não muda a lista original.
    expect(tools[1].description).toBe('descrição de verificar_compatibilidade_curso');
  });
});

describe('o contexto da rodada e o retorno da agenda não exigem APROVADO para mostrar horário', () => {
  it('a frase da v2 já nasce sem APROVADO (sem troca por cima) e o resto fica', () => {
    const v2 = contextoTemporalV2('A\nPara a conversa individual, primeiro obtenha o aceite específico do lead e consulte a agenda; ao apresentar opções reais, diga que são para a conversa com o monitor.\nB');
    expect(v2).not.toContain('APROVADA');
    expect(v2).toContain('ofereça 2 horários reais');
    expect(v2.startsWith('A\n')).toBe(true);
    expect(FRASE_AGENDA_V2).not.toMatch(/APROVAD/);
    expect(FRASE_AGENDA_V2).toContain('antes de criar a reunião');
  });
});

describe('o pedido ao modelo no prompt por etapa', () => {
  it('fixo, canal, só as notas com assunto e o bloco da etapa por último', async () => {
    const { montarPedidoPrincipal } = await import('./agente');
    const v = voltaPorEtapa([lead('oi')], dados);
    const base = { promptAgente: v.promptAgente, porEtapa: { bloco: v.bloco }, contextoTemporal: 'RELOGIO', contextoFicha: v.checkpoint,
      messages: [lead('oi')], tools: [], conjunto: 'luna-v2' as const, comFicha: true };
    const semAssunto = montarPedidoPrincipal({ ...base, corte: { eventos: false, cursosLivres: false, alunoPpg: false, estudante: false } });
    const textos = (semAssunto.pedido.system as { text: string }[]).map((b) => b.text);
    expect(textos).toHaveLength(3);
    expect(textos[0]).toBe(PROMPT_FIXO);
    expect(textos[1]).toContain('CANAL DE RESPOSTA');
    expect(textos[2]).toBe(v.bloco);
    expect(semAssunto.pedido.system.at(-1).cache_control).toEqual({ type: 'ephemeral' });
    expect(semAssunto.origens.system).toHaveLength(3);
    // Nada dos blocos antigos: voz, ficha, elegibilidade, materiais.
    expect(textos.join('\n')).not.toMatch(/VOZ DO JOÃO|FICHA DO ATENDIMENTO|## ELEGIBILIDADE|ENVIO DE MATERIAIS/);
    // O checkpoint vai no fim da última mensagem.
    expect(JSON.stringify(semAssunto.pedido.messages.at(-1))).toContain('SITUAÇÃO DO ATENDIMENTO');

    const comAssunto = montarPedidoPrincipal({ ...base, corte: { eventos: true, cursosLivres: true, alunoPpg: true, estudante: true } });
    expect(comAssunto.pedido.system).toHaveLength(6);
    expect(comAssunto.origens.system).toHaveLength(6);
    expect(comAssunto.pedido.system.at(-1).text).toBe(v.bloco);
  });
});

// Regra do comercial (04/12/2026): quanto mais longe o horário oferecido, menos o lead marca e menos comparece.
// "Sem tempo pra conversa" e "vou pensar" passam pela resposta aprovada da objeção antes de qualquer horário.
// A descrição da etapa dizia o contrário ("ofereça outro período, sem esta ferramenta") e o modelo que segue o
// texto ao pé da letra oferecia a semana seguinte.
describe('objeção antes de horário distante, com as descrições reais da v2', () => {
  const reais = FERRAMENTAS_POR_AGENTE.agente_qualificador.map((a) => comDescricaoV2(FERRAMENTAS[a], 'agente_qualificador'));
  const tudo = (t: any) => [t.description, ...Object.values(t.parameters?.properties ?? {}).map((p: any) => p.description ?? '')].join('\n');
  const antes = Object.fromEntries(reais.map((t) => [t.name, tudo(t)]));
  const depois = Object.fromEntries(descricoesPorEtapa(reais).map((t) => [t.name, tudo(t)]));

  it('cada trecho trocado existe na descrição da v2 (troca que não acha o texto não passa em silêncio)', () => {
    for (const [nome, pares] of Object.entries(TROCAS)) for (const [de] of pares) expect(antes[nome], nome + ': ' + de).toContain(de);
    expect(V2_SAIDAS).toMatch(LINHA_VOU_PENSAR_V2);
  });

  it('sem tempo pra conversa e "vou pensar" entram no "quando usar" e nada mais manda pular a ferramenta', () => {
    expect(depois.consulta_objecoes).toContain('essa semana tá corrida');
    expect(depois.consulta_objecoes).toContain('"vou pensar"');
    expect(depois.consulta_objecoes).toContain('menos o lead marca e menos comparece');
    expect(depois.consulta_objecoes).not.toContain('sem esta ferramenta');
    expect(depois.consulta_objecoes).not.toContain('"vou pensar" sem motivo');
    expect(depois.consulta_objecoes).not.toContain('com motivo)');
    expect(depois.consulta_objecoes).not.toContain('adiamento com motivo');
    // A ausência momentânea segue fora.
    expect(depois.consulta_objecoes).toContain('ausência momentânea');
  });

  it('a agenda manda passar pela objeção em vez de oferecer dia mais distante', () => {
    expect(depois.consulta_disponibilidade).toContain('passe antes por consulta_objecoes');
  });

  it('a fala do "vou pensar" sai da tabela de saídas: a dona é a ferramenta', () => {
    const saidas = descricoesPorEtapa([{ name: 'pausa_ia', description: '' }])[0].description!;
    expect(saidas).toContain('consulta_objecoes com a fala dele');
    expect(saidas).not.toContain('com esta fala');
    expect(saidas).not.toContain('eu não garanto que essa condição dure');
    expect(depois.agendar_retorno).toContain('a pergunta do prazo vem de consulta_objecoes');
    expect(depois.agendar_retorno).not.toContain('Sem prazo dito, pergunte');
  });

  it('não muda a ferramenta original nem a forma dela', () => {
    const original = reais.find((t) => t.name === 'consulta_objecoes')!;
    expect(tudo(original)).toBe(antes.consulta_objecoes);
    const nova = descricoesPorEtapa(reais).find((t) => t.name === 'consulta_objecoes')!;
    expect(Object.keys(nova.parameters.properties)).toEqual(Object.keys(original.parameters.properties));
    expect(nova.parameters.required).toEqual(original.parameters.required);
  });
});

// 09/12/2026: com o cadastro "Médico Veterinário (a)" a IA perguntava "qual é a sua graduação?" (finais 0672, 1248).
// A SITUAÇÃO não trazia a pergunta que o código já monta, e o bloco do agendamento mandava perguntar aberto.
describe('pergunta de formação pronta na SITUAÇÃO', () => {
  const leitura = { etapa: 'agendamento', convite: true, convite_de: ['conversa'], lead_quer_horario: true, formacao: 'pendente', reuniao_marcada: false } as never;
  const pronta = { graduacao: 'Medicina Veterinária', pergunta: 'só me confirma, sua graduação em Medicina Veterinária está concluída?' };

  it('cadastro com a graduação: a SITUAÇÃO entrega a pergunta afirmativa', () => {
    const s = checkpoint(leitura, null, pronta);
    expect(s).toContain('O cadastro já traz a graduação (Medicina Veterinária)');
    expect(s).toContain('Pergunta pronta: "só me confirma, sua graduação em Medicina Veterinária está concluída?"');
  });

  it('sem a pergunta (cadastro vazio ou chave desligada) a linha fica como era', () => {
    expect(checkpoint(leitura, null, null)).toContain('Formação: ainda não conferida\n');
    expect(checkpoint(leitura, null)).not.toContain('Pergunta pronta');
  });

  it('formação já aprovada não leva pergunta', () => {
    expect(checkpoint({ ...(leitura as object), formacao: 'aprovada' } as never, null, pronta)).not.toContain('Pergunta pronta');
  });

  it('o bloco do agendamento não manda perguntar aberto quando há pergunta pronta', () => {
    const bloco = blocoDaEtapa('agendamento', 'x');
    expect(bloco).toContain('traz a pergunta pronta, faça essa pergunta');
    expect(bloco).toContain('Sem pergunta pronta, pergunte qual é a graduação dele e se já concluiu');
  });
});
