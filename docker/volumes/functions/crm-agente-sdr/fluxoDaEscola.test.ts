import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
// saida.ts lê o ambiente do Deno ao ser importado.
vi.hoisted(() => { (globalThis as { Deno?: unknown }).Deno ??= { env: { get: () => undefined } }; });
import {
  abertaNestaInscricao, anotarAprovacao, cabeOLink, citaAFormacao, comABoasVindas, cronogramaJaFoi, ehBotaoDoLink, ehFalaAgoraNao, entregaDepoisDaAprovacao, estadoDaEscola, FALA_AGORA_NAO,
  FALA_AGORA_NAO_COM_LINK, falaDoLink, FRASE_DO_LINK, lerLeva, LINK_DA_ESCOLA, notaDaConversa, notaDaPrimeiraResposta, passoDaEscola, PERGUNTA_DA_ESCOLA, perguntaDaEscolaNaFala,
  retornoDaEntrega, temOLink, textoDoLead, type FluxoDaEscola,
} from './fluxoDaEscola';
import { TRANSCRICAO_DO_AUDIO_DA_ESCOLA } from './audioDaEscola';
import { FALA_DEPOIS_DO_PORTFOLIO_ESCOLA } from './cadastroNaEscola';
import { consultarCursosLivresVenda } from './cursosLivresVenda';
import { falaProntaDoRetorno } from './pedidoDeValor';
import { fracionarResposta, humanizarTexto } from './saida';

const estado = { modelo_id: 'wamid.1', modelo_em: '2026-12-23T12:00:00Z' };
const leva = (...falas: string[]) => lerLeva(falas.map((mensagem) => ({ mensagem })));
const o = { reuniaoMarcada: false, semPos: false, recusou: false, adiou: false, portfolioJaFoi: false, aberturaAntiga: false, falouDaFormacao: false };
const fluxo = (extra: Partial<FluxoDaEscola> = {}): FluxoDaEscola => ({ ...estado, ...extra });

describe('os textos aprovados em 23/12/2026', () => {
  it('o link, com e sem nome', () => {
    expect(falaDoLink('Ana')).toBe(`Ana, seu acesso à Escola de Especialização já está liberado, é só entrar por aqui: ${LINK_DA_ESCOLA}`);
    expect(falaDoLink('')).toMatch(/^Seu acesso/);
    expect(falaDoLink('GUSTAVO')).toMatch(/^Gustavo, seu/);
    expect(falaDoLink('ana')).toMatch(/^Ana, seu/);
  });
  // "O áudio já pergunta se a pessoa tem interesse, vamos perguntar duas vezes?" (Gustavo, 23/12/2026)
  it('o áudio pergunta o interesse; por escrito vai só a formação', () => {
    expect(TRANSCRICAO_DO_AUDIO_DA_ESCOLA).toContain('é do teu interesse conhecer?');
    expect(PERGUNTA_DA_ESCOLA).toBe('Me conta uma coisa: você já é formado(a)?');
  });
  // 24/12/2026: o link abre a tela de entrar. `/escola/passaporte` levava quem não estava logado para o cadastro.
  it('o link é o da tela de entrar, e a despedida de quem ainda não o recebeu leva ele junto', () => {
    expect(LINK_DA_ESCOLA).toBe('https://academy.ppgvet.com.br/escola#entrar');
    expect(FALA_AGORA_NAO_COM_LINK).toBe('Sem problema! Seu acesso à Escola de Especialização já está liberado, é só entrar por aqui quando puder: https://academy.ppgvet.com.br/escola#entrar'
      + '\n\nAproveite os cursos gratuitos e, se quiser saber da pós mais pra frente, é só me chamar aqui. 😉');
  });
  it('o endereço chega inteiro no WhatsApp, na mesma mensagem do texto dele', async () => {
    for (const fala of [falaDoLink('Ana'), FALA_AGORA_NAO_COM_LINK, `que bom que gostou! ${FRASE_DO_LINK}`]) {
      const mensagens = await fracionarResposta(humanizarTexto(fala));
      expect(mensagens.filter((m) => m.includes(LINK_DA_ESCOLA)), fala).toHaveLength(1);
      expect(mensagens.find((m) => m.includes(LINK_DA_ESCOLA)), fala).toMatch(/é só entrar por aqui/);
    }
  });
  it('a despedida do "agora não" é reconhecida; o convite para os cursos gratuitos no meio da conversa, não', () => {
    expect(ehFalaAgoraNao(FALA_AGORA_NAO)).toBe(true);
    expect(ehFalaAgoraNao(FALA_AGORA_NAO_COM_LINK)).toBe(true);
    expect(ehFalaAgoraNao('Aproveite os cursos gratuitos! Qual curso vc faz e quando se forma?')).toBe(false);
    expect(ehFalaAgoraNao('')).toBe(false);
  });
});

