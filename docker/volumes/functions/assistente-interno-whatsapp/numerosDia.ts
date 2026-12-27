// Números do comercial no WhatsApp (pedido do Welinton, 27/12/2026). Régua pura, testada no vitest;
// banco e envio em numerosDiaTick.ts. Os dados vêm de comercial_numeros_periodo (uma chamada).
//
//   Geral do dia      segunda a sábado às 08:00 → GRUPO de gestão. Sem número individual.
//   Por pessoa        mesmo horário → PRIVADO de quem cuida de captação e reativação.
//   Geral da semana   quarta ao meio-dia (quarta a terça) → o mesmo grupo.
//
// "Reativou" = marcou reunião com lead de mais de 60 dias de cadastro (definição do Welinton).

import { diaPorExtenso, naJanelaComercial, periodoComercial } from "./relatoriosGrupo.ts";

/** A semana sai na quarta, das 12:00 às 19:59 (se o tick do meio-dia falhar, o seguinte tenta). */
export const HORA_SEMANA_INI = 12;
export const HORA_SEMANA_FIM = 20;

export interface Periodo { ini: string; fim: string }

function addDias(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function ddmm(ymd: string): string {
  const [, m, d] = ymd.split("-");
  return `${d}/${m}`;
}

/** O que sai agora: o geral e o por pessoa do dia (janela das 8h) e/ou o geral da semana (quarta, 12h). */
export function numerosDevidos(hoje: string, horaSP: number): { dia: Periodo | null; semana: Periodo | null } {
  const dia = naJanelaComercial(horaSP) ? periodoComercial(hoje) : null;
  const quarta = new Date(`${hoje}T12:00:00Z`).getUTCDay() === 3;
  const semana = quarta && horaSP >= HORA_SEMANA_INI && horaSP < HORA_SEMANA_FIM
    ? { ini: addDias(hoje, -7), fim: addDias(hoje, -1) }
    : null;
  return { dia, semana };
}

export function rotuloPeriodo(p: Periodo): string {
  return p.ini === p.fim ? diaPorExtenso(p.fim) : `${ddmm(p.ini)} a ${ddmm(p.fim)}`;
}

// ── Leitura dos dados ────────────────────────────────────────────────────────

type Quem = "vendedor" | "sdr" | "ia";
type Idade = "ate_60" | "mais_60";
interface Celula { geradas: number; marcadas: number; compareceram: number; vendas: number }

const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const QUEM: Quem[] = ["vendedor", "sdr", "ia"];
const NOME_QUEM: Record<Quem, string> = { vendedor: "vendedor", sdr: "SDR", ia: "IA" };

export interface PessoaNumeros {
  id: string;
  nome: string;
  funcao: "captacao" | "reativacao" | "automacao" | null;
  ativo: boolean;
  organicos: number;
  indicacoes: number;
  /** Reuniões que a pessoa MARCOU no período, por idade do lead. */
  reativadas: number;
  novas: number;
  /** Reuniões dela que ACONTECERAM no período (planilha de SDRs). */
  doPeriodo: number;
  compareceram: number;
  matriculas: number;
  contatados: number;
  mensagens: number;
}

export interface Numeros {
  chegaram: number;
  captados: number;
  marcaramDosQueChegaram: number;
  reunioes: number;
  avaliadas: number;
  compareceram: number;
  vendas: number;
  /** idade → quem → contagens. Lead sem cadastro entra em "até 60 dias". */
  quadro: Record<Idade, Record<Quem, Celula>>;
  pessoas: PessoaNumeros[];
}

/** jsonb de comercial_numeros_periodo → números. Tolerante a campo faltando (vira 0). */
export function lerNumeros(d: any): Numeros {
  const vazio = (): Celula => ({ geradas: 0, marcadas: 0, compareceram: 0, vendas: 0 });
  const quadro: Numeros["quadro"] = {
    ate_60: { vendedor: vazio(), sdr: vazio(), ia: vazio() },
    mais_60: { vendedor: vazio(), sdr: vazio(), ia: vazio() },
  };
  for (const q of (Array.isArray(d?.quadro) ? d.quadro : []) as any[]) {
    const idade: Idade = q?.idade === "mais_60" ? "mais_60" : "ate_60";
    const quem: Quem = q?.quem === "sdr" || q?.quem === "ia" ? q.quem : "vendedor";
    const c = quadro[idade][quem];
    c.geradas += n(q?.geradas); c.marcadas += n(q?.marcadas); c.compareceram += n(q?.compareceram); c.vendas += n(q?.vendas);
  }
  const funcoes = new Map<string, string>(((d?.funcoes_sdr ?? []) as any[]).map((f) => [String(f?.sdr_id), String(f?.funcao)]));
  const marcou = new Map<string, any>(((d?.reunioes_por_sdr ?? []) as any[]).map((r) => [String(r?.sdr_id), r]));
  const pessoas: PessoaNumeros[] = ((d?.sdrs ?? []) as any[]).map((l) => {
    const id = String(l?.sdr_id ?? "");
    const f = funcoes.get(id);
    return {
      id,
      nome: String(l?.nome ?? "").trim() || "Sem nome",
      funcao: f === "captacao" || f === "reativacao" || f === "automacao" ? f : null,
      ativo: l?.ativo !== false,
      organicos: n(l?.organicos_cadastrados),
      indicacoes: n(l?.indicacoes_cadastradas),
      reativadas: n(marcou.get(id)?.reativadas),
      novas: n(marcou.get(id)?.novas),
      doPeriodo: n(l?.agendamentos),
      compareceram: n(l?.comparecimentos),
      matriculas: n(l?.matriculas),
      contatados: n(l?.leads_contatados_whatsapp),
      mensagens: n(l?.mensagens_humanas_enviadas),
    };
  });
  return {
    chegaram: n(d?.jornada?.chegaram),
    captados: n(d?.origens?.organico) + n(d?.origens?.indicacao),
    marcaramDosQueChegaram: n(d?.safra?.agendaram),
    reunioes: n(d?.jornada?.reunioes),
    avaliadas: n(d?.jornada?.avaliadas),
    compareceram: n(d?.jornada?.compareceram),
    vendas: n(d?.jornada?.convertidas),
    quadro,
    pessoas,
  };
}

// ── Texto ────────────────────────────────────────────────────────────────────

/** Percentual com 2 casas (regra do sistema); sem base = "—". */
export function pct(parte: number, total: number): string {
  if (!total) return "—";
  return `${((parte / total) * 100).toFixed(2).replace(".", ",")}%`;
}
const pl = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;

function somaIdade(q: Numeros["quadro"], idade: Idade, campo: keyof Celula): number {
  return QUEM.reduce((s, k) => s + q[idade][k][campo], 0);
}
function porQuem(q: Numeros["quadro"], idade: Idade, campo: keyof Celula): string {
  return QUEM.map((k) => `${NOME_QUEM[k]} ${q[idade][k][campo]}`).join(" · ");
}
function porQuemResultado(q: Numeros["quadro"], idade: Idade): string {
  return QUEM.map((k) => `${NOME_QUEM[k]} ${q[idade][k].compareceram}/${q[idade][k].vendas}`).join(" · ");
}

/** O geral, do dia ou da semana. Sem nome de pessoa: vai para o grupo. */
export function textoGeral(p: Periodo, d: Numeros, tipo: "dia" | "semana"): string {
  const umDia = p.ini === p.fim;
  const noPeriodo = tipo === "semana" ? "na semana" : umDia ? "no dia" : "no período";
  const doPeriodo = tipo === "semana" ? "da semana" : umDia ? "do dia" : "do período";
  const geradas = somaIdade(d.quadro, "ate_60", "geradas") + somaIdade(d.quadro, "mais_60", "geradas");
  const linhas = [
    `📊 *Números do comercial${tipo === "semana" ? " · semana" : ""}*`,
    rotuloPeriodo(p),
    "",
    "*Leads*",
    `• Chegaram: *${d.chegaram}*`,
    `• Captados pelo time (orgânico e indicação): *${d.captados}*`,
    `• Marcaram reunião: *${d.marcaramDosQueChegaram}* (${pct(d.marcaramDosQueChegaram, d.chegaram)} dos que chegaram)`,
    "",
    `*Reuniões marcadas ${noPeriodo}: ${geradas}*`,
    `• Lead até 60 dias: *${somaIdade(d.quadro, "ate_60", "geradas")}* (${porQuem(d.quadro, "ate_60", "geradas")})`,
    `• Reativação, lead com mais de 60 dias: *${somaIdade(d.quadro, "mais_60", "geradas")}* (${porQuem(d.quadro, "mais_60", "geradas")})`,
    "",
    `*Reuniões ${doPeriodo}: ${d.reunioes}*`,
    `• Compareceram: *${d.compareceram}* (${pct(d.compareceram, d.avaliadas)} das ${d.avaliadas} avaliadas)`,
    `• Vendas: *${d.vendas}*`,
    `• Conversão da reunião: *${pct(d.vendas, d.compareceram)}*`,
    `• Conversão geral (vendas ÷ leads que chegaram): *${pct(d.vendas, d.chegaram)}*`,
    "",
    "*De onde vieram as que aconteceram* (compareceram/vendas)",
    `• Lead até 60 dias: *${somaIdade(d.quadro, "ate_60", "compareceram")}/${somaIdade(d.quadro, "ate_60", "vendas")}* (${porQuemResultado(d.quadro, "ate_60")})`,
    `• Lead com mais de 60 dias: *${somaIdade(d.quadro, "mais_60", "compareceram")}/${somaIdade(d.quadro, "mais_60", "vendas")}* (${porQuemResultado(d.quadro, "mais_60")})`,
    "",
    "_Leads, reuniões, comparecimento e vendas: Gestão de Leads (pós). Idade do lead: do cadastro até o dia em que a reunião foi marcada. Entre parênteses, quem marcou._",
  ];
  return linhas.join("\n");
}

const temAtividade = (p: PessoaNumeros) =>
  p.organicos + p.indicacoes + p.reativadas + p.novas + p.doPeriodo + p.contatados + p.mensagens > 0;

function frasePessoa(p: PessoaNumeros): string {
  const partes: string[] = [];
  const captou = p.organicos + p.indicacoes;
  const marcou = p.reativadas + p.novas;
  if (p.funcao !== "reativacao" || captou > 0) {
    partes.push(`captou ${pl(captou, "lead", "leads")} (${p.organicos} orgânico e ${p.indicacoes} indicação)`);
  }
  if (p.funcao !== "captacao" || marcou > 0) {
    partes.push(`marcou ${pl(marcou, "reunião", "reuniões")}, ${p.reativadas} de reativação (lead com mais de 60 dias)`);
  }
  partes.push(`falou com ${pl(p.contatados, "lead", "leads")} em ${pl(p.mensagens, "mensagem", "mensagens")}`);
  if (p.doPeriodo > 0) {
    partes.push(`reuniões que aconteceram: ${p.doPeriodo}, com ${pl(p.compareceram, "comparecimento", "comparecimentos")} e ${pl(p.matriculas, "matrícula", "matrículas")}`);
  }
  return `• *${p.nome}*: ${partes.join("; ")}.`;
}

/** Uma frase por pessoa de captação e reativação, agrupada pela função. Vai no privado do gestor. */
export function textoPorPessoa(p: Periodo, d: Numeros): string {
  const pessoas = d.pessoas.filter((x) => x.funcao !== "automacao" && (x.ativo || temAtividade(x)));
  const comAtividade = pessoas.filter(temAtividade).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
  const parados = pessoas.filter((x) => !temAtividade(x) && x.ativo).map((x) => x.nome).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const grupo = (titulo: string, f: PessoaNumeros["funcao"]) => {
    const g = comAtividade.filter((x) => x.funcao === f);
    return g.length ? ["", `*${titulo}*`, ...g.map(frasePessoa)] : [];
  };
  const ia = d.pessoas.find((x) => x.funcao === "automacao");
  const linhas = [
    "👥 *Captação e reativação por pessoa*",
    rotuloPeriodo(p),
    ...grupo("Reativação", "reativacao"),
    ...grupo("Captação", "captacao"),
    ...grupo("Função a definir", null),
    ...(ia && ia.reativadas + ia.novas > 0
      ? ["", `*Automação*`, `• IA SDR: marcou ${pl(ia.reativadas + ia.novas, "reunião", "reuniões")}, ${ia.reativadas} de reativação.`]
      : []),
    // Fim de semana e feriado: ninguém trabalhou, então não lista o time inteiro como parado.
    ...(comAtividade.length && parados.length ? ["", `Sem atividade registrada: ${parados.join(", ")}.`] : []),
    ...(!comAtividade.length ? ["", "Ninguém do time com atividade registrada no período."] : []),
    "",
    "_Reativou = marcou reunião com lead de mais de 60 dias. Captação e conversa: planilha de SDRs. A função de cada pessoa é definida em Gestão Comercial › Funções dos SDRs._",
  ];
  return linhas.join("\n");
}
