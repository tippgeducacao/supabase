// Objeções por tipo (04/12/2026, decisão do usuário; chave de ensaio `objecoes_por_tipo`).
//
// O que havia: a resposta de uma objeção morava em três lugares. A base `rag_ppg_voyage` (75 linhas, mas só
// 12 respostas diferentes, uma por tipo, buscadas por semelhança no Voyage, que já filtrava pelo tipo: a busca
// não escolhia nada e era um ponto de falha), três textos fixos em `objecoesAprovadas.ts` e duas instruções em
// `regrasV2.ts` que substituíam a base. Cada texto era uma fala pronta com a explicação do monitor e uma
// pergunta própria no fim. No teste real de 03/12 a explicação saiu três vezes e uma resposta levou duas
// perguntas, porque outra ferramenta também mandava perguntar.
//
// O que passa a ser: uma tabela, `sdr_objecoes`, com UMA linha por objeção, lida direto pela chave. A linha
// guarda o argumento separado da explicação da reunião e do CTA. Quem monta a resposta é este arquivo, com
// os fatos da conversa:
//  - a explicação da reunião só entra se o convite ainda não foi feito;
//  - a resposta SEMPRE termina em um CTA, e só um: o horário já oferecido que ainda vale, ou o CTA da linha.
// Com reunião já marcada não há CTA de agenda: o argumento vai sozinho.
import { followupDosHorarios } from './agendaEscolhida.ts';
import type { Msg } from './historico.ts';

export const CHAVE_OBJECOES_POR_TIPO = 'objecoes_por_tipo';
export const TABELA_OBJECOES = 'sdr_objecoes';

/**
 * Como a linha termina. 'convite' (padrão): o CTA chama para a reunião e vira o horário oferecido quando há um.
 * 'pergunta': a pergunta da linha vai sempre, sem horário nem explicação da reunião (ex.: "vc busca outra área?").
 * 'despedida': não há convite; a última frase só deixa a porta aberta.
 * 'horarios' (10/12/2026, pedido do Gustavo): a resposta já termina nos horários conferidos na agenda, em vez de
 * perguntar "quer que eu veja um horário?" e gastar uma ida e volta. O CTA da linha só sai quando a agenda não
 * devolve horário. Na rodada do áudio de abertura não há CTA: o áudio e os horários saem logo depois.
 */
export type FechoDaObjecao = 'convite' | 'pergunta' | 'despedida' | 'horarios';
export type LinhaDaObjecao = { chave: string; argumento: string; sobre_a_reuniao: string | null; cta: string; fecho?: FechoDaObjecao };

export const CHAVE_OBJECAO_OUTRA_POS = 'objecao_outra_pos';
/** "O preço vai subir?", "quando reajusta?": tipo próprio, com a linha de mesmo nome em sdr_objecoes (10/12/2026). */
export const TIPO_PERGUNTA_REAJUSTE = 'pergunta_reajuste';
/** "A reunião já é pra fechar?", "é pra fazer a matrícula?" (10/12/2026, resposta do Gustavo: se gostar e couber, sim; sem obrigação). */
export const TIPO_PERGUNTA_MATRICULA = 'pergunta_matricula_na_reuniao';
/** Perguntas com linha própria em sdr_objecoes, lidas direto pela chave. Sem a linha, o tipo de antes. */
export const PERGUNTAS_COM_LINHA_PROPRIA: Record<string, string> = { [TIPO_PERGUNTA_REAJUSTE]: 'pergunta_condicao', [TIPO_PERGUNTA_MATRICULA]: 'objecao_duvida' };

/**
 * "Outra pós" é um tipo próprio, com a situação lida pela IA na conversa (09/12/2026, desenho aprovado pelo Gustavo).
 * Antes a IA rotulava "já faço outra pós" como dúvida e o código trocava a resposta procurando frases exatas na
 * fala: em 48h a linha de dúvida ("vou ser sincero: o quanto vale depende…") saiu 26 vezes, as 26 para quem tinha
 * dito que já faz, já fez ou já fechou outra pós ("já assinei com outra instituição").
 */
