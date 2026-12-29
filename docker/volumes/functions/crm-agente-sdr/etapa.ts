// Etapa do atendimento (03/12/2026, fase 1 do plano conjunto: ENXERGAR).
//
// Até aqui só dava para saber onde uma conversa parou lendo a conversa. Este módulo calcula a etapa a
// partir de três fatos e ela vai gravada em todo `rodada_fim` (eventos.ts, `aoFecharRodada`).
// Só observa: nenhuma fala, trava ou escolha de agente depende disto ainda (isso é a fase 2).
//
// A etapa é o primeiro fato que ainda falta:
//   abordagem        ninguém convidou para a conversa com o monitor
//   convite          houve convite NA CONVERSA (a IA respondendo o lead, ou um vendedor) e o lead ainda não pediu,
//                    escolheu nem propôs horário. Disparo antes de o lead falar não conta (fica em `convite_de`)
//   agendamento      o lead quer horário e a reunião ainda não existe
//   reuniao_marcada  há reunião de pé na agenda (ou criada nesta rodada)
// Formação NÃO é etapa: é condição (pendente, aprovada, reprovada) e só trava a criação da reunião.
// Preço, material, dúvida, objeção e ausência são desvios: não mudam a etapa.
//
// Limites conhecidos desta leitura (por texto, sem data nas mensagens):
//  · o ciclo só reinicia depois de uma reunião criada que não está mais de pé; cadastro novo e troca de
//    pós ainda não reiniciam (fase 7);
//  · "lead quer horário" é lido da fala (hora dita depois de um convite, pedido para marcar, período do
//    dia) ou de uma tentativa de criar a reunião; negativa com essas palavras ("não quero agendar") conta.
import type { Msg } from './historico.ts';
import { MARCADOR_ATENDIMENTO_HUMANO } from './historico.ts';
import { RE_CONVITE } from './followupPendencia.ts';
import { horariosDoLead, resultadosDeFerramenta } from './travasDeterministicas.ts';
import { querAgora } from './ligacaoViraReuniao.ts';

export type Etapa = 'abordagem' | 'convite' | 'agendamento' | 'reuniao_marcada';
export type Formacao = 'pendente' | 'aprovada' | 'reprovada';
/**
 * Quem convidou: a IA respondendo o lead, um vendedor, um disparo (campanha ou toque automático) ou a reunião
 * anterior (ele já teve reunião marcada e faltou: recontatoPorEtapa.ts).
 */
export type OrigemDoConvite = 'conversa' | 'vendedor' | 'disparo' | 'reuniao_anterior';
export type Fatos = { convite: boolean; leadQuerHorario: boolean; reuniaoMarcada: boolean };

export function etapaDosFatos(f: Fatos): Etapa {
  if (f.reuniaoMarcada) return 'reuniao_marcada';
  if (f.leadQuerHorario) return 'agendamento';
  if (f.convite) return 'convite';
  return 'abordagem';
}

export const textoDe = (m: Msg): string => typeof m?.content === 'string' ? m.content
  : Array.isArray(m?.content) ? m.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n') : '';

/** Fala de gente do lead: não é resultado de ferramenta, turno interno, resposta automática nem cabeçalho. */
export const ehFalaDoLead = (m: Msg, t: string) => m?.role === 'user' && Boolean(t.trim()) && !t.includes('AUTO_IGNORE')
  && !t.startsWith('[RESPOSTA AUTOM') && !t.startsWith('[início') && !t.startsWith('[CONTEXTO DO ATENDIMENTO');

// As frases do CONVITE DE AGENDA (contexto.ts, variantesConviteAgenda) são entregues pelo sistema à IA e não
// falam em meet nem em monitor. Medido em 03/12: 3 de 18 leads lidos como "abordagem" já tinham recebido um
// convite assim. São frases nossas, conhecidas: entram na leitura por texto exato, não por adivinhação.
const RE_CONVITE_DA_AGENDA = /procuro um encaixe|consigo te encaixar|consegue conversar\b|vejo um hor[aá]rio pra vc|hoje fica melhor (?:de manh[ãa]|[àa] tarde|[àa] noite)|cedo fica bom pra vc/i;
const ehConvite = (t: string) => RE_CONVITE.test(t) || RE_CONVITE_DA_AGENDA.test(t);

