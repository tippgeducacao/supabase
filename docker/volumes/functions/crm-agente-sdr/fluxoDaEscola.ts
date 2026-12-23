// Fluxo do link da Escola de Especialização (23/12/2026, desenho aprovado pelo Gustavo).
//
// O que havia: um modelo de boas-vindas por curso e, na primeira resposta do lead, um áudio e o portfólio com todas as
// pós (cadastroNaEscola.ts), embora ele tivesse acabado de dizer no formulário qual curso queria.
//
// O que passa a ser, para quem recebeu o modelo `escola_link_de_acesso_utility_v1`:
//   1. ele clica (ou escreve qualquer coisa) e o SISTEMA manda o link de acesso, na hora. Sai na porta de entrada
//      (escolaNaEntrada.ts), antes das conferências de IA pausada, aluno e silêncio da noite: quem pediu o link recebe;
//   2. em seguida, uma pergunta só, com botões: tem interesse na pós do cadastro e já é formado?
//   3. formado: a formação é conferida e, aprovada, saem o cronograma e dois horários. Ainda estuda: curso e data de
//      formatura, e segue igual se couber no prazo. Agora não: a porta fica aberta e o follow-up para.
//   Sem pós no cadastro (ou curso da Escola que não é pós): a mesma pergunta sem o nome, e depois o portfólio.
//
// Quem liga o fluxo é o MODELO enviado, não uma chave: o lead que recebeu o modelo antigo segue no fluxo antigo.
// Voltar atrás é voltar o modelo na ação do webhook.
//
// O estado fica em `jornada.escola`, preso ao id do modelo enviado: cadastro novo com modelo novo recomeça.
// Este arquivo só decide e escreve os textos. Quem fala com o banco e com o WhatsApp são escolaNaEntrada.ts e
// escolaNaRodada.ts.
import { FALA_CRONOGRAMA_ENVIADO, falaConviteDepoisDoCronograma } from '../_shared/resultadoEnvioMaterial.ts';
import { pediuParaParar } from './cadastroNaEscola.ts';
import { nomeDeConversa } from './ganchoLote.ts';
import type { HorarioDaAgenda } from './horarioNoEnvio.ts';
import { fechoDaQuebra, slotsDe } from './pedidoDeValor.ts';
import { ehRespostaAutomatica } from './respostaAutomatica.ts';

export const MODELO_DO_LINK = 'escola_link_de_acesso_utility_v1';
export const LINK_DA_ESCOLA = 'https://academy.ppgvet.com.br/escola/passaporte';
/** Os dois botões do modelo aprovado. */
export const BOTOES_DO_LINK = ['Receber meu link', 'Receber acesso'] as const;

export type RespostaDaEscola = 'formado' | 'estudante' | 'agora_nao';
/** Os botões da pergunta (o WhatsApp corta o título em 20 caracteres). */
export const BOTOES_DA_PERGUNTA: ReadonlyArray<{ id: string; title: string; resposta: RespostaDaEscola }> = [
  { id: 'escola_formado', title: 'Sim, sou formado(a)', resposta: 'formado' },
  { id: 'escola_estudante', title: 'Sim, ainda estudo', resposta: 'estudante' },
  { id: 'escola_agora_nao', title: 'Agora não', resposta: 'agora_nao' },
];

export type EstadoDaEscola = {
  /** O modelo (mensagem do WhatsApp) a que este estado pertence, e quando ele saiu. */
  modelo_id: string; modelo_em: string;
  link_em?: string; link_msg?: string;
  /** Quando saiu a primeira resposta depois do link (a pergunta com botões, ou a fala da IA que a trouxe). */
  aberta_em?: string;
  resposta?: RespostaDaEscola;
};

