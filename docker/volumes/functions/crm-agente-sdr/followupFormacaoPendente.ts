// O toque do follow-up parte de onde a conversa parou (11/12/2026, desenho aprovado pelo Gustavo; chave de ensaio
// `followup_formacao_pendente`).
//
// O que havia: o toque era escolhido pela contagem de tentativas (horário, "já tem alguma pós?", carreira,
// horário…), sem olhar em que ponto a conversa tinha parado. Conferido em 212 toques enviados de 10/12 16h17 a
// 11/12 9h:
//  - o lead escolheu "10h", a IA respondeu "pra eu fechar o agendamento da reunião das 10h de amanhã, só me
//    confirma: sua graduação em Medicina Veterinária está concluída?" e, de manhã, o toque mandou "pra sua
//    conversa com o monitor tenho hoje às 10h ou 14h. qual fica melhor pra vc?": a escolha dele foi esquecida;
//  - o lead disse que só tinha curso técnico, a IA perguntou "vc tem ou está cursando alguma graduação?" e os
//    toques seguintes ofereceram horário e perguntaram "vc já tem alguma pós ou seria a sua primeira?".
//
// O que passa a ser: quando a ÚLTIMA fala nossa é uma pergunta sobre a graduação que o lead não respondeu, o toque
// é essa pergunta, uma vez por ciclo:
//  - com um horário escolhido que ainda vale, na frase já aprovada do horário escolhido (horarioEscolhido.ts),
//    com o dia recalculado ("de amanhã" vira "de hoje");
//  - sem horário escolhido, "pra eu ver um horário com o monitor, só me confirma: …", a mesma abertura do envio
//    do cronograma (pedidoDeValor.ts).
// Enquanto a pergunta segue sem resposta, não sai toque de horário nem a pergunta da pós: sobram as de carreira.
//
// Os toques não mudam onde a conversa parou: depois de um toque de carreira, a pendência continua sendo a pergunta
// da graduação (ensaio de 11/12: sem isso o 3º e o 4º toques voltavam a perguntar da pós e a reoferecer horário).
//
// Reação com emoji não responde a pergunta (23/12/2026), como já valia em confirmacaoPelaConversa.ts: na Escola a pessoa
// riu da figurinha, a IA disse "Show", e o toque leu que a conversa tinha parado no "Show": ofereceu horário a quem ainda
// não tinha dito se é formado. O aceno da IA à reação também não muda onde a conversa parou.
//
// É fato lido pelo código, não leitura do modelo: a última fala é nossa, pergunta a graduação e não oferece
// horário. O toque de horário que já leva a pergunta junto ("…qual fica melhor pra vc? e só me confirma: …")
// fica de fora: ali o fluxo de sempre continua.
import { MARCADOR_ATENDIMENTO_HUMANO, MARCADOR_FOLLOWUP, type Msg } from './historico.ts';
import { ehFalaDeModelo } from '../_shared/falaDeModelo.ts';
import { ultimaFalaOfereceuHorario } from './agendaEscolhida.ts';
import { perguntaDeGraduacaoNaFala } from './avaliacaoPelaFicha.ts';
import { perguntaDaEscolaNaFala } from './fluxoDaEscola.ts';
import { falaDoHorarioEscolhido, slotEscolhidoNaFala } from './horarioEscolhido.ts';
import { perguntaSemAbertura } from './perguntaDeConclusao.ts';
import { ehLevaSoReacao } from './reacaoDoLead.ts';

export const CHAVE_FOLLOWUP_FORMACAO_PENDENTE = 'followup_formacao_pendente';
/** Como o toque fica em `jornada.followup_carreira`, no escopo dos toques. */
export const ID_TOQUE_FORMACAO = 'formacao';
/**
 * O toque de chamada (11/12/2026, pedido do Gustavo): com a pergunta da graduação já retomada e sem pergunta de
 * carreira para fazer, o toque seria silêncio. No lugar dele vai só o nome ("Gustavo?"), uma vez por ciclo.
 * Sem nome no cadastro, ou já enviado neste ciclo, fica o silêncio.
 */