const RE_PEDE_PARA_MARCAR = /\b(?:agendar|agendamento|marcar|remarcar|reagendar)\b|\bque horas?\b|\bqual (?:o |seria o )?(?:melhor )?hor[aá]rio\b|\b(?:tem|teria|tem algum|outro) hor[aá]rio\b/i;
// "boa tarde" e "boa noite" não são período: só vale com a preposição.
const RE_PERIODO = /(?<![\p{L}])(?:de manh[ãa]|pela manh[ãa]|de tarde|[àa] tarde|de noite|[àa] noite|no per[ií]odo da)(?![\p{L}])/iu;

const criouReuniao = (m: Msg): boolean => resultadosDeFerramenta([m])
  .some((r) => typeof r.agendamento_id === 'string' && r.agendamento_id.length > 0);

const tentouCriar = (m: Msg): boolean => m?.role === 'assistant' && Array.isArray(m.content)
  && m.content.some((b: any) => b?.type === 'tool_use' && b.name === 'confirmar_agendamento');

// "Pode me ligar agora?" não tem hora nem período escrito, e a etapa ficava em convite, cujo texto não manda criar a
// reunião (28/12/2026). Quem já leu o pedido foi a IA, ao consultar a agenda
// com periodo_desejado=agora: a etapa usa esse fato em vez de mais uma expressão regular.
const procurouAgora = (m: Msg): boolean => m?.role === 'assistant' && Array.isArray(m.content)
  && m.content.some((b: any) => b?.type === 'tool_use' && b.name === 'consulta_disponibilidade' && querAgora(b.input));

/** A IA procurou "agora" na agenda respondendo a última fala do lead? */
export function pediuAgoraNestaRodada(historico: readonly Msg[]): boolean {
  for (let i = historico.length - 1; i >= 0; i--) {
    if (procurouAgora(historico[i])) return true;
    if (ehFalaDoLead(historico[i], textoDe(historico[i]))) return false;
  }
  return false;
}

function origemDoConvite(historico: readonly Msg[], i: number): OrigemDoConvite {
  if (textoDe(historico[i]).trimStart().startsWith(MARCADOR_ATENDIMENTO_HUMANO)) return 'vendedor';
  for (let j = i - 1; j >= 0; j--) {
    if (historico[j]?.role !== 'user') continue;       // outros pedaços da mesma resposta
    const u = textoDe(historico[j]);
    if (!u.trim()) continue;                            // resultado de ferramenta
    return ehFalaDoLead(historico[j], u) ? 'conversa' : 'disparo';
  }
  return 'disparo';
}

export type LeituraDaEtapa = {
  etapa: Etapa;
  convite: boolean;
  convite_de: OrigemDoConvite[];
  lead_quer_horario: boolean;
  /** null = a agenda não pôde ser lida (a etapa trata como sem reunião). */
  reuniao_marcada: boolean | null;
  formacao: Formacao;
  /** 1 no primeiro ciclo; soma 1 a cada reunião criada antes que não está mais de pé. */
  ciclo: number;
};

/**
 * A pergunta que a verificação de compatibilidade devolveu e que continua sem resposta: a última
 * verificação da conversa terminou em CONFIRMAR_CONCLUSAO. '' = nada pendente (ou outra verificação veio depois).
 */
export function perguntaPendenteDaFormacao(historico: readonly Msg[]): string {
  let pendente = '';
  for (const r of resultadosDeFerramenta(historico)) {
    if (!('compativel' in r) && !('pode_cursar' in r)) continue; // não é resultado da verificação
    pendente = r.output === 'CONFIRMAR_CONCLUSAO' && typeof r.pergunta === 'string' ? r.pergunta.trim() : '';
  }
  return pendente;
}

export function formacaoNaConversa(historico: readonly Msg[]): Formacao {
  let veredito: Formacao = 'pendente';
  for (const r of resultadosDeFerramenta(historico)) {
    const saida = String(r.output ?? '');
    if (r.compativel === true || saida === 'APROVADO') veredito = 'aprovada';
    else if (r.compativel === false || r.pode_cursar === false || saida.startsWith('REPROVADO')) veredito = 'reprovada';
  }
  return veredito;
}

