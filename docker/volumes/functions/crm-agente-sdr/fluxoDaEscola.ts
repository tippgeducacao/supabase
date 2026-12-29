// Fluxo do link da Escola de Especialização (23/12/2026, desenho aprovado pelo Gustavo; conversa contínua em 24/12).
//
// O que havia: um modelo de boas-vindas por curso e, na primeira resposta do lead, um áudio e o portfólio com todas as
// pós (cadastroNaEscola.ts), embora ele tivesse acabado de dizer no formulário qual curso queria.
//
// O que passa a ser, para quem recebeu o modelo `escola_link_de_acesso_utility_v1`:
//   1. ele toca no botão e o SISTEMA manda o link de acesso, na hora. Sai na porta de entrada (escolaNaEntrada.ts),
//      antes das conferências de IA pausada, aluno e silêncio da noite: quem pediu o link recebe;
//   2. em seguida o áudio da Escola, que pergunta se ele tem interesse em conhecer as pós (audioDaEscola.ts), e uma
//      pergunta só, em texto: já é formado? O interesse não vai por escrito: o áudio já o perguntou (Gustavo, 23/12).
//      Quem escreve em vez de tocar é lido antes: cumprimento, pedido ou dúvida recebem o mesmo (link, áudio e pergunta);
//      quem disse outra coisa ("agora não", "ainda estudo", "sou formada") recebe a resposta da IA com o link dentro;
//   3. ele responde escrevendo e quem lê é a IA (BLOCO_QUALIFICACAO_DO_LINK, promptPorEtapa.ts). Formado: ela confere a
//      formação e, aprovada, o código manda o cronograma com dois horários. Ainda estuda: curso e data de formatura, e
//      segue igual se couber no prazo. Agora não: a porta fica aberta e o follow-up para.
//   Sem pós no cadastro (ou curso da Escola que não é pós): link, áudio, portfólio e a pergunta de qual pós chama a
//   atenção. A formação é conferida quando ele escolhe a pós.
//
// Quem liga o fluxo é o MODELO enviado, não uma chave: o lead que recebeu o modelo antigo segue no fluxo antigo.
// Voltar atrás é voltar o modelo na ação do webhook.
//
// Uma conversa só (24/12/2026, caso 0346). O andamento fica em `jornada.escola` e cadastro novo não o recomeça: até ali
// ele era preso ao id do modelo enviado, e quem se cadastrava de novo no meio da conversa recebia o link e a pergunta da
// formação outra vez, por cima do que já tinha respondido. Agora o modelo novo só muda a data de referência: o link sai de
// novo se ele tocar no botão novo, e o que já foi perguntado não volta. Quem escreve em outro número nosso continua a
// conversa de lá. Vale pela chave escola_fluxo_continuo; sem ela, o de antes (escolaAntes.ts).
// Este arquivo só decide e escreve os textos. Quem fala com o banco e com o WhatsApp são escolaNaEntrada.ts e
// escolaNaRodada.ts.
import { FALA_CRONOGRAMA_ENVIADO, falaConviteDepoisDoCronograma } from '../_shared/resultadoEnvioMaterial.ts';
import { MODELO_DO_LINK } from '../_shared/boasVindasDaEscola.ts';
import { FALA_DEPOIS_DO_PORTFOLIO_ESCOLA } from './cadastroNaEscola.ts';
import type { HorarioDaAgenda } from './horarioNoEnvio.ts';
import { fechoDaQuebra, slotsDe } from './pedidoDeValor.ts';

export { MODELO_DO_LINK };
/** A tela de entrar. `/escola/passaporte` levava quem não estava logado para a página de cadastro (24/12/2026). */
export const LINK_DA_ESCOLA = 'https://academy.ppgvet.com.br/escola#entrar';
/** Os dois botões do modelo aprovado. */
export const BOTOES_DO_LINK = ['Receber meu link', 'Receber acesso'] as const;

export type EstadoDaEscola = {
  /** A última boas-vindas (mensagem do WhatsApp) e quando ela saiu. Cadastro novo muda só estes dois. */
  modelo_id: string; modelo_em: string;
  link_em?: string; link_msg?: string;
  /** Quando saiu a primeira resposta depois do link (a pergunta, ou a fala da IA que a trouxe). */
  aberta_em?: string;
};

