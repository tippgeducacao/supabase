import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  anotarAprovacao, BOTOES_DA_PERGUNTA, cabeOLink, chamadaDaEscola, cronogramaJaFoi, ehBotaoDoLink, estadoDaEscola, falaDoLink, lerLeva, LINK_DA_ESCOLA,
  passoDaEscola, perguntaDaEscola, perguntaDaEscolaNaFala, respostaDoBotao, retornoDaEntrega, textoDoLead, type FluxoDaEscola,
} from './fluxoDaEscola';
import { falaProntaDoRetorno } from './pedidoDeValor';

const estado = { modelo_id: 'wamid.1', modelo_em: '2026-12-23T12:00:00Z' };
const leva = (...falas: string[]) => lerLeva(falas.map((mensagem) => ({ mensagem })));
const o = { reuniaoMarcada: false, semPos: false, recusou: false, portfolioJaFoi: false };
const fluxo = (extra: Partial<FluxoDaEscola> = {}): FluxoDaEscola => ({ ...estado, pergunta: perguntaDaEscola('PÓS | SANIDADE AVÍCOLA'), ...extra });

describe('os textos aprovados em 23/12/2026', () => {
  it('o link, com e sem nome', () => {
    expect(falaDoLink('Ana')).toBe(`Parabéns, Ana! 🎉 Você desbloqueou seu acesso à nossa Escola de Especialização. Aqui está o seu link: ${LINK_DA_ESCOLA}`);
    expect(falaDoLink('')).toMatch(/^Parabéns! 🎉/);
    expect(falaDoLink('GUSTAVO')).toMatch(/^Parabéns, Gustavo! /);
    expect(falaDoLink('ana')).toMatch(/^Parabéns, Ana! /);
  });
  it('a pergunta leva a pós do cadastro, escrita como gente escreve', () => {
    expect(perguntaDaEscola('PÓS | SANIDADE AVÍCOLA')).toBe('Me conta uma coisa: você tem interesse em fazer a pós-graduação em Sanidade Avícola? E já é formado(a)?');
    expect(perguntaDaEscola('PÓS | REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)')).toContain('em Reprodução, Nutrição e Gestão de Bovinos?');
    expect(perguntaDaEscola(null)).toBe('Me conta uma coisa: você tem interesse em fazer uma pós-graduação? E já é formado(a)?');
  });
  it('os botões cabem no limite de 20 caracteres do WhatsApp', () => {
    expect(BOTOES_DA_PERGUNTA).toHaveLength(3);
    for (const b of BOTOES_DA_PERGUNTA) expect(b.title.length).toBeLessThanOrEqual(20);
  });
});

describe('o botão é lido pelo texto', () => {
  it('com a citação que o WhatsApp põe na frente, e como texto comum (a mensagem da noite volta assim)', () => {
    expect(textoDoLead('[Em resposta à mensagem: "Oi, Ana!\nSeu cadastro"] Receber meu link')).toBe('Receber meu link');
    expect(ehBotaoDoLink('receber acesso')).toBe(true);
    expect(respostaDoBotao('Sim, sou formado(a)')).toBe('formado');
    expect(respostaDoBotao('Agora não')).toBe('agora_nao');
    expect(respostaDoBotao('sim')).toBeNull();
  });
});

describe('quando o link sai', () => {
  const agora = Date.parse('2026-12-23T13:00:00Z');
  it('na primeira mensagem, clicada ou escrita; depois, só no clique', () => {
    expect(cabeOLink(estado, { msgId: 'a', fala: 'Receber meu link', agora })).toBe(true);
    expect(cabeOLink(estado, { msgId: 'a', fala: 'oi, quero sim', agora })).toBe(true);
    const comLink = { ...estado, link_em: '2026-12-23T12:30:00Z', link_msg: 'a' };
    expect(cabeOLink(comLink, { msgId: 'b', fala: 'sou formado', agora })).toBe(false);
    expect(cabeOLink(comLink, { msgId: 'b', fala: 'Receber acesso', agora })).toBe(true);
  });
  it('uma vez por mensagem: a da noite volta de manhã sem link novo; dois toques seguidos valem um', () => {
    expect(cabeOLink({ ...estado, link_em: '2026-12-23T03:00:00Z', link_msg: 'a' }, { msgId: 'a', fala: 'Receber acesso', agora })).toBe(false);
    expect(cabeOLink({ ...estado, link_em: '2026-12-23T12:59:30Z', link_msg: 'a' }, { msgId: 'b', fala: 'Receber acesso', agora })).toBe(false);
  });
  it('quem pediu para parar não recebe', () => {
    expect(cabeOLink(estado, { msgId: 'a', fala: 'não me mande mais mensagem', agora })).toBe(false);
  });
});