/** O fluxo nesta rodada: o estado gravado e o que a rodada foi descobrindo. */
export type FluxoDaEscola = EstadoDaEscola & {
  pergunta: string;
  /** Ele acabou de dizer que é formado: a formação é conferida pelo código. */
  conferir?: boolean;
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
  return `Parabéns${n ? `, ${n}` : ''}! 🎉 Você desbloqueou seu acesso à nossa Escola de Especialização. Aqui está o seu link: ${LINK_DA_ESCOLA}`;
}
export const PERGUNTA_DO_ESTUDANTE = 'Qual curso vc faz e quando se forma?';
export const FALA_AGORA_NAO = 'Sem problema! Aproveite os cursos gratuitos e, se quiser saber da pós mais pra frente, é só me chamar aqui. 😉';

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'em', 'a', 'o', 'com', 'para']);
/** "PÓS | REPRODUÇÃO, NUTRIÇÃO E GESTÃO DE BOVINOS (3EM1)" → "Reprodução, Nutrição e Gestão de Bovinos". */
function nomeEscrito(curso: string): string {
  return nomeDeConversa(curso).replace(/\s*\([^)]*\)?\s*$/, '').split(' ')
    .map((p, i) => p === 'MBA' || (i > 0 && MINUSCULAS.has(p)) ? p : comInicial(p)).join(' ');
}
const ABERTURA_DA_PERGUNTA = 'Me conta uma coisa: ';
export function perguntaDaEscola(pos: string | null | undefined): string {
  const nome = pos ? nomeEscrito(pos) : '';
  const oQue = !nome ? 'uma pós-graduação' : nome.startsWith('MBA ') ? `o ${nome}` : `a pós-graduação em ${nome}`;
  return `${ABERTURA_DA_PERGUNTA}você tem interesse em fazer ${oQue}? E já é formado(a)?`;
}
/** A pergunta da Escola dentro de uma fala nossa, sem a abertura. '' = a fala não a traz (followupFormacaoPendente.ts). */
export function perguntaDaEscolaNaFala(fala: string): string {
  return /voc[eê] tem interesse em fazer [^?\n]+\? E j[aá] é formado\(a\)\?/i.exec(String(fala ?? ''))?.[0] ?? '';
}

// ── A leitura da mensagem ───────────────────────────────────────────────────
const RE_CITACAO = /^\s*\[Em resposta à mensagem:[\s\S]*?"\]\s*/i;
/** O que o lead escreveu ou o texto do botão, sem a citação que o WhatsApp põe na frente. */
export const textoDoLead = (bruto: unknown): string => String(bruto ?? '').replace(RE_CITACAO, '').trim();
const chave = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s.!]+$/g, '').trim();

// Pelo TEXTO, e não pelo tipo da mensagem: a reconciliação devolve o clique da noite como texto comum.
export const ehBotaoDoLink = (fala: string): boolean => BOTOES_DO_LINK.some((b) => chave(b) === chave(fala));
export const respostaDoBotao = (fala: string): RespostaDaEscola | null =>
  BOTOES_DA_PERGUNTA.find((b) => chave(b.title) === chave(fala))?.resposta ?? null;

// Na dúvida, é pergunta: quem escreve é a IA, e nada do que ele perguntou fica sem resposta.
const RE_TRAZ_PERGUNTA = /\?|\b(?:qual|quais|quanto|quantos|como|onde|quem|saber|d[uú]vidas?|valor(?:es)?|pre[cç]os?|mensalidade|cronograma|presencial|online|ead)\b/i;

