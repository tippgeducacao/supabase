// Travas determinísticas da Luna (29/09/2026, canário). As "regras de ouro" que moravam no prompt
// (horário e valor só das ferramentas, reunião só depois de criada) saíram do texto e viraram
// conferência em código: em vez de PEDIR para a IA não inventar, o sistema CONFERE e barra.
//
// Onde cada uma age:
//  · conferirHorarioDaFerramenta → ao CHAMAR confirmar_agendamento / remarcar_agendamento (tools.ts):
//    data, horário e vendedor têm de ser um slot devolvido por consulta_disponibilidade.
//  · horariosNaoOfertados, valoresInventados, afirmaReuniaoSemCriar → na FALA, antes do envio
//    (index.ts): 1ª vez volta para a IA corrigir; reincidência não é enviada.
// Tudo lê o histórico da rodada (os tool_result guardam o JSON da saída de cada ferramenta).
import { cortar } from './textoSeguro.ts';
import type { Msg } from './historico.ts';

import { horaNoFuso, type FusoDoLead } from './fusoDoLead.ts';
export type OpcaoAgenda = { data: string; horario: string; vendedor_id: string; vendedor_nome?: string };
export type ResultadoTrava = { ok: true } | { ok: false; motivo: string; mensagem: string };

/** Quantas consultas de agenda para trás valem como "oferecidas" (o lead pode escolher da anterior). */
const CONSULTAS_VALIDAS = 3;

const normHora = (h: unknown) => {
  const m = String(h ?? '').trim().match(/^(\d{1,2}):?(\d{2})?$/);
  return m ? `${m[1].padStart(2, '0')}:${m[2] ?? '00'}` : String(h ?? '').trim();
};

/** Saídas de ferramenta guardadas no histórico (tool_result com o JSON), da mais antiga à mais nova. */
export function resultadosDeFerramenta(historico: readonly Msg[]): Record<string, unknown>[] {
  const saida: Record<string, unknown>[] = [];
  for (const m of historico) {
    if (m.role !== 'user' || !Array.isArray(m.content)) continue;
    for (const b of m.content as Record<string, unknown>[]) {
      if (b?.type !== 'tool_result') continue;
      const c = typeof b.content === 'string' ? b.content
        : Array.isArray(b.content) ? (b.content as Record<string, unknown>[]).map((x) => String(x?.text ?? '')).join('') : '';
      try {
        const o = JSON.parse(c);
        if (o && typeof o === 'object' && !Array.isArray(o)) saida.push(o as Record<string, unknown>);
      } catch { /* resultado em texto livre: não é de agenda */ }
    }
  }
  return saida;
}

/** Slots das últimas consultas de agenda desta conversa. null = nenhuma consulta. */
export function opcoesDeAgenda(historico: readonly Msg[]): OpcaoAgenda[] | null {
  const consultas = resultadosDeFerramenta(historico).filter((r) => Array.isArray(r.slots_raw));
  if (!consultas.length) return null;
  return consultas.slice(-CONSULTAS_VALIDAS).flatMap((r) => (r.slots_raw as Record<string, unknown>[]).map((s) => ({
    data: String(s.data ?? ''), horario: normHora(s.horario), vendedor_id: String(s.vendedor_id ?? ''),
    ...(s.vendedor_nome ? { vendedor_nome: String(s.vendedor_nome) } : {}),
  })));
}

/**
 * Slots a partir da resposta da consulta de agenda, para o simulador: o JSON do executor real (replay
 * de conversa, com `slots_raw`) ou o TEXTO do mock sintético ("- 15h30 de quinta, dia 2026-10-01
 * (vendedor_id: 7, nome: Ana)"), que segue o mesmo formato das linhas do executor real.
 */
export function slotsDoTextoDeAgenda(resposta: string): OpcaoAgenda[] {
  let texto = String(resposta ?? '');
  try {
    const j = JSON.parse(texto);
    if (Array.isArray(j?.slots_raw)) return opcoesDeAgenda(historicoDeConsultas([j.slots_raw])) ?? [];
    if (typeof j?.resultado === 'string') texto = j.resultado;
  } catch { /* texto puro */ }
  return [...texto.matchAll(/^- (\d{1,2})h(\d{2})? de [^,\n]+, dia (\d{4}-\d{2}-\d{2}) \(vendedor_id: ([^,)]+), nome: ([^)]*)\)/gm)]
    .map((m) => ({ data: m[3], horario: `${m[1].padStart(2, '0')}:${m[2] ?? '00'}`, vendedor_id: m[4].trim(), vendedor_nome: m[5].trim() }));
}