describe('o passo da rodada', () => {
  it('depois do link, a pergunta com botões; se ele trouxe uma dúvida, a IA responde e termina com ela', () => {
    expect(passoDaEscola(estado, leva('Receber meu link'), o)).toBe('perguntar');
    expect(passoDaEscola(estado, leva('oi'), o)).toBe('perguntar');
    expect(passoDaEscola(estado, leva('Receber meu link', 'as aulas são online?'), o)).toBe('ia_pergunta');
  });
  it('cada botão tem o seu caminho', () => {
    const aberta = { ...estado, aberta_em: '2026-12-23T12:31:00Z' };
    expect(passoDaEscola(aberta, leva('Sim, sou formado(a)'), o)).toBe('formado');
    expect(passoDaEscola(aberta, leva('Sim, ainda estudo'), o)).toBe('estudante');
    expect(passoDaEscola(aberta, leva('Agora não'), o)).toBe('agora_nao');
  });
  it('escreveu em vez de tocar, ou tocou e escreveu: a IA lê', () => {
    const aberta = { ...estado, aberta_em: '2026-12-23T12:31:00Z' };
    expect(passoDaEscola(aberta, leva('tenho sim, sou veterinária'), o)).toBe('conversa');
    expect(passoDaEscola(aberta, leva('Sim, ainda estudo', 'zootecnia, me formo em julho'), o)).toBe('conversa');
    expect(passoDaEscola(aberta, leva('Agora não', 'qual o valor?'), o)).toBe('conversa');
  });
  it('sem pós no cadastro: o portfólio, uma vez', () => {
    const aberta = { ...estado, aberta_em: '2026-12-23T12:31:00Z' };
    expect(passoDaEscola(aberta, leva('Sim, sou formado(a)'), { ...o, semPos: true })).toBe('portfolio');
    expect(passoDaEscola(aberta, leva('gostei da de felinos'), { ...o, semPos: true, portfolioJaFoi: true })).toBe('conversa');
  });
  it('com reunião marcada o link basta, e a conversa segue sem a pergunta', () => {
    expect(passoDaEscola(estado, leva('Receber acesso'), { ...o, reuniaoMarcada: true })).toBe('so_o_link');
    expect(passoDaEscola(estado, leva('que horas é?'), { ...o, reuniaoMarcada: true })).toBe('conversa');
  });
  it('quem recusou por escrito não recebe a pergunta por cima', () => {
    expect(passoDaEscola(estado, leva('não tenho interesse'), { ...o, recusou: true })).toBe('conversa');
  });
});

