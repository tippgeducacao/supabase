import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('Deno', { env: { get: () => '' } });

import type { Msg } from './historico';
import { agenteDaEtapa, blocoDaEtapa, checkpoint, descricoesPorEtapa, PROMPT_FIXO, voltaPorEtapa } from './promptPorEtapa';
import { contextoSemExigirAprovacao, contextoTemporalV2, FRASE_AGENDA_ETAPA } from './regrasV2';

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

  it('a abertura do lote só existe na abordagem, com a pós do lead', () => {
    expect(blocoDaEtapa('abordagem', 'da pós em clínica')).toContain('primeiro lote promocional da pós em clínica,');
    expect(blocoDaEtapa('abordagem', '')).toContain('primeiro lote promocional da pós,');
    for (const etapa of ['convite', 'agendamento', 'reuniao_marcada'] as const) {
      expect(blocoDaEtapa(etapa, 'x')).not.toContain('a gente tá fechando o primeiro lote');
    }
    expect(blocoDaEtapa('convite', 'x')).toContain('Não refaça a abertura do lote');
  });

  it('horário antes da formação: o convite deixa mostrar; o agendamento exige aprovada só para criar', () => {
    expect(blocoDaEtapa('convite', 'x')).toContain('Não pergunte a formação antes de mostrar os horários');
    expect(blocoDaEtapa('agendamento', 'x')).toContain('Primeiro os horários');
    expect(blocoDaEtapa('agendamento', 'x')).toContain('criar a reunião exige formação aprovada');
    expect(blocoDaEtapa('agendamento', 'x')).toContain('copiado linha por linha');
    // A etapa é relida a cada volta: depois de criar a reunião a IA lê o bloco seguinte, que também traz o molde.
    for (const etapa of ['agendamento', 'reuniao_marcada'] as const) {
      expect(blocoDaEtapa(etapa, 'x')).toContain('Horário reservado pra você:');
      expect(blocoDaEtapa(etapa, 'x')).toContain('2h de antecedência');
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

describe('o que é função de ferramenta vai na descrição dela', () => {
  const tools = ['consulta_disponibilidade', 'verificar_compatibilidade_curso', 'envia_informacoes', 'consulta_objecoes', 'pausa_ia', 'confirmar_agendamento']
    .map((name) => ({ name, description: name === 'consulta_disponibilidade'
      ? 'Horários da conversa. Com compatibilidade APROVADA, para oferecer opções ou conferir a escolha do lead; ausência não chama.' : `descrição de ${name}` }));
  const novas = Object.fromEntries(descricoesPorEtapa(tools).map((t) => [t.name, t.description]));

  it('a agenda deixa de exigir formação aprovada para mostrar horário', () => {
    expect(novas.consulta_disponibilidade).not.toContain('Com compatibilidade APROVADA');
    expect(novas.consulta_disponibilidade).toContain('mesmo antes de conferir a formação');
  });

  it('formação, material, objeção e saídas levam o texto que estava no prompt', () => {
    expect(novas.verificar_compatibilidade_curso).toContain('Autodeclaração profissional');
    expect(novas.verificar_compatibilidade_curso).toContain('Horário pode ser mostrado antes');
    expect(novas.verificar_compatibilidade_curso).not.toContain('a elegibilidade vem antes de horário');
    expect(novas.envia_informacoes).toContain('só sai com a formação conferida');
    expect(novas.consulta_objecoes).toContain('Falta de tempo AGORA');
    expect(novas.consulta_objecoes).toContain('é objeção de tempo ou de canal');
    expect(novas.pausa_ia).toContain('passa antes por consulta_objecoes');
    expect(novas.pausa_ia).toContain('Uma objeção não é recusa');
    expect(novas.confirmar_agendamento).toBe('descrição de confirmar_agendamento');
    // Não muda a lista original.
    expect(tools[1].description).toBe('descrição de verificar_compatibilidade_curso');
  });
});

describe('o contexto da rodada e o retorno da agenda não exigem APROVADO para mostrar horário', () => {
  it('troca a frase da v2 e deixa o resto', () => {
    const v2 = contextoTemporalV2('A\nPara a conversa individual, primeiro obtenha o aceite específico do lead e consulte a agenda; ao apresentar opções reais, diga que são para a conversa com o monitor.\nB');
    const livre = contextoSemExigirAprovacao(v2);
    expect(livre).not.toContain('APROVADA');
    expect(livre).toContain('ofereça 2 horários reais');
    expect(livre.startsWith('A\n')).toBe(true);
    expect(FRASE_AGENDA_ETAPA).not.toMatch(/APROVAD/);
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
