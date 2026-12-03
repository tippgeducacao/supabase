// Regras v2 da IA SDR (01/12/2026): a chave e os textos de rodada que mudam na v2.
//
// Chave: crm_agente_sdr_config.regras_v2 (todos) ou regras_v2_telefones (lista), padrão das chaves de
// ensaio (chaveDeEnsaioLigada). Desligada = conjunto 'luna' e tudo como antes. Ligada = conjunto 'luna-v2'
// (prompts-luna-v2.ts + tools-luna-v2.ts) e os textos de rodada abaixo, nos dois motores (index.ts e
// antes também no motor por passos do n8n, apagado em 03/12/2026) e no simulador (prompt: 'luna-v2').
import type { ConjuntoPrompt } from './conjuntoPrompt.ts';
import { chaveDeEnsaioLigada } from './respostaAutomatica.ts';
import { blocoElegibilidadeFormatura } from './elegibilidadeFormatura.ts';
import { PERGUNTA_PARCELA } from './objecoesAprovadas.ts';
import type { Msg } from './historico.ts';
import { resultadosDeFerramenta } from './travasDeterministicas.ts';
import { aprovadoNaConversa } from './agendaEscolhida.ts';

export const CHAVE_REGRAS_V2 = 'regras_v2';

/** O conjunto de texto desta rodada. Falha de leitura = desligada (chaveDeEnsaioLigada). */
export async function conjuntoDaRodada(supabase: Parameters<typeof chaveDeEnsaioLigada>[0], telefone: string): Promise<ConjuntoPrompt> {
  return await chaveDeEnsaioLigada(supabase, CHAVE_REGRAS_V2, telefone) ? 'luna-v2' : 'luna';
}

export const ehV2 = (conjunto: ConjuntoPrompt | null | undefined): boolean => conjunto === 'luna-v2';

// ── consulta_objecoes na v2 (tools.ts) ─────────────────────────────────────────────────────────
// P3: "sem tempo" sem rotina de estudo é falta de tempo pra CONVERSA: oferecer outro período real.
export const INSTRUCAO_TEMPO_V2 = 'Falta de tempo para a conversa agora (não para a pós): reconheça em poucas palavras, sem julgar, '
  + 'e ofereça 2 horários reais de consulta_disponibilidade em outro período (noite ou amanhã cedo), lembrando que a conversa '
  + 'com o monitor é de uns 10 minutos. Sem compatibilidade APROVADA, resolva antes a elegibilidade. Se ele disser que não tem '
  + 'tempo para FAZER a pós, use a rotina de estudo (online, aulas ao vivo de 2 a 3 horas por semana). Não ofereça material.';
// P5: "tem desconto/bolsa?" sem dor de dinheiro: o mesmo vocabulário do lote e os horários.
export const INSTRUCAO_CONDICAO_V2 = 'Pergunta sobre desconto, bolsa ou condição: diga que a condição do primeiro lote promocional tem '
  + 'valor mais em conta e parcelamento mais leve que o integral, e é apresentada só pelo monitor no meet, em 10 minutos. '
  + 'Não cite número, não prometa bolsa ou desconto específico. Na mesma mensagem, com a compatibilidade APROVADA, ofereça 2 '
  + 'horários reais; sem ela, resolva a elegibilidade.';
// Base fora do ar, sem "condição especial" (C17).
export const INSTRUCAO_BASE_FORA_V2 = 'A base de argumentos está indisponível agora (falha técnica, não cite ao lead). Não invente '
  + 'argumento nem característica do curso. Use só os fatos aprovados (online, aulas ao vivo de 2 a 3 horas por semana; conversa '
  + 'de uns 10 minutos no meet; a condição do primeiro lote promocional tem valor mais em conta e parcelamento mais leve que o '
  + 'integral, apresentada pelo monitor) e leve à conversa. Se ele prefere mensagem, mande o cronograma por aqui quando pedir.';

// ── Contexto temporal na v2 (C10): "dá sim" quando ELE pergunta se pode ─────────────────────────
const TRECHO_C10 = 'que "dezembro está dentro do prazo" ou qualquer variação — inclusive quando ele mesmo puxa o\n'
  + 'assunto ("posso mesmo ainda cursando?") e inclusive logo depois de ele informar a graduação';
const TRECHO_C10_V2 = 'que "dezembro está dentro do prazo" ou qualquer variação sem ele ter perguntado, inclusive logo\n'
  + 'depois de ele informar a graduação';