describe('formado: confere a formação e entrega o cronograma com os horários', () => {
  const pos = { curso: 'PÓS | SANIDADE AVÍCOLA', reuniaoMarcada: false };
  it('confere uma vez; aprovada, envia uma vez, para a pós aprovada', () => {
    const f = fluxo({ conferir: true });
    expect(chamadaDaEscola(f, pos)).toEqual({ name: 'verificar_compatibilidade_curso', input: { curso_interesse: pos.curso } });
    expect(chamadaDaEscola(f, pos)).toBeNull();
    anotarAprovacao(f, 'verificar_compatibilidade_curso', { curso_interesse: pos.curso }, { output: 'APROVADO', curso_solicitado: 'PÓS | SANIDADE AVÍCOLA' });
    expect(chamadaDaEscola(f, pos)).toEqual({ name: 'envia_informacoes', input: { conteudo: 'cronograma', curso_escolhido: 'PÓS | SANIDADE AVÍCOLA' } });
    expect(chamadaDaEscola(f, pos)).toBeNull();
  });
  it('reprovada, por confirmar ou outra ferramenta: não envia', () => {
    for (const [nome, output] of [['verificar_compatibilidade_curso', 'REPROVADO_PRAZO'], ['verificar_compatibilidade_curso', 'CONFIRMAR_CONCLUSAO'], ['atualizar_dados_lead', 'APROVADO']]) {
      const f = fluxo();
      anotarAprovacao(f, nome, {}, { output });
      expect(chamadaDaEscola(f, pos)).toBeNull();
    }
  });
  it('não repete o cronograma deste cadastro nem fala por cima de reunião marcada; o de um atendimento antigo não conta', () => {
    const aprovado = () => fluxo({ aprovadaPara: 'PÓS | SANIDADE AVÍCOLA' });
    expect(chamadaDaEscola(aprovado(), { ...pos, enviadoEm: '2026-12-23T12:40:00Z' })).toBeNull();
    expect(chamadaDaEscola(aprovado(), { ...pos, reuniaoMarcada: true })).toBeNull();
    expect(chamadaDaEscola(aprovado(), { ...pos, enviadoEm: '2026-11-02T12:40:00Z' })).not.toBeNull();
    expect(cronogramaJaFoi(estado, null)).toBe(false);
  });
  const horarios = [
    { data: '2026-12-24', horario: '10:00', display: '10h', vendedor_id: 'v1' }, { data: '2026-12-24', horario: '14:00', display: '14h', vendedor_id: 'v2' },
  ] as any[];
  it('a fala pronta traz o envio, o convite e os dois horários, e os horários ficam registrados', () => {
    const r = retornoDaEntrega({ id: 'x', cronograma_enviado: true }, horarios, '2026-12-23', false);
    const fala = falaProntaDoRetorno(r);
    expect(fala).toMatch(/cronograma/i);
    expect(fala).toMatch(/10h/);
    expect(fala).toMatch(/14h/);
    expect((r.slots_raw as unknown[]).length).toBe(2);
  });
  it('agenda fora do ar: sai o convite, sem horário inventado', () => {
    const fala = falaProntaDoRetorno(retornoDaEntrega({ id: 'x', cronograma_enviado: true }, [], '2026-12-23', false));
    expect(fala).toMatch(/\?\s*$/);
    expect(fala).not.toMatch(/\d{1,2}h/);
  });
  it('se ele perguntou outra coisa junto, quem escreve é a IA, com a mesma fala', () => {
    const r = retornoDaEntrega({ id: 'x', cronograma_enviado: true }, horarios, '2026-12-23', true);
    expect(falaProntaDoRetorno(r)).toBe('');
    expect(String(r.instrucao)).toMatch(/10h/);
  });
});

describe('o estado', () => {
  it('só vale com o modelo a que pertence', () => {
    expect(estadoDaEscola({ escola: estado })).toEqual(estado);
    expect(estadoDaEscola({ escola: {} })).toBeNull();
    expect(estadoDaEscola(null)).toBeNull();
  });
  it('a pergunta é reconhecida na fala, para o follow-up', () => {
    expect(perguntaDaEscolaNaFala(perguntaDaEscola('PÓS | SANIDADE AVÍCOLA'))).toBe('você tem interesse em fazer a pós-graduação em Sanidade Avícola? E já é formado(a)?');
    expect(perguntaDaEscolaNaFala('e já é formado(a)?')).toBe('');
  });
});

describe('os encaixes no motor', () => {
  const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  it('o link sai antes da conferência de aluno, de IA pausada e do silêncio da noite', () => {
    const gate = fonte.slice(fonte.indexOf('async function gatesDeEntrada'));
    const link = gate.indexOf('await linkDaEscolaNaEntrada(');
    expect(link).toBeGreaterThan(0);
    for (const depois of ['pausa_ia', 'aluno']) expect(gate.indexOf(depois, link)).toBeGreaterThan(link);
    expect(gate.lastIndexOf('return ', link)).toBeLessThan(gate.lastIndexOf('buscarLead(supabase, payload.remotejid)', link));
  });
  it('o áudio e o portfólio de antes não saem para quem está no fluxo do link com pós', () => {
    expect(fonte).toContain('(!ctx.fluxoDaEscola || passoDaEscola.portfolio === true) && cabeAberturaDaEscola(');
  });
});