export type LevaDoLead = { soOLink: boolean; resposta: RespostaDaEscola | null; escreveu: boolean; temPergunta: boolean };
export function lerLeva(itens: ReadonlyArray<{ mensagem?: unknown; conteudo?: unknown }>): LevaDoLead {
  const falas = itens.map((i) => textoDoLead(i?.mensagem ?? i?.conteudo)).filter(Boolean);
  const escritas = falas.filter((f) => !ehBotaoDoLink(f) && !respostaDoBotao(f));
  const resposta = falas.map(respostaDoBotao).filter(Boolean).at(-1) ?? null;
  return { soOLink: falas.length > 0 && falas.every(ehBotaoDoLink), resposta, escreveu: escritas.length > 0,
    temPergunta: escritas.some((f) => RE_TRAZ_PERGUNTA.test(f)) };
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
  | 'perguntar'      // a pergunta com botões
  | 'ia_pergunta'    // ele trouxe uma pergunta: a IA responde e termina com a nossa
  | 'agora_nao' | 'estudante' | 'formado'
  | 'portfolio'      // sem pós no cadastro: áudio e portfólio, como hoje
  | 'conversa';      // a IA conduz
export function passoDaEscola(estado: EstadoDaEscola, leva: LevaDoLead, o: {
  reuniaoMarcada: boolean; semPos: boolean; recusou: boolean; portfolioJaFoi: boolean;
}): PassoDaEscola {
  if (o.reuniaoMarcada) return leva.soOLink ? 'so_o_link' : 'conversa';
  if (leva.resposta === 'agora_nao') return leva.temPergunta ? 'conversa' : 'agora_nao';
  if (o.recusou) return 'conversa';
  if (!estado.aberta_em && !leva.resposta) return leva.temPergunta ? 'ia_pergunta' : 'perguntar';
  if (leva.soOLink) return 'so_o_link';
  if (o.semPos) return o.portfolioJaFoi ? 'conversa' : 'portfolio';
  // Botão e texto juntos ("Sim, ainda estudo" + "zootecnia, formo em julho"): a IA lê o que ele escreveu.
  return leva.resposta && !leva.escreveu ? leva.resposta : 'conversa';
}

/** Vai no contexto só da primeira resposta, quando quem a escreve é a IA. */
export const notaDaPrimeiraResposta = (pergunta: string): string =>
  '\n\n[PRIMEIRA RESPOSTA DEPOIS DO LINK DA ESCOLA — gerado pelo sistema]\nO link de acesso dele acabou de sair, pelo sistema. '
  + `Responda em uma ou duas frases o que ele trouxe e termine com esta pergunta, do jeito que está: "${pergunta}"`;

// ── As ferramentas que o código chama ───────────────────────────────────────
/** O que a verificação de formação devolveu, venha a chamada da IA ou do código. */
export function anotarAprovacao(f: FluxoDaEscola, ferramenta: string, input: unknown, saida: Record<string, unknown> | null | undefined): void {
  if (ferramenta !== 'verificar_compatibilidade_curso' || saida?.output !== 'APROVADO') return;
  f.aprovadaPara = String(saida.curso_solicitado || (input as { curso_interesse?: unknown } | null)?.curso_interesse || '').trim() || undefined;
}
/** O cronograma já saiu depois deste cadastro? O de um atendimento antigo não conta. */
export const cronogramaJaFoi = (f: EstadoDaEscola, enviadoEm: string | null | undefined): boolean =>
  Boolean(enviadoEm) && Date.parse(String(enviadoEm)) >= Date.parse(f.modelo_em);

/** A próxima ferramenta que o código chama nesta volta, ou null (a vez é da IA). Cada uma sai uma vez por rodada. */
export function chamadaDaEscola(f: FluxoDaEscola, o: { curso: string; enviadoEm?: string | null; reuniaoMarcada: boolean }): { name: string; input: Record<string, unknown> } | null {
  if (f.conferir) {
    f.conferir = false;
    return o.curso ? { name: 'verificar_compatibilidade_curso', input: { curso_interesse: o.curso } } : null;
  }
  if (!f.aprovadaPara || f.entregue || o.reuniaoMarcada || cronogramaJaFoi(f, o.enviadoEm)) return null;
  f.entregue = true;
  return { name: 'envia_informacoes', input: { conteudo: 'cronograma', curso_escolhido: f.aprovadaPara } };
}

/** O retorno do envio do cronograma neste fluxo: a fala do envio com o convite e os dois horários da agenda. */
export function retornoDaEntrega(retorno: Record<string, unknown>, horarios: readonly HorarioDaAgenda[], hojeIso: string, comPergunta: boolean): Record<string, unknown> {
  const fala = `${FALA_CRONOGRAMA_ENVIADO}\n\n${falaConviteDepoisDoCronograma('a condição promocional exclusiva')} ${fechoDaQuebra(horarios, hojeIso)}`;
  const base = { ...retorno, entrega_da_escola: true, ...(horarios.length ? { slots_raw: slotsDe(horarios) } : {}) };
  return comPergunta
    ? { ...base, resultado: 'O cronograma foi enviado agora. O lead ainda não recebeu a fala do envio: é você quem escreve.',
      instrucao: `Responda em uma frase o que mais ele trouxe na mensagem. Depois diga, com estas palavras: "${fala}"` }
    : { ...base, resultado: 'O cronograma foi enviado e o sistema respondeu ao lead com a fala do envio e o convite.',
      fala_pronta: fala, instrucao: 'A fala acima já foi enviada ao lead pelo sistema: não a repita.' };
}