/** Histórico mínimo com as consultas feitas (para conferir fora do agente, ex.: no simulador). */
export function historicoDeConsultas(consultas: readonly unknown[][]): Msg[] {
  return consultas.map((slots) => ({
    role: 'user', content: [{ type: 'tool_result', tool_use_id: 'consulta', content: JSON.stringify({ slots_raw: slots }) }],
  }));
}

function listaDeOpcoes(opcoes: OpcaoAgenda[]): string {
  if (!opcoes.length) return '(a última consulta não trouxe horário livre)';
  return opcoes.slice(-9).map((o) => `- ${o.data} ${o.horario} · vendedor_id ${o.vendedor_id}${o.vendedor_nome ? ` (${o.vendedor_nome})` : ''}`).join('\n');
}

/** O que o lead escreveu depois da nossa última fala, sem a citação do WhatsApp nem turno interno. */
function ultimasFalasDoLead(historico: readonly Msg[]): string {
  const textos = (m: Msg): string[] => typeof m.content === 'string' ? [m.content]
    : Array.isArray(m.content) ? (m.content as Record<string, unknown>[]).filter((b) => b?.type === 'text').map((b) => String(b.text ?? '')) : [];
  const falas: string[] = [];
  for (let i = historico.length - 1; i >= 0; i--) {
    const m = historico[i];
    const t = textos(m).filter((x) => x.trim());
    if (m.role === 'assistant') { if (t.length) break; continue; }
    falas.unshift(...t.filter((x) => !/AUTO_IGNORE\]/.test(x)).map((x) => x.replace(/^\s*\[Em resposta à mensagem:\s*"[\s\S]*?"\]\s*/i, '')));
  }
  return falas.join('\n');
}

/**
 * A fala do lead já desfaz a dúvida dos dois fusos (15/12/2026)? A IA manda `hora` (de Brasília) e ela também é a
 * hora de lá de outro horário oferecido. Não há dúvida quando o lead disse UMA hora e:
 *  · é a hora de lá deste horário e ela não foi oferecida em Brasília ("09:00 aqui", com 10h e 11h oferecidos:
 *    9h só existe como o horário de lá das 10h); ou
 *  · é a própria hora e ele disse "de Brasília".
 * Caso de 14/12: o lead disse "é melhor às 09:00 aqui", a IA pediu 10h de Brasília, a trava segurou e a IA
 * respondeu "não consegui concluir o agendamento". A reunião foi perdida.
 */
function leadDisseOFuso(historico: readonly Msg[], hora: string, fuso: FusoDoLead, doDia: readonly OpcaoAgenda[]): boolean {
  const fala = ultimasFalasDoLead(historico);
  const ditas = [...horariosDoLead(fala)];
  if (ditas.length !== 1) return false;
  const dita = ditas[0];
  if (dita === hora) return /bras[ií]lia/i.test(fala);
  return dita === horaNoFuso(hora, fuso) && !doDia.some((o) => o.horario === dita);
}

/**
 * Ao agendar/remarcar: o horário precisa ser um slot que a agenda devolveu (data + horário + vendedor)
 * e ainda estar no futuro. `vendedorObrigatorio` = false no remarcar sem vendedor (mantém o atual).
 */
