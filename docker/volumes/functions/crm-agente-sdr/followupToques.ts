// Follow-up em três tipos de toque (04/12/2026, desenho do Gustavo; chave de ensaio `followup_toques`).
//
// O que havia: o follow-up perguntava "qual período costuma funcionar melhor…?" e "faz sentido procurar um
// horário…?" sem ter a agenda (1.290 envios em 14 dias, 21,78% de volta), e o toque de 15 minutos repetia a
// pergunta que a IA tinha acabado de fazer, só com a frase da oferta na frente (caso de 04/12: a mesma pergunta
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
// O toque não pede formação por conta própria (08/12/2026): quem pergunta é o agente principal, depois que o
// lead escolhe o horário.
// deno-lint-ignore-file no-explicit-any
import { fraseDoFuso, marcaDeBrasilia } from './fusoDoLead.ts';
import { cortar } from './textoSeguro.ts';
import { cabeNoPeriodo } from './periodosDaAgenda.ts';
import type { Msg } from './historico.ts';
import type { MapaCarreira } from './carreiraPos.ts';
import { jaPerguntou } from './aberturaMapa.ts';
import { horariosAindaValidos } from './agendaEscolhida.ts';
import { isoMaisDias } from './contexto.ts';
import { opcoesDeAgenda } from './travasDeterministicas.ts';
import { escopoDoMapa, idDaPergunta } from './followupMapa.ts';
import { horarioDeSlot, type HorarioDaAgenda } from './horarioNoEnvio.ts';
import { perguntaSemAbertura } from './perguntaDeConclusao.ts';

export const CHAVE_FOLLOWUP_TOQUES = 'followup_toques';

// O nome do lead vai de vez em quando, não em todo toque (11/12/2026, pedido do Gustavo; chave de ensaio
// `followup_nome_esporadico`). Todo toque abria com "Fulano, …": três, quatro mensagens seguidas começando pelo
// nome, e a conversa ficava com cara de robô. Com a chave, o nome abre só um toque a cada três (o 3º e o 6º do
// ciclo); os outros saem sem ele. A chamada "Fulano?" (followupFormacaoPendente.ts) é o próprio nome e não muda.
export const CHAVE_FOLLOWUP_NOME_ESPORADICO = 'followup_nome_esporadico';
export const NOME_A_CADA_TOQUES = 3;
/** O nome a usar neste toque: o do cadastro na vez dele, '' nas outras. */
export function nomeDaVez(nome: string, tentativa: number): string {
  return Number.isFinite(tentativa) && tentativa > 0 && Math.floor(tentativa) % NOME_A_CADA_TOQUES === 0 ? nome : '';
}
/** O que o modelo do toque lê no lugar do nome quando ele não é da vez. */
export const NOME_FORA_DA_VEZ = '(não use o nome da pessoa nesta mensagem)';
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