describe('o botão é lido pelo texto', () => {
  it('com a citação que o WhatsApp põe na frente, e como texto comum (a mensagem da noite volta assim)', () => {
    expect(textoDoLead('[Em resposta à mensagem: "Oi, Ana!\nSeu cadastro"] Receber meu link')).toBe('Receber meu link');
    expect(ehBotaoDoLink('receber acesso')).toBe(true);
  });
});

describe('a mensagem traz pergunta?', () => {
  it('interesse não é pergunta; dúvida é', () => {
    expect(leva('pensando bem, queria saber da pós sim, sou veterinário formado').temPergunta).toBe(false);
    for (const fala of ['queria saber se é online', 'sou formado, qual o valor', 'as aulas são gravadas?']) expect(leva(fala).temPergunta, fala).toBe(true);
  });
});

describe('ele tocou no assunto da formação?', () => {
  it('sim, formado ou não, do jeito que as pessoas escrevem', () => {
    for (const fala of ['sou sim, formado em 2019', 'Sou recém formada e gostaria de iniciar a pós.', 'Formei esse mês', 'sou graduada em Enfermagem', 'Graduação concluída',
      'Não tenho graduação', 'Nao sou formada', 'Estou só esperando o diploma', 'só colo grau em março', 'eu só tenho o ensino médio', 'Não tenho pós, mas sou graduada em Medicina veterinária']) {
      expect(citaAFormacao(fala), fala).toBe(true);
    }
  });
  it('não: pós-graduação é o que a gente vende, e "informado" é outra palavra', () => {
    for (const fala of ['oi', 'quero o link', 'Gostaria de informações sobre pós graduação', 'Quero saber da pós-graduação em felinos', 'Pós- graduação em docência', 'POS GRADUACAO',
      'já fui informado', 'não abriu a plataforma', 'de qualquer forma, obrigada']) {
      expect(citaAFormacao(fala), fala).toBe(false);
    }
  });
});

describe('quando o link sai na porta de entrada', () => {
  const agora = Date.parse('2026-12-23T13:00:00Z');
  it('no toque do botão, e sempre nele; quem escreve é lido primeiro', () => {
    expect(cabeOLink(estado, { msgId: 'a', fala: 'Receber meu link', agora })).toBe(true);
    for (const fala of ['oi, quero sim', 'agora não', 'só depois do recesso', 'quero o link']) expect(cabeOLink(estado, { msgId: 'a', fala, agora }), fala).toBe(false);
    expect(cabeOLink({ ...estado, link_em: '2026-12-23T12:30:00Z', link_msg: 'a' }, { msgId: 'b', fala: 'Receber acesso', agora })).toBe(true);
  });
  it('uma vez por mensagem: a da noite volta de manhã sem link novo; dois toques seguidos valem um', () => {
    expect(cabeOLink({ ...estado, link_em: '2026-12-23T03:00:00Z', link_msg: 'a' }, { msgId: 'a', fala: 'Receber acesso', agora })).toBe(false);
    expect(cabeOLink({ ...estado, link_em: '2026-12-23T12:59:30Z', link_msg: 'a' }, { msgId: 'b', fala: 'Receber acesso', agora })).toBe(false);
  });
});

// Caso 0346 (24/12/2026): o andamento era preso ao id da boas-vindas, e cadastro novo o recomeçava.
describe('cadastro novo não recomeça a conversa', () => {
  const antes = { ...estado, link_em: '2026-12-23T12:01:00Z', aberta_em: '2026-12-23T12:02:00Z' };
  const depois = comABoasVindas(antes, { id: 'wamid.2', em: '2026-12-24T09:00:00Z' });
  it('só a data de referência anda; o link e a pergunta que já saíram continuam registrados', () => {
    expect(depois).toEqual({ ...antes, modelo_id: 'wamid.2', modelo_em: '2026-12-24T09:00:00Z' });
    expect([temOLink(antes), abertaNestaInscricao(antes)]).toEqual([true, true]);
    expect([temOLink(depois), abertaNestaInscricao(depois)]).toEqual([false, false]);
  });
  it('a pergunta da formação não volta, nem tocando no botão novo', () => {
    for (const falas of [['Receber meu link'], ['sim, sou formada'], ['oi'], ['sim, sou formada', 'Receber meu link']]) {
      expect(passoDaEscola(depois, leva(...falas), o), falas.join(' / ')).toBe('conversa');
    }
  });
  it('quem passou pela abertura do fluxo de 21/12 também segue a conversa', () => {
    expect(passoDaEscola(estado, leva('oi'), { ...o, aberturaAntiga: true })).toBe('conversa');
  });
});