export function conferirHorarioDaFerramenta(
  input: { data_escolhida?: unknown; horario_escolhido?: unknown; vendedor_id?: unknown },
  historico: readonly Msg[],
  opts: { vendedorObrigatorio: boolean; agora?: Date; fuso?: FusoDoLead | null },
): ResultadoTrava {
  const opcoes = opcoesDeAgenda(historico);
  const data = String(input.data_escolhida ?? '').trim();
  const hora = normHora(input.horario_escolhido);
  const vendedor = input.vendedor_id == null || String(input.vendedor_id).trim() === '' ? null : String(input.vendedor_id).trim();
  const recusa = (motivo: string, porque: string): ResultadoTrava => ({
    ok: false, motivo,
    mensagem: `NÃO FEITO: ${porque} Nada foi agendado. Use exatamente um horário da lista abaixo (data, horário e vendedor_id), `
      + `ou rode consulta_disponibilidade de novo para o dia que o lead pediu. Não diga ao lead que está marcado.\n`
      + `Opções das últimas consultas de agenda:\n${listaDeOpcoes(opcoes ?? [])}`,
  });
  if (!opcoes) return recusa('sem_consulta', 'nenhuma consulta de agenda foi feita nesta conversa.');
  const mesmoHorario = opcoes.filter((o) => o.data === data && o.horario === hora);
  // Lead com DDD de outro fuso (fusoDoLead.ts): a hora pedida pode ser a de lá. O horário oferecido que, visto de
  // lá, dá essa hora:
  const vistoDeLa = opts.fuso ? opcoes.filter((o) => o.data === data && o.horario !== hora && horaNoFuso(o.horario, opts.fuso) === hora) : [];
  if (!mesmoHorario.length && vistoDeLa.length) {
    return recusa('horario_do_fuso_do_lead', `${hora} é o horário ${opts.fuso!.onde}, não o de Brasília. A reunião é criada em Brasília: o horário oferecido é ${data} ${vistoDeLa[0].horario}.`);
  }
  if (!mesmoHorario.length) return recusa('horario_fora_da_consulta', `${data} ${hora} não veio de nenhuma consulta de agenda.`);
  // A hora serve a dois horários oferecidos (um contado em Brasília, outro contado de lá): volta UMA vez para a IA
  // confirmar com o lead. Na segunda tentativa a recusa já está no histórico e a criação segue.
  if (vistoDeLa.length && !leadDisseOFuso(historico, hora, opts.fuso!, opcoes.filter((o) => o.data === data))
    && !resultadosDeFerramenta(historico).some((r) => r.trava === 'horario_em_dois_fusos')) {
    return { ok: false, motivo: 'horario_em_dois_fusos',
      mensagem: `NÃO FEITO: ${hora} pode ser dois horários oferecidos. Contado em Brasília é ${data} ${hora}; contado ${opts.fuso!.onde} é ${data} ${vistoDeLa[0].horario} de Brasília. `
        + 'Nada foi agendado. Se o lead já disse com clareza em qual fuso está falando, crie a reunião com o horário de Brasília correspondente. '
        + 'Se não disse, pergunte qual dos dois, citando o horário de Brasília e o de lá de cada um, e só então crie. Não diga ao lead que está marcado.' };
  }
  if (vendedor !== null && !mesmoHorario.some((o) => o.vendedor_id === vendedor)) {
    return recusa('vendedor_diferente', `${data} ${hora} existe, mas com outro vendedor (vendedor_id ${mesmoHorario.map((o) => o.vendedor_id).join(' ou ')}), não ${vendedor}.`);
  }
  if (vendedor === null && opts.vendedorObrigatorio) return recusa('sem_vendedor', 'faltou o vendedor_id do horário escolhido.');
  const inicio = Date.parse(`${data}T${hora}:00-03:00`);
  if (!Number.isFinite(inicio) || inicio <= (opts.agora ?? new Date()).getTime()) {
    return recusa('horario_passou', `${data} ${hora} já passou.`);
  }
  return { ok: true };
}