// ── Agenda na v2 (02/12/2026): com APROVADO, o horário vai na fala ─────────────────────────────
// Conflito K2 da auditoria de 02/12: o relógio de toda rodada e o retorno da agenda mandavam "só ofereça após
// aceite específico", e o prompt da v2 manda oferecer 2 horários com a compatibilidade APROVADA. O retorno de
// ferramenta vence o prompt, então a IA consultava a agenda e perguntava "quer conversar com o monitor?". Em
// novembro, 159 de 660 leads aprovados com horário devolvido pela agenda ficaram sem horário na fala.
// A ordem contrária sai da FONTE (os dois textos abaixo); a trava `agendaSemOferta` fica só de rede.
const TRECHO_ACEITE = 'Para a conversa individual, primeiro obtenha o aceite específico do lead e consulte a agenda; '
  + 'ao apresentar opções reais, diga que são para a conversa com o monitor.';
const TRECHO_ACEITE_V2 = 'Para a conversa individual: com a compatibilidade APROVADA, consulte a agenda e ofereça 2 '
  + 'horários reais numa pergunta de escolha, dizendo que são para a conversa com o monitor; sem APROVADO, resolva antes a formação.';
/** O fim do retorno de consulta_disponibilidade quando há horário livre (tools.ts). */
export const FRASE_AGENDA_V1 = 'Só ofereça após aceite específico para essa conversa.';
export const FRASE_AGENDA_V2 = 'Com a compatibilidade APROVADA, ofereça agora, na mesma resposta, 2 destes horários numa '
  + 'pergunta de escolha, sem pedir outro aceite. Sem APROVADO, resolva antes a formação.';

/** Prompt por etapa (promptPorEtapa.ts): o horário pode ser mostrado antes de conferir a formação. */
export const FRASE_AGENDA_ETAPA = 'Ofereça agora, na mesma resposta, 2 destes horários numa pergunta de escolha, sem pedir outro aceite.';
const TRECHO_ACEITE_ETAPA = 'Para a conversa individual: consulte a agenda e ofereça 2 horários reais numa pergunta de escolha, '
  + 'dizendo que são para a conversa com o monitor.';
/** O contexto da rodada sem a exigência de APROVADO para mostrar horário. */
export function contextoSemExigirAprovacao(contexto: string): string {
  return contexto.replace(TRECHO_ACEITE_V2, TRECHO_ACEITE_ETAPA);
}

/**
 * O contexto temporal da v2: a régua de formatura sem a frase que proibia responder "dá sim" (C10) e a agenda
 * sem o "primeiro obtenha o aceite específico" (K2).
 */
export function contextoTemporalV2(contexto: string, agora: Date = new Date()): string {
  const bloco = blocoElegibilidadeFormatura(agora);
  return contexto.replace(bloco, bloco.replace(TRECHO_C10, TRECHO_C10_V2)).replace(TRECHO_ACEITE, TRECHO_ACEITE_V2);
}

/**
 * Corte do prompt (corteDoPrompt.ts, chave prompt_enxuto): o contexto da rodada SEM a régua de quem ainda
 * cursa a graduação, para a conversa em que ninguém falou de estudar ou concluir. Tira a régua da v2 ou a
 * original; se não achar o texto exato, devolve o contexto como veio.
 */
export function semReguaDeFormatura(contexto: string, agora: Date = new Date()): string {
  const bloco = blocoElegibilidadeFormatura(agora);
  for (const regua of [bloco.replace(TRECHO_C10, TRECHO_C10_V2), bloco]) {
    for (const alvo of [`\n${regua}`, regua]) if (contexto.includes(alvo)) return contexto.replace(alvo, '');
  }
  return contexto;
}

