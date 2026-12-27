// Relatório do time comercial (pedido do Welinton, 28/11/2026, por áudio + modelo em HTML).
// Régua PURA, testada no vitest (relatorioTime.test.ts). Banco, IA, PDF e envio moram em
// relatorioTimeTick.ts, relatorioTimeIa.ts e relatorioTimePdf.ts.
//
//   Diário   seg a sex: gera a partir de 07:45 e envia a partir de 08:00 (até 13:59), com o dia
//            útil anterior (segunda traz a SEXTA, como ele pediu no áudio; o sábado só aparece no
//            semanal).
//   Semanal  quarta: gera a partir de 12:00 e envia na rodada seguinte (até 19:59), com a semana
//            comercial de quarta a terça. Meio-dia porque até lá a secretaria valida as vendas.
//
// As LINHAS são as da planilha de Métricas do Time ("o que aconteceu no período", carteira atual,
// todos os produtos): espelho de criarLinhasPlanilha / criarLinhasPlanilhaSdrs /
// calcularIndicadores / totalizarPlanilha (src/lib/metricasComerciais/planilha*.ts) e de
// cplMarketingCentavos (custoLeadMarketing.ts). Mudou a régua lá? Mude aqui na mesma tarefa.
// O atingimento da semana é o da aba Desempenho (comercial_pct_semanas).

export const VERSAO_SNAPSHOT = 1 as const;

/** Janelas em minutos do dia (Brasília). A rodada que gera nunca envia: o envio sai na seguinte. */
export const JANELA_DIARIO = { geraDesde: 7 * 60 + 45, enviaDesde: 8 * 60, fim: 14 * 60 } as const;
export const JANELA_SEMANAL = { geraDesde: 12 * 60, enviaDesde: 12 * 60, fim: 20 * 60 } as const;

/** Abaixo de 71% o multiplicador do prêmio é zero (regras_comissionamento): o variável não desbloqueia. */
export const PCT_MINIMO_PREMIO = 71;
export const PCT_META = 100;
/** Limites de atenção da pauta comercial (aba Desempenho, `ATENCAO` em montar.ts). */
export const ATENCAO_COMPARECIMENTO_PCT = 50;
export const ATENCAO_CONVERSAO_PCT = 25;
/** Taxa sobre 1 ou 2 reuniões não acende vermelho: com tão pouco, 0% e 100% são acaso. */
export const BASE_MINIMA_ALERTA = 3;

/** Cargos que entram na tabela dos vendedores (L4_VEND_USER_TYPES do front). */
const CARGOS_VENDEDOR = new Set(["vendedor", "vendedor_vendas_ativas", "coordenador"]);

export type TipoRelatorio = "diario" | "semanal";
export interface PeriodoRelatorio { tipo: TipoRelatorio; de: string; ate: string }
export interface JanelaRelatorio extends PeriodoRelatorio { geraDesde: number; enviaDesde: number; fim: number }

// ── Datas (AAAA-MM-DD, meio-dia UTC para não escorregar de dia pelo fuso) ─────────────────

const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