// ── Na fala ────────────────────────────────────────────────────────────────────
// "19:00h" (02/12/2026): o convite de aula da campanha escreve assim. Sem o `h?` depois dos minutos, a
// hora não fechava em fronteira de palavra e o trecho era lido como "00h" (meia-noite).
const RE_HORA = /\b(\d{1,2})(?::(\d{2})h?|h(\d{2})?)\b/gi;
function horarios(texto: string): Set<string> {
  const out = new Set<string>();
  for (const m of texto.matchAll(RE_HORA)) {
    const h = parseInt(m[1], 10);
    const min = parseInt(m[2] ?? m[3] ?? '0', 10);
    if (h <= 23 && min <= 59) out.add(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  return out;
}

// O lead escreve hora sem "h" ("quero as 18", "pode ser às 9", "18 horas"). Primeiro teste real
// (29/09/2026): o template ofereceu 18:00, o lead respondeu "oi quero as 18", a Luna repetiu "18h"
// e a trava barrou como inventado. Só vale para a fala do LEAD — a oferta da IA segue exigindo o "h".
// Sem \b: ele não enxerga "à" como letra e "às 9" não casava. As bordas usam \p{L} (flag u).
// "às 16:30" não é também "às 16" (08/12/2026): sem o (?!:\d), a fala virava duas horas, 16:00 e 16:30.
const RE_HORA_DO_LEAD = /(?<![\p{L}\d])(?:às|as|pras|pra|para as|das|umas|depois das|antes das|lá pelas|la pelas)\s+(\d{1,2})(?:\s*(?:horas|hrs|hs))?(?![\p{L}\d])(?!:\d)(?!\s*(?:min|dias|semanas|meses|anos|vezes|op[cç]))|(?<![\p{L}\d])(\d{1,2})\s*(?:horas|hrs|hs)(?![\p{L}\d])/giu;
export function horariosDoLead(texto: string): Set<string> {
  const out = horarios(texto);
  for (const m of texto.matchAll(RE_HORA_DO_LEAD)) {
    const h = parseInt(m[1] ?? m[2], 10);
    if (h <= 23) out.add(`${String(h).padStart(2, '0')}:00`);
  }
  return out;
}

/**
 * Texto das falas do LEAD. Não conta resultado de ferramenta nem turno interno: a correção que volta
 * para a IA ([CORRECAO_INTERNA_AUTO_IGNORE]) é gravada como `user` e CITA o texto barrado — contada
 * como fala do lead, o horário/valor inventado passaria na segunda tentativa.
 */
function falasDoLeadTexto(historico: readonly Msg[]): string {
  const doLead = (t: string) => !/AUTO_IGNORE\]/.test(t);
  return historico.filter((m) => m.role === 'user').map((m) => typeof m.content === 'string' ? (doLead(m.content) ? m.content : '')
    : Array.isArray(m.content) ? (m.content as Record<string, unknown>[]).filter((b) => b?.type === 'text' && doLead(String(b.text ?? '')))
      .map((b) => String(b.text ?? '')).join('\n') : '')
    .join('\n');
}

// ── Horário de AULA não é oferta de reunião (02/12/2026) ────────────────────────────────────────
// A trava lia "te espero na aula hoje às 19h. … com o que vc trabalha hoje?" como horário inventado: a
// fala tem "?" e o 19h não vem de consulta de agenda. A IA repetia a frase (estava certa) e a fala era
// descartada. Em 30 dias: 238 falas descartadas, todas com o lead sem resposta; 214 eram o horário da
// aula (132 na persona aula num dia só, 17/11, e 82 na persona de pós, onde o lead tinha recebido o
// convite da aula pela campanha).
// Regra: o horário passa quando (1) é MESMO o da aula — o do cadastro (crm_aulas.inicio_em) ou o que
// está na conversa numa mensagem sobre a aula (o convite da campanha) — e (2) a fala o diz falando da
// aula: a frase, ou uma das duas anteriores, cita aula/convite, e a frase não fala da reunião.
// Hora de aula que não bate com nenhuma fonte segue barrada, e o mesmo horário oferecido para a
// conversa com o monitor também.
const RE_SOBRE_AULA = /\b(aula|live|evento|palestra|webinar|transmiss[aã]o|convite|youtube)\b/i;
const RE_SOBRE_REUNIAO = /\b(monitor|meet|reuni[aã]o|encaixe)\b/i;
// O "?" de um link ("youtube.com/watch?v=…") não é pergunta, e os pontos dele não fecham frase.
const semLinks = (texto: string) => texto.replace(/https?:\/\/\S+/g, ' ');
// Quebra de linha dupla gera pedaço em branco: sem o filtro ele gastava a janela de "frases anteriores".
const frasesDe = (texto: string) => semLinks(texto).split(/(?<=[.?!\n])/).filter((f) => f.trim());

/** "HH:MM" de Brasília do início da aula cadastrada (crm_aulas.inicio_em); null sem data válida. */
export function horarioDaAula(inicioEm: string | null | undefined): string | null {
  const ms = Date.parse(String(inicioEm ?? ''));
  if (!Number.isFinite(ms)) return null;
  const local = new Date(ms - 3 * 3600_000); // Brasília = UTC-3 fixo
  return `${String(local.getUTCHours()).padStart(2, '0')}:${String(local.getUTCMinutes()).padStart(2, '0')}`;
}

/** Horários das mensagens da conversa que falam da aula e não da reunião (correção interna e ferramenta não contam). */
function horariosDeAulaNaConversa(historico: readonly Msg[]): Set<string> {
  const out = new Set<string>();
  const ler = (bruto: string) => {
    const texto = semLinks(bruto);
    if (/AUTO_IGNORE\]/.test(texto) || !RE_SOBRE_AULA.test(texto) || RE_SOBRE_REUNIAO.test(texto)) return;
    for (const h of horarios(texto)) out.add(h);
  };
  for (const m of historico) {
    if (typeof m.content === 'string') ler(m.content);
    else if (Array.isArray(m.content)) {
      for (const b of m.content as Record<string, unknown>[]) if (b?.type === 'text') ler(String(b.text ?? ''));
    }
  }
  return out;
}

