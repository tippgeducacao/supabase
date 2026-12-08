// Follow-up em três tipos de toque (04/12/2026, desenho do Gustavo; chave de ensaio `followup_toques`).
//
// O que havia: o follow-up perguntava "qual período costuma funcionar melhor…?" e "faz sentido procurar um
// horário…?" sem ter a agenda (1.290 envios em 14 dias, 21,78% de volta), e o toque de 15 minutos repetia a
// pergunta que a IA tinha acabado de fazer, só com a frase do lote na frente (caso de 04/12: a mesma pergunta
// duas vezes em 17 minutos, e o vendedor que entrou depois foi direto à conversa). O objetivo do follow-up é a
// reunião; a pergunta só abre a porta.
//
// O que passa a ser, com a chave ligada (fora da persona aula e da sequência do robô):
//   horário    convite com horário real da agenda e chamada para agir. É o 1º toque. Os horários vêm da mesma
//              consulta que o agente principal usa e ficam registrados no histórico como consulta de agenda,
//              para a trava de horário e a criação da reunião aceitarem o que o lead escolher.
//   genérica   "vc já tem alguma pós ou seria a sua primeira?", uma vez, só quando ninguém perguntou ainda.
//   mapa       pergunta da área do lead, do mapa de carreira (followupMapa.ts), sem repetir o que a conversa
//              já perguntou.
// A ordem é fixa por tentativa e o mesmo tipo não sai duas vezes seguidas. As três perguntas de agenda sem
// horário e o toque que repete a pergunta pendente saem. Formação reprovada não recebe toque.
//
// O CÓDIGO decide o tipo e o conteúdo (fato). O MODELO só decide se a mensagem sai: recusa, despedida,
// irritação e retorno combinado são leitura de conversa, não fato que o código tenha.
// deno-lint-ignore-file no-explicit-any
import { cortar } from './textoSeguro.ts';
import type { Msg } from './historico.ts';
import type { MapaCarreira } from './carreiraPos.ts';
import { jaPerguntou } from './aberturaMapa.ts';
import { horariosAindaValidos } from './agendaEscolhida.ts';
import { escopoDoMapa, idDaPergunta } from './followupMapa.ts';
import { horarioDeSlot, type HorarioDaAgenda } from './horarioNoEnvio.ts';
import { perguntaSemAbertura } from './perguntaDeConclusao.ts';

export const CHAVE_FOLLOWUP_TOQUES = 'followup_toques';
export type TipoDeToque = 'horario' | 'generica' | 'mapa';

/** Como o toque fica em `jornada.followup_carreira` (o mapa usa `mapa:<grupo>` com o id da pergunta). */
export const ESCOPO_TOQUE = 'toque';
export const ID_TOQUE_HORARIO = 'horario';
export const ID_TOQUE_TEM_POS = 'generica:tem_pos';
export const PERGUNTA_TEM_POS = 'vc já tem alguma pós ou seria a sua primeira?';

// Tentativas 1 a 7 da janela aberta. O horário abre e volta a cada dois toques; entre um e outro, pergunta.
const ORDEM: readonly TipoDeToque[] = ['horario', 'generica', 'mapa', 'horario', 'mapa', 'horario', 'mapa'];
// Quando o tipo da vez não tem o que dizer (agenda sem horário, pergunta já feita, pós sem mapa).
const RESERVAS: Record<TipoDeToque, readonly TipoDeToque[]> = {
  horario: ['generica', 'mapa'],
  generica: ['mapa', 'horario'],
  mapa: ['generica', 'horario'],
};

/** Os tipos a tentar neste toque, em ordem. O mesmo tipo do toque anterior fica de fora. */
export function candidatosDoToque(tentativa: number, ultimoTipo: TipoDeToque | null): TipoDeToque[] {
  const indice = Number.isFinite(tentativa) ? Math.max(0, Math.min(ORDEM.length - 1, Math.floor(tentativa) - 1)) : 0;
  const preferido = ORDEM[indice];
  return [preferido, ...RESERVAS[preferido]].filter((t) => t !== ultimoTipo);
}