/**
 * Lê a etapa do histórico. `falasDaRodada` são as falas enviadas nesta rodada, que ainda não estão no
 * histórico em memória: sem elas, o convite feito agora só apareceria se o lead respondesse.
 */
export function lerEtapa(
  historico: readonly Msg[],
  opcoes: { reuniaoMarcada: boolean | null; falasDaRodada?: readonly string[];
    /** Ele já teve reunião marcada e faltou (recontato): o convite já foi feito, a etapa não volta para a abordagem. */
    reuniaoAnterior?: boolean },
): LeituraDaEtapa {
  const falas = (opcoes.falasDaRodada ?? []).filter((f) => f.trim());
  const todas: Msg[] = falas.length ? [...historico, { role: 'assistant', content: falas.join('\n') }] : [...historico];
  const marcada = opcoes.reuniaoMarcada === true;
  // Ciclo: o que veio antes de uma reunião criada que não está mais de pé não conta para a etapa de agora.
  const criadas = todas.map((m, i) => criouReuniao(m) ? i : -1).filter((i) => i >= 0);
  const passadas = marcada ? criadas.slice(0, -1) : criadas;
  const inicio = passadas.length ? passadas[passadas.length - 1] + 1 : 0;
  const doCiclo = todas.slice(inicio);

  const origens: OrigemDoConvite[] = [];
  let primeiroConvite = -1;
  let querHorario = false;
  doCiclo.forEach((m, i) => {
    const t = textoDe(m);
    if (m?.role === 'assistant') {
      if (t.trim() && ehConvite(t)) {
        if (primeiroConvite < 0) primeiroConvite = i;
        const origem = origemDoConvite(doCiclo, i);
        if (!origens.includes(origem)) origens.push(origem);
      }
      if (tentouCriar(m) || procurouAgora(m)) querHorario = true;
      return;
    }
    if (!ehFalaDoLead(m, t)) return;
    if (RE_PEDE_PARA_MARCAR.test(t)) querHorario = true;
    else if (primeiroConvite >= 0 && (horariosDoLead(t).size > 0 || RE_PERIODO.test(t))) querHorario = true;
  });

  // Disparo não é convite da conversa (decisão de 03/12/2026): um template ou toque automático enviado antes
  // de o lead falar fica registrado em `convite_de`, mas não tira o lead da abordagem. Medido no dia: 39 de 116
  // rodadas lidas como "convite" tinham só o disparo, e o lead pulava as perguntas de carreira e a abertura.
  // É a mesma regra que o follow-up já seguia (followupPendencia.ts, conviteFeito, caso de 20/10/2026).
  // Se o lead responde ao disparo escolhendo um horário, isso conta: ele vai direto para agendamento.
  if (opcoes.reuniaoAnterior === true) origens.push('reuniao_anterior');
  const convite = origens.some((o) => o !== 'disparo');
  return {
    etapa: etapaDosFatos({ convite, leadQuerHorario: querHorario, reuniaoMarcada: marcada }),
    convite,
    convite_de: origens,
    lead_quer_horario: querHorario,
    reuniao_marcada: opcoes.reuniaoMarcada,
    formacao: formacaoNaConversa(todas),
    ciclo: passadas.length + 1,
  };
}

/**
 * A etapa de quem voltou depois de dias sem falar (contatoNovo.ts, 29/12/2026): convite e pedido de horário valem só do
 * contato de agora. Formação aprovada antes continua aprovada; reprovação antiga volta para a conferência, porque a de
 * prazo vence com o tempo. `contato` null = a conversa inteira, como sempre.
 */
export function etapaDoContato(historico: readonly Msg[], contato: readonly Msg[] | null, opcoes: Parameters<typeof lerEtapa>[1]): LeituraDaEtapa {
  if (!contato) return lerEtapa(historico, opcoes);
  const leitura = lerEtapa(contato, opcoes);
  return leitura.formacao === 'pendente' && formacaoNaConversa(historico) === 'aprovada' ? { ...leitura, formacao: 'aprovada' } : leitura;
}
