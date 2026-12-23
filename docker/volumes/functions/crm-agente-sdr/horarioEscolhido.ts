// O lead escolheu o horário e falta a formação: a fala desse momento é do código (08/12/2026).
//
// A ordem é do Gustavo e fica: horário primeiro, formação antes de criar a reunião. O que estava errado era a
// frase. Neste momento a instrução da IA era só "pergunte o dado que falta", e ela inventava o que vinha antes:
// "20h fica reservado pra conversa com o monitor", "fechado, 14h30 então", "te aguardamos hoje às 16:30". Nada
// estava reservado. Em 08/12, de 24 leads que disseram um horário e ouviram a pergunta da formação, 7 pararam
// de responder (o lead entende que já marcou).
//
// A frase aprovada (opção B): "pra eu fechar o agendamento da reunião das 17h30 de hoje, só me confirma: sua
// graduação em Medicina Veterinária está concluída?". Diz o horário, não diz que está reservado, e deixa claro
// que falta a resposta.
//
// Quem decide que é este o momento são DOIS, e os dois precisam concordar:
//   · a IA, que leu a conversa e resolveu perguntar a formação agora (ou a verificação de compatibilidade, que
//     devolveu a pergunta). "às 16h não consigo" tem hora e não é escolha: aí a IA não pergunta a formação;
//   · o código, que acha na fala do lead UM horário que foi oferecido e ainda vale, e a pergunta que falta.
// Com os dois, a fala que sai é a do código. Sem um deles, sai a da IA, como antes.
//
// Chave de ensaio `horario_escolhido_em_codigo`. Desligada, o código só registra o que faria (evento
// `horario_escolhido`, com a fala dele ao lado da fala da IA): é a sombra que valida a leitura antes de ligar.
import type { Msg } from './historico.ts';
import { horaNoFuso, type FusoDoLead } from './fusoDoLead.ts';
import { horariosAindaValidos } from './agendaEscolhida.ts';
import { perguntaSobreAGraduacao } from './avaliacaoPelaFicha.ts';
import { horarioDeSlot, quandoDoHorario } from './horarioNoEnvio.ts';
import { perguntaSemAbertura } from './perguntaDeConclusao.ts';
import { horariosDoLead, type OpcaoAgenda } from './travasDeterministicas.ts';

export const CHAVE_HORARIO_ESCOLHIDO = 'horario_escolhido_em_codigo';

export type MotivoFora =
  | 'sem_hora' | 'mais_de_uma_hora' | 'hora_nao_ofertada' | 'hora_em_mais_de_um_dia' | 'hora_em_dois_fusos'
  | 'reuniao_de_pe' | 'ia_nao_perguntou_formacao' | 'ficha_sem_pergunta' | 'lead_perguntou';

// A citação que o WhatsApp embute na resposta traz horas que o lead não disse (o disparo oferece
// "11:30h ou 18:00h" e a resposta vem como [Em resposta à mensagem: "…11:30h ou 18:00h…"] Confirmar).
const RE_CITACAO = /^\s*\[Em resposta à mensagem:\s*"[\s\S]*?"\]\s*/i;
const semCitacao = (fala: string) => String(fala ?? '').replace(RE_CITACAO, '');

const isoDeBrasilia = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/**
 * O horário que a fala do lead escolhe: UMA hora dita, que casa com UM horário oferecido que ainda vale.
 * "hoje" e "amanhã" na fala desempatam a mesma hora oferecida em dois dias, contados de quando ele falou (`faladoEm`):
 * a mensagem da noite é respondida no dia seguinte (mensagemDaNoite.ts).
 */
export function slotEscolhidoNaFala(historico: readonly Msg[], fala: string, agora: number, fuso?: FusoDoLead | null, faladoEm: number = agora): { slot: OpcaoAgenda } | { slot: null; motivo: MotivoFora } {
  const texto = semCitacao(fala);
  const horas = horariosDoLead(texto);
  if (!horas.size) return { slot: null, motivo: 'sem_hora' };
  if (horas.size > 1) return { slot: null, motivo: 'mais_de_uma_hora' };
  const unicos = new Map<string, OpcaoAgenda>();
  // Lead com DDD de outro fuso (fusoDoLead.ts): a hora dita pode ser a de Brasília ou a de lá.
  const emBrasilia = new Set<string>();
  const deLa = new Set<string>();
  for (const o of horariosAindaValidos(historico, agora, 0)) {
    const chave = `${o.data} ${o.horario}`;
    if (horas.has(o.horario)) { unicos.set(chave, o); emBrasilia.add(chave); }
    else if (horas.has(horaNoFuso(o.horario, fuso))) { unicos.set(chave, o); deLa.add(chave); }
  }
  let opcoes = [...unicos.values()];
  if (!opcoes.length) return { slot: null, motivo: 'hora_nao_ofertada' };
  // A mesma hora serve a um horário contado em Brasília e a outro contado de lá: quem desfaz é a IA, perguntando.
  if (emBrasilia.size && deLa.size) return { slot: null, motivo: 'hora_em_dois_fusos' };
  if (opcoes.length > 1) {
    const dito = semAcento(texto);
    const dia = /\bamanha\b/.test(dito) ? isoDeBrasilia(faladoEm + 86_400_000) : /\b(?:hoje|hj)\b/.test(dito) ? isoDeBrasilia(faladoEm) : '';
    if (dia) opcoes = opcoes.filter((o) => o.data === dia);
  }
  return opcoes.length === 1 ? { slot: opcoes[0] } : { slot: null, motivo: 'hora_em_mais_de_um_dia' };
}

