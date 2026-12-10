// Follow-up antes do convite (17/10/2026, caso José).
//
// "Sou nutricionista" → "bacana, como nutricionista, vc trabalha numa empresa do agro ou em outra área?" → sem
// resposta → o toque de 15 min mandou "José, ainda faz sentido procurar um horário para sua conversa com o monitor
// sobre o MBA em Postura Comercial?". Ninguém tinha falado de monitor nem de reunião: a condição da opção ("já houve
// convite") só estava no texto que o modelo lê.
//  1. Sem convite feito na conversa, as retomadas de agenda saem das opções do modelo (`conviteFeito`).
//  2. Quem parou numa pergunta nossa antes do convite recebe a pergunta de novo com o gancho da oferta na frente
//     (`followupDaPendencia`), no estilo da retomada do cronograma que o Gustavo aprovou.
import type { Msg } from './historico.ts';
import { MARCADOR_ATENDIMENTO_HUMANO } from './historico.ts';
import { cursoDaConversa } from './ganchoLote.ts';

const textoDe = (m: Msg): string => typeof m?.content === 'string' ? m.content
  : Array.isArray(m?.content) ? m.content.filter((b: any) => b?.type === 'text' && typeof b.text === 'string').map((b: any) => b.text).join('\n') : '';

// "primeiro lote" sozinho não é convite: o próprio toque da pendência fala dele. Convite = meet, monitor ou horário.
// Exportado: é a mesma leitura de "convite" que a etapa do atendimento usa (etapa.ts).
export const RE_CONVITE = /\bno meet\b|monitor especialista|conversa (?:r[aá]pida |individual )?com o monitor|\b\d{1,2}(?::\d{2})?h(?:\d{2})?\b[^?]*\?/i;

const ehFalaDoLead = (t: string) => Boolean(t.trim()) && !t.includes('AUTO_IGNORE') && !t.startsWith('[RESPOSTA AUTOM') && !t.startsWith('[início');

/** A fala `i` (nossa) veio em resposta a uma fala de gente do lead, e não de um disparo ou de um toque do follow-up? */
function respondeAoLead(historico: readonly Msg[], i: number): boolean {
  for (let j = i - 1; j >= 0; j--) {
    if (historico[j]?.role !== 'user') continue;            // outros pedaços da mesma resposta
    const u = textoDe(historico[j]).trim();
    if (!u) continue;                                        // resultado de ferramenta
    return ehFalaDoLead(u);
  }
  return false;
}

/**
 * Já houve convite pro meet nesta conversa (conversa com o monitor, meet ou horário oferecido)?
 * Só vale o convite feito NA conversa: em resposta ao lead ou pelo vendedor. 20/10/2026 (caso Márcia): o disparo
 * "Podemos conversar 16h30 ou às 19h30?", mandado antes de ela responder, contava como convite, e o 2º toque mandou
 * "faz sentido procurar um horário para sua conversa com o monitor…?" sem a IA ter feito a abertura.
 */
export function conviteFeito(historico: readonly Msg[]): boolean {
  return historico.some((m, i) => {
    if (m?.role !== 'assistant') return false;
    const t = textoDe(m);
    if (!RE_CONVITE.test(t)) return false;
    return t.trim().startsWith(MARCADOR_ATENDIMENTO_HUMANO) || respondeAoLead(historico, i);
  });
}

/**
 * A pergunta nossa que ficou sem resposta, se ela foi a resposta a uma fala do lead e veio antes do convite.
 * '' quando a última fala nossa não é uma pergunta assim.
 */
export function perguntaPendente(historico: readonly Msg[]): string {
  // 19/10/2026 (caso Mariela): um disparo com horário ANTES da conversa contava como convite e calava a pendência;
  // o follow-up mandou "faz sentido procurar um horário…?" no meio das perguntas do mapa. O que vale é a última
  // pergunta nossa: se ela mesma é o convite (meet, monitor, horário), não é pendência.
  for (let i = historico.length - 1; i >= 0; i--) {
    const m = historico[i];
    const t = textoDe(m).trim();
    if (m?.role === 'user') {
      if (!t || t.includes('AUTO_IGNORE')) continue;      // ferramenta ou marcador do follow-up
      return '';                                          // o lead falou depois da nossa pergunta
    }
    if (m?.role !== 'assistant' || !t) continue;
    if (t.startsWith(MARCADOR_ATENDIMENTO_HUMANO) || !t.includes('?') || RE_CONVITE.test(t)) return '';
    // A pergunta precisa ter sido a resposta a uma fala de gente do lead (não o template nem um disparo).
    let respondeuAoLead = false;
    for (let j = i - 1; j >= 0; j--) {
      const u = textoDe(historico[j]).trim();
      if (historico[j]?.role === 'assistant' && u) break;
      if (historico[j]?.role === 'user' && ehFalaDoLead(u)) { respondeuAoLead = true; break; }
    }
    if (!respondeuAoLead) return '';
    const ultima = (t.match(/[^.!?\n]*\?/g) ?? []).at(-1)?.trim() ?? '';
    // Sem a reação e sem o eco do que o lead acabou de dizer ("como nutricionista,", "trabalhando contratada no
    // frigorífico,"): repetir o óbvio no toque soa robótico (Gustavo, 19/10/2026).
    return ultima.replace(/^(?:bacana|certo|legal|beleza|tranquilo|show|perfeito)[,.!]?\s*/i, '')
      .replace(/^(?:como|trabalhando|atuando|sendo)\s+[^,?]{1,45},\s*/i, '');
  }
  return '';
}

/**
 * O toque: o gancho da oferta e a pergunta pendente. '' quando não há pergunta pendente.
 * `semLote` (02/12/2026): lead sem pós definida (indicação, captação) recebe só a pergunta pendente, que é a do
 * portfólio. Não há lote de uma pós que ele ainda não escolheu.
 */
export function followupDaPendencia(historico: readonly Msg[], nome: string, curso: string, opcoes: { semLote?: boolean } = {}): string {
  const pergunta = perguntaPendente(historico);
  if (!pergunta) return '';
  const chamada = nome ? `${nome}, ` : '';
  if (opcoes.semLote) return `${chamada}${pergunta}`;
  return `${chamada}nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 ${cursoDaConversa(curso)}, antes do reajuste de janeiro. me conta, ${pergunta}`;
}