/**
 * Horários que a fala OFERECE (tem pergunta) e que não saíram das últimas consultas de agenda, nem da
 * boca do lead, nem de um agendamento real. Mais estrita que horariosInventados (saida.ts), que
 * aceitava qualquer horário que já tivesse aparecido na conversa, inclusive de consulta antiga.
 * `aula.horario` = o "HH:MM" da aula da campanha do lead, quando há (horarioDaAula).
 */
export function horariosNaoOfertados(resposta: string, historico: readonly Msg[], aula: { horario?: string | null; fuso?: FusoDoLead | null } = {}): string[] {
  if (!semLinks(resposta).includes('?')) return [];
  const semDuracao = resposta.replace(/\b\d{1,2}h\s+de\s+anteced\w*/gi, '').replace(/\b(24|48)h\b/gi, '');
  const oferecidos = horarios(semDuracao);
  if (!oferecidos.size) return [];
  const permitidos = new Set<string>();
  for (const o of opcoesDeAgenda(historico) ?? []) {
    permitidos.add(o.horario);
    // O mesmo horário no fuso que o DDD do lead sugere é horário conhecido, não inventado.
    const deLa = horaNoFuso(o.horario, aula.fuso);
    if (deLa) permitidos.add(deLa);
  }
  for (const h of horariosDoLead(falasDoLeadTexto(historico))) permitidos.add(h);
  for (const r of resultadosDeFerramenta(historico)) {
    if (r.agendamento_id || r.confirmacao) for (const h of horarios(JSON.stringify(r))) permitidos.add(h);
  }
  const pendentes = [...oferecidos].filter((h) => !permitidos.has(h));
  if (!pendentes.length) return [];
  const daAula = horariosDeAulaNaConversa(historico);
  if (aula.horario) daAula.add(aula.horario);
  if (!daAula.size) return pendentes;
  const frases = frasesDe(semDuracao);
  const ditoSobreAAula = (h: string) => {
    let visto = false;
    for (let i = 0; i < frases.length; i++) {
      if (!horarios(frases[i]).has(h)) continue;
      visto = true;
      const falaDaAula = frases.slice(Math.max(0, i - 2), i + 1).some((f) => RE_SOBRE_AULA.test(f));
      if (!falaDaAula || RE_SOBRE_REUNIAO.test(frases[i])) return false;
    }
    return visto;
  };
  return pendentes.filter((h) => !(daAula.has(h) && ditoSobreAAula(h)));
}

const RE_DINHEIRO = /R\$\s?\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?|R\$\s?\d+(?:,\d{1,2})?|\b\d{1,3}(?:\.\d{3})*(?:,\d{2})?\s*reais\b/gi;
const centavos = (t: string) => {
  const n = t.replace(/R\$|reais/gi, '').trim().replace(/\./g, '').replace(',', '.');
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) : NaN;
};

/** Valores em dinheiro na fala que não vieram de nenhuma ferramenta nem do lead. */
export function valoresInventados(resposta: string, historico: readonly Msg[]): string[] {
  const achados = [...resposta.matchAll(RE_DINHEIRO)].map((m) => m[0].trim());
  if (!achados.length) return [];
  const fontes = resultadosDeFerramenta(historico).map((r) => JSON.stringify(r)).join('\n') + '\n' + falasDoLeadTexto(historico);
  const permitidos = new Set([...fontes.matchAll(RE_DINHEIRO)].map((m) => centavos(m[0])).filter(Number.isFinite));
  return achados.filter((a) => !permitidos.has(centavos(a)));
}