/** A pergunta da graduação já foi retomada por um toque neste ciclo? (followupFormacaoPendente.ts; `id` = ID_TOQUE_FORMACAO) */
export function formacaoRetomadaNoCiclo(jornada: any, desde: string | null | undefined, id: string): boolean {
  return registrosDoCiclo(jornada, desde).some((r) => r.escopo === ESCOPO_TOQUE && r.pergunta_id === id);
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
 *
 * `mesmoDia` (chave `horarios_do_mesmo_dia`, 11/12/2026): os dois horários são do dia do mais próximo. Oferecer
 * "hoje às 13h30 ou segunda às 10h" dá ao lead a saída de adiar três dias com ele na conversa. Outro dia só
 * entra quando o lead pede um dia ou período sem vaga: aí quem traz é a consulta da agenda, não esta escolha.
 * Dia com um horário só = um horário.
 */
export const CHAVE_HORARIOS_DO_MESMO_DIA = 'horarios_do_mesmo_dia';
export function escolherHorarios(horarios: readonly HorarioDaAgenda[], agora: number, folgaMin = 60, mesmoDia = false): HorarioDaAgenda[] {
  const futuros = horarios
    .filter((h) => Number.isFinite(inicioDe(h)) && inicioDe(h) - agora > folgaMin * 60_000)
    .sort((a, b) => inicioDe(a) - inicioDe(b))
    .filter((h, i, lista) => lista.findIndex((x) => x.data === h.data && x.horario === h.horario) === i);
  const primeiro = futuros[0];
  if (!primeiro) return [];
  const resto = futuros.filter((h, i) => i > 0 && (!mesmoDia || h.data === primeiro.data));
  const segundo = (mesmoDia ? undefined : resto.find((h) => h.data !== primeiro.data))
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
  /**
   * A verificação de compatibilidade deixou uma pergunta sem resposta (etapa.ts, perguntaPendenteDaFormacao):
   * a mensagem leva essa pergunta, como a função a escreveu. Sem ela o toque não fala de formação.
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
  const formacao = o.perguntaFormacao?.trim() ? ` e só me confirma: ${perguntaSemAbertura(o.perguntaFormacao)}` : '';
  // Lead com DDD de outro fuso (fusoDoLead.ts): o horário é de Brasília e o de lá vai como condição.
  const brasilia = marcaDeBrasilia(o.horarios);
  const fuso = fraseDoFuso(o.horarios);
  if (o.reoferta) {
    return `${quem}ainda tenho ${lista}${brasilia} pra sua conversa com o monitor. ${fuso}${o.horarios.length === 1 ? 'consegue nesse horário?' : 'consegue em algum desses?'}${formacao}`;
  }
  if (o.conviteFeito) return `${quem}pra sua conversa com o monitor tenho ${lista}${brasilia}. ${fuso}${pergunta}${formacao}`;
  return `${quem}consigo te apresentar ${o.pos || 'a pós'} numa conversa rápida no meet com o monitor. tenho ${lista}${fuso ? `${brasilia}. ${fuso}` : ', '}${pergunta}${formacao}`;
}

export type AgendaConsultada = { situacao: string; horarios: HorarioDaAgenda[]; horarios_do_mesmo_dia?: boolean };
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
    const fala = falaDoHorario({ horarios, hojeIso, nome: o.nome, pos: o.pos, conviteFeito: o.conviteFeito, perguntaFormacao: o.perguntaFormacao, reoferta });
    return fala ? { fala, horarios, daAgenda } : null;
  };
  const jaOferecidos = escolherHorarios(horariosAindaValidos(o.historico, o.agora, 60).map(horarioDeSlot), o.agora);
  if (jaOferecidos.length) {
    const ofertas = o.ofertasNoCiclo ?? 0;
    return ofertas >= 2 ? null : montar(jaOferecidos, false, ofertas === 1);
  }
  const agenda = await o.consultar();
  if (!agenda || agenda.situacao !== 'ok') return null;
  return montar(escolherHorarios(agenda.horarios, o.agora, 60, agenda.horarios_do_mesmo_dia === true), true);
}

// ── toque de horário pela agenda (10/12/2026, chave `toque_horario_na_agenda`) ──
// Caso de 10/12: o lead disse "só consigo às 17h", a IA consultou a agenda e ofereceu 18h ou 18h30, e 17
// minutos depois o toque mandou "tenho hoje às 14h30 ou 18h". Três causas, as três aqui:
//  1. o toque montava a oferta com horários antigos da conversa (o 14h30 era de um toque anterior), sem
//     consultar a agenda. Agora consulta sempre;
//  2. a restrição do lead não era lida. Ela já chega à agenda pela IA, como entrada da consulta
//     (horario_inicio_desejado ou periodo_desejado): o toque lê a última consulta da IA e só oferece o que
//     cabe nela, hoje ou nos dias seguintes. Vale até a IA consultar de outro jeito;
//  3. a oferta da IA não contava como oferta: o 1º toque saía 15 minutos depois dela. Agora o toque de horário
//     espera ESPERA_APOS_OFERTA_MIN e sai como reoferta (o trecho da espera fica no followup.ts).
export const CHAVE_TOQUE_HORARIO_NA_AGENDA = 'toque_horario_na_agenda';
export const ESPERA_APOS_OFERTA_MIN = 120;
/** As consultas que o próprio toque registra no histórico: não dizem nada sobre o que o lead pediu. */
export const PREFIXO_CONSULTA_DO_TOQUE = 'toolu_followup_';
/** Hoje e os dois dias seguintes, como a consulta do agente principal. */
const DIAS_A_CONFERIR = 3;

/** `dia` (28/12/2026): o dia que o lead pediu, quando ainda está por vir. O toque não oferece nada antes dele. */
export type RestricaoDoLead = { aPartirDe?: string; periodo?: 'manha' | 'tarde' | 'noite'; dia?: string };
export type PedidoDeAgenda = { data_desejada?: string; horario_inicio_desejado?: string; periodo_desejado?: string };

/**
 * O recorte que a IA passou à agenda na última consulta dela (o que o lead pediu). null = sem recorte.
 * Com `hojeIso`, lê também o dia: o lead dizia "amanhã", a IA oferecia amanhã e o toque voltava com "tenho hoje".
 * Dia de hoje ou passado não restringe nada. Consultou mais de um dia de uma vez: vale o mais próximo.
 */
export function restricaoDoLead(historico: readonly Msg[], hojeIso?: string): RestricaoDoLead | null {
  for (let i = historico.length - 1; i >= 0; i--) {
    const m = historico[i];
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
    const consultas = m.content.filter((b: any) => b?.type === 'tool_use' && b.name === 'consulta_disponibilidade'
      && !String(b.id ?? '').startsWith(PREFIXO_CONSULTA_DO_TOQUE));
    const consulta = consultas.at(-1);
    if (!consulta) continue;
    const primeiroDia = consultas.map((b: any) => String(b.input?.data_desejada ?? '').trim()).filter((d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort()[0];
    const dia = hojeIso && primeiroDia > hojeIso ? { dia: primeiroDia } : null;
    const hora = /^(\d{1,2}):(\d{2})/.exec(String(consulta.input?.horario_inicio_desejado ?? '').trim());
    if (hora && Number(hora[1]) < 24 && Number(hora[2]) < 60) return { aPartirDe: `${hora[1].padStart(2, '0')}:${hora[2]}`, ...dia };
    const periodo = String(consulta.input?.periodo_desejado ?? '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return periodo === 'manha' || periodo === 'tarde' || periodo === 'noite' ? { periodo, ...dia } : dia;
  }
  return null;
}

const minutosDe = (horario: string) => { const [h, m] = horario.split(':').map(Number); return h * 60 + m; };

/** O horário cabe no que o lead pediu? Os períodos são os da agenda (periodosDaAgenda.ts). */
export function cabeNaRestricao(horario: string, r: RestricaoDoLead | null): boolean {
  if (!r) return true;
  const t = minutosDe(horario);
  if (r.aPartirDe) return t >= minutosDe(r.aPartirDe);
  return r.periodo ? cabeNoPeriodo(t, r.periodo) : true;
}

/**
 * Prepara o toque de horário consultando a agenda agora. Com restrição do lead, confere dia a dia e fica com o
 * primeiro dia que tem horário dentro dela; horário fora dela nunca é oferecido. null = sem pós, agenda fora,
 * nada que caiba, ou a mesma oferta já saiu duas vezes neste ciclo (a da IA conta). Quando o lead pediu um dia, a
 * busca começa nele.
 */
export async function prepararToqueNaAgenda(o: {
  historico: readonly Msg[];
  agora: number;
  temPos: boolean;
  /** Ofertas de horário deste ciclo: os toques já enviados mais a oferta da IA, quando foi a última fala. */
  ofertasNoCiclo: number;
  restricao: RestricaoDoLead | null;
  consultar: (pedido: PedidoDeAgenda) => Promise<AgendaConsultada | null>;
} & Omit<OfertaDeHorario, 'horarios' | 'hojeIso' | 'reoferta'>): Promise<ToqueDeHorario | null> {
  if (!o.temPos) return null;
  const hojeIso = isoDeBrasilia(o.agora);
  let escolhidos: HorarioDaAgenda[] = [];
  const inicio = o.restricao?.dia ?? hojeIso;
  if (!o.restricao?.aPartirDe && !o.restricao?.periodo) {
    const agenda = await o.consultar(o.restricao?.dia ? { data_desejada: inicio } : {});
    if (!agenda || agenda.situacao !== 'ok') return null;
    escolhidos = escolherHorarios(agenda.horarios.filter((h) => h.data >= inicio), o.agora, 60, agenda.horarios_do_mesmo_dia === true);
  } else {
    const r = o.restricao;
    const recorte: PedidoDeAgenda = r.aPartirDe ? { horario_inicio_desejado: r.aPartirDe } : { periodo_desejado: r.periodo };
    for (let d = 0; d < DIAS_A_CONFERIR && !escolhidos.length; d++) {
      const dia = isoMaisDias(inicio, d);
      const agenda = await o.consultar({ data_desejada: dia, ...recorte });
      if (!agenda) return null;
      if (agenda.situacao !== 'ok') continue;
      // A consulta avança sozinha para outro período ou outro dia quando o pedido não tem vaga: aqui só vale
      // o que é do dia conferido e cabe no que o lead pediu.
      escolhidos = escolherHorarios(agenda.horarios.filter((h) => h.data === dia && cabeNaRestricao(h.horario, r)), o.agora);
    }
  }
  if (!escolhidos.length) return null;
  // O que o lead já viu nesta conversa (oferta da IA ou de um toque), ainda que a grade tenha mudado depois.
  const vistos = new Set((opcoesDeAgenda(o.historico) ?? []).map((h) => `${h.data} ${h.horario}`));
  const repetida = escolhidos.every((h) => vistos.has(`${h.data} ${h.horario}`));
  if (repetida && o.ofertasNoCiclo >= 2) return null;
  const fala = falaDoHorario({ horarios: escolhidos, hojeIso, nome: o.nome, pos: o.pos, conviteFeito: o.conviteFeito,
    perguntaFormacao: o.perguntaFormacao, reoferta: repetida && o.ofertasNoCiclo >= 1 });
  return fala ? { fala, horarios: escolhidos, daAgenda: true } : null;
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

export function dadosDoPortao(tipo: TipoDeToque | 'formacao' | 'figurinha', fala: string): string {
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
