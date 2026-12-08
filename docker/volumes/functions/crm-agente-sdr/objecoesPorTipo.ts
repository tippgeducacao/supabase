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

export type LinhaDaObjecao = { chave: string; argumento: string; sobre_a_reuniao: string | null; cta: string };

export type SituacaoDaObjecao = {
  /** O convite para a conversa com o monitor já foi feito nesta conversa (etapa.ts). */
  conviteFeito: boolean;
  /** Há reunião marcada para o lead. */
  reuniaoMarcada: boolean;
  historico: readonly Msg[];
  agora: number;
};

export type OrigemDoCta = 'horario_oferecido' | 'da_objecao' | 'sem_cta_reuniao_marcada';

/**
 * A chave da linha: o tipo da objeção, com as variações que dependem do que o lead escreveu e, no dinheiro, do
 * que ele recebeu.
 *
 * Valor visto é fato, não palavra (08/12/2026, teste real do pedido de valor). Antes a linha "esse valor que vc
 * viu é o integral" saía sempre que a fala citava valor, caro ou orçamento. Um lead que tinha pedido o valor e
 * recebido só a condição do lote escreveu "vê se está dentro do meu orçamento" e ouviu "esse valor que vc viu",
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
  const explicou = !s.conviteFeito && !s.reuniaoMarcada && Boolean(linha.sobre_a_reuniao?.trim());
  const corpo = junta(linha.argumento, explicou ? linha.sobre_a_reuniao : null);
  if (s.reuniaoMarcada) return { texto: corpo, cta: '', origem_cta: 'sem_cta_reuniao_marcada', explicou_reuniao: explicou };
  const doHorario = followupDosHorarios(s.historico, '', s.agora);
  const cta = doHorario || linha.cta.trim();
  return { texto: junta(corpo, cta), cta, origem_cta: doHorario ? 'horario_oferecido' : 'da_objecao', explicou_reuniao: explicou };
}

/** Vai junto da resposta. O CTA é a pergunta da rodada: outra ferramenta não soma uma segunda. */
export function instrucaoDaObjecao(origem: OrigemDoCta): string {
  const base = 'Resposta aprovada pelo comercial para esta objeção: responda ao lead com este texto e as mesmas informações. '
    + 'Pode abrir com uma reação curta ao que ele acabou de dizer, mas não tire o argumento e não acrescente valor ou condição que o texto não traz.';
  if (origem === 'sem_cta_reuniao_marcada') return `${base} A reunião dele já está marcada: não ofereça horário nem convide de novo.`;
  return `${base} A última frase do texto é a pergunta desta resposta: termine nela, sem trocar por outra e sem fazer uma segunda pergunta.`
    + (origem === 'horario_oferecido' ? ' O horário citado já foi conferido na agenda: não chame consulta_disponibilidade para repetir a oferta.' : '');
}

/** Lê a linha da objeção. null = não há linha ativa para a chave (a consulta segue pelo caminho antigo). */
export async function carregarObjecao(supabase: { from: (t: string) => any }, chave: string): Promise<LinhaDaObjecao | null> {
  const { data, error } = await supabase.from(TABELA_OBJECOES).select('chave, argumento, sobre_a_reuniao, cta')
    .eq('chave', chave).eq('ativo', true).maybeSingle();
  if (error) throw new Error(`${TABELA_OBJECOES}: ${error.message}`);
  if (!data?.argumento || !data?.cta) return null;
  return data as LinhaDaObjecao;
}