// ── P5b: a parcela que o lead disse caber, lida em código ───────────────────────────────────────
// Só depois da pergunta da parcela (âncora na última fala da IA) ou com "parcela/por mês" e moeda explícita
// na fala do lead: um número solto em outra conversa (ano, período, horário) não vira parcela.
const RE_VALOR = /(r\$\s*)?(?<![\d.,:/h])(\d{1,3}(?:\.\d{3})+|\d{2,5})(?!\d)(?:,(\d{2}))?(?![\d.,]\d)(?!\s*(?:x\b|vezes|%|mes|meses|ano|anos|h\b|hs\b|horas|:|\/|º|°|o\s+periodo|periodo|semestre))(\s*(?:reais|real|conto|pila)\b)?/gi;
const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** "R$ 300" (ou "R$ 1.200,50") quando a fala do lead traz a parcela em reais; senão null. */
export function parcelaDesejada(falaDoLead: string, ultimaFalaDaIA: string): string | null {
  const t = sem(falaDoLead);
  const perguntou = sem(ultimaFalaDaIA).includes('valor de parcela') || sem(ultimaFalaDaIA).includes(sem(PERGUNTA_PARCELA));
  const falaDeParcela = /\b(parcela|por mes|mensal|mensalidade)\b/.test(t);
  // Revisão de 01/12: sem R$/"reais", fala de horário, dia ou duração não é valor ("amanhã às 10", "dia 15", "uns 30 minutos").
  const falaDeTempo = /\b(as|hora|horas|hs|h|min|minuto|minutos|dia|dias|hoje|amanha|semana|manha|tarde|noite|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b|\d\s*h\b|\d:\d/.test(t);
  for (const m of t.matchAll(RE_VALOR)) {
    const moeda = Boolean(m[1] || m[4]);
    const reais = Number(m[2].replace(/\./g, ''));
    if (moeda ? !(perguntou || falaDeParcela) : !perguntou || falaDeTempo || reais < 50) continue;
    if (!(reais >= 10 && reais <= 100000)) continue;
    if (!moeda && reais >= 1900 && reais <= 2100) continue; // ano solto ("2027") não é valor
    return `R$ ${m[2]}${m[3] ? `,${m[3]}` : ''}`;
  }
  return null;
}

/** Texto de uma mensagem do histórico (string, blocos de texto ou a fala de responder_ao_cliente). */
export function textoDaMensagem(m: { content?: unknown } | null | undefined): string {
  const c = m?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.map((b: { type?: string; text?: unknown; name?: string; input?: { mensagem?: unknown } }) => b?.type === 'text' ? String(b.text ?? '')
    : b?.type === 'tool_use' && b?.name === 'responder_ao_cliente' ? String(b.input?.mensagem ?? '') : '').join(' ');
}

/** Os DADOS COLETADOS da aula piloto vão à IA em JSON: tira a parcela que o lead disse (é só do vendedor; revisão de 01/12). */
export function entradaSemParcela<T extends { jornada?: unknown }>(entrada: T): T {
  const j = entrada?.jornada as Record<string, unknown> | null | undefined;
  if (!j || typeof j !== 'object' || !('parcela_desejada' in j)) return entrada;
  const { parcela_desejada: _fora, ...resto } = j;
  return { ...entrada, jornada: resto };
}

// Ensaio às cegas de 01/12: com a regra "objeção não é recusa" no prompt, a v2 ainda respondia só "aguardo seu
// contato" / "olhe com calma" em 16 de 104 objeções. A fala que só espera o lead volta UMA vez para a IA refazer;
// na reincidência sai como está (2ª recusa, pedido de parar e reunião marcada são dela decidir).
const RE_SO_ESPERA = new RegExp([
  String.raw`\baguardo\s+(o\s+)?(seu|teu)\s+(contato|retorno)`,
  String.raw`\bfico\s+no\s+aguardo`,
  String.raw`\b(olhar|olhe|olhada|ver|veja|avaliar|avalie|analisar|analise)\b[^.?!\n]{0,30}\bcom\s+calma`,
  String.raw`\bme\s+cham(a|e|ar)\s+(quando|depois)`,
  String.raw`\bconversamos\s+depois`,
  String.raw`\brespeito\s+sua\s+decis[aã]o`,
  String.raw`\bobrigad[ao]\s+por\s+avisar`,
].join('|'), 'i');

export function soEsperaOLead(resposta: string): boolean {
  return !resposta.includes('?') && RE_SO_ESPERA.test(resposta);
}

/** Correção interna (não vai ao lead). */
export function correcaoDaEspera(texto: string): string {
  return '[CORRECAO_INTERNA_AUTO_IGNORE] Sua última mensagem NÃO foi enviada ao lead: ela só se despede ou espera ele voltar, '
    + 'sem próximo passo. O texto barrado foi:\n"""\n' + texto.slice(0, 600) + '\n"""\n'
    + 'Uma objeção não é recusa. Refaça curto, terminando com UMA pergunta que avança: o que ele quer ver com mais calma '
    + '(rotina, investimento ou conteúdo); o prazo dele, se disse que vai ver depois (de 1 a 7 dias: agendar_retorno '
    + 'tipo=analise); ou, com APROVADO, 2 horários reais de consulta_disponibilidade. Repita a mensagem como estava só se '
    + 'for a 2ª recusa clara dele nesta conversa, se ele pediu pra parar (aí use pausa_ia tipo=nao_perturbe) ou se a '
    + 'reunião já está marcada. Não mencione esta correção ao lead.';
}

// 2ª rodada do ensaio (01/12): com o lead APROVADO e os horários já consultados, a v2 copiava o texto aprovado
// até o fim ("quer ver se ela cabe pra vc?") e não oferecia os 2 horários (14 de 41 falhas). Mesmo trato da
// espera: volta UMA vez para a IA trocar só a pergunta final pelos 2 horários.
const RE_HORARIO_OU_PERIODO = /\b\d{1,2}\s*h(\d{2})?\b|\b\d{1,2}:\d{2}\b|\b(manh[aã]|tarde|noite|cedo)\b[^?\n]{0,40}\?/i;

/** Mensagens desde a última fala do lead (correção interna e tool_result não contam como fala). */
function desdeAUltimaFalaDoLead(historico: readonly Msg[]): Msg[] {
  for (let i = historico.length - 1; i >= 0; i--) {
    const m = historico[i];
    if (m.role !== 'user') continue;
    const blocos = Array.isArray(m.content) ? m.content as Record<string, unknown>[] : null;
    if (blocos?.some((b) => b?.type === 'tool_result')) continue;
    if (textoDaMensagem(m).startsWith('[CORRECAO_INTERNA')) continue;
    return historico.slice(i + 1);
  }
  return [...historico];
}

export function rebateSemHorario(resposta: string, historico: readonly Msg[]): boolean {
  if (RE_HORARIO_OU_PERIODO.test(resposta) || resposta.includes(PERGUNTA_PARCELA)) return false;
  const rebateu = resultadosDeFerramenta(desdeAUltimaFalaDoLead(historico)).some((r) => typeof r?.resposta_objecao === 'string');
  return rebateu && aprovadoNaConversa(historico);
}

/** Correção interna (não vai ao lead). */
export function correcaoDoRebateSemHorario(texto: string): string {
  return '[CORRECAO_INTERNA_AUTO_IGNORE] Sua última mensagem NÃO foi enviada ao lead: ela rebate a objeção, o lead já está '
    + 'APROVADO e ela termina sem horário. O texto barrado foi:\n"""\n' + texto.slice(0, 600) + '\n"""\n'
    + 'Refaça PRESERVANDO o acolhimento e o argumento. Troque só a pergunta final pela escolha entre 2 horários reais de '
    + 'consulta_disponibilidade (chame a ferramenta se ainda não chamou nesta conversa): "pra ver isso com o monitor, tenho '
    + '18h ou 19h. qual fica melhor?", com os horários que ela devolver. Repita a mensagem como estava só se ele pediu pra '
    + 'parar ou se é a 2ª recusa clara dele nesta conversa. Não mencione esta correção ao lead.';
}

// Rede da regra da agenda (02/12/2026): o lead está APROVADO, a agenda devolveu horário livre DESTA rodada e a
// fala sai sem nenhum horário. Vale em qualquer situação (depois do cronograma, da abertura, de uma dúvida), não
// só depois de objeção. Período do dia não conta: se a agenda já respondeu, o lead recebe o horário.
const RE_HORARIO = /\b\d{1,2}\s*h(\d{2})?\b|\b\d{1,2}:\d{2}\b/i;

const AGENDA_COM_HORARIO = 'Horários disponíveis para a conversa com o monitor';

/** A agenda devolveu horário livre nestas mensagens? Lê o JSON do executor (slots_raw) e o texto do simulador. */
function agendaDevolveuHorario(mensagens: readonly Msg[]): boolean {
  for (const m of mensagens) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content as Record<string, unknown>[]) {
      if (b?.type !== 'tool_result') continue;
      const c = typeof b.content === 'string' ? b.content
        : Array.isArray(b.content) ? (b.content as Record<string, unknown>[]).map((x) => String(x?.text ?? '')).join('') : '';
      try {
        const o = JSON.parse(c);
        if (Array.isArray(o?.slots_raw)) { if (o.slots_raw.length) return true; continue; }
      } catch { /* texto livre: o retorno de agenda do simulador */ }
      if (c.includes(AGENDA_COM_HORARIO)) return true;
    }
  }
  return false;
}