export const TIPOS_OUTRA_POS = ['outra_pos_cursando', 'outra_pos_depois_de_terminar', 'outra_pos_fechou_em_outra', 'outra_pos_ja_concluiu'] as const;
export const ehOutraPos = (tipo: string) => (TIPOS_OUTRA_POS as readonly string[]).includes(tipo);

/**
 * A linha de cada situação. Cursando: uma tentativa com o argumento da rotina; se ele já ouviu e recusou, despedida.
 * Fechou a mesma pós em outro lugar: despedida, sem argumento. Já concluiu uma pós: pergunta se busca outra área.
 * Com a chave `outra_pos_retorno`, quem decide antes é outraPosEmAndamento.ts; aqui, "só depois de terminar" vale como cursando.
 */
export function chaveDaOutraPos(tipo: string, vezesCursando: number): string {
  if (tipo === 'outra_pos_depois_de_terminar') return chaveDaOutraPos('outra_pos_cursando', vezesCursando);
  if (tipo === 'outra_pos_cursando') return vezesCursando > 1 ? 'outra_pos_fechou_em_outra' : 'objecao_rotina_estudo';
  return tipo;
}

export type SituacaoDaObjecao = {
  /** O convite para a conversa com o monitor já foi feito nesta conversa (etapa.ts). */
  conviteFeito: boolean;
  /** Há reunião marcada para o lead. */
  reuniaoMarcada: boolean;
  historico: readonly Msg[];
  agora: number;
  /** Fecho 'horarios': a frase com os horários conferidos agora na agenda ("tenho hoje às 17h30 ou..."). Vazio = a agenda não devolveu. */
  fechoDaAgenda?: string;
  /** O áudio de abertura sai nesta rodada, e com ele os horários. */
  audioPrevisto?: boolean;
};

/**
 * Adiamento pela situação (09/12/2026, desenho aprovado pelo Gustavo). A linha única ("não garanto que essa condição
 * dure muito tempo. vc consegue me dar um retorno até quando?") saiu 75 vezes em 50h e rendeu 9 reuniões: serve a
 * quem disse "vou pensar" sem prazo. Em cerca de 15 o lead já tinha dito o prazo ("vou deixar pra 2027") e em cerca
 * de 5 tinha contado um problema ("estou grávida e quase tendo meu bebê", "cidade sob alagamento").
 * objecao_adiamento segue sendo o "vou pensar" sem prazo nem motivo; estas duas são as outras situações.
 */
export const CHAVE_ADIAMENTO_POR_SITUACAO = 'adiamento_por_situacao';
export const TIPOS_ADIAMENTO_POR_SITUACAO = ['adiamento_com_prazo', 'adiamento_motivo_pessoal'] as const;
export const ehAdiamentoPorSituacao = (tipo: string) => (TIPOS_ADIAMENTO_POR_SITUACAO as readonly string[]).includes(tipo);
/** Vai na frente da instrução de adiamento_com_prazo: o retorno em dias tem ferramenta própria. */
export const INSTRUCAO_PRAZO_CURTO = 'Ele já disse quando volta a falar: não pergunte o prazo de novo e não fale que a condição pode acabar. '
  + 'Prazo de até 7 dias: em vez do texto abaixo, chame agendar_retorno tipo=analise com os dias dele e confirme a data que a ferramenta devolver. '
  + 'Prazo maior que 7 dias (mês que vem, ano que vem):';

export type OrigemDoCta = 'horario_oferecido' | 'da_objecao' | 'sem_cta_reuniao_marcada' | 'pergunta_da_linha' | 'despedida'
  | 'horario_da_agenda' | 'horarios_no_audio' | 'horario_recusado';