describe('o passo da rodada', () => {
  it('depois do link, a pergunta; se ele trouxe uma dúvida, a IA responde e termina com ela', () => {
    expect(passoDaEscola(estado, leva('Receber meu link'), o)).toBe('perguntar');
    expect(passoDaEscola(estado, leva('oi'), o)).toBe('perguntar');
    expect(passoDaEscola(estado, leva('Receber meu link', 'as aulas são online?'), o)).toBe('ia_pergunta');
  });
  it('escreveu antes de tocar: o que ele disse vem primeiro', () => {
    expect(passoDaEscola(estado, leva('Só depois do recesso'), { ...o, adiou: true })).toBe('conversa');
    expect(passoDaEscola(estado, leva('sou formada'), { ...o, falouDaFormacao: true })).toBe('conversa');
    // Tocou no botão: quer o link. A leitura do que ele tinha dito antes não tira o áudio nem a pergunta.
    expect(passoDaEscola(estado, leva('Receber meu link'), { ...o, adiou: true })).toBe('perguntar');
  });
  it('a resposta dele é escrita, e quem lê é a IA', () => {
    const aberta = { ...estado, aberta_em: '2026-12-23T12:31:00Z' };
    for (const fala of ['tenho sim, sou veterinária', 'sim, mas ainda estudo', 'agora não', 'sim']) expect(passoDaEscola(aberta, leva(fala), o)).toBe('conversa');
  });
  it('sem pós no cadastro: o portfólio logo depois do link, uma vez', () => {
    const aberta = { ...estado, aberta_em: '2026-12-23T12:31:00Z' };
    for (const fala of ['Receber meu link', 'oi', 'as aulas são online?']) expect(passoDaEscola(estado, leva(fala), { ...o, semPos: true }), fala).toBe('portfolio');
    expect(passoDaEscola(aberta, leva('Receber meu link'), { ...o, semPos: true, portfolioJaFoi: true })).toBe('so_o_link');
    // Adiou ou ainda estuda (a leitura da mensagem): a IA responde antes de qualquer portfólio.
    expect(passoDaEscola(aberta, leva('agora não'), { ...o, semPos: true, adiou: true })).toBe('conversa');
    expect(passoDaEscola(aberta, leva('gostei da de felinos'), { ...o, semPos: true, portfolioJaFoi: true })).toBe('conversa');
  });
  it('a nota da IA: responde o que ele trouxe e fecha com a fala do caminho dele', () => {
    expect(notaDaPrimeiraResposta('ia_pergunta')).toContain(`"${PERGUNTA_DA_ESCOLA}"`);
    expect(notaDaPrimeiraResposta('portfolio')).toContain(`"${FALA_DEPOIS_DO_PORTFOLIO_ESCOLA}"`);
  });
  it('a nota do link: falta, a IA o deixa na resposta; acabou de sair, ela não repete; no resto da conversa, nada', () => {
    expect(notaDaConversa(true, false)).toContain(`"${FRASE_DO_LINK}"`);
    expect(notaDaConversa(true, false)).toContain(`agora não, ou só mais pra frente, a resposta inteira é: "${FALA_AGORA_NAO_COM_LINK}"`);
    expect(notaDaConversa(false, true)).toContain('não o repita');
    expect(notaDaConversa(false, true)).not.toContain(LINK_DA_ESCOLA);
    expect(notaDaConversa(false, false)).toBe('');
  });
  it('com reunião marcada o link basta, e a conversa segue sem a pergunta', () => {
    expect(passoDaEscola(estado, leva('Receber acesso'), { ...o, reuniaoMarcada: true })).toBe('so_o_link');
    expect(passoDaEscola(estado, leva('que horas é?'), { ...o, reuniaoMarcada: true })).toBe('conversa');
  });
  it('quem recusou por escrito não recebe a pergunta por cima', () => {
    expect(passoDaEscola(estado, leva('não tenho interesse'), { ...o, recusou: true })).toBe('conversa');
  });
});