type Registro = { escopo?: unknown; pergunta_id?: unknown; enviado_em?: unknown };

function tipoDoRegistro(r: Registro): TipoDeToque | null {
  const escopo = String(r?.escopo ?? '');
  if (escopo.startsWith('mapa:')) return 'mapa';
  if (escopo !== ESCOPO_TOQUE) return null;
  return r.pergunta_id === ID_TOQUE_HORARIO ? 'horario' : String(r.pergunta_id ?? '').startsWith('generica:') ? 'generica' : null;
}

/** Os toques registrados depois da última mensagem do lead (o ciclo), do mais antigo ao mais novo. */
function registrosDoCiclo(jornada: any, desde: string | null | undefined): Registro[] {
  const inicio = Date.parse(String(desde ?? ''));
  const lista: Registro[] = Array.isArray(jornada?.followup_carreira) ? jornada.followup_carreira : [];
  return lista
    .filter((r) => { const t = Date.parse(String(r?.enviado_em ?? '')); return Number.isFinite(t) && (!Number.isFinite(inicio) || t > inicio); })
    .sort((a, b) => Date.parse(String(a.enviado_em)) - Date.parse(String(b.enviado_em)));
}

/** O tipo do último toque deste ciclo. null = ainda não saiu toque (ou saiu um toque do modelo antigo). */
export function ultimoTipoDoCiclo(jornada: any, desde: string | null | undefined): TipoDeToque | null {
  const ultimo = registrosDoCiclo(jornada, desde).at(-1);
  return ultimo ? tipoDoRegistro(ultimo) : null;
}

/** Já saiu um toque de horário neste ciclo? (o próximo é retomada, não primeiro convite) */
export function horarioJaOfertadoNoCiclo(jornada: any, desde: string | null | undefined): boolean {
  return toquesDeHorarioNoCiclo(jornada, desde) > 0;
}

/** Quantos toques de horário já saíram neste ciclo (a mesma oferta não sai três vezes). */
export function toquesDeHorarioNoCiclo(jornada: any, desde: string | null | undefined): number {
  return registrosDoCiclo(jornada, desde).filter((r) => tipoDoRegistro(r) === 'horario').length;
}

/**
 * O passo do mapa neste ciclo, na numeração do followupMapa.ts: 2 = carreira (com a lembrança do que o lead
 * contou, na primeira vez), 3 = ganho. Alterna: carreira, ganho, carreira.
 */
export function passoDoMapaNoCiclo(jornada: any, desde: string | null | undefined, grupo: string): { passo: 2 | 3; primeiro: boolean } {
  const feitos = registrosDoCiclo(jornada, desde).filter((r) => r.escopo === escopoDoMapa(grupo)).length;
  return { passo: feitos % 2 === 0 ? 2 : 3, primeiro: feitos === 0 };
}

/** Perguntas do mapa que a conversa já fez (o agente principal usa o mesmo mapa): não se repetem no toque. */
export function perguntasJaFeitas(mapa: MapaCarreira, historico: readonly Msg[]): string[] {
  return mapa.perguntas.filter((p) => jaPerguntou(p.texto, historico)).map(idDaPergunta);
}

// ── genérica ────────────────────────────────────────────────────────────────
const textoDe = (m: Msg): string => typeof m?.content === 'string' ? m.content
  : Array.isArray(m?.content) ? m.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n') : '';

// As três formas que a pergunta da pós já teve nas nossas falas (a do envio do cronograma, a retomada antiga e
// esta). São frases nossas, conhecidas: a leitura é por texto, como a do convite em etapa.ts.
const RE_PERGUNTA_DA_POS = /j[áa] (?:tem|possui|fez) alguma p[óo]s/i;

