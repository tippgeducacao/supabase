// Monta o que a IA recebe (especificação do João, capítulo 12): só números agregados da pessoa,
// com cor, meta, variação e as contas prontas ("falta", "perdidas"), as prioridades do plano e
// o caminho até a meta. O sistema calcula; a IA só escreve. Puro: testado em entrada.test.ts.
// Mapa: docs/Painel de Desempenho Comercial.md.

export type Cor = "verde" | "amarelo" | "vermelho" | "sem_dados" | "sem_cor";
export type Unidade = "pct" | "num" | "dec" | "min_dia" | "pts";

export interface IndicadorBase {
  codigo: string;
  rotulo: string;
  nome: string;
  unidade: Unidade;
  regra: "faixa" | "mediana" | "acompanhamento";
  principal: boolean;
  prioridade_plano: number | null;
  ordem: number;
}

export interface FaixaBase {
  verde_min: number | null;
  verde_max: number | null;
  amarelo_min: number | null;
  amarelo_max: number | null;
}

export interface ValorBase {
  numerador: number | null;
  denominador: number | null;
  valor: number | null;
  cor: Cor;
  detalhe: Record<string, number> | null;
  faixa: FaixaBase | null;
}

interface Agregado {
  pontos: number | null;
  realizadas: number | null;
  compareceram: number | null;
  avaliadas: number | null;
}

/** O que `comercial_desempenho_feedback_base` devolve. */
export interface Base {
  semana: { inicio: string; fim: string; numero: number; ano: number; dias_uteis: number };
  proxima_dias_uteis: number;
  funcao: "VENDEDOR" | "SDR_REATIVACAO" | "SDR_CAPTACAO";
  primeiro_nome: string | null;
  indicadores: IndicadorBase[];
  valores: Record<string, ValorBase>;
  anterior: Record<string, number | null>;
  ultimas4: { pessoa: Agregado; equipe: Agregado } | null;
}

export type CorEntrada = "VERDE" | "AMARELO" | "VERMELHO" | "ACOMPANHAMENTO";

export interface IndicadorEntrada {
  codigo: string;
  nome: string;
  valor: number;
  unidade: string;
  numerador?: number;
  denominador?: number;
  meta?: string;
  cor: CorEntrada;
  variacao?: number;
  falta?: number;
  falta_por_dia?: number;
  perdidas?: number;
  mediana_equipe?: number;
  /** C04 (17/12/2026): a conta dos pontos oficiais do SDR e quantas reuniões que aconteceram (2 pontos cada) cobrem o que falta. */
  reunioes_que_aconteceram?: number;
  pontos_reunioes?: number;
  conversoes?: number;
  pontos_extras?: number;
  pontos_venda_rapida?: number;
  reunioes_equivalentes?: number;
}

export interface CaminhoMeta {
  meta_pontos: number;
  pontos_por_reuniao: number;
  comparecimento: number;
  reunioes: number;
  agendamentos: number;
  dias_uteis: number;
  por_dia: number;
  base: "pessoa" | "equipe";
}

export interface Entrada {
  semana: string;
  periodo: string;
  proxima_semana: string;
  dias_uteis: number;
  funcao: Base["funcao"];
  colaborador: { primeiro_nome: string };
  meta_semana_pontos?: number;
  indicadores: IndicadorEntrada[];
  prioridades_plano: string[];
  caminho_meta: CaminhoMeta | null;
}

const num = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** 2 casas (regra de ouro 5); a cor já saiu do valor exato no banco. */
export const r2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/** Teto com folga de arredondamento (42,000000001 não vira 43). */
const teto = (n: number): number => Math.ceil(n - 1e-9);

const BR2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const BR0 = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });

/** Número como aparece na tela: contagem sem casas, o resto com 2 casas. */
export function fmt(n: number, unidade: Unidade): string {
  return unidade === "num" ? BR0.format(Math.round(n)) : BR2.format(n);
}

const SUFIXO: Record<Unidade, string> = { pct: "%", num: "", dec: "", min_dia: " min por dia", pts: " pontos" };
const NOME_UNIDADE: Record<Unidade, string> = {
  pct: "%", num: "", dec: "", min_dia: "min por dia", pts: "pontos",
};

export function fmtComUnidade(n: number, unidade: Unidade): string {
  return fmt(n, unidade) + SUFIXO[unidade];
}

