// O que o vendedor anotou na reunião chega à IA (01/12/2026, plano IA SDR; ideia do vídeo Sinch/Ci&T:
// "as anotações do atendente chegam a quem atende em seguida").
//
// Por quê: em 90 dias, 759 reuniões terminaram "compareceu e não comprou"; o vendedor preencheu resumo e
// objeções em 100% delas, e a IA voltou a falar com 22% desses leads em até 14 dias SEM ler nada disso
// (nenhum código do agente usava resumo_reuniao/objecoes_apresentadas). O lead repetia a objeção.
// Vai no bloco do fim (fora do cache), só com a chave `anotacoes_vendedor`, só da última reunião em que o
// lead COMPARECEU sem comprar, nos últimos 60 dias. Valores saem: preço e condição são do vendedor.

import { cortar } from './textoSeguro.ts';
import type { ReuniaoDoLead } from './reunioesDoLead.ts';

export type AnotacaoReuniao = { data_agendamento: string | null; resumo_reuniao: string | null; objecoes_apresentadas: string | null };

const JANELA_DIAS = 60;

/** A reunião cujas anotações valem: a mais recente com "compareceu e não comprou" nos últimos 60 dias. */
export function reuniaoComAnotacao(lista: readonly ReuniaoDoLead[] | null, agora: Date): ReuniaoDoLead | null {
  const limite = agora.getTime() - JANELA_DIAS * 86_400_000;
  return [...(lista ?? [])]
    .filter((r) => r.resultado_reuniao === 'compareceu_nao_comprou' && r.data_agendamento && Date.parse(r.data_agendamento) >= limite)
    .sort((a, b) => Date.parse(b.data_agendamento!) - Date.parse(a.data_agendamento!))[0] ?? null;
}

/** Texto limpo: uma linha, curto e sem valor (R$, números de 3+ dígitos). */
export function semValores(texto: string | null | undefined, max = 500): string {
  return cortar(String(texto ?? '')
    .replace(/R\$\s*[\d.,]+/gi, '[valor]')
    .replace(/\b\d[\d.,]{2,}\b/g, '[valor]')
    .replace(/\s+/g, ' ').trim(), max);
}

function dataBr(iso: string | null): string {
  const d = new Date(String(iso ?? ''));
  if (Number.isNaN(d.getTime())) return '';
  const sp = new Date(d.getTime() - 3 * 3600 * 1000); // Brasília = UTC-3, sem horário de verão
  return `${String(sp.getUTCDate()).padStart(2, '0')}/${String(sp.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** A nota para o contexto; '' sem anotação útil (nada muda na conversa). */
export function notaDasAnotacoes(a: AnotacaoReuniao | null, monitor: string | null): string {
  if (!a) return '';
  const resumo = semValores(a.resumo_reuniao);
  const objecoes = semValores(a.objecoes_apresentadas, 300);
  if (!resumo && !objecoes) return '';
  return `\n\nANOTAÇÕES DO VENDEDOR NA REUNIÃO DE ${dataBr(a.data_agendamento)}${monitor ? ` COM ${monitor}` : ''} `
    + '(o lead compareceu e não fechou; interno: use para não perguntar de novo o que ele já respondeu e para retomar a '
    + 'objeção certa. Não diga que existem anotações, não repita o texto, não fale de valor nem de condição: isso é com o vendedor):\n'
    + (resumo ? `- Resumo: ${resumo}\n` : '')
    + (objecoes ? `- Objeções: ${objecoes}\n` : '');
}