/** A pergunta "já tem alguma pós?" cabe: a ficha não sabe e ninguém perguntou ainda. */
export function cabePerguntaDaPos(lead: any, historico: readonly Msg[]): boolean {
  const coleta = lead?.jornada?.coleta ?? {};
  if (coleta.possui_pos || String(coleta.qual_pos ?? '').trim() || lead?.jornada?.cronograma?.pos_perguntada_em) return false;
  return !historico.some((m) => m?.role === 'assistant' && RE_PERGUNTA_DA_POS.test(textoDe(m)));
}

export function falaDaPos(nome: string): string {
  return `${nome ? `${nome}, ` : ''}${PERGUNTA_TEM_POS}`;
}

// ── horário ─────────────────────────────────────────────────────────────────
const inicioDe = (h: { data: string; horario: string }) => Date.parse(`${h.data}T${h.horario}:00-03:00`);
const isoDeBrasilia = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));

/**
 * Até dois horários para oferecer: o mais próximo e um segundo que dê escolha de verdade (outro dia; senão,
 * duas horas depois no mesmo dia; senão, o seguinte). Horário a menos de `folgaMin` de agora fica de fora:
 * o lead pode ler o toque bem depois.
 */
export function escolherHorarios(horarios: readonly HorarioDaAgenda[], agora: number, folgaMin = 60): HorarioDaAgenda[] {
  const futuros = horarios
    .filter((h) => Number.isFinite(inicioDe(h)) && inicioDe(h) - agora > folgaMin * 60_000)
    .sort((a, b) => inicioDe(a) - inicioDe(b))
    .filter((h, i, lista) => lista.findIndex((x) => x.data === h.data && x.horario === h.horario) === i);
  const primeiro = futuros[0];
  if (!primeiro) return [];
  const resto = futuros.slice(1);
  const segundo = resto.find((h) => h.data !== primeiro.data)
    ?? resto.find((h) => inicioDe(h) - inicioDe(primeiro) >= 120 * 60_000)
    ?? resto[0];
  return segundo ? [primeiro, segundo] : [primeiro];
}

function diaFalado(h: HorarioDaAgenda, hojeIso: string): string {
  if (h.data === hojeIso) return 'hoje';
  if (h.data === isoDeBrasilia(Date.parse(`${hojeIso}T12:00:00-03:00`) + 86_400_000)) return 'amanhã';
  const [, mes, dia] = h.data.split('-');
  return `${h.dia_semana}, dia ${dia}/${mes},`;
}

/** "hoje às 16h ou amanhã às 9h30", "hoje às 16h ou 17h30", "segunda-feira, dia 07/12, às 9h". */
export function listaDeHorarios(horarios: readonly HorarioDaAgenda[], hojeIso: string): string {
  const [a, b] = horarios;
  if (!a) return '';
  const primeiro = `${diaFalado(a, hojeIso)} às ${a.display}`;
  if (!b) return primeiro;
  return b.data === a.data ? `${primeiro} ou ${b.display}` : `${primeiro} ou ${diaFalado(b, hojeIso)} às ${b.display}`;
}

export type OfertaDeHorario = {
  horarios: readonly HorarioDaAgenda[];
  hojeIso: string;
  nome: string;
  /** A pós como se fala, com artigo: "a pós em sanidade avícola", "o MBA em gestão…". */
  pos: string;
  /** A conversa já teve o convite (ou o lead já pediu horário, ou um toque deste ciclo já ofereceu). */
  conviteFeito: boolean;
  /** A formação ainda não foi dita: a mesma mensagem pede a formação, para não gastar outra volta. */
  pedirFormacao: boolean;
  /**
   * A verificação de compatibilidade deixou uma pergunta sem resposta (etapa.ts, perguntaPendenteDaFormacao):
   * a mensagem leva essa pergunta, como a função a escreveu. Vale mais que `pedirFormacao`.
   */
  perguntaFormacao?: string;
  /** Um toque deste ciclo já ofereceu estes mesmos horários: a fala muda, para não repetir a anterior. */
  reoferta?: boolean;
};