/** "≥ 65,00%", "de 10,00 a 15,00", "0", "≤ 3". */
export function textoMeta(f: FaixaBase | null, unidade: Unidade): string | undefined {
  if (!f) return undefined;
  const a = num(f.verde_min);
  const b = num(f.verde_max);
  const t = (n: number) => fmtComUnidade(n, unidade);
  if (a != null && b != null) return a === b ? t(a) : `de ${t(a)} a ${t(b)}`;
  if (a != null) return `≥ ${t(a)}`;
  if (b != null) return b === 0 ? t(0) : `≤ ${t(b)}`;
  return undefined;
}

const COR_ENTRADA: Partial<Record<Cor, CorEntrada>> = {
  verde: "VERDE", amarelo: "AMARELO", vermelho: "VERMELHO", sem_cor: "ACOMPANHAMENTO",
};

/**
 * Prioridades do plano (no máximo 3). Regra decidida a partir dos casos de teste da especificação:
 * primeiro os VERMELHOS pela faixa, depois os AMARELOS e os abaixo da mediana da equipe, cada grupo
 * na ordem de prioridade da função. Indicador sem prioridade (I02, principal do SDR de captação,
 * acompanhamento) nunca entra.
 *  · Vendedor com I01, I04 e I08 vermelhos e I10 amarelo → I01, I04, I08.
 *  · SDR de reativação com R02, R04, R05 amarelos e R08 abaixo da mediana → R02, R04, R05.
 */
export function prioridadesDoPlano(indicadores: IndicadorBase[], valores: Record<string, ValorBase>): string[] {
  const grupo = (i: IndicadorBase): number | null => {
    const c = valores[i.codigo]?.cor;
    if (c === "vermelho" && i.regra === "faixa") return 0;
    if (c === "amarelo" || c === "vermelho") return 1;
    return null;
  };
  return indicadores
    .filter((i) => i.prioridade_plano != null)
    .map((i) => ({ i, g: grupo(i) }))
    .filter((x): x is { i: IndicadorBase; g: number } => x.g != null)
    .sort((a, b) => a.g - b.g || (a.i.prioridade_plano ?? 0) - (b.i.prioridade_plano ?? 0))
    .slice(0, 3)
    .map((x) => x.i.codigo);
}

/**
 * Caminho até a meta (vendedor). A meta da casa é em PONTOS, então a "conversão" é pontos por
 * reunião realizada: reuniões = teto(meta ÷ pontos por reunião); agendamentos = teto(reuniões ÷
 * comparecimento); por dia = teto(agendamentos ÷ dias úteis da próxima semana). Médias das 4
 * últimas semanas fechadas da pessoa; sem histórico dela, as da equipe de vendedores.
 */
export function caminhoAteMeta(base: Base): CaminhoMeta | null {
  if (base.funcao !== "VENDEDOR") return null;
  const meta = num(base.valores.I06?.denominador);
  if (meta == null || meta <= 0) return null;
  const serve = (a: Agregado | undefined) => {
    const pontos = num(a?.pontos), realizadas = num(a?.realizadas);
    const compareceram = num(a?.compareceram), avaliadas = num(a?.avaliadas);
    if (!pontos || !realizadas || !compareceram || !avaliadas) return null;
    if (pontos <= 0 || realizadas <= 0 || compareceram <= 0 || avaliadas <= 0) return null;
    return { ppr: pontos / realizadas, comp: compareceram / avaliadas };
  };
  const daPessoa = serve(base.ultimas4?.pessoa);
  const usado = daPessoa ?? serve(base.ultimas4?.equipe);
  if (!usado) return null;
  const reunioes = teto(meta / usado.ppr);
  const agendamentos = teto(reunioes / usado.comp);
  const dias = base.proxima_dias_uteis > 0 ? base.proxima_dias_uteis : 5;
  return {
    meta_pontos: r2(meta),
    pontos_por_reuniao: r2(usado.ppr),
    comparecimento: r2(usado.comp * 100),
    reunioes,
    agendamentos,
    dias_uteis: dias,
    por_dia: teto(agendamentos / dias),
    base: daPessoa ? "pessoa" : "equipe",
  };
}