/** O fluxo nesta rodada: o estado gravado e o que a rodada foi descobrindo. */
export type FluxoDaEscola = EstadoDaEscola & {
  /** A pós para a qual a formação foi aprovada NESTA rodada: o cronograma sai em seguida. */
  aprovadaPara?: string;
  entregue?: boolean;
  /** A mensagem dele traz outra pergunta: quem escreve a entrega é a IA, para responder as duas coisas. */
  comPergunta?: boolean;
  /** Conversa contínua (chave escola_fluxo_continuo). Sem ela, o fluxo de antes (escolaAntes.ts). */
  continuo?: boolean;
  /** Ele escreveu e ainda não recebeu o link desta inscrição: vai na fala da IA ou logo depois dela. */
  faltaOLink?: boolean;
};

const depois = (quando: string | undefined, de: string) => Boolean(quando) && Date.parse(quando!) >= Date.parse(de);
/** O link já saiu depois da última boas-vindas? */
export const temOLink = (e: EstadoDaEscola): boolean => depois(e.link_em, e.modelo_em);
/** Ele já teve resposta nossa depois da última boas-vindas? */
export const abertaNestaInscricao = (e: EstadoDaEscola): boolean => depois(e.aberta_em, e.modelo_em);
/** Cadastro novo não recomeça a conversa: só a data de referência anda. */
export const comABoasVindas = (e: EstadoDaEscola | null, boasVindas: { id: string; em: string }): EstadoDaEscola =>
  ({ ...e, modelo_id: boasVindas.id, modelo_em: boasVindas.em });

const comInicial = (p: string) => p.replace(/(^|-)(\p{L})/gu, (_, antes: string, letra: string) => antes + letra.toLocaleUpperCase('pt-BR'));

// ── Os textos (palavras aprovadas) ──────────────────────────────────────────
export function falaDoLink(nome: string, link: string = LINK_DA_ESCOLA): string {
  const bruto = String(nome ?? '').trim();
  // "GUSTAVO" ou "ana" no cadastro: a mesma caixa que o modelo já usa ao chamar pelo nome.
  const n = bruto === bruto.toLocaleUpperCase('pt-BR') || bruto === bruto.toLocaleLowerCase('pt-BR') ? comInicial(bruto.toLocaleLowerCase('pt-BR')) : bruto;
  // Sem "Prontinho", exclamação, emoji nem frase curta em série: é para parecer alguém digitando (Gustavo, 23/12/2026).
  return `${n ? `${n}, seu` : 'Seu'} acesso à Escola de Especialização já está liberado, é só entrar por aqui: ${link}`;
}
/** O link dentro da resposta da IA, para quem escreveu em vez de tocar no botão. */
export const FRASE_DO_LINK = `Seu acesso à Escola de Especialização já está liberado, é só entrar por aqui quando puder: ${LINK_DA_ESCOLA}`;
const ATE_LOGO = 'Aproveite os cursos gratuitos e, se quiser saber da pós mais pra frente, é só me chamar aqui. 😉';
export const FALA_AGORA_NAO = `Sem problema! ${ATE_LOGO}`;
/** A mesma despedida para quem ainda não recebeu o link (aprovada em 24/12/2026). */
export const FALA_AGORA_NAO_COM_LINK = `Sem problema! ${FRASE_DO_LINK}\n\n${ATE_LOGO}`;
/** A despedida do "agora não" saiu nesta fala? O follow-up para junto com ela (index.ts, suspenderEsteirasSeRetencao). */
export const ehFalaAgoraNao = (fala: string): boolean => /aproveite os cursos gratuitos[^?]*[ée] s[óo] me chamar/i.test(String(fala ?? ''));
export const MOTIVO_AGORA_NAO = 'escola_agora_nao';

/**
 * Chave de ensaio (29/12/2026): a primeira pergunta parte do que ele marcou em "Eu sou", com as mesmas perguntas da
 * conversa de venda (promptPorEtapa.ts, perguntaProntaDaFicha). Marcar "Médico Veterinário" não prova a conclusão:
 * estudante também marca. Cadastro que não diz qual é a graduação: as duas perguntas numa só (escolaNaRodada.ts).
 */