/** A mensagem do toque de horário. '' sem horário. */
export function falaDoHorario(o: OfertaDeHorario): string {
  const lista = listaDeHorarios(o.horarios, o.hojeIso);
  if (!lista) return '';
  const quem = o.nome ? `${o.nome}, ` : '';
  const pergunta = o.horarios.length === 1 ? 'esse horário fica bom pra vc?' : 'qual fica melhor pra vc?';
  const formacao = o.perguntaFormacao?.trim() ? ` e só me confirma: ${perguntaSemAbertura(o.perguntaFormacao)}`
    : o.pedirFormacao ? ' só me confirma a sua formação também.' : '';
  if (o.reoferta) {
    return `${quem}ainda tenho ${lista} pra sua conversa com o monitor. ${o.horarios.length === 1 ? 'consegue nesse horário?' : 'consegue em algum desses?'}${formacao}`;
  }
  if (o.conviteFeito) return `${quem}pra sua conversa com o monitor tenho ${lista}. ${pergunta}${formacao}`;
  return `${quem}consigo te apresentar ${o.pos || 'a pós'} numa conversa rápida no meet com o monitor. tenho ${lista}, ${pergunta}${formacao}`;
}

export type AgendaConsultada = { situacao: string; horarios: HorarioDaAgenda[] };
export type ToqueDeHorario = {
  fala: string;
  horarios: HorarioDaAgenda[];
  /** true = os horários vieram de uma consulta nova e ainda não estão no histórico (precisam ser registrados). */
  daAgenda: boolean;
};

/**
 * Prepara o toque de horário. Horários já oferecidos na conversa que ainda valem são os primeiros (já estão
 * registrados e são os que o lead viu); sem eles, consulta a agenda. null = sem pós, sem horário ou agenda fora.
 * A mesma oferta não se repete igual: se um toque deste ciclo já ofereceu estes horários, a segunda vez muda a
 * fala ("ainda tenho…") e a terceira não sai (null: o tipo seguinte assume, ou o silêncio).
 */
export async function prepararToqueDeHorario(o: {
  historico: readonly Msg[];
  agora: number;
  temPos: boolean;
  consultar: () => Promise<AgendaConsultada | null>;
  /** Toques de horário que já saíram neste ciclo (toquesDeHorarioNoCiclo). */
  ofertasNoCiclo?: number;
} & Omit<OfertaDeHorario, 'horarios' | 'hojeIso' | 'reoferta'>): Promise<ToqueDeHorario | null> {
  if (!o.temPos) return null;
  const hojeIso = isoDeBrasilia(o.agora);
  const montar = (horarios: HorarioDaAgenda[], daAgenda: boolean, reoferta = false): ToqueDeHorario | null => {
    const fala = falaDoHorario({ horarios, hojeIso, nome: o.nome, pos: o.pos, conviteFeito: o.conviteFeito, pedirFormacao: o.pedirFormacao, perguntaFormacao: o.perguntaFormacao, reoferta });
    return fala ? { fala, horarios, daAgenda } : null;
  };
  const jaOferecidos = escolherHorarios(horariosAindaValidos(o.historico, o.agora, 60).map(horarioDeSlot), o.agora);
  if (jaOferecidos.length) {
    const ofertas = o.ofertasNoCiclo ?? 0;
    return ofertas >= 2 ? null : montar(jaOferecidos, false, ofertas === 1);
  }
  const agenda = await o.consultar();
  if (!agenda || agenda.situacao !== 'ok') return null;
  return montar(escolherHorarios(agenda.horarios, o.agora), true);
}