/**
 * Objeção de tempo depois de uma oferta de horário: o lead está dizendo que aqueles horários não servem. O horário
 * oferecido não pode ser o CTA (11/12/2026, conversa real: ofereceu 10h e 13h30, o lead respondeu "nenhum desses
 * horários eu consigo hoje, trabalho das 12h até as 17h" e ouviu "hoje às 10h ou 13h30 ainda estão livres"; havia
 * 17h e 17h30 na agenda e ninguém consultou). Fecha na pergunta do período da linha, e a instrução manda consultar a
 * agenda na janela que ele disse.
 */
export const CHAVE_OBJECAO_TEMPO = 'objecao_tempo';

/**
 * A chave da linha: o tipo da objeção, com as variações que dependem do que o lead escreveu e, no dinheiro, do
 * que ele recebeu.
 *
 * Valor visto é fato, não palavra (08/12/2026, teste real do pedido de valor). Antes a linha "esse valor que vc
 * viu é o integral" saía sempre que a fala citava valor, caro ou orçamento. Um lead que tinha pedido o valor e
 * recebido só a condição com o valor de 2026 escreveu "vê se está dentro do meu orçamento" e ouviu "esse valor que vc viu",
 * sem ter visto valor nenhum. O valor integral chega ao lead pelo cronograma: quem fala de valor sem ter
 * recebido o cronograma vai para a linha `objecao_financeira_valor_nao_visto`.
 */
export function chaveDaObjecao(tipo: string, opcoes: {
  dorFinanceira: boolean;
  /** A fala cita valor, preço, caro, orçamento (objecoesAprovadas.falaDoValorVisto). */
  falaDeValor: boolean;
  /** O cronograma, que traz o valor integral, já foi enviado a este lead (ficha). */
  cronogramaEnviado: boolean;
  rotinaDeEstudo: boolean;
}): string {
  if (opcoes.dorFinanceira || tipo === 'objecao_financeira') {
    if (!opcoes.falaDeValor) return 'objecao_financeira_sem_dinheiro';
    return opcoes.cronogramaEnviado ? 'objecao_financeira_valor_visto' : 'objecao_financeira_valor_nao_visto';
  }
  if (['objecao_tempo', 'objecao_adiamento', 'objecao_duvida'].includes(tipo) && opcoes.rotinaDeEstudo) return 'objecao_rotina_estudo';
  return tipo;
}

const junta = (...partes: Array<string | null | undefined>) => partes.map((p) => String(p ?? '').trim()).filter(Boolean).join(' ');

/** A resposta montada: argumento, explicação da reunião quando cabe, e um CTA no fim. */
export function respostaDaObjecao(linha: LinhaDaObjecao, s: SituacaoDaObjecao): { texto: string; cta: string; origem_cta: OrigemDoCta; explicou_reuniao: boolean } {
  if (linha.fecho === 'despedida' || linha.fecho === 'pergunta') {
    const cta = linha.cta.trim();
    return { texto: junta(linha.argumento, cta), cta, origem_cta: linha.fecho === 'despedida' ? 'despedida' : 'pergunta_da_linha', explicou_reuniao: false };
  }
  const explicou = !s.conviteFeito && !s.reuniaoMarcada && Boolean(linha.sobre_a_reuniao?.trim());
  const corpo = junta(linha.argumento, explicou ? linha.sobre_a_reuniao : null);
  if (s.reuniaoMarcada) return { texto: corpo, cta: '', origem_cta: 'sem_cta_reuniao_marcada', explicou_reuniao: explicou };
  const oferecido = followupDosHorarios(s.historico, '', s.agora);
  const recusado = Boolean(oferecido) && linha.chave === CHAVE_OBJECAO_TEMPO;
  const doHorario = recusado ? '' : oferecido;
  const daAgenda = oferecido ? '' : String(s.fechoDaAgenda ?? '').trim();
  // Rodada do áudio de abertura: o convite e os horários são dele, em qualquer linha de convite. Duas perguntas
  // seguidas ("quer acessar essa condição ou não?" e, depois do áudio, "qual fica melhor pra vc?") saíram no teste de 10/12.
  if (daAgenda && s.audioPrevisto) return { texto: corpo, cta: '', origem_cta: 'horarios_no_audio', explicou_reuniao: explicou };
  if (daAgenda && linha.fecho === 'horarios') return { texto: junta(corpo, daAgenda), cta: daAgenda, origem_cta: 'horario_da_agenda', explicou_reuniao: explicou };
  const cta = doHorario || linha.cta.trim();
  return { texto: junta(corpo, cta), cta, origem_cta: doHorario ? 'horario_oferecido' : recusado ? 'horario_recusado' : 'da_objecao', explicou_reuniao: explicou };
}