export const CHAVE_PERGUNTA_DO_CADASTRO = 'escola_pergunta_do_cadastro';
/** Só a formação: quem pergunta o interesse é o áudio, que sai logo antes. */
export const PERGUNTA_DA_ESCOLA = 'Me conta uma coisa: você já é formado(a)?';
/** A pergunta da Escola dentro de uma fala nossa, sem a abertura. '' = a fala não a traz (followupFormacaoPendente.ts). */
export function perguntaDaEscolaNaFala(fala: string): string {
  return /voc[eê] j[aá] é formado\(a\)\?/i.exec(String(fala ?? ''))?.[0] ?? '';
}

// ── A leitura da mensagem ───────────────────────────────────────────────────
const RE_CITACAO = /^\s*\[Em resposta à mensagem:[\s\S]*?"\]\s*/i;
/** O que o lead escreveu ou o texto do botão, sem a citação que o WhatsApp põe na frente. */
export const textoDoLead = (bruto: unknown): string => String(bruto ?? '').replace(RE_CITACAO, '').trim();
const chave = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s.!]+$/g, '').trim();

// Pelo TEXTO, e não pelo tipo da mensagem: a reconciliação devolve o clique da noite como texto comum.
export const ehBotaoDoLink = (fala: string): boolean => BOTOES_DO_LINK.some((b) => chave(b) === chave(fala));

// Na dúvida, é pergunta: quem escreve é a IA, e nada do que ele perguntou fica sem resposta. "Queria saber da pós" não
// é: é o interesse que o áudio pergunta, e o cronograma responde.
const RE_TRAZ_PERGUNTA = /\?|\b(?:qual|quais|quanto|quantos|como|onde|quem|saber (?:se|quando|o que)|d[uú]vidas?|valor(?:es)?|pre[cç]os?|mensalidade|cronograma|presencial|online|ead)\b/i;

// Tocou no assunto da própria formação, de qualquer jeito: "recém formada", "não tenho graduação", "esperando o diploma".
// Se ele já se formou, quem lê é a IA; aqui basta não perguntar por cima. "Pós-graduação" é o produto, não a formação dele.
const RE_CITA_A_FORMACAO = /(?<!p[oó]s[\s-]{0,3})\bgradua(?:d[oa]s?|[cç][aã]o|[cç][oõ]es)\b|\b(?:formad[oa]s?|formei|forma[cç][aã]o|diploma|grau|ensino m[eé]dio)\b/i;
export const citaAFormacao = (fala: string): boolean => RE_CITA_A_FORMACAO.test(fala.normalize('NFC'));

export type LevaDoLead = {
  soOLink: boolean; temPergunta: boolean; comToque: boolean;
  /** O que ele escreveu, sem os toques no botão. */
  falas: string[];
};
export function lerLeva(itens: ReadonlyArray<{ mensagem?: unknown; conteudo?: unknown }>): LevaDoLead {
  const tudo = itens.map((i) => textoDoLead(i?.mensagem ?? i?.conteudo)).filter(Boolean);
  const falas = tudo.filter((f) => !ehBotaoDoLink(f));
  return { soOLink: tudo.length > 0 && !falas.length, comToque: falas.length < tudo.length, temPergunta: falas.some((f) => RE_TRAZ_PERGUNTA.test(f)), falas };
}

// ── O link, na porta de entrada ─────────────────────────────────────────────
/** Dois botões tocados em seguida, ou o mesmo toque entregue duas vezes: um link basta. */
const FOLGA_ENTRE_LINKS_MS = 60_000;
/**
 * O link sai já, antes de qualquer leitura? Só no toque do botão, e sempre nele (perdeu, tocou de novo, recebe de novo).
 * Quem escreve é lido primeiro: "agora não" recebia o link por cima, como se ninguém tivesse lido (24/12/2026).
 */
export function cabeOLink(estado: EstadoDaEscola, o: { msgId?: string | null; fala: string; agora: number }): boolean {
  if (!ehBotaoDoLink(o.fala)) return false;
  if (o.msgId && estado.link_msg === o.msgId) return false; // a mensagem da noite, devolvida de manhã
  return !(estado.link_em && o.agora - Date.parse(estado.link_em) < FOLGA_ENTRE_LINKS_MS);
}