export const ID_TOQUE_CHAMADA = 'chamada';
export function falaDaChamada(nome: string): string {
  const n = String(nome ?? '').trim();
  return n ? `${n}?` : '';
}

/** O silêncio deste toque pode virar a chamada? Toque segurado pelo portão, formação reprovada e quem não tem graduação seguem em silêncio. */
export function silencioViraChamada(finalAnswer: string): boolean {
  return !/retido|reprovada|robo|sem_graduacao/i.test(String(finalAnswer ?? ''));
}

/** O horário escolhido só entra na fala se ainda faltar mais que isto para ele (o lead pode ler o toque depois). */
const FOLGA_DO_HORARIO_MIN = 60;

const textoDe = (m: Msg): string => typeof m?.content === 'string' ? m.content
  : Array.isArray(m?.content) ? m.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n') : '';
const ehFalaDoLead = (m: Msg, t: string) => m?.role === 'user' && Boolean(t.trim()) && !ehLevaSoReacao(t) && !t.includes('AUTO_IGNORE')
  && !t.startsWith('[RESPOSTA AUTOM') && !t.startsWith('[início') && !t.startsWith('[CONTEXTO DO ATENDIMENTO');
const isoDeBrasilia = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));

/** O índice do marcador de follow-up que abre a fala `i` (ela é um toque), ou -1 (ela é da conversa). */
function marcadorDoToque(historico: readonly Msg[], i: number): number {
  for (let j = i - 1; j >= 0; j--) {
    const t = textoDe(historico[j]);
    if (!t.trim()) continue; // a consulta de agenda que o toque registra antes da fala
    return historico[j]?.role === 'user' && t.includes(MARCADOR_FOLLOWUP) ? j : -1;
  }
  return -1;
}

/**
 * O índice da reação que a fala `i` só acenou ("Show", "Combinado"), ou -1. Perguntou alguma coisa ou usou ferramenta
 * depois da reação: a conversa andou, e é nessa fala que ela parou.
 */
function reacaoAcenada(historico: readonly Msg[], i: number): number {
  for (let j = i; j >= 0; j--) {
    const m = historico[j];
    const t = textoDe(m);
    if (m?.role === 'user') return ehLevaSoReacao(t) ? j : -1;
    if (t.includes('?') || (Array.isArray(m?.content) && m.content.some((b: any) => b?.type === 'tool_use'))) return -1;
  }
  return -1;
}

/**
 * A última fala nossa da conversa (os toques do follow-up e o aceno a uma reação não contam), quando o lead não disse nada depois dela, com o que ele tinha dito logo antes.
 * null = o lead falou por último (não há pendência nossa) ou a conversa não tem fala nossa.
 */
export function ultimaFalaSemResposta(historico: readonly Msg[]): { nossa: string; doLead: string; indice: number } | null {
  let indice = -1;
  for (let i = historico.length - 1; i >= 0; i--) {
    const m = historico[i];
    const t = textoDe(m);
    if (ehFalaDoLead(m, t)) return null;
    if (m?.role !== 'assistant' || !t.trim()) continue;
    // Toque do follow-up (vem depois do marcador): não é onde a conversa parou. Vale a fala de antes dele.
    const marcador = marcadorDoToque(historico, i);
    if (marcador >= 0) { i = marcador; continue; }
    const reacao = reacaoAcenada(historico, i);
    if (reacao >= 0) { i = reacao; continue; }
    indice = i;
    break;
  }
  if (indice < 0) return null;
  const falas: string[] = [];
  for (let i = indice - 1; i >= 0; i--) {
    const m = historico[i];
    const t = textoDe(m);
    if (ehFalaDoLead(m, t)) falas.unshift(t);
    else if (m?.role === 'assistant' && t.trim()) break;
  }
  return { nossa: textoDe(historico[indice]), doLead: falas.join('\n'), indice };
}

/** Chave de ensaio (28/12/2026): o toque parte da conversa entre a IA e o lead, sem o disparo e a fala do atendente. */
export const CHAVE_FOLLOWUP_ONDE_PAROU = 'followup_onde_parou';

