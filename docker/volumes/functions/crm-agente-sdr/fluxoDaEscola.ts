// Fluxo do link da Escola de Especialização (23/12/2026, desenho aprovado pelo Gustavo).
//
// O que havia: um modelo de boas-vindas por curso e, na primeira resposta do lead, um áudio e o portfólio com todas as
// pós (cadastroNaEscola.ts), embora ele tivesse acabado de dizer no formulário qual curso queria.
//
// O que passa a ser, para quem recebeu o modelo `escola_link_de_acesso_utility_v1`:
//   1. ele clica (ou escreve qualquer coisa) e o SISTEMA manda o link de acesso, na hora. Sai na porta de entrada
//      (escolaNaEntrada.ts), antes das conferências de IA pausada, aluno e silêncio da noite: quem pediu o link recebe;
//   2. em seguida o áudio da Escola, que pergunta se ele tem interesse em conhecer as pós (audioDaEscola.ts), e uma
//      pergunta só, em texto: já é formado? O interesse não vai por escrito: o áudio já o perguntou (Gustavo, 23/12);
//   3. ele responde escrevendo e quem lê é a IA (BLOCO_QUALIFICACAO_DO_LINK, promptPorEtapa.ts). Formado: ela confere a
//      formação e, aprovada, o código manda o cronograma com dois horários. Ainda estuda: curso e data de formatura, e
//      segue igual se couber no prazo. Agora não: a porta fica aberta e o follow-up para.
//   Sem pós no cadastro (ou curso da Escola que não é pós): link, áudio, portfólio e a pergunta de qual pós chama a
//   atenção. A formação é conferida quando ele escolhe a pós.
//
// Quem liga o fluxo é o MODELO enviado, não uma chave: o lead que recebeu o modelo antigo segue no fluxo antigo.
// Voltar atrás é voltar o modelo na ação do webhook.
//
// O estado fica em `jornada.escola`, preso ao id do modelo enviado: cadastro novo com modelo novo recomeça.
// Este arquivo só decide e escreve os textos. Quem fala com o banco e com o WhatsApp são escolaNaEntrada.ts e
// escolaNaRodada.ts.
import { FALA_CRONOGRAMA_ENVIADO, falaConviteDepoisDoCronograma } from '../_shared/resultadoEnvioMaterial.ts';
import { FALA_DEPOIS_DO_PORTFOLIO_ESCOLA, pediuParaParar } from './cadastroNaEscola.ts';
import type { HorarioDaAgenda } from './horarioNoEnvio.ts';
import { fechoDaQuebra, slotsDe } from './pedidoDeValor.ts';
import { ehRespostaAutomatica } from './respostaAutomatica.ts';

export const MODELO_DO_LINK = 'escola_link_de_acesso_utility_v1';
export const LINK_DA_ESCOLA = 'https://academy.ppgvet.com.br/escola/passaporte';
/** Os dois botões do modelo aprovado. */
export const BOTOES_DO_LINK = ['Receber meu link', 'Receber acesso'] as const;

export type EstadoDaEscola = {
  /** O modelo (mensagem do WhatsApp) a que este estado pertence, e quando ele saiu. */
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
};

const comInicial = (p: string) => p.replace(/(^|-)(\p{L})/gu, (_, antes: string, letra: string) => antes + letra.toLocaleUpperCase('pt-BR'));

// ── Os textos (palavras aprovadas) ──────────────────────────────────────────
export function falaDoLink(nome: string): string {
  const bruto = String(nome ?? '').trim();
  // "GUSTAVO" ou "ana" no cadastro: a mesma caixa que o modelo já usa ao chamar pelo nome.
  const n = bruto === bruto.toLocaleUpperCase('pt-BR') || bruto === bruto.toLocaleLowerCase('pt-BR') ? comInicial(bruto.toLocaleLowerCase('pt-BR')) : bruto;
  // Sem "Prontinho", exclamação, emoji nem frase curta em série: é para parecer alguém digitando (Gustavo, 23/12/2026).
  return `${n ? `${n}, seu` : 'Seu'} acesso à Escola de Especialização já está liberado, é só entrar por aqui: ${LINK_DA_ESCOLA}`;
}
export const FALA_AGORA_NAO = 'Sem problema! Aproveite os cursos gratuitos e, se quiser saber da pós mais pra frente, é só me chamar aqui. 😉';
/** A despedida do "agora não" saiu nesta fala? O follow-up para junto com ela (index.ts, suspenderEsteirasSeRetencao). */
export const ehFalaAgoraNao = (fala: string): boolean => /aproveite os cursos gratuitos[^?]*[ée] s[óo] me chamar/i.test(String(fala ?? ''));
export const MOTIVO_AGORA_NAO = 'escola_agora_nao';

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