describe('formação aprovada: o cronograma com os horários', () => {
  const pos = { reuniaoMarcada: false };
  it('envia uma vez, para a pós aprovada', () => {
    const f = fluxo();
    expect(entregaDepoisDaAprovacao(f, pos)).toBeNull();
    anotarAprovacao(f, 'verificar_compatibilidade_curso', { curso_interesse: 'PÓS | SANIDADE AVÍCOLA' }, { output: 'APROVADO', curso_solicitado: 'Sanidade Avícola' });
    expect(entregaDepoisDaAprovacao(f, pos)).toEqual({ name: 'envia_informacoes', input: { conteudo: 'cronograma', curso_escolhido: 'PÓS | SANIDADE AVÍCOLA' } });
    expect(entregaDepoisDaAprovacao(f, pos)).toBeNull();
  });
  it('vai o nome da pós conferida: o nome curto da matriz pode ser também o de um curso livre (Cannabis, 23/12/2026)', () => {
    const f = fluxo();
    anotarAprovacao(f, 'verificar_compatibilidade_curso', { curso_interesse: 'PÓS | CANNABIS MEDICINAL VETERINÁRIA' }, { output: 'APROVADO', curso_solicitado: 'Cannabis Medicinal' });
    expect(consultarCursosLivresVenda('Cannabis Medicinal')).toMatchObject({ status: 'produto_ambiguo' });
    expect(consultarCursosLivresVenda(entregaDepoisDaAprovacao(f, pos)?.input.curso_escolhido)).toBeNull();
  });
  it('pediu o valor na mesma mensagem: vale a resposta do primeiro pedido, sem o cronograma; na seguinte, ele sai', () => {
    const rodada = { ...pos, quebraEm: '2026-12-23T18:14:36.000Z' };
    expect(entregaDepoisDaAprovacao(fluxo({ aprovadaPara: 'PÓS | X' }), { ...rodada, inicioRodada: '2026-12-23T18:14:35.000Z' })).toBeNull();
    expect(entregaDepoisDaAprovacao(fluxo({ aprovadaPara: 'PÓS | X' }), { ...rodada, inicioRodada: '2026-12-23T18:20:00.000Z' })).not.toBeNull();
  });
  it('reprovada, por confirmar ou outra ferramenta: não envia', () => {
    for (const [nome, output] of [['verificar_compatibilidade_curso', 'REPROVADO_PRAZO'], ['verificar_compatibilidade_curso', 'CONFIRMAR_CONCLUSAO'], ['atualizar_dados_lead', 'APROVADO']]) {
      const f = fluxo();
      anotarAprovacao(f, nome, {}, { output });
      expect(entregaDepoisDaAprovacao(f, pos)).toBeNull();
    }
  });
  it('não repete o cronograma deste cadastro nem fala por cima de reunião marcada; o de um atendimento antigo não conta', () => {
    const aprovado = () => fluxo({ aprovadaPara: 'PÓS | SANIDADE AVÍCOLA' });
    expect(entregaDepoisDaAprovacao(aprovado(), { ...pos, enviadoEm: '2026-12-23T12:40:00Z' })).toBeNull();
    expect(entregaDepoisDaAprovacao(aprovado(), { ...pos, reuniaoMarcada: true })).toBeNull();
    expect(entregaDepoisDaAprovacao(aprovado(), { ...pos, enviadoEm: '2026-11-02T12:40:00Z' })).not.toBeNull();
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
  it('sem a boas-vindas a que pertence, não há andamento', () => {
    expect(estadoDaEscola({ escola: estado })).toEqual(estado);
    expect(estadoDaEscola({ escola: {} })).toBeNull();
    expect(estadoDaEscola(null)).toBeNull();
  });
  it('a pergunta é reconhecida na fala, para o follow-up', () => {
    expect(perguntaDaEscolaNaFala(PERGUNTA_DA_ESCOLA)).toBe('você já é formado(a)?');
    expect(perguntaDaEscolaNaFala('vc já concluiu a graduação em medicina veterinária?')).toBe('');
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
  // A leitura da mensagem é o que separa "agora não" de "oi": sem ela, quem não tem pós no cadastro receberia o áudio e o portfólio.
  it('a leitura roda também para o lead da Escola sem pós', () => {
    expect(fonte).toContain('(pre.ctx.semPosDefinida && !pre.ctx.fluxoDaEscola?.continuo)');
  });
  it('o áudio e o portfólio de antes não saem para quem está no fluxo do link com pós', () => {
    expect(fonte).toContain('(!ctx.fluxoDaEscola || passoDaEscola.portfolio === true) && cabeAberturaDaEscola(');
  });
});