// Palavras com que o lead escolhe um horário. O que sobra da fala, tiradas elas e a hora, é outro assunto.
const PALAVRAS_DA_ESCOLHA = new Set(('pode ser as a o e de da do das dos no na em pra para mim me eu vc voce hoje hj amanha dia '
  + 'segunda terca quarta quinta sexta sabado domingo feira manha tarde noite cedo entao ok okay sim fica ficaria bom boa melhor otimo '
  + 'perfeito show beleza blz fechado combinado certo prefiro quero queria vamos vou consigo da esse essa horario hora horas hrs hs h '
  + 'oi ola opa obrigado obrigada por favor pf tudo bem la pelas umas mesmo so ai ta esta marcar agendar marca agenda '
  + 'ser ent hr tb tambem').split(' '));

/**
 * O lead falou de outra coisa junto com a escolha? Aí a resposta é da IA: a frase fixa só serve a quem só escolheu.
 * Não depende de "?": em 09/12 um lead escreveu "15h" e "Manda localização pra mim", sem interrogação, e a frase
 * fixa apagaria a resposta da IA ("é online, pelo meet"). Qualquer palavra que sobra além da escolha é outro assunto.
 */
export function leadFalouDeOutraCoisa(fala: string): boolean {
  return semAcento(semCitacao(fala)).replace(/[\d:]+/g, ' ').split(/[^a-z]+/).some((p) => p && !PALAVRAS_DA_ESCOLHA.has(p));
}

/** "pra eu fechar o agendamento da reunião das 17h30 de hoje, só me confirma: sua graduação em … está concluída?" */
export function falaDoHorarioEscolhido(slot: OpcaoAgenda, hojeIso: string, pergunta: string): string {
  return `pra eu fechar o agendamento da reunião das ${quandoDoHorario(horarioDeSlot(slot), hojeIso)}, só me confirma: ${perguntaSemAbertura(pergunta)}`;
}

export type DecisaoDoHorarioEscolhido =
  | { cabe: true; slot: OpcaoAgenda; pergunta: string; fala: string }
  | { cabe: false; motivo: MotivoFora; slot?: OpcaoAgenda };

/**
 * A fala deste momento é a do código? Só quando: não há reunião de pé; a fala do lead escolhe um horário
 * oferecido; a IA perguntou a formação (ou a verificação devolveu a pergunta); a ficha tem a pergunta que
 * falta; e o lead não falou de outra coisa junto.
 */
export function decidirFalaDoHorarioEscolhido(o: {
  historico: readonly Msg[];
  falaDoLead: string;
  falaDaIa: string;
  agora: number;
  /** Quando o lead escreveu, se foi em outro dia (mensagemDaNoite.ts). */
  faladoEm?: number | null;
  reuniaoDePe: boolean;
  /** A pergunta que a verificação de compatibilidade devolveu nesta rodada (ctx.perguntaFormacaoPendente). */
  perguntaDaFuncao?: string | null;
  /** A pergunta de formação que falta pela ficha (pedidoDeValor.ts, perguntaDeFormacaoQueFalta). */
  perguntaDaFicha: () => string | null;
  fuso?: FusoDoLead | null;
}): DecisaoDoHorarioEscolhido {
  const escolha = slotEscolhidoNaFala(o.historico, o.falaDoLead, o.agora, o.fuso, o.faladoEm ?? o.agora);
  if (!escolha.slot) return { cabe: false, motivo: escolha.motivo };
  const slot = escolha.slot;
  if (o.reuniaoDePe) return { cabe: false, motivo: 'reuniao_de_pe', slot };
  const daFuncao = String(o.perguntaDaFuncao ?? '').trim();
  if (!daFuncao && !perguntaSobreAGraduacao(o.falaDaIa)) return { cabe: false, motivo: 'ia_nao_perguntou_formacao', slot };
  const pergunta = daFuncao || String(o.perguntaDaFicha() ?? '').trim();
  if (!pergunta) return { cabe: false, motivo: 'ficha_sem_pergunta', slot };
  // O motivo segue com o nome antigo para a medição dos eventos não quebrar em duas séries.
  if (leadFalouDeOutraCoisa(o.falaDoLead)) return { cabe: false, motivo: 'lead_perguntou', slot };
  return { cabe: true, slot, pergunta, fala: falaDoHorarioEscolhido(slot, isoDeBrasilia(o.agora), pergunta) };
}