export function estadoDaEscola(jornada: unknown): EstadoDaEscola | null {
  const e = jornada && typeof jornada === 'object' ? (jornada as { escola?: unknown }).escola : null;
  return e && typeof e === 'object' && typeof (e as EstadoDaEscola).modelo_id === 'string' ? e as EstadoDaEscola : null;
}

// ── O passo da rodada ───────────────────────────────────────────────────────
export type PassoDaEscola =
  | 'so_o_link'      // o link já respondeu o que ele pediu
  | 'perguntar'      // o link, se faltar, o áudio e a pergunta
  | 'ia_pergunta'    // ele trouxe uma pergunta: o áudio, e a IA responde e termina com a nossa
  | 'portfolio'      // sem pós no cadastro: o áudio e o portfólio
  | 'conversa';      // a IA lê o que ele respondeu e conduz
export function passoDaEscola(estado: EstadoDaEscola, leva: LevaDoLead, o: {
  reuniaoMarcada: boolean; semPos: boolean; recusou: boolean; portfolioJaFoi: boolean;
  /** A leitura da mensagem (roteadorDeEtapa.ts) disse que ele adiou, não quer agora ou ainda estuda. */
  adiou: boolean;
  /** A abertura do fluxo de 21/12 (áudio, portfólio e "qual delas chama a sua atenção?") já foi feita na conversa. */
  aberturaAntiga: boolean;
  /** Ele já disse que se formou ou que estuda: perguntar "você já é formado(a)?" seria não ter lido. */
  falouDaFormacao: boolean;
}): PassoDaEscola {
  if (leva.soOLink && (o.reuniaoMarcada || abertaNestaInscricao(estado))) return 'so_o_link';
  if (o.reuniaoMarcada || o.recusou || (o.adiou && !leva.soOLink)) return 'conversa';
  if (o.semPos && !o.portfolioJaFoi) return 'portfolio';
  // A conversa já começou, nesta inscrição ou em outra: ela segue de onde parou.
  if (estado.aberta_em || o.aberturaAntiga || o.semPos || o.falouDaFormacao) return 'conversa';
  return leva.temPergunta ? 'ia_pergunta' : 'perguntar';
}

/** Vai no contexto só da primeira resposta, quando quem a escreve é a IA. */
export const notaDaPrimeiraResposta = (passo: 'ia_pergunta' | 'portfolio', pergunta: string = PERGUNTA_DA_ESCOLA): string =>
  `\n\n[PRIMEIRA RESPOSTA DEPOIS DO LINK DA ESCOLA — gerado pelo sistema]\n${passo === 'portfolio'
    ? 'O link de acesso e o portfólio com todas as pós acabaram de sair, pelo sistema.' : 'O link de acesso dele acabou de sair, pelo sistema.'} `
  + `Responda em uma ou duas frases o que ele trouxe e termine com esta fala, do jeito que está: "${passo === 'portfolio' ? FALA_DEPOIS_DO_PORTFOLIO_ESCOLA : pergunta}"`;

/**
 * O formulário da Escola pergunta "Eu sou": toda opção dele responde "você já é formado(a)?" (29/12/2026: 170 de 170
 * leads ouviram a pergunta depois de responder). Vale pela chave abaixo; sem ela, a pergunta sai para todos.
 */
export const CHAVE_FORMACAO_DO_CADASTRO = 'escola_formacao_do_cadastro';
export const cadastroRespondeFormacao = (cadastro: string | null | undefined): boolean =>
  Boolean(String(cadastro ?? '').trim()) && !/^n[ãa]o informad[oa]$/i.test(String(cadastro).trim());
/** Primeira resposta de quem já informou a formação, quando quem a escreve é a IA. */
export const NOTA_FORMACAO_JA_INFORMADA = '\n\n[PRIMEIRA RESPOSTA DEPOIS DO LINK DA ESCOLA — gerado pelo sistema]\n'
  + 'O link de acesso dele acabou de sair, pelo sistema. A formação ele já informou no formulário (está na ficha): não pergunte se é formado. '
  + 'Responda em uma ou duas frases o que ele trouxe e siga para o próximo passo da ficha.';