const RE_AFIRMA_MARCADA = [
  // "segue/continua marcada" (30/09/2026): o jeito de reafirmar uma reunião que a equipe já tinha cancelado.
  /\b(reuni[aã]o|conversa|hor[aá]rio|encaixe)\b[^.?!\n]{0,40}\b(est[aá]|t[aá]|ficou|foi|fica|j[aá]|segue|continua|permanece)\s+(confirmad|marcad|agendad|reservad|garantid)[oa]/i,
  /\b(confirmad|marcad|agendad|reservad)[oa]s?\b[^.?!\n]{0,25}\b(sua|a|nossa)\s+(reuni[aã]o|conversa)/i,
  /\b(j[aá]\s+)?(marquei|agendei|reservei|confirmei)\b/i,
  /meet\.google\.com\//i,
];

/**
 * A fala diz que a reunião está marcada (ou manda link do Meet) sem nenhum agendamento criado:
 * nem nesta conversa (confirmar/remarcar com sucesso) nem antes (lead já agendado).
 */
/**
 * `agenda` (30/09/2026, reunioesDoLead.ts): a situação REAL das reuniões. Com ela, um agendamento antigo
 * no histórico não vale mais como prova — a reunião pode ter sido cancelada ou remarcada pela equipe
 * (casos Marwin e Elder). Sem ela (null/ausente, leitura falhou), a regra de sempre.
 */
export function afirmaReuniaoSemCriar(
  resposta: string, historico: readonly Msg[], leadJaAgendado: boolean,
  agenda: { marcadaNaAgenda?: boolean | null; agendouNestaRodada?: boolean } = {},
): boolean {
  if (leadJaAgendado || agenda.agendouNestaRodada || agenda.marcadaNaAgenda === true) return false;
  if (agenda.marcadaNaAgenda !== false && resultadosDeFerramenta(historico).some((r) => r.agendamento_id)) return false;
  return RE_AFIRMA_MARCADA.some((re) => re.test(resposta)) || esperaNaReuniao(resposta);
}

// "te espero às 15h30" (casos Marwin e Elder, 17 e 24/09/2026): combinado de reunião dito como fato. Só
// conta fora de frase sobre aula/evento — "te espero às 19h na aula" é convite de aula, e está certo.
const RE_TE_ESPERO = /\bte\s+espero\b[^.?!\n]{0,30}?(\b\d{1,2}\s*h|\b\d{1,2}:\d{2})/i;
const RE_AULA_OU_EVENTO = /\b(aula|live|evento|palestra|webinar|transmiss[aã]o)\b/i;
function esperaNaReuniao(resposta: string): boolean {
  return resposta.split(/(?<=[.?!\n])/).some((frase) => RE_TE_ESPERO.test(frase) && !RE_AULA_OU_EVENTO.test(frase));
}

/** Correção interna (não vai ao lead): diz o que foi barrado e manda refazer preservando o resto. */
export function correcaoDaFala(motivo: 'valor' | 'reuniao', texto: string, detalhe: string): string {
  const porque = motivo === 'valor'
    ? `cita valor(es) (${detalhe}) que não vieram de nenhuma ferramenta nesta conversa. Valor não se escreve na conversa: o integral está no cronograma e a condição é com o monitor. Fale sem citar número`
    : 'diz que a reunião está marcada/confirmada (ou manda link), mas nenhum agendamento foi criado. Reunião só existe depois que confirmar_agendamento retorna sucesso: se o lead escolheu horário, confira elegibilidade e agende; senão, não afirme que está marcado';
  return '[CORRECAO_INTERNA_AUTO_IGNORE] Sua última mensagem NÃO foi enviada ao lead: ela ' + porque + '. O texto barrado foi:\n'
    + `"""\n${cortar(texto, 600)}\n"""\n`
    + 'Refaça agora PRESERVANDO todo o resto do conteúdo (acolhimento, quebra de objeção, argumento). '
    + 'Mude só o trecho barrado e não mencione esta correção ao lead.';
}