const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const somaDias = (iso: string, d: number) => {
  const t = new Date(`${iso}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + d);
  return t.toISOString().slice(0, 10);
};

const COMPARECIMENTO = new Set(["I04", "R04", "C06"]);

function indicadorDaEntrada(i: IndicadorBase, v: ValorBase, anterior: number | null, base: Base): IndicadorEntrada | null {
  const valor = num(v.valor);
  const cor = COR_ENTRADA[v.cor];
  if (valor == null || !cor) return null; // sem dados: sem feedback (RN-13)
  const out: IndicadorEntrada = {
    codigo: i.codigo,
    nome: i.nome,
    valor: i.unidade === "num" ? Math.round(valor) : r2(valor),
    unidade: NOME_UNIDADE[i.unidade],
    cor,
  };
  const n = num(v.numerador), d = num(v.denominador);
  if (n != null && d != null) {
    out.numerador = r2(n);
    out.denominador = r2(d);
  }
  const meta = textoMeta(v.faixa, i.unidade);
  if (meta) out.meta = meta;
  if (anterior != null) out.variacao = r2(valor - anterior);
  const mediana = num(v.detalhe?.mediana_equipe);
  if (mediana != null) out.mediana_equipe = r2(mediana);
  if (COMPARECIMENTO.has(i.codigo) && n != null && d != null) out.perdidas = Math.max(0, Math.round(d - n));
  // C04 = pontos oficiais do SDR (os mesmos da comissão): a conta vai pronta para a IA mostrar.
  if (i.codigo === "C04" && num(v.detalhe?.reunioes) != null) {
    out.reunioes_que_aconteceram = Math.round(num(v.detalhe?.reunioes) ?? 0);
    out.pontos_reunioes = r2(num(v.detalhe?.pts_reunioes) ?? 0);
    out.conversoes = Math.round(num(v.detalhe?.conversoes) ?? 0);
    out.pontos_extras = r2(num(v.detalhe?.extras) ?? 0);
    const vr = num(v.detalhe?.venda_rapida) ?? 0;
    if (vr > 0) out.pontos_venda_rapida = r2(vr);
  }

  // Quanto falta para o verde (só quem não está verde e tem piso).
  const piso = num(v.faixa?.verde_min);
  if (v.cor !== "verde" && piso != null) {
    let falta: number | null = null;
    if (i.unidade === "pct") {
      if (n != null && d != null && d > 0) falta = (i.codigo === "I06" ? (piso / 100) * d : teto((piso / 100) * d)) - n;
    } else {
      falta = piso - valor;
    }
    if (falta != null && falta > 0) {
      out.falta = i.unidade === "num" || (i.unidade === "pct" && i.codigo !== "I06") ? Math.round(falta) : r2(falta);
      if (i.codigo === "I01" && base.semana.dias_uteis > 0) out.falta_por_dia = r2(falta / base.semana.dias_uteis);
      // Cada reunião que acontece vale 2 pontos oficiais (reunião B2B vale o peso do critério).
      if (i.codigo === "C04") out.reunioes_equivalentes = teto(falta / 2);
    }
  }
  return out;
}

export function montarEntrada(base: Base): Entrada {
  const s = base.semana;
  const indicadores = [...base.indicadores]
    .sort((a, b) => a.ordem - b.ordem)
    .map((i) => {
      const v = base.valores[i.codigo];
      return v ? indicadorDaEntrada(i, v, num(base.anterior?.[i.codigo]), base) : null;
    })
    .filter((x): x is IndicadorEntrada => x != null);

  const entrada: Entrada = {
    semana: `Semana ${s.numero} de ${s.ano}`,
    periodo: `${ddmm(s.inicio)} a ${ddmm(s.fim)}`,
    proxima_semana: `${ddmm(somaDias(s.inicio, 7))} a ${ddmm(somaDias(s.fim, 7))}`,
    dias_uteis: s.dias_uteis,
    funcao: base.funcao,
    colaborador: { primeiro_nome: (base.primeiro_nome ?? "").trim() || "colaborador" },
    indicadores,
    prioridades_plano: prioridadesDoPlano(base.indicadores, base.valores),
    caminho_meta: caminhoAteMeta(base),
  };
  const meta = num(base.valores.I06?.denominador);
  if (base.funcao === "VENDEDOR" && meta != null) entrada.meta_semana_pontos = r2(meta);
  return entrada;
}