/** A linha fecha nos horários e ainda falta consultar a agenda? (sem reunião marcada e sem horário oferecido que ainda valha) */
export function precisaDaAgenda(linha: LinhaDaObjecao, s: Pick<SituacaoDaObjecao, 'reuniaoMarcada' | 'historico' | 'agora' | 'audioPrevisto'>): boolean {
  const convida = linha.fecho === 'horarios' || (s.audioPrevisto === true && (linha.fecho ?? 'convite') === 'convite');
  return convida && !s.reuniaoMarcada && !followupDosHorarios(s.historico, '', s.agora);
}

/** Vai junto da resposta. O CTA é a pergunta da rodada: outra ferramenta não soma uma segunda. */
export function instrucaoDaObjecao(origem: OrigemDoCta): string {
  const base = 'Resposta aprovada pelo comercial para esta objeção: responda ao lead com este texto e as mesmas informações. '
    + 'Pode abrir com uma reação curta ao que ele acabou de dizer, mas não tire o argumento e não acrescente valor ou condição que o texto não traz.';
  if (origem === 'despedida') return 'Ele já decidiu por outra pós: despeça-se com este texto, sem argumento, sem pergunta e sem oferecer horário ou material.';
  if (origem === 'pergunta_da_linha') return `${base} A última frase do texto é a pergunta desta resposta: termine nela, sem oferecer horário e sem fazer uma segunda pergunta.`;
  if (origem === 'sem_cta_reuniao_marcada') return `${base} A reunião dele já está marcada: não ofereça horário nem convide de novo.`;
  if (origem === 'horarios_no_audio') return `${base} Logo depois da sua resposta o sistema envia o áudio de abertura e dois horários conferidos na agenda: termine no texto, sem convite, sem horário e sem pergunta.`;
  if (origem === 'horario_da_agenda') return `${base} A última frase traz os horários conferidos agora na agenda: termine nela, com os mesmos horários, sem trocar por outra pergunta e sem fazer uma segunda. Não consulte a agenda de novo para repetir a oferta.`;
  if (origem === 'horario_recusado') return `${base} Os horários oferecidos antes não servem para ele: não repita nenhum. `
    + 'Se a fala dele diz quando pode ou quando não pode ("trabalho das 12h às 17h", "só à noite", "amanhã cedo"), chame consulta_disponibilidade '
    + 'nessa janela (horario_inicio_desejado ou periodo_desejado, e data_desejada se ele disse o dia) e feche com os horários que voltarem, no lugar '
    + 'da pergunta do texto. Se ele não disse quando pode, termine na pergunta do texto, sem fazer uma segunda.';
  return `${base} A última frase do texto é a pergunta desta resposta: termine nela, sem trocar por outra e sem fazer uma segunda pergunta.`
    + (origem === 'horario_oferecido' ? ' O horário citado já foi conferido na agenda: não chame consulta_disponibilidade para repetir a oferta.' : '');
}

/** Lê a linha da objeção. null = não há linha ativa para a chave (a consulta segue pelo caminho antigo). */
export async function carregarObjecao(supabase: { from: (t: string) => any }, chave: string): Promise<LinhaDaObjecao | null> {
  const { data, error } = await supabase.from(TABELA_OBJECOES).select('chave, argumento, sobre_a_reuniao, cta, fecho')
    .eq('chave', chave).eq('ativo', true).maybeSingle();
  if (error) throw new Error(`${TABELA_OBJECOES}: ${error.message}`);
  if (!data?.argumento || !data?.cta) return null;
  return data as LinhaDaObjecao;
}