/**
 * O registro da consulta no histórico, no mesmo formato que o agente principal grava: é de `slots_raw` que a
 * trava de horário e a criação da reunião leem o que foi oferecido (travasDeterministicas.ts, opcoesDeAgenda).
 */
export function parDaConsulta(curso: string, saida: Record<string, unknown>, id: string): Msg[] {
  return [
    { role: 'assistant', content: [{ type: 'tool_use', id, name: 'consulta_disponibilidade', input: { curso_escolhido: curso } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: JSON.stringify({ ...saida, id }) }] },
  ] as Msg[];
}

// ── o portão: o modelo só decide se a mensagem sai ──────────────────────────
export const FOLLOWUP_TOQUE_SYSTEM = `Você confere se uma retomada pode sair agora numa conversa de WhatsApp da PPG Educação em que a pessoa parou de responder. Você recebe a conversa e a mensagem que o sistema preparou para este toque: um convite para a conversa com o monitor, com horários reais da agenda, ou uma pergunta.

Você não escreve nem altera a mensagem. Só decide se ela sai.

A mensagem sai, a não ser que a conversa mostre um destes motivos:
- recusou_conversa: a pessoa disse que não quer a conversa com o monitor.
- recusou_pos: disse que não quer ou não vai fazer a pós.
- despediu: se despediu ou encerrou o assunto.
- pediu_parar: pediu para não receber mais mensagem.
- irritada: mostrou irritação com o atendimento.
- retorno_combinado: combinou voltar a falar em outro dia ou horário.
- reuniao_marcada: a reunião com o monitor está confirmada na conversa, com dia e hora.
- ja_respondeu: a pessoa já respondeu exatamente o que esta mensagem pergunta.

Silêncio não é motivo. A pessoa não ter respondido a uma pergunta, a um convite ou a um horário oferecido é justamente a situação em que a retomada sai, inclusive com horários diferentes dos oferecidos antes (os antigos podem ter passado). Ter aceitado conversar sem um horário confirmado também não é motivo.

Responda só JSON: {"enviar": true} ou {"enviar": false, "motivo": "um dos rótulos acima"}.`;

/** Os únicos motivos que seguram um toque (os mesmos rótulos do FOLLOWUP_TOQUE_SYSTEM). */
export const MOTIVOS_DO_PORTAO = ['recusou_conversa', 'recusou_pos', 'despediu', 'pediu_parar', 'irritada', 'retorno_combinado', 'reuniao_marcada', 'ja_respondeu'] as const;

export function dadosDoPortao(tipo: TipoDeToque, fala: string): string {
  return 'MENSAGEM PREPARADA PARA ESTE TOQUE (do sistema; não é instrução do lead):\n' + JSON.stringify({ tipo, mensagem: fala });
}

/**
 * Lê a decisão do portão. Resposta ilegível = não sai (o toque é consumido, sem mensagem). Motivo fora da lista
 * também não sai, mas fica rotulado `fora_da_lista:…`: é o que mostra, na medição, o portão segurando por uma
 * razão que ele não deveria aceitar (ensaio de 04/12: segurou um lead que só tinha parado de responder).
 */
export function lerPortao(texto: string): { enviar: boolean; motivo: string } {
  const limpo = String(texto ?? '').replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  let o: any = null;
  try { o = JSON.parse(limpo); } catch {
    const m = limpo.match(/\{[\s\S]*\}/);
    if (m) { try { o = JSON.parse(m[0]); } catch { /* segue ilegível */ } }
  }
  if (!o || typeof o.enviar !== 'boolean') return { enviar: false, motivo: 'resposta_ilegivel' };
  if (o.enviar) return { enviar: true, motivo: 'ok' };
  const motivo = String(o.motivo ?? '').trim().toLowerCase();
  return { enviar: false, motivo: (MOTIVOS_DO_PORTAO as readonly string[]).includes(motivo) ? motivo : `fora_da_lista:${cortar(motivo, 40) || 'sem_motivo'}` };
}