export function diaDaSemana(ymd: string): number {
  return new Date(`${ymd}T12:00:00Z`).getUTCDay();
}
export function addDias(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function ddmm(ymd: string): string {
  const [, m, d] = ymd.split("-");
  return `${d}/${m}`;
}
export function ddmmaaaa(ymd: string): string {
  const [a, m, d] = ymd.split("-");
  return `${d}/${m}/${a}`;
}
export function nomeDoDia(ymd: string): string {
  return DIAS[diaDaSemana(ymd)];
}
export function diasCorridos(de: string, ate: string): number {
  const ms = Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`);
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms / 86_400_000) + 1 : 0;
}

/** Os relatórios do dia `hoje`, com as janelas (minutos do dia, Brasília). Sábado e domingo: nenhum. */
export function janelasDoDia(hoje: string): JanelaRelatorio[] {
  const d = diaDaSemana(hoje);
  const out: JanelaRelatorio[] = [];
  if (d >= 1 && d <= 5) {
    const dia = addDias(hoje, d === 1 ? -3 : -1);
    out.push({ tipo: "diario", de: dia, ate: dia, ...JANELA_DIARIO });
  }
  if (d === 3) out.push({ tipo: "semanal", de: addDias(hoje, -7), ate: addDias(hoje, -1), ...JANELA_SEMANAL });
  return out;
}

/**
 * Os relatórios dentro da janela agora (`minuto` = minutos desde 00:00 em Brasília). A janela
 * existe para a rodada perdida (edge fora do ar) ainda sair na mesma manhã ou tarde; depois dela,
 * não sai mais (e o TI é avisado).
 */
export function relatoriosDevidos(hoje: string, minuto: number): JanelaRelatorio[] {
  return janelasDoDia(hoje).filter((j) => minuto >= j.geraDesde && minuto < j.fim);
}

/** "HH:MM" de minutos do dia. */
export function hhmm(minuto: number): string {
  return `${String(Math.floor(minuto / 60)).padStart(2, "0")}:${String(minuto % 60).padStart(2, "0")}`;
}

/** O período tem o formato certo para o tipo? (diário = 1 dia; semanal = quarta a terça). */
export function periodoValido(p: PeriodoRelatorio): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.de) || !/^\d{4}-\d{2}-\d{2}$/.test(p.ate)) return false;
  if (p.tipo === "diario") return p.de === p.ate;
  return diaDaSemana(p.de) === 3 && addDias(p.de, 6) === p.ate;
}

// ── Formatação pt-BR (regra de ouro 5: duas casas em todo número que não é contagem) ─────────

const fInt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const fDec = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const SEM_VALOR = "—";

/**
 * Texto para a fonte padrão do PDF (Helvetica, WinAnsi): um caractere fora dela faz o jsPDF
 * espaçar a linha INTEIRA letra a letra (provado na revisão de 28/11/2026). Troca os símbolos
 * comuns por equivalentes e tira o resto (emoji, setas raras).
 */
const TROCA_PDF: Array<[RegExp, string]> = [
  [/[—–−‒]/g, "-"], [/→|⟶|➜|➔/g, "->"], [/←/g, "<-"], [/≥/g, ">="], [/≤/g, "<="], [/≈|∼/g, "~"],
  [/≠/g, "<>"], [/×/g, "x"], [/[“”„«»]/g, '"'], [/[‘’‚]/g, "'"], [/…/g, "..."], [/[•●▪]/g, "-"],
  [/\u00a0/g, " "],
];
export function paraPdf(texto: string): string {
  let t = String(texto ?? "");
  for (const [de, para] of TROCA_PDF) t = t.replace(de, para);
  // Sobra só ASCII imprimível, quebra de linha e o Latin-1 (acentos do português).
  return t.replace(/[^\n\x20-\x7E\u00A1-\u00FF]/g, "");
}
export function fmtInt(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? SEM_VALOR : fInt.format(n);
}
export function fmtDec(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? SEM_VALOR : fDec.format(n);
}
export function fmtPct(n: number | null | undefined): string {
  return n == null || !Number.isFinite(n) ? SEM_VALOR : `${fDec.format(n)}%`;
}
export function fmtMoeda(centavos: number | null | undefined): string {
  return centavos == null || !Number.isFinite(centavos) ? SEM_VALOR : `R$ ${fDec.format(centavos / 100)}`;
}
/** Tempo de ligação em h:mm:ss (o mesmo formato da planilha). */
export function fmtTempo(seg: number | null | undefined): string {
  if (seg == null || !Number.isFinite(seg)) return SEM_VALOR;
  const s = Math.max(0, Math.round(seg));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

// ── O que a função do banco devolve (comercial_relatorio_time_dados) ─────────────────────────

// deno-lint-ignore no-explicit-any
type Json = any;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const numOuNulo = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// ── Linhas, indicadores e totais ─────────────────────────────────────────────────────────────

export type GrupoSdr = "captacao" | "reativacao" | "a_definir" | "automacao";

export interface LinhaTime {
  id: string;
  nome: string;
  cargo: string | null;
  ativo: boolean;
  leads: number;
  agendamentos: number;
  comparecimentos: number;
  matriculas: number;
  /** SDR: coluna "Não comp."; vendedor: só entra nos dados gerais. */
  naoCompareceram: number | null;
  /** Só vendedor (dados gerais): canceladas, desqualificadas e reuniões ainda sem resultado. */
  canceladas: number | null;
  desqualificadas: number | null;
  semResultado: number | null;
  indicacoes: number | null;
  organicos: number | null;
  ligacaoSegundos: number | null;
  interacoes: number | null;
  interacoesComLead: number | null;
  leadsContatados: number | null;
}

export interface Indicadores {
  captacoes: number | null;
  captacoesComparecimento: number | null;
  leadAgendamento: number | null;
  leadComparecimento: number | null;
  agendamentoComparecimento: number | null;
  comparecimentoVenda: number | null;
  leadVenda: number | null;
  cacCentavos: number | null;
  mediaInteracoes: number | null;
  leadsDia: number | null;
}

export interface MetaSemana {
  pontos: number;
  meta: number;
  pct: number | null;
  pontosBase: number;
  pontosVr: number;
}

export type ColunaAlerta = "agendamentoComparecimento" | "comparecimentoVenda";

export interface LinhaRelatorio extends LinhaTime {
  ind: Indicadores;
  /** Colunas que saem em vermelho (limites de atenção da pauta). */
  alertas: ColunaAlerta[];
  meta: MetaSemana | null;
  grupo?: GrupoSdr;
}

const taxa = (n: number, d: number): number | null => (d > 0 ? (n / d) * 100 : null);

/** cplMarketingCentavos do front: sem Meta E Google no período, o custo fica indisponível. */
export function cplCentavos(cpl: Json): { centavos: number | null; motivo: string | null; verbaCentavos: number | null; leadsPago: number | null } {
  if (!cpl || typeof cpl !== "object") return { centavos: null, motivo: "sem dado de mídia do Marketing", verbaCentavos: null, leadsPago: null };
  const verba = numOuNulo(cpl.verba_centavos);
  const leads = numOuNulo(cpl.leads_pago);
  const cob = cpl.cobertura ?? {};
  const base = { verbaCentavos: verba, leadsPago: leads };
  if (cob.historico_parcial) return { centavos: null, motivo: "histórico de mídia parcial no período", ...base };
  if (!num(cob.dias_meta)) return { centavos: null, motivo: "sem coleta da Meta Ads no período", ...base };
  if (!num(cob.dias_google)) {
    const ultima = typeof cob.ultima_coleta_google === "string" ? cob.ultima_coleta_google.slice(0, 10) : null;
    return { centavos: null, motivo: `sem coleta do Google Ads no período${ultima ? ` (a última foi em ${ddmmaaaa(ultima)})` : ""}`, ...base };
  }
  if (!verba || !leads) return { centavos: null, motivo: "sem verba ou sem leads pagos no período", ...base };
  return { centavos: verba / leads, motivo: null, ...base };
}

export function calcularIndicadores(l: LinhaTime, dias: number, cpl: number | null): Indicadores {
  const captacoes = l.indicacoes === null || l.organicos === null ? null : l.indicacoes + l.organicos;
  return {
    captacoes,
    captacoesComparecimento: captacoes !== null && l.comparecimentos > 0 ? captacoes / l.comparecimentos : null,
    leadAgendamento: taxa(l.agendamentos, l.leads),
    leadComparecimento: taxa(l.comparecimentos, l.leads),
    agendamentoComparecimento: taxa(l.comparecimentos, l.agendamentos),
    comparecimentoVenda: taxa(l.matriculas, l.comparecimentos),
    leadVenda: taxa(l.matriculas, l.leads),
    // Premissa média por lead recebido (leads × CPL ÷ matrículas). Não é o CAC financeiro real.
    cacCentavos: cpl !== null && Number.isFinite(cpl) && cpl >= 0 && l.matriculas > 0 && l.leads > 0
      ? Math.round((l.leads * cpl) / l.matriculas) : null,
    mediaInteracoes: l.interacoesComLead !== null && (l.leadsContatados ?? 0) > 0
      ? l.interacoesComLead / (l.leadsContatados as number) : null,
    leadsDia: dias > 0 ? l.leads / dias : null,
  };
}

export function alertasDaLinha(l: LinhaTime, ind: Indicadores): ColunaAlerta[] {
  const out: ColunaAlerta[] = [];
  if (l.agendamentos >= BASE_MINIMA_ALERTA && ind.agendamentoComparecimento !== null
    && ind.agendamentoComparecimento < ATENCAO_COMPARECIMENTO_PCT) out.push("agendamentoComparecimento");
  if (l.comparecimentos >= BASE_MINIMA_ALERTA && ind.comparecimentoVenda !== null
    && ind.comparecimentoVenda < ATENCAO_CONVERSAO_PCT) out.push("comparecimentoVenda");
  return out;
}

/** Totais recalculam as razões a partir das somas; nunca média de percentuais. */
export function totalizar(linhas: LinhaTime[], nome: string): LinhaTime {
  const soma = (k: "leads" | "agendamentos" | "comparecimentos" | "matriculas") => linhas.reduce((s, l) => s + l[k], 0);
  // Falta de dado de UMA pessoa deixa o total "—", como no rodapé da planilha.
  const somaCompleta = (k: "naoCompareceram" | "canceladas" | "desqualificadas" | "semResultado" | "indicacoes" | "organicos" | "ligacaoSegundos" | "interacoes" | "interacoesComLead" | "leadsContatados") =>
    !linhas.length || linhas.some((l) => l[k] === null) ? null : linhas.reduce((s, l) => s + (l[k] ?? 0), 0);
  return {
    id: "__total__", nome, cargo: null, ativo: true,
    leads: soma("leads"), agendamentos: soma("agendamentos"), comparecimentos: soma("comparecimentos"), matriculas: soma("matriculas"),
    naoCompareceram: somaCompleta("naoCompareceram"), canceladas: somaCompleta("canceladas"),
    desqualificadas: somaCompleta("desqualificadas"), semResultado: somaCompleta("semResultado"),
    indicacoes: somaCompleta("indicacoes"), organicos: somaCompleta("organicos"),
    ligacaoSegundos: somaCompleta("ligacaoSegundos"), interacoes: somaCompleta("interacoes"),
    interacoesComLead: somaCompleta("interacoesComLead"), leadsContatados: somaCompleta("leadsContatados"),
  };
}

const SEM_ATIVIDADE = {
  indicacoes: null, organicos: null, ligacaoSegundos: null,
  interacoes: null, interacoesComLead: null, leadsContatados: null,
} as const;

/**
 * Vendedores: chegada (leads) + atividade do período (reuniões pela data marcada, matrículas pela
 * assinatura) + atividade complementar (captações, ligação, mensagens). Espelho de
 * l4VendPessoasPeriodo + criarLinhasPlanilha: quem só trabalhou lead antigo continua visível.
 */
export function linhasVendedores(dados: Json, avisos: string[]): LinhaTime[] {
  const mapa = new Map<string, LinhaTime>();
  const base = (p: Json): LinhaTime => ({
    id: String(p.id), nome: String(p.nome ?? ""), cargo: p.user_type ?? null, ativo: p.ativo !== false,
    leads: 0, agendamentos: 0, comparecimentos: 0, matriculas: 0,
    naoCompareceram: 0, canceladas: 0, desqualificadas: 0, semResultado: 0, ...SEM_ATIVIDADE,
  });
  for (const c of (dados?.vendedores_chegada ?? []) as Json[]) {
    if (!c?.id) continue;
    mapa.set(String(c.id), { ...base(c), leads: num(c.leads) });
  }
  for (const a of (dados?.vendedores_atividade ?? []) as Json[]) {
    if (!a?.id) continue;
    const l = mapa.get(String(a.id)) ?? base(a);
    l.agendamentos = num(a.reunioes);
    l.comparecimentos = num(a.compareceram);
    l.matriculas = num(a.convertidas);
    l.naoCompareceram = num(a.nao_compareceram);
    l.canceladas = num(a.canceladas);
    l.desqualificadas = num(a.desqualificadas);
    l.semResultado = num(a.a_realizar);
    mapa.set(l.id, l);
  }
  for (const [id, l] of mapa) if (!l.cargo || !CARGOS_VENDEDOR.has(l.cargo)) mapa.delete(id);

  const ex = dados?.vendedores_extras;
  const per = dados?.periodo;
  const extrasValidos = ex?.periodo?.de === per?.de && ex?.periodo?.ate === per?.ate;
  if (!extrasValidos) avisos.push("Atividade dos vendedores (captações, ligação e interações) indisponível neste relatório.");
  for (const e of (extrasValidos ? ex.linhas : []) as Json[]) {
    if (!e?.vendedor_id) continue;
    let l = mapa.get(String(e.vendedor_id));
    const temAtividade = num(e.indicacoes_cadastradas) > 0 || num(e.organicos_cadastrados) > 0
      || num(e.mensagens_humanas_enviadas) > 0 || num(e.tempo_conversa_segundos) > 0;
    if (!l && !temAtividade) continue;
    if (!l) {
      l = base({ id: e.vendedor_id, nome: e.nome, ativo: e.ativo, user_type: "vendedor" });
      mapa.set(l.id, l);
    }
    l.indicacoes = num(e.indicacoes_cadastradas);
    l.organicos = num(e.organicos_cadastrados);
    l.ligacaoSegundos = numOuNulo(e.tempo_conversa_segundos);
    l.interacoes = num(e.mensagens_humanas_enviadas);
    l.interacoesComLead = num(e.mensagens_com_lead);
    l.leadsContatados = num(e.leads_contatados_whatsapp);
  }
  const cob = dados?.vendedores_cobertura;
  const semDono = num(cob?.reunioes_sem_dono), semVendedor = num(cob?.convertidas_sem_vendedor);
  if (semDono > 0) avisos.push(semDono === 1 ? "1 reunião do período sem vendedor responsável ficou fora da tabela." : `${fmtInt(semDono)} reuniões do período sem vendedor responsável ficaram fora da tabela.`);
  if (semVendedor > 0) avisos.push(semVendedor === 1 ? "1 matrícula sem vendedor ficou fora da tabela." : `${fmtInt(semVendedor)} matrículas sem vendedor ficaram fora da tabela.`);
  return [...mapa.values()];
}

/** SDRs: espelho de criarLinhasPlanilhaSdrs (leads recebidos + atividade própria do SDR). */
export function linhasSdrs(dados: Json, avisos: string[]): LinhaTime[] {
  const recebidos = new Map<string, number>();
  for (const r of (dados?.sdrs_recebidos?.linhas ?? []) as Json[]) {
    if (r?.usuario_id) recebidos.set(String(r.usuario_id), num(r.leads_recebidos));
  }
  const linhas = new Map<string, LinhaTime>();
  for (const a of (dados?.sdrs_atividade?.linhas ?? []) as Json[]) {
    if (!a?.sdr_id) continue;
    linhas.set(String(a.sdr_id), {
      id: String(a.sdr_id), nome: String(a.nome ?? ""), cargo: null, ativo: a.ativo !== false,
      leads: recebidos.get(String(a.sdr_id)) ?? 0,
      agendamentos: num(a.agendamentos), comparecimentos: num(a.comparecimentos),
      naoCompareceram: num(a.nao_compareceram), matriculas: num(a.matriculas),
      canceladas: null, desqualificadas: null, semResultado: null,
      indicacoes: num(a.indicacoes_cadastradas), organicos: num(a.organicos_cadastrados),
      ligacaoSegundos: numOuNulo(a.tempo_conversa_segundos), interacoes: num(a.mensagens_humanas_enviadas),
      interacoesComLead: num(a.mensagens_com_lead), leadsContatados: num(a.leads_contatados_whatsapp),
    });
  }
  // A planilha acusa erro quando um SDR recebeu lead e a atividade não veio. Aqui a linha entra
  // com os leads e a atividade "—", e o relatório avisa: não deixa de sair por isso.
  for (const r of (dados?.sdrs_recebidos?.linhas ?? []) as Json[]) {
    const id = String(r?.usuario_id ?? "");
    if (!id || linhas.has(id) || num(r.leads_recebidos) === 0) continue;
    linhas.set(id, {
      id, nome: String(r.nome ?? ""), cargo: null, ativo: r.ativo !== false, leads: num(r.leads_recebidos),
      agendamentos: 0, comparecimentos: 0, naoCompareceram: null, matriculas: 0, canceladas: null, desqualificadas: null, semResultado: null,
      ...SEM_ATIVIDADE,
    });
    avisos.push(`A atividade de ${r.nome ?? "um SDR"} não veio junto com os leads recebidos; a linha saiu só com os leads.`);
  }
  return [...linhas.values()].filter((l) => l.ativo || l.leads > 0 || l.agendamentos > 0 || l.matriculas > 0
    || (l.indicacoes ?? 0) + (l.organicos ?? 0) > 0 || (l.interacoes ?? 0) > 0 || (l.ligacaoSegundos ?? 0) > 0);
}

// ── Selo, cartões individuais, zerados e validação ───────────────────────────────────────────

/** bateu ≥ 100% · faixa 71% a 99,99% · abaixo < 71% · parcial = a semana ainda está correndo. */
export type Selo = "bateu" | "faixa" | "abaixo" | "parcial" | "sem_meta";

export const ROTULO_SELO: Record<Selo, string> = {
  bateu: "Bateu a meta",
  faixa: "Não bateu a meta",
  abaixo: "Abaixo de 71%",
  parcial: "Semana em andamento",
  sem_meta: "Sem meta cadastrada",
};

/**
 * O selo depende da SEMANA, não do tipo do relatório: o diário de quarta traz a terça, com a semana
 * já fechada, e mostra o selo de verdade.
 */
export function seloDaMeta(meta: MetaSemana | null, semanaEmAndamento: boolean): Selo {
  if (!meta || !meta.meta || meta.pct === null) return "sem_meta";
  if (semanaEmAndamento) return "parcial";
  if (meta.pct >= PCT_META) return "bateu";
  if (meta.pct >= PCT_MINIMO_PREMIO) return "faixa";
  return "abaixo";
}

export interface PessoaCard {
  id: string;
  nome: string;
  papel: "vendedor" | "sdr";
  rotulo: string;
  selo: Selo;
  meta: MetaSemana | null;
  /** Os números do período numa linha (determinístico; a IA escreve a leitura por cima). */
  numeros: string;
}

export const TITULO_GRUPO: Record<GrupoSdr, string> = {
  captacao: "Captação · Instagram e LinkedIn",
  reativacao: "Reativação · ligação e base antiga",
  a_definir: "Função ainda a definir",
  automacao: "Automação · IA SDR",
};

function rotuloVendedor(cargo: string | null): string {
  return cargo === "coordenador" ? "coordenação de vendas" : "vendas";
}
function rotuloSdr(grupo: GrupoSdr): string {
  return grupo === "captacao" ? "SDR · captação" : grupo === "reativacao" ? "SDR · reativação" : "SDR · função a definir";
}

/**
 * Sem produção nem atividade no período (o "zeradas na semana" do modelo). Lead que CHEGOU não
 * conta: chegar é coisa do rodízio, não da pessoa. Quem recebeu e não mexeu é exatamente o caso.
 */
export function zerado(l: LinhaRelatorio): boolean {
  return l.agendamentos === 0 && l.comparecimentos === 0 && l.matriculas === 0
    && (l.ind.captacoes ?? 0) === 0 && (l.interacoes ?? 0) === 0 && (l.ligacaoSegundos ?? 0) === 0
    && (l.meta?.pontos ?? 0) === 0;
}

export function numerosVendedor(l: LinhaRelatorio): string {
  return [
    `${fmtInt(l.matriculas)} ${l.matriculas === 1 ? "matrícula" : "matrículas"}`,
    `${fmtInt(l.comparecimentos)} de ${fmtInt(l.agendamentos)} reuniões comparecidas`,
    `conversão ${fmtPct(l.ind.comparecimentoVenda)}`,
    `${fmtInt(l.leads)} leads`,
  ].join(" · ");
}
export function numerosSdr(l: LinhaRelatorio): string {
  return [
    `${fmtInt(l.agendamentos)} agend.`,
    `${fmtInt(l.comparecimentos)} comp.`,
    `${fmtInt(l.matriculas)} matr.`,
    `${fmtInt(l.ind.captacoes)} capt.`,
    `${fmtInt(l.leads)} leads`,
  ].join(" · ");
}
export function textoMeta(meta: MetaSemana | null, semanaEmAndamento: boolean): string {
  if (!meta || !meta.meta) return "Sem meta da semana cadastrada.";
  const base = `${fmtDec(meta.pontos)} de ${fmtDec(meta.meta)} pontos (${fmtPct(meta.pct)})`;
  return semanaEmAndamento ? `Semana até agora: ${base}` : `Semana: ${base}`;
}

// ── A foto do relatório ──────────────────────────────────────────────────────────────────────

export interface DadosGerais {
  matriculas: number;
  reunioes: number;
  compareceram: number;
  naoCompareceram: number | null;
  canceladas: number | null;
  desqualificadas: number | null;
  semResultado: number | null;
  comparecimento: number | null;
  conversao: number | null;
  leadsVendedores: number;
  captacoesSdrs: number | null;
}

export interface SnapshotRelatorio {
  versao: typeof VERSAO_SNAPSHOT;
  tipo: TipoRelatorio;
  periodo: { de: string; ate: string; dias: number };
  semana: { ini: string; fim: string; numero: number | null; ano: number | null; emAndamento: boolean };
  gerais: DadosGerais;
  cpl: { centavos: number | null; motivo: string | null; verbaCentavos: number | null; leadsPago: number | null };
  vendedores: { linhas: LinhaRelatorio[]; total: LinhaRelatorio };
  sdrs: { grupos: Array<{ grupo: GrupoSdr; titulo: string; linhas: LinhaRelatorio[] }>; total: LinhaRelatorio };
  pessoas: PessoaCard[];
  zerados: Array<{ id: string; nome: string; papel: "vendedor" | "sdr"; leads: number }>;
  /** Ids de quem ficou abaixo de 71% da meta na semana (só no semanal; inclui os zerados). */
  validacao: string[];
  /** Nome e meta de quem está na validação (pode não ter linha na tabela). */
  nomesValidacao: Record<string, { nome: string; meta: MetaSemana | null }>;
  avisos: string[];
  /** Quadro "Vendedor a vendedor" contra o período anterior (desde 01/12/2026; foto antiga não tem). */
  quadro?: QuadroVendedores | null;
}

const ordemVendedor = (a: LinhaRelatorio, b: LinhaRelatorio) =>
  b.matriculas - a.matriculas || b.comparecimentos - a.comparecimentos || b.leads - a.leads || a.nome.localeCompare(b.nome, "pt-BR");
const ordemSdr = (a: LinhaRelatorio, b: LinhaRelatorio) =>
  b.agendamentos - a.agendamentos || b.matriculas - a.matriculas || b.leads - a.leads || a.nome.localeCompare(b.nome, "pt-BR");

/** Primeiro nome + sobrenome curto quando o nome é longo ("Walmyr Correia Monteiro Junior" → "Walmyr Correia"). */
export function nomeCurto(nome: string): string {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  if (partes.length <= 2) return partes.join(" ");
  return `${partes[0]} ${partes[1].length <= 3 && partes[2] ? `${partes[1]} ${partes[2]}` : partes[1]}`;
}

export function montarSnapshot(dados: Json, tipo: TipoRelatorio): SnapshotRelatorio {
  const de = String(dados?.periodo?.de ?? "");
  const ate = String(dados?.periodo?.ate ?? "");
  const dias = diasCorridos(de, ate);
  const avisos: string[] = [];
  const cpl = cplCentavos(dados?.cpl);
  if (cpl.centavos === null) avisos.push(`Custo por matrícula indisponível: ${cpl.motivo}. É a mesma regra da planilha de Métricas do Time.`);

  const metas = new Map<string, MetaSemana>();
  const testes = new Set<string>();
  // Cadastrado DEPOIS do fim do período: não existia nele (Hallana, Jaine e Ana Clara entraram em
  // 25 e 26/11 e apareciam zeradas na semana 18–24/11). Fica fora de "sem atividade" e da validação.
  const naoExistia = new Set<string>();
  for (const m of (dados?.metas ?? []) as Json[]) {
    if (!m?.usuario_id) continue;
    if (m.teste === true) testes.add(String(m.usuario_id));
    if (typeof m.criado_em === "string" && ate && m.criado_em.slice(0, 10) > ate) naoExistia.add(String(m.usuario_id));
    metas.set(String(m.usuario_id), {
      pontos: num(m.pontos), meta: num(m.meta), pct: numOuNulo(m.pct),
      pontosBase: num(m.pontos_base), pontosVr: num(m.pontos_vr),
    });
  }
  const funcoes = new Map<string, GrupoSdr>();
  for (const f of (dados?.funcoes_sdr ?? []) as Json[]) {
    if (f?.sdr_id && (f.funcao === "captacao" || f.funcao === "reativacao" || f.funcao === "automacao")) funcoes.set(String(f.sdr_id), f.funcao);
  }
  const emAndamento = dados?.semana?.em_andamento === true;

  const enriquecer = (l: LinhaTime, grupo?: GrupoSdr): LinhaRelatorio => {
    const ind = calcularIndicadores(l, dias, cpl.centavos);
    if (grupo === "automacao") {
      // A IA SDR agenda os leads dos outros (58 agendamentos com 6 leads na semana 46): taxa sobre
      // "os leads dela" passa de 900% e não diz nada. Fica sem valor; contagens e Comp. → Venda ficam.
      Object.assign(ind, { leadAgendamento: null, leadComparecimento: null, leadVenda: null, cacCentavos: null, leadsDia: null });
    }
    return { ...l, ind, alertas: alertasDaLinha(l, ind), meta: metas.get(l.id) ?? null, ...(grupo ? { grupo } : {}) };
  };

  const vend = linhasVendedores(dados, avisos).map((l) => enriquecer(l)).sort(ordemVendedor);
  const totalVend = enriquecer(totalizar(vend, `Time (${vend.length})`));

  const sdrs = linhasSdrs(dados, avisos).map((l) => enriquecer(l, funcoes.get(l.id) ?? "a_definir"));
  const ordemGrupos: GrupoSdr[] = ["captacao", "reativacao", "a_definir", "automacao"];
  const grupos = ordemGrupos
    .map((g) => ({ grupo: g, titulo: TITULO_GRUPO[g], linhas: sdrs.filter((l) => l.grupo === g).sort(ordemSdr) }))
    .filter((g) => g.linhas.length > 0);
  const humanos = sdrs.filter((l) => l.grupo !== "automacao");
  const totalSdr = enriquecer(totalizar(humanos, `Time (${humanos.length})`));

  // Cartão, zerados e validação são de quem está ATIVO e não é conta de teste: a tabela mostra quem
  // saiu e ainda teve lead no período (como a planilha), mas não há alinhamento com quem saiu.
  const conta = (l: LinhaRelatorio) => l.ativo && !testes.has(l.id) && !naoExistia.has(l.id);
  const pessoas: PessoaCard[] = [];
  const zerados: SnapshotRelatorio["zerados"] = [];
  for (const l of vend) {
    if (!conta(l)) continue;
    if (zerado(l)) { zerados.push({ id: l.id, nome: l.nome, papel: "vendedor", leads: l.leads }); continue; }
    pessoas.push({ id: l.id, nome: l.nome, papel: "vendedor", rotulo: rotuloVendedor(l.cargo), selo: seloDaMeta(l.meta, emAndamento), meta: l.meta, numeros: numerosVendedor(l) });
  }
  for (const g of grupos) {
    if (g.grupo === "automacao") continue;
    for (const l of g.linhas) {
      if (!conta(l)) continue;
      if (zerado(l)) { zerados.push({ id: l.id, nome: l.nome, papel: "sdr", leads: l.leads }); continue; }
      pessoas.push({ id: l.id, nome: l.nome, papel: "sdr", rotulo: rotuloSdr(g.grupo), selo: seloDaMeta(l.meta, emAndamento), meta: l.meta, numeros: numerosSdr(l) });
    }
  }

  // Quem tem meta na semana e NENHUMA linha nas tabelas (vendedor sem lead novo, sem reunião e sem
  // atividade: a planilha esconde) também está zerado, e não pode sumir da validação.
  const naTabela = new Set([...vend, ...sdrs].map((l) => l.id));
  const semLinha: Array<{ id: string; nome: string; papel: "vendedor" | "sdr"; meta: MetaSemana }> = [];
  for (const m of (dados?.metas ?? []) as Json[]) {
    const id = String(m?.usuario_id ?? "");
    const meta = metas.get(id);
    if (!id || naTabela.has(id) || m.ativo !== true || testes.has(id) || naoExistia.has(id) || !meta || meta.meta <= 0) continue;
    if (m.familia !== "vendedor" && m.familia !== "sdr") continue;
    if (funcoes.get(id) === "automacao") continue;
    semLinha.push({ id, nome: String(m.nome ?? ""), papel: m.familia, meta });
    if (meta.pontos === 0) zerados.push({ id, nome: String(m.nome ?? ""), papel: m.familia, leads: 0 });
  }

  const abaixo = (meta: MetaSemana | null) => !!meta && meta.meta > 0 && meta.pct !== null && meta.pct < PCT_MINIMO_PREMIO;
  const validacao = tipo === "semanal"
    ? [
      ...[...vend, ...humanos].filter((l) => conta(l) && abaixo(l.meta)).map((l) => l.id),
      ...semLinha.filter((p) => abaixo(p.meta)).map((p) => p.id),
    ]
    : [];
  // A validação lista nomes que podem não estar na tabela: guarda os nomes junto.
  const nomesValidacao: Record<string, { nome: string; meta: MetaSemana | null }> = {};
  for (const l of [...vend, ...humanos]) if (validacao.includes(l.id)) nomesValidacao[l.id] = { nome: l.nome, meta: l.meta };
  for (const p of semLinha) if (validacao.includes(p.id)) nomesValidacao[p.id] = { nome: p.nome, meta: p.meta };

  const ms = dados?.sdrs_atividade?.cobertura;
  const semAutor = num(ms?.mensagens_humanas_sem_autor);
  if (semAutor > 0) avisos.push(semAutor === 1 ? "1 mensagem humana sem autor identificado não entra nas interações." : `${fmtInt(semAutor)} mensagens humanas sem autor identificado não entram nas interações.`);

  const sem = dados?.semana ?? {};
  return {
    versao: VERSAO_SNAPSHOT,
    tipo,
    periodo: { de, ate, dias },
    semana: {
      ini: String(sem.ini ?? ""), fim: String(sem.fim ?? ""),
      numero: numOuNulo(sem.numero), ano: numOuNulo(sem.ano), emAndamento: sem.em_andamento === true,
    },
    gerais: {
      matriculas: totalVend.matriculas,
      reunioes: totalVend.agendamentos,
      compareceram: totalVend.comparecimentos,
      naoCompareceram: totalVend.naoCompareceram,
      canceladas: totalVend.canceladas,
      desqualificadas: totalVend.desqualificadas,
      semResultado: totalVend.semResultado,
      comparecimento: totalVend.ind.agendamentoComparecimento,
      conversao: totalVend.ind.comparecimentoVenda,
      leadsVendedores: totalVend.leads,
      captacoesSdrs: totalSdr.ind.captacoes,
    },
    cpl,
    vendedores: { linhas: vend, total: totalVend },
    sdrs: { grupos, total: totalSdr },
    pessoas,
    zerados,
    validacao,
    nomesValidacao,
    avisos,
  };
}

// ── Quadro "Vendedor a vendedor" ─────────────────────────────────────────────────────────────
//
// Pedido do Welinton em 01/12/2026, sobre o comparativo manual de 25 a 29/11 contra 18 a 24/11:
// cada vendedor com o número do período e, embaixo, o do período anterior (semana anterior no
// semanal; dia útil anterior no diário). Contas da aba Desempenho (comercial_desempenho_conversas e
// _resultado, via comercial_relatorio_time_comparativo). Cores e tolerâncias são as do quadro
// manual, para não pintar ruído: o que mudou menos que a tolerância fica sem cor.

export type CorComparacao = "melhorou" | "piorou" | "igual";
export interface Comparacao { agora: number | null; antes: number | null; cor: CorComparacao | null }
export interface LinhaQuadro {
  id: string;
  nome: string;
  ativo: boolean;
  vendas: Comparacao;
  pontos: Comparacao & { meta: number | null };
  r15: Comparacao;
  sem24: Comparacao;
  conversaDia: Comparacao;
  msgLead: Comparacao;
  audiosDia: Comparacao;
  agendaPropria: Comparacao;
}
export interface QuadroVendedores {
  anterior: { de: string; ate: string; rotulo: string };
  /** Só no semanal: às 07:45 as conversas de ontem ainda não completaram 24 horas. */
  comSem24: boolean;
  /** O diário mostra os pontos da semana até agora sem comparar (a semana ainda está correndo). */
  comparaPontos: boolean;
  linhas: LinhaQuadro[];
}

interface RegraComparacao { maiorMelhor: boolean; abs?: number; rel?: number }
export const REGRAS_QUADRO = {
  vendas: { maiorMelhor: true, abs: 0 },
  pontos: { maiorMelhor: true, abs: 0.2 },
  r15: { maiorMelhor: true, abs: 2 },
  sem24: { maiorMelhor: false, abs: 2 },
  conversaDia: { maiorMelhor: true, rel: 0.05 },
  msgLead: { maiorMelhor: true, rel: 0.05 },
  audiosDia: { maiorMelhor: true, rel: 0.05 },
  agendaPropria: { maiorMelhor: true, abs: 5 },
} as const satisfies Record<string, RegraComparacao>;

/** Período com que o quadro compara: a semana anterior, ou o dia útil anterior (segunda volta à sexta). */
export function periodoAnterior(tipo: TipoRelatorio, de: string, ate: string): { de: string; ate: string; rotulo: string } {
  if (tipo === "semanal") {
    const a = { de: addDias(de, -7), ate: addDias(ate, -7) };
    return { ...a, rotulo: `a semana anterior (${ddmm(a.de)} a ${ddmm(a.ate)})` };
  }
  const d = addDias(de, diaDaSemana(de) === 1 ? -3 : -1);
  return { de: d, ate: d, rotulo: `o dia útil anterior (${nomeDoDia(d)}, ${ddmm(d)})` };
}

/** Verde, laranja ou sem cor. Sem um dos dois números (ou sem base), não compara. */
export function compararValores(antes: number | null, agora: number | null, regra: RegraComparacao): CorComparacao | null {
  if (antes === null || agora === null || !Number.isFinite(antes) || !Number.isFinite(agora)) return null;
  // Na casa dos centavos: 5,60 → 5,80 é 0,2 exato, não 0,2000000001.
  const d = Math.round((agora - antes) * 100) / 100;
  const limite = regra.abs ?? (regra.rel ?? 0.05) * (antes ? Math.abs(antes) : 1);
  if (Math.abs(d) <= limite + 1e-9) return "igual";
  return (regra.maiorMelhor ? d > 0 : d < 0) ? "melhorou" : "piorou";
}

const porUsuario = (lista: Json): Map<string, Json> =>
  new Map((Array.isArray(lista) ? lista : []).filter((x) => x?.user_id).map((x: Json) => [String(x.user_id), x]));
const porDia = (n: unknown, dias: unknown): number | null => {
  const d = numOuNulo(dias);
  const v = numOuNulo(n);
  return v === null || !d ? null : Math.round((v / d) * 100) / 100;
};

/**
 * Monta o quadro para as MESMAS pessoas (e na mesma ordem) da tabela de vendedores. Vendas e pontos
 * do período saem da própria tabela/meta do relatório, para o PDF nunca mostrar dois números para a
 * mesma coisa; o resto, das contas do Desempenho. Quem foi cadastrado depois do período anterior
 * (criadoEm) fica sem "era".
 *
 * Vendas do diário: o "era" vem da FOTO do diário anterior (vendasAntes), a que o Welinton recebeu.
 * O diário sai às 07:45, antes de a secretaria aprovar todas as vendas do dia; recalculado um dia
 * depois, o dia anterior já tem mais vendas aprovadas e pintaria laranja sem queda nenhuma (revisão
 * de 01/12/2026: o 27/11 saiu com Ana Ligia 1 e no dia seguinte já dava 2). Sem essa foto, o número
 * do Desempenho aparece, mas sem cor.
 */
export function montarQuadro(
  s: Pick<SnapshotRelatorio, "tipo" | "periodo" | "vendedores">,
  atual: Json,
  anterior: Json,
  opts: { criadoEm?: Map<string, string>; vendasAntes?: Map<string, number> | null } = {},
): QuadroVendedores {
  const criadoEm = opts.criadoEm ?? new Map<string, string>();
  const ant = periodoAnterior(s.tipo, s.periodo.de, s.periodo.ate);
  const semanal = s.tipo === "semanal";
  const conv = [porUsuario(anterior?.conversas), porUsuario(atual?.conversas)];
  const res = [porUsuario(anterior?.resultado), porUsuario(atual?.resultado)];
  const metas = porUsuario(atual?.metas);
  // Os pontos da semana anterior estão nas semanas da chamada do período atual (a da semana de
  // p_ate e as 4 anteriores): acha a semana que termina no fim do período anterior.
  const semanas: Json[] = Array.isArray(atual?.semanas) ? atual.semanas : [];
  const iSemanaAnterior = semanas.findIndex((w) => String(w?.fim ?? "") === ant.ate);

  const comp = (antes: number | null, agora: number | null, regra: RegraComparacao, temBase = true): Comparacao => ({
    agora, antes, cor: temBase ? compararValores(antes, agora, regra) : null,
  });

  const linhas = s.vendedores.linhas.map((l): LinhaQuadro => {
    const existia = !(criadoEm.get(l.id) && criadoEm.get(l.id)! > ant.ate);
    const [cA, cN] = conv.map((m) => m.get(l.id) ?? null);
    const [rA, rN] = res.map((m) => m.get(l.id) ?? null);
    const v = <T>(x: T | null): T | null => (existia ? x : null);

    // Base mínima (a mesma do vermelho das tabelas): taxa sobre 1 ou 2 casos não ganha cor.
    const baseConversa = (num(cA?.escreveu) >= BASE_MINIMA_ALERTA) && (num(cN?.escreveu) >= BASE_MINIMA_ALERTA);
    const baseAgenda = (num(rA?.agenda) >= BASE_MINIMA_ALERTA) && (num(rN?.agenda) >= BASE_MINIMA_ALERTA);

    const m = metas.get(l.id);
    const pontosAntes = semanal && iSemanaAnterior >= 0 && Array.isArray(m?.pontos) ? numOuNulo(m.pontos[iSemanaAnterior]) : null;
    const pontosAgora = l.meta ? l.meta.pontos : null;

    return {
      id: l.id,
      nome: l.nome,
      ativo: l.ativo,
      vendas: semanal || opts.vendasAntes
        ? comp(v(semanal ? (rA ? num(rA.matriculas) : 0) : (opts.vendasAntes!.get(l.id) ?? 0)), l.matriculas, REGRAS_QUADRO.vendas)
        : comp(v(rA ? num(rA.matriculas) : 0), l.matriculas, REGRAS_QUADRO.vendas, false),
      pontos: {
        ...comp(semanal ? v(pontosAntes) : null, pontosAgora, REGRAS_QUADRO.pontos),
        meta: l.meta && l.meta.meta > 0 ? l.meta.meta : null,
      },
      r15: comp(v(numOuNulo(cA?.r15)), numOuNulo(cN?.r15), REGRAS_QUADRO.r15, baseConversa),
      sem24: semanal
        ? comp(v(numOuNulo(cA?.sem24)), numOuNulo(cN?.sem24), REGRAS_QUADRO.sem24, baseConversa)
        : { agora: null, antes: null, cor: null },
      conversaDia: comp(v(porDia(cA?.leads_conversa, cA?.dias_com_mensagem)), porDia(cN?.leads_conversa, cN?.dias_com_mensagem), REGRAS_QUADRO.conversaDia),
      msgLead: comp(v(numOuNulo(cA?.msg_por_lead)), numOuNulo(cN?.msg_por_lead), REGRAS_QUADRO.msgLead),
      audiosDia: comp(v(porDia(cA?.audios, cA?.dias_com_mensagem)), porDia(cN?.audios, cN?.dias_com_mensagem), REGRAS_QUADRO.audiosDia),
      agendaPropria: comp(v(numOuNulo(rA?.agenda_propria)), numOuNulo(rN?.agenda_propria), REGRAS_QUADRO.agendaPropria, baseAgenda),
    };
  });

  return { anterior: ant, comSem24: semanal, comparaPontos: semanal, linhas };
}

/** Cadastro de cada pessoa com meta (dados.metas.criado_em), para o quadro não dar "era" a quem não existia. */
export function criadoEmDasMetas(dados: Json): Map<string, string> {
  const m = new Map<string, string>();
  for (const x of Array.isArray(dados?.metas) ? dados.metas : []) {
    if (x?.usuario_id && typeof x.criado_em === "string") m.set(String(x.usuario_id), x.criado_em.slice(0, 10));
  }
  return m;
}

/** O que cada célula mostra: o número, o "era" embaixo e a cor (só melhorou/piorou pintam). */
export interface CelulaQuadro { valor: string; embaixo: string | null; cor: "melhorou" | "piorou" | null }
export interface ColunaQuadro { chave: string; titulo: string; dica: string; celula: (l: LinhaQuadro) => CelulaQuadro }

const celula = (c: Comparacao, fmt: (n: number | null) => string, extra?: string | null): CelulaQuadro => ({
  valor: fmt(c.agora),
  embaixo: [`era ${fmt(c.antes)}`, extra].filter(Boolean).join(" · "),
  cor: c.cor === "melhorou" || c.cor === "piorou" ? c.cor : null,
});

/** As colunas do quadro manual de 30/11, na mesma ordem (o diário não tem a de 24 horas). */
export function colunasQuadro(q: QuadroVendedores): ColunaQuadro[] {
  const meta = (l: LinhaQuadro) => (l.pontos.meta === null ? "sem meta" : `meta ${fmtDec(l.pontos.meta)}`);
  const cols: Array<ColunaQuadro | null> = [
    { chave: "vendas", titulo: "Vendas", dica: "Matrículas aprovadas pela data da assinatura (a mesma da coluna Matr.).", celula: (l) => celula(l.vendas, fmtInt) },
    {
      chave: "pontos",
      titulo: "Pontos da semana",
      dica: q.comparaPontos ? "Pontos da semana comercial (quarta a terça) e a meta dela." : "Pontos da semana comercial até agora e a meta dela.",
      celula: (l) => (q.comparaPontos
        ? celula(l.pontos, fmtDec, meta(l))
        : { valor: fmtDec(l.pontos.agora), embaixo: meta(l), cor: null }),
    },
    { chave: "r15", titulo: "Resposta em 15 min", dica: "Das vezes em que o lead escreveu em horário comercial e a IA não respondeu primeiro, % respondidas por uma pessoa em até 15 minutos.", celula: (l) => celula(l.r15, fmtPct) },
    q.comSem24
      ? { chave: "sem24", titulo: "Sem resposta em 24 h", dica: "Das mesmas vezes, % que ficaram sem resposta de uma pessoa por 24 horas. Quanto menor, melhor.", celula: (l) => celula(l.sem24, fmtPct) }
      : null,
    { chave: "conversaDia", titulo: "Leads com conversa por dia", dica: "Leads em que, no mesmo dia, o lead escreveu e o vendedor respondeu, ÷ dias em que o vendedor mandou mensagem.", celula: (l) => celula(l.conversaDia, fmtDec) },
    { chave: "msgLead", titulo: "Mensagens por lead", dica: "Mensagens do vendedor ÷ leads que receberam alguma mensagem dele (inclui o celular pela linha Web).", celula: (l) => celula(l.msgLead, fmtDec) },
    { chave: "audiosDia", titulo: "Áudios por dia", dica: "Áudios mandados ÷ dias em que o vendedor mandou mensagem.", celula: (l) => celula(l.audiosDia, fmtDec) },
    { chave: "agendaPropria", titulo: "Agenda própria", dica: "Reuniões do período na agenda do vendedor, sem as canceladas, que ele mesmo marcou.", celula: (l) => celula(l.agendaPropria, fmtPct) },
  ];
  return cols.filter((c): c is ColunaQuadro => c !== null);
}

export const LEGENDA_QUADRO = (q: QuadroVendedores): string => [
  `Número de cima: este período. Embaixo, ${q.anterior.rotulo}. Verde melhorou e laranja piorou; sem cor, ficou igual ou a base é pequena demais para comparar (menos de ${BASE_MINIMA_ALERTA} reuniões na agenda ou ${BASE_MINIMA_ALERTA} vezes em que o lead escreveu).`,
  "Contas da aba Desempenho: resposta em 15 min e sem resposta em 24 h contam as vezes em que o lead escreveu em horário comercial (seg a sex, 8h às 18h) e a IA não respondeu primeiro; \"por dia\" divide pelos dias em que a pessoa mandou mensagem; mensagens por lead inclui o que foi digitado no celular pela linha Web (por isso difere de Int./lead); agenda própria = reuniões do período, sem as canceladas, que o próprio vendedor marcou.",
  q.comSem24 ? "Sem resposta em 24 h conta só as conversas que já completaram 24 horas." : "Sem resposta em 24 h sai só no semanal: às 8h as conversas de ontem ainda não completaram 24 horas.",
  q.comparaPontos ? "" : "Pontos: a semana comercial até agora (quarta a terça), sem comparar.",
].filter(Boolean).join(" ");

// ── Textos ───────────────────────────────────────────────────────────────────────────────────

export function tituloPeriodo(s: Pick<SnapshotRelatorio, "tipo" | "periodo" | "semana">): string {
  if (s.tipo === "diario") {
    const nome = nomeDoDia(s.periodo.de);
    return `${nome[0].toUpperCase()}${nome.slice(1)}, ${ddmmaaaa(s.periodo.de)}`;
  }
  const n = s.semana.numero ? `Semana ${s.semana.numero} · ` : "";
  return `${n}quarta ${ddmm(s.periodo.de)} a terça ${ddmmaaaa(s.periodo.ate)}`;
}

export function nomeArquivoPdf(s: Pick<SnapshotRelatorio, "tipo" | "periodo">): string {
  return s.tipo === "diario"
    ? `Relatorio do time - diario - ${ddmm(s.periodo.de).replace("/", "-")}.pdf`
    : `Relatorio do time - semanal - ${ddmm(s.periodo.de).replace("/", "-")} a ${ddmm(s.periodo.ate).replace("/", "-")}.pdf`;
}

export interface TextosIa {
  leituraFunil: string;
  alertaSdrs: string | null;
  pessoas: Record<string, { leitura: string; sugestao: string }>;
}

export const URL_APP_RELATORIO = "https://sistemappgvet.ppgeducacao.site/gestao-comercial/relatorio-time";

/** Teto da legenda do PDF no WhatsApp (a legenda é a mensagem: um envio só, nada de texto sem PDF). */
export const TETO_LEGENDA = 1000;

/**
 * A legenda do PDF no WhatsApp. Vai numa mensagem só, junto do arquivo: texto e PDF separados
 * deixavam sair o texto e falhar o PDF, e o texto repetia a cada rodada (revisão de 28/11/2026).
 */
export function textoWhatsapp(s: SnapshotRelatorio, ia: TextosIa | null, relatorioId: string, teste = false): string {
  const g = s.gerais;
  const titulo = s.tipo === "diario" ? "Relatório diário do time" : "Relatório semanal do time";
  const topo = [
    ...(teste ? ["🧪 *TESTE* (não é o envio do dia)", ""] : []),
    `📊 *${titulo}*`,
    tituloPeriodo(s),
    "",
    `Matrículas: *${fmtInt(g.matriculas)}*`,
    `Reuniões marcadas: *${fmtInt(g.reunioes)}* · compareceram *${fmtInt(g.compareceram)}* (${fmtPct(g.comparecimento)})`,
    `Conversão de quem compareceu: *${fmtPct(g.conversao)}*`,
    `Leads dos vendedores: *${fmtInt(g.leadsVendedores)}* · captações dos SDRs: *${fmtInt(g.captacoesSdrs)}*`,
  ];
  const leitura = ia?.leituraFunil ? ["", ia.leituraFunil] : [];
  const fim = [
    "",
    `Tabelas e raio-x de cada pessoa no PDF. Na tela: ${URL_APP_RELATORIO}/${relatorioId}`,
    // 27/12/2026 (Welinton): o semanal pede as ações; a resposta vai no plano de ação, não no WhatsApp.
    ...(s.tipo === "semanal" ? ["Quais ações cada pessoa vai fazer? Lance no plano de ação semanal, com o gestor."] : []),
  ];
  const montar = (nomes: string[], resto: number) => {
    if (!nomes.length) return [];
    const lista = resto > 0 ? `${nomes.join(", ")} e mais ${resto}` : nomes.join(", ");
    return ["", `Abaixo de 71% da meta na semana: ${lista}. Valide o alinhamento de cada pessoa na tela.`];
  };
  const todos = s.tipo === "semanal" ? s.validacao.map((id) => s.nomesValidacao?.[id]?.nome).filter((n): n is string => !!n).map(nomeCurto) : [];
  // Cabe na legenda: corta a lista de nomes antes de cortar qualquer número.
  for (let n = todos.length; n >= 0; n--) {
    const texto = [...topo, ...leitura, ...montar(todos.slice(0, n), todos.length - n), ...fim].join("\n");
    if (texto.length <= TETO_LEGENDA || n === 0) return texto.length <= TETO_LEGENDA ? texto : [...topo, ...fim].join("\n");
  }
  return [...topo, ...fim].join("\n");
}

/**
 * O que o resultado de um envio pela Uazapi quer dizer (segunda revisão, 28/11/2026):
 *  ok       2xx;
 *  falhou   4xx (recusou: não saiu) ou erro de rede ANTES de conectar (recusado, DNS): pode tentar de novo;
 *  incerto  5xx, tempo esgotado ou erro de rede depois de conectar: a Uazapi PODE ter entregado
 *           (ela enfileira sob carga e responde depois). Nunca repete sozinho.
 */
export type ResultadoEnvio = "ok" | "falhou" | "incerto";
export function classificarEnvio(r: { status?: number | null; erro?: { name?: string; message?: string } | null }): ResultadoEnvio {
  if (r.erro) {
    if (r.erro.name === "AbortError") return "incerto";
    return /refused|ENOTFOUND|getaddrinfo|dns error|failed to lookup|ECONNREFUSED/i.test(r.erro.message ?? "") ? "falhou" : "incerto";
  }
  const st = r.status ?? 0;
  if (st >= 200 && st < 300) return "ok";
  if (st >= 400 && st < 500) return "falhou";
  return "incerto";
}

/** O aviso ao TI quando o relatório não sai (um por relatório e problema). */
export function textoAlerta(p: PeriodoRelatorio, motivo: string, relatorioId: string | null): string {
  const nome = p.tipo === "diario" ? `diário de ${ddmmaaaa(p.de)}` : `semanal de ${ddmm(p.de)} a ${ddmmaaaa(p.ate)}`;
  return [
    `⚠️ *Relatório do time (${nome}) com problema*`,
    "",
    motivo,
    ...(relatorioId ? ["", `${URL_APP_RELATORIO}/${relatorioId}`] : []),
  ].join("\n");
}

/**
 * A legenda dos números, igual no PDF e na tela. Diz de onde vem cada número para a primeira
 * conferência não virar "não bate": a planilha abre em Pós e é ao vivo; o Placar divide o
 * comparecimento pelas avaliadas.
 */
export const LEGENDA_NUMEROS = [
  "Números da planilha de Métricas do Time com o produto em Todos (pós, cursos livres e módulos; a planilha abre em Pós), na leitura \"o que aconteceu no período\" e na carteira atual.",
  "É uma foto da hora em que o relatório foi gerado; a planilha é ao vivo e pode mudar depois (lead redistribuído, venda aprovada mais tarde).",
  "Comparecimento = compareceram ÷ reuniões marcadas, inclusive canceladas e sem resultado (o Placar divide pelas avaliadas).",
  "Custo/matr. = leads × custo médio por lead do Marketing ÷ matrículas: estimativa, não é o CAC financeiro.",
].join(" ");

// ── Entrada e saída da IA ────────────────────────────────────────────────────────────────────

/** O que vai para a IA: só números já calculados e o contexto das funções. Nada de telefone ou e-mail. */
export function entradaIa(s: SnapshotRelatorio) {
  const pessoa = (l: LinhaRelatorio, papel: "vendedor" | "sdr") => ({
    id: l.id,
    nome: nomeCurto(l.nome),
    papel,
    funcao: papel === "sdr" ? (l.grupo === "captacao" ? "captação" : l.grupo === "reativacao" ? "reativação" : "a definir") : rotuloVendedor(l.cargo),
    leads: l.leads,
    captacoes: l.ind.captacoes,
    agendamentos: l.agendamentos,
    comparecimentos: l.comparecimentos,
    nao_compareceram: papel === "sdr" ? l.naoCompareceram : undefined,
    matriculas: l.matriculas,
    lead_agendamento_pct: arred(l.ind.leadAgendamento),
    agendamento_comparecimento_pct: arred(l.ind.agendamentoComparecimento),
    comparecimento_venda_pct: arred(l.ind.comparecimentoVenda),
    ligacao_minutos: l.ligacaoSegundos === null ? null : arred(l.ligacaoSegundos / 60),
    interacoes: l.interacoes,
    leads_contatados: l.leadsContatados,
    semana: l.meta ? { pontos: arred(l.meta.pontos), meta: arred(l.meta.meta), atingimento_pct: arred(l.meta.pct) } : null,
  });
  const ids = new Set(s.pessoas.map((p) => p.id));
  return {
    relatorio: s.tipo === "diario" ? "diário (um dia)" : "semanal (quarta a terça)",
    periodo: tituloPeriodo(s),
    semana_em_andamento: s.semana.emAndamento,
    time: {
      matriculas: s.gerais.matriculas,
      reunioes_marcadas: s.gerais.reunioes,
      compareceram: s.gerais.compareceram,
      nao_compareceram: s.gerais.naoCompareceram,
      canceladas: s.gerais.canceladas,
      sem_resultado_marcado: s.gerais.semResultado,
      comparecimento_pct: arred(s.gerais.comparecimento),
      conversao_de_quem_compareceu_pct: arred(s.gerais.conversao),
      leads_dos_vendedores: s.gerais.leadsVendedores,
      captacoes_dos_sdrs: s.gerais.captacoesSdrs,
      sdrs: { agendamentos: s.sdrs.total.agendamentos, comparecimentos: s.sdrs.total.comparecimentos, matriculas: s.sdrs.total.matriculas },
    },
    zerados_sem_atividade: s.zerados.map((z) => ({ nome: nomeCurto(z.nome), papel: z.papel, leads_recebidos: z.leads })),
    pessoas: [
      ...s.vendedores.linhas.filter((l) => ids.has(l.id)).map((l) => pessoa(l, "vendedor")),
      ...s.sdrs.grupos.flatMap((g) => g.linhas).filter((l) => ids.has(l.id)).map((l) => pessoa(l, "sdr")),
    ],
  };
}

function arred(n: number | null | undefined): number | null {
  return n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100;
}

export const SCHEMA_IA = {
  type: "object",
  properties: {
    leitura_funil: { type: "string" },
    alerta_sdrs: { type: "string" },
    pessoas: {
      type: "array",
      items: {
        type: "object",
        properties: { id: { type: "string" }, leitura: { type: "string" }, sugestao: { type: "string" } },
        required: ["id", "leitura", "sugestao"],
        additionalProperties: false,
      },
    },
  },
  required: ["leitura_funil", "alerta_sdrs", "pessoas"],
  additionalProperties: false,
} as const;

export const SISTEMA_IA = [
  "Você escreve o raio-x do time comercial da PPGVET para a gestão (diretor e gestor comercial).",
  "Recebe em JSON os números de um relatório já calculados pelo sistema e devolve só o JSON pedido.",
  "",
  "Regras:",
  "- Português do Brasil. Frases curtas e diretas, de gestor para gestor. Sem elogio vazio, sem motivação, sem frase de efeito.",
  "- Use só os números do JSON. Não invente número, causa, curso ou fato que não esteja lá.",
  "- Percentual com vírgula e duas casas (33,33%). Pontos com duas casas (5,60).",
  "- Proibido travessão (— ou –), emoji, símbolos como → ≥ ≤ ≈ (escreva por extenso), aspas de destaque e as construções \"não é só X, é Y\" e \"vale destacar\".",
  "- leitura_funil: 1 frase de até 220 caracteres sobre o ponto mais fraco (ou o mais forte) do funil do time no período.",
  "- alerta_sdrs: 1 frase de até 200 caracteres só se os SDRs estiverem claramente parados ou muito abaixo. Se não, string vazia.",
  "- pessoas: para CADA pessoa da lista, com o mesmo id: leitura (1 frase de até 180 caracteres, o que os números dela dizem) e sugestao (1 frase de até 180 caracteres, uma ação concreta que o gestor pode alinhar com ela).",
  "- No relatório diário um dia só tem pouca reunião: não tire conclusão forte de 1 ou 2 casos; use os pontos da semana como contexto.",
  "- zerados_sem_atividade: pessoas sem nenhuma reunião, matrícula, captação, mensagem ou ligação no período. Não escreva sobre elas individualmente.",
  "- matriculas soma pós, cursos livres e módulos (o relatório não separa): nunca diga se a pessoa bateu a meta de cursos ou de pós; a única meta que você julga é a de pontos da semana.",
  "- leads_contatados inclui leads antigos e pode passar dos leads recebidos no período: não compare um com o outro.",
  "",
  "Contexto das funções (alinhamento comercial de 28/11/2026):",
  "- Vendedor (closer): recebe leads de até 60 dias, atende, agenda, faz a reunião e o pós-reunião, fecha e pede indicação. Captações = indicações + orgânicos cadastrados pela própria pessoa.",
  "- SDR de captação: só capta e agenda, no Instagram e no LinkedIn. Meta de 50 leads por semana (40 do Instagram e 10 do LinkedIn), cerca de 10 por dia útil.",
  // Sem a meta de "3 cursos por semana": o relatório não separa cursos de pós nas matrículas, e
  // com ela no contexto a IA escreveu "atingiu o mínimo de 3 cursos" (semana 46, mesmo proibido).
  "- SDR de reativação: liga e conversa com leads de mais de 60 dias, arquivados, de curso gratuito e da base antiga; faz triagem e nutrição, agenda e vende.",
  "- Pontos e meta da semana vêm do sistema de pontuação atual; abaixo de 71% da meta não há prêmio.",
].join("\n");

const LIMITE_TEXTO = 260;

/** Confere a resposta da IA: ids conhecidos, textos limpos e curtos. O que não serve vira ausência. */
export function lerTextosIa(bruto: unknown, s: SnapshotRelatorio, limpar: (t: string) => string): TextosIa {
  const j = bruto as Json;
  if (!j || typeof j !== "object" || !Array.isArray(j.pessoas)) throw new Error("resposta da IA fora do formato");
  const ids = new Set(s.pessoas.map((p) => p.id));
  const curto = (t: unknown): string => {
    const limpo = limpar(String(t ?? "")).replace(/\s+/g, " ").trim();
    if (limpo.length <= LIMITE_TEXTO) return limpo;
    const corte = limpo.slice(0, LIMITE_TEXTO);
    const ponto = corte.lastIndexOf(". ");
    return ponto > 80 ? corte.slice(0, ponto + 1) : `${corte.replace(/\s+\S*$/, "")}…`;
  };
  const pessoas: TextosIa["pessoas"] = {};
  for (const p of j.pessoas as Json[]) {
    const id = String(p?.id ?? "");
    if (!ids.has(id)) continue;
    const leitura = curto(p.leitura), sugestao = curto(p.sugestao);
    if (leitura || sugestao) pessoas[id] = { leitura, sugestao };
  }
  const alerta = curto(j.alerta_sdrs);
  return { leituraFunil: curto(j.leitura_funil), alertaSdrs: alerta || null, pessoas };
}
