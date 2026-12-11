// Horário no envio do cronograma (03/12/2026, decisão do usuário; chave de ensaio `horario_no_envio`).
//
// O que havia: depois de enviar o cronograma, o retorno da ferramenta mandava a IA emendar a explicação da
// condição ("é somente com o monitor no meet, são 10 minutos") e, em outra volta do modelo, consultar a agenda.
// Num teste real a mesma explicação saiu três vezes seguidas, porque vinha de três lugares (bloco da etapa,
// base de objeções e este retorno) e o "sem repetir uma explicação já dada" era só um pedido ao modelo.
//
// O que passa a ser: a própria ferramenta consulta a agenda, em código, e o retorno traz UM horário real (o
// próximo livre) com a pergunta pronta: "quer garantir o horário das 17h de hoje com o monitor?". A explicação
// da condição sai do retorno. O horário vai em `slots_raw`, o mesmo campo da consulta_disponibilidade: é dele
// que a trava de horário e o confirmar_agendamento leem o que foi oferecido.
//
// Quando NÃO oferece (decidido aqui, não pelo modelo): já há reunião marcada, a formação foi reprovada, é
// reenvio de um cronograma já enviado, ou a agenda não devolveu horário. A recusa da reunião pelo lead não é
// fato que o código tenha: essa condição continua escrita no retorno, em uma frase.
import type { FusoDoLead } from './fusoDoLead.ts';
import { instrucaoResultadoMaterial, PERGUNTA_CONVITE_SEM_HORARIO, statusMaterial } from '../_shared/resultadoEnvioMaterial.ts';

export const CHAVE_HORARIO_NO_ENVIO = 'horario_no_envio';

export type HorarioDaAgenda = { data: string; dia_semana: string; horario: string; display: string; vendedor_id: unknown; vendedor_nome: unknown;
  /** O fuso que o DDD do lead sugere (fusoDoLead.ts): a agenda põe, e as falas de horário leem daqui. */
  fuso?: FusoDoLead };
export type SituacaoDoEnvio = {
  /** Há reunião marcada para o lead. */
  reuniaoMarcada: boolean;
  /** A verificação de formação do curso atual reprovou. */
  formacaoReprovada: boolean;
  /** O cronograma já tinha sido enviado antes nesta conversa (isto é um reenvio). */
  reenvio: boolean;
  /** O próximo horário livre da agenda; null = agenda sem horário ou consulta com falha. */
  horario: HorarioDaAgenda | null;
  /** Hoje em Brasília (ISO, só a data), para dizer "hoje" e "amanhã". */
  hojeIso: string;
};

const SO_O_ENVIO = ' Diga só a fala do envio e pare: não convide nem ofereça horário nesta resposta.';
const SE_RECUSOU = ' Se ele acabou de recusar a conversa com o monitor e só quis o material, diga só a fala do envio e pare.';
const SEM_REPETIR = ' Não explique de novo a condição promocional nem como é a conversa com o monitor.';

function isoMaisUm(iso: string): string {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
}

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
/** Um slot cru (data + "HH:MM" + vendedor) no formato da agenda: com o dia da semana e a hora como se fala. */
export function horarioDeSlot(s: { data: string; horario: string; vendedor_id: unknown; vendedor_nome?: unknown; fuso?: FusoDoLead }): HorarioDaAgenda {
  const [a, m, d] = s.data.split('-').map(Number);
  const [h, min] = s.horario.split(':');
  return { data: s.data, dia_semana: DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()], horario: s.horario,
    display: `${Number(h)}h${min && min !== '00' ? min : ''}`, vendedor_id: s.vendedor_id, vendedor_nome: s.vendedor_nome ?? '',
    ...(s.fuso ? { fuso: s.fuso } : {}) };
}

/** "17h de hoje", "9h30 de amanhã" ou "14h de segunda-feira, dia 07/12". */
export function quandoDoHorario(h: HorarioDaAgenda, hojeIso: string): string {
  if (h.data === hojeIso) return `${h.display} de hoje`;
  if (h.data === isoMaisUm(hojeIso)) return `${h.display} de amanhã`;
  const [, mes, dia] = h.data.split('-');
  return `${h.display} de ${h.dia_semana}, dia ${dia}/${mes}`;
}

export function perguntaDoHorario(h: HorarioDaAgenda, hojeIso: string): string {
  return `quer garantir o horário das ${quandoDoHorario(h, hojeIso)} com o monitor?`;
}

/** O passo seguinte ao envio, já decidido. `oferecido` = o horário que entra em `slots_raw`.
 * O motivo vai no retorno que o modelo lê: "horario_a_oferecer", e não "oferecido", porque "oferecido" foi lido
 * como "o lead já recebeu a oferta" e a rodada terminou sem texto (2 de 9 ensaios em 03/12/2026). */
export function passoDepoisDoEnvio(s: SituacaoDoEnvio): { texto: string; oferecido: HorarioDaAgenda | null; motivo: string } {
  if (s.reuniaoMarcada) return { texto: ' Já existe reunião marcada para este lead.' + SO_O_ENVIO, oferecido: null, motivo: 'reuniao_marcada' };
  if (s.formacaoReprovada) return { texto: ' A formação deste lead não foi aprovada para esta pós.' + SO_O_ENVIO, oferecido: null, motivo: 'formacao_reprovada' };
  if (s.reenvio) {
    return { texto: ' Este é um reenvio: o cronograma já tinha sido enviado antes. Depois da fala do envio, pergunte só se ele conseguiu abrir e aguarde.',
      oferecido: null, motivo: 'reenvio' };
  }
  if (!s.horario) {
    return { texto: ` Em seguida, feche com a pergunta: "${PERGUNTA_CONVITE_SEM_HORARIO}"` + SEM_REPETIR + SE_RECUSOU, oferecido: null, motivo: 'sem_horario' };
  }
  const h = s.horario;
  return {
    texto: ` Em seguida, feche com esta pergunta, sem trocar o horário: "${perguntaDoHorario(h, s.hojeIso)}"` + SEM_REPETIR + SE_RECUSOU
      + ' Este horário acabou de ser conferido na agenda: não chame consulta_disponibilidade nesta resposta. É um horário só; se ele não puder, consulte a agenda no dia ou período que ele disser.'
      + ' O lead ainda não recebeu esta pergunta: é você quem escreve a fala do envio e a pergunta agora.'
      + `\nHorário que a agenda devolveu agora para a conversa com o monitor (Brasília):\n- ${h.display} de ${h.dia_semana}, dia ${h.data} (vendedor_id: ${h.vendedor_id}, nome: ${h.vendedor_nome})\n`,
    oferecido: h, motivo: 'horario_a_oferecer',
  };
}

/** O retorno do envio com o passo seguinte já decidido. Envio que não saiu volta como veio. */
export function retornoComHorario(retorno: Record<string, unknown>, s: SituacaoDoEnvio): Record<string, unknown> {
  if (retorno.cronograma_enviado !== true) return retorno;
  const passo = passoDepoisDoEnvio(s);
  return {
    ...retorno,
    resultado: instrucaoResultadoMaterial(statusMaterial(retorno.cronograma_status ?? 'aceito'), false, { proximoPasso: passo.texto }),
    horario_no_envio: passo.motivo,
    ...(passo.oferecido ? { slots_raw: [{ data: passo.oferecido.data, dia_semana: passo.oferecido.dia_semana, horario: passo.oferecido.horario,
      vendedor_id: passo.oferecido.vendedor_id, vendedor_nome: passo.oferecido.vendedor_nome }] } : {}),
  };
}