/**
 * Onde a conversa entre a IA e o lead parou. Depois da última fala do lead entram na memória duas falas que não são
 * da IA, e o toque lia a mais recente como se fosse a pergunta dela (28/12/2026):
 *  - a do atendente: "queria saber qual é a tua graduação, né", dita num áudio, voltava como pergunta do sistema;
 *  - o template de um disparo em massa: encobria a pergunta ou o horário que a IA tinha acabado de mandar.
 * Só o que veio DEPOIS da última fala do lead sai. Horário oferecido pelo atendente fica: é a oferta que está de pé.
 */
export function conversaDaIa(historico: readonly Msg[]): Msg[] {
  let ultimaDoLead = historico.length - 1;
  while (ultimaDoLead >= 0 && !ehFalaDoLead(historico[ultimaDoLead], textoDe(historico[ultimaDoLead]))) ultimaDoLead--;
  const semModelo = historico.filter((m, i) => i <= ultimaDoLead || !ehFalaDeModelo(m));
  if (ultimaFalaOfereceuHorario(semModelo)) return semModelo;
  return semModelo.filter((m, i) => i <= ultimaDoLead || !textoDe(m).trimStart().startsWith(MARCADOR_ATENDIMENTO_HUMANO));
}

export type FormacaoPendente =
  /** O toque desta vez é a pergunta da graduação. */
  | { situacao: 'perguntar'; fala: string; comHorario: boolean }
  /** A pergunta já foi retomada neste ciclo e segue sem resposta: nem horário nem a pergunta da pós. */
  | { situacao: 'aguardando' };

/** A conversa parou numa pergunta nossa sobre a graduação? null = não: o toque segue a ordem de sempre. */
export function formacaoPendente(o: {
  historico: readonly Msg[];
  agora: number;
  nome: string;
  /** Um toque de formação já saiu neste ciclo (followupToques.ts, formacaoRetomadaNoCiclo). */
  jaRetomada: boolean;
  /** Lead da Escola: a pergunta vem antes do interesse na pós, então o toque a repete sem falar em horário. */
  daEscola?: boolean;
}): FormacaoPendente | null {
  const ultima = ultimaFalaSemResposta(o.historico);
  if (!ultima) return null;
  // Lead da Escola parado na primeira pergunta (fluxoDaEscola.ts): ele ainda não respondeu ao áudio nem disse que quer
  // a pós. O toque repete a pergunta; falar em horário aqui pula o interesse.
  const daEscola = perguntaDaEscolaNaFala(ultima.nossa);
  if (daEscola) return o.jaRetomada ? { situacao: 'aguardando' } : { situacao: 'perguntar', comHorario: false, fala: `${o.nome ? `${o.nome}, ` : ''}${daEscola}` };
  const frase = perguntaDeGraduacaoNaFala(ultima.nossa);
  if (!frase || ultimaFalaOfereceuHorario(o.historico) || ultimaFalaOfereceuHorario(o.historico.filter((_, i) => i <= ultima.indice))) return null;
  if (o.jaRetomada) return { situacao: 'aguardando' };
  // A pergunta como foi feita, sem a abertura que a frase de agora já traz.
  const pergunta = perguntaSemAbertura(frase.replace(/^[\s\S]*?s[óo] me confirma[,:]\s*/i, '')).replace(/^./, (c) => c.toLowerCase());
  const quem = o.nome ? `${o.nome}, ` : '';
  const escolha = ultima.doLead ? slotEscolhidoNaFala(o.historico.filter((_, i) => i < ultima.indice), ultima.doLead, o.agora) : null;
  const slot = escolha?.slot ?? null;
  if (slot && Date.parse(`${slot.data}T${slot.horario}:00-03:00`) - o.agora > FOLGA_DO_HORARIO_MIN * 60_000) {
    return { situacao: 'perguntar', comHorario: true, fala: `${quem}${falaDoHorarioEscolhido(slot, isoDeBrasilia(o.agora), pergunta)}` };
  }
  if (o.daEscola) return { situacao: 'perguntar', comHorario: false, fala: `${quem}${pergunta}` };
  return { situacao: 'perguntar', comHorario: false, fala: `${quem}pra eu ver um horário com o monitor, só me confirma: ${pergunta}` };
}