/** Quem conduz é a IA: o que ela precisa saber do link nesta rodada. '' = nada a dizer. */
export function notaDaConversa(faltaOLink: boolean, comToque: boolean): string {
  if (faltaOLink) return '\n\n[LINK DA ESCOLA — gerado pelo sistema]\n'
    + `Ele escreveu e ainda não recebeu o link de acesso. Responda o que ele disse e deixe nesta mesma resposta, do jeito que está: "${FRASE_DO_LINK}"\n`
    + `Se ele só quer as aulas gratuitas, agora não, ou só mais pra frente, a resposta inteira é: "${FALA_AGORA_NAO_COM_LINK}"`;
  return comToque ? '\n\n[LINK DA ESCOLA — gerado pelo sistema]\n'
    + 'Ele tocou no botão da boas-vindas e o link de acesso acabou de sair, pelo sistema: não o repita. '
    + 'Siga a conversa de onde ela está, sem refazer pergunta que ele já respondeu.' : '';
}

// ── A entrega do cronograma ─────────────────────────────────────────────────
/**
 * O que a verificação de formação devolveu à IA. A pós é a que foi CONFERIDA (o nome do catálogo): o nome que a verificação
 * devolve é o curto da matriz, e "Cannabis Medicinal" é também um curso livre: o envio parava para perguntar qual dos dois.
 */
export function anotarAprovacao(f: FluxoDaEscola, ferramenta: string, input: unknown, saida: Record<string, unknown> | null | undefined): void {
  if (ferramenta !== 'verificar_compatibilidade_curso' || saida?.output !== 'APROVADO') return;
  f.aprovadaPara = String((input as { curso_interesse?: unknown } | null)?.curso_interesse || saida.curso_solicitado || '').trim() || undefined;
}
/** O cronograma já saiu depois deste cadastro? O de um atendimento antigo não conta. */
export const cronogramaJaFoi = (f: EstadoDaEscola, enviadoEm: string | null | undefined): boolean =>
  Boolean(enviadoEm) && Date.parse(String(enviadoEm)) >= Date.parse(f.modelo_em);

/** Formação aprovada nesta rodada: o envio do cronograma, que o código chama uma vez. null = a vez é da IA. */
export function entregaDepoisDaAprovacao(f: FluxoDaEscola, o: {
  enviadoEm?: string | null; reuniaoMarcada: boolean;
  /** Quando saiu a resposta ao primeiro pedido de valor (pedidoDeValor.ts), e quando esta rodada começou. */
  quebraEm?: string | null; inicioRodada?: string;
}): { name: string; input: Record<string, unknown> } | null {
  if (!f.aprovadaPara || f.entregue || o.reuniaoMarcada || cronogramaJaFoi(f, o.enviadoEm)) return null;
  // Ele pediu o valor nesta mensagem: a resposta é a do primeiro pedido, que já leva os horários e não leva o cronograma.
  if (o.quebraEm && o.inicioRodada && o.quebraEm >= o.inicioRodada) return null;
  f.entregue = true;
  return { name: 'envia_informacoes', input: { conteudo: 'cronograma', curso_escolhido: f.aprovadaPara } };
}

/** O retorno do envio do cronograma neste fluxo: a fala do envio com o convite e os dois horários da agenda. */
export function retornoDaEntrega(retorno: Record<string, unknown>, horarios: readonly HorarioDaAgenda[], hojeIso: string, comPergunta: boolean): Record<string, unknown> {
  const fala = `${FALA_CRONOGRAMA_ENVIADO}\n\n${falaConviteDepoisDoCronograma('a condição promocional exclusiva')} ${fechoDaQuebra(horarios, hojeIso)}`;
  const base = { ...retorno, entrega_da_escola: true, ...(horarios.length ? { slots_raw: slotsDe(horarios) } : {}) };
  return comPergunta
    ? { ...base, resultado: 'O cronograma foi enviado agora. O lead ainda não recebeu a fala do envio: é você quem escreve.',
      instrucao: `Se ele pediu o portfólio, envie agora com envia_informacoes (conteudo e curso_escolhido = "portfolio"). Responda em uma frase o que mais ele trouxe na mensagem. Depois diga, com estas palavras: "${fala}"` }
    : { ...base, resultado: 'O cronograma foi enviado e o sistema respondeu ao lead com a fala do envio e o convite.',
      fala_pronta: fala, instrucao: 'A fala acima já foi enviada ao lead pelo sistema: não a repita.' };
}