export type LevaDoLead = { soOLink: boolean; temPergunta: boolean };
export function lerLeva(itens: ReadonlyArray<{ mensagem?: unknown; conteudo?: unknown }>): LevaDoLead {
  const falas = itens.map((i) => textoDoLead(i?.mensagem ?? i?.conteudo)).filter(Boolean);
  return { soOLink: falas.length > 0 && falas.every(ehBotaoDoLink), temPergunta: falas.some((f) => !ehBotaoDoLink(f) && RE_TRAZ_PERGUNTA.test(f)) };
}

// ── O link, na porta de entrada ─────────────────────────────────────────────
/** Dois botões tocados em seguida, ou o mesmo toque entregue duas vezes: um link basta. */
const FOLGA_ENTRE_LINKS_MS = 60_000;
/**
 * O link sai agora? No clique, sempre (perdeu, pediu de novo, recebe de novo). Escrevendo, na primeira mensagem depois
 * do modelo. Fica sem link quem pediu para parar e a mensagem pronta do WhatsApp da clínica.
 */
export function cabeOLink(estado: EstadoDaEscola, o: { msgId?: string | null; fala: string; agora: number }): boolean {
  if (o.msgId && estado.link_msg === o.msgId) return false; // a mensagem da noite, devolvida de manhã
  if (pediuParaParar(o.fala) || ehRespostaAutomatica(o.fala)) return false;
  if (estado.link_em && o.agora - Date.parse(estado.link_em) < FOLGA_ENTRE_LINKS_MS) return false;
  return !estado.link_em || ehBotaoDoLink(o.fala);
}

export function estadoDaEscola(jornada: unknown): EstadoDaEscola | null {
  const e = jornada && typeof jornada === 'object' ? (jornada as { escola?: unknown }).escola : null;
  return e && typeof e === 'object' && typeof (e as EstadoDaEscola).modelo_id === 'string' ? e as EstadoDaEscola : null;
}

// ── O passo da rodada ───────────────────────────────────────────────────────
export type PassoDaEscola =
  | 'so_o_link'      // o link já respondeu o que ele pediu
  | 'perguntar'      // o áudio e a pergunta
  | 'ia_pergunta'    // ele trouxe uma pergunta: o áudio, e a IA responde e termina com a nossa
  | 'portfolio'      // sem pós no cadastro: o áudio e o portfólio
  | 'conversa';      // a IA lê o que ele respondeu e conduz
export function passoDaEscola(estado: EstadoDaEscola, leva: LevaDoLead, o: {
  reuniaoMarcada: boolean; semPos: boolean; recusou: boolean; portfolioJaFoi: boolean;
  /** A leitura da mensagem (Jev) disse que ele adiou ou não quer agora. */
  adiou: boolean;
}): PassoDaEscola {
  if (o.reuniaoMarcada) return leva.soOLink ? 'so_o_link' : 'conversa';
  if (o.recusou) return 'conversa';
  if (o.semPos && !o.portfolioJaFoi && !o.adiou) return 'portfolio';
  if (estado.aberta_em) return leva.soOLink ? 'so_o_link' : 'conversa';
  if (o.semPos) return 'conversa';
  return leva.temPergunta ? 'ia_pergunta' : 'perguntar';
}

/** Vai no contexto só da primeira resposta, quando quem a escreve é a IA. */
export const notaDaPrimeiraResposta = (passo: 'ia_pergunta' | 'portfolio'): string =>
  `\n\n[PRIMEIRA RESPOSTA DEPOIS DO LINK DA ESCOLA — gerado pelo sistema]\n${passo === 'portfolio'
    ? 'O link de acesso e o portfólio com todas as pós acabaram de sair, pelo sistema.' : 'O link de acesso dele acabou de sair, pelo sistema.'} `
  + `Responda em uma ou duas frases o que ele trouxe e termine com esta fala, do jeito que está: "${passo === 'portfolio' ? FALA_DEPOIS_DO_PORTFOLIO_ESCOLA : PERGUNTA_DA_ESCOLA}"`;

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