export function agendaSemOferta(resposta: string, historico: readonly Msg[]): boolean {
  if (RE_HORARIO.test(resposta) || resposta.includes(PERGUNTA_PARCELA)) return false;
  return agendaDevolveuHorario(desdeAUltimaFalaDoLead(historico)) && aprovadoNaConversa(historico);
}

/** Correção interna (não vai ao lead). */
export function correcaoDaAgendaSemOferta(texto: string): string {
  return '[CORRECAO_INTERNA_AUTO_IGNORE] Sua última mensagem NÃO foi enviada ao lead: ele já está APROVADO, a agenda '
    + 'devolveu horários livres nesta rodada e a mensagem termina sem oferecer nenhum. O texto barrado foi:\n"""\n'
    + texto.slice(0, 600) + '\n"""\n'
    + 'Refaça PRESERVANDO o que você respondeu. Troque só o final pela escolha entre 2 dos horários que a agenda devolveu: '
    + '"pra conversa com o monitor, tenho 18h ou 19h. qual fica melhor?", com os horários dela. Não pergunte se ele quer '
    + 'conversar. Repita a mensagem como estava só se ele pediu pra parar, se recusou a conversa nesta mensagem ou se é a '
    + '2ª recusa clara dele. Não mencione esta correção ao lead.';
}
