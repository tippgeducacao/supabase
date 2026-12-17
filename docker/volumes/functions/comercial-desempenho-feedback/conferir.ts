// Confere a resposta da IA antes de gravar (especificação do João, capítulo 12):
//  · formato: os campos pedidos, reconhecimento só de indicador VERDE, ponto de ação só de
//    AMARELO/VERMELHO, plano com os códigos de "prioridades_plano" na mesma ordem;
//  · números: todo número citado tem de existir na entrada (ou nas orientações da função),
//    na precisão em que foi escrito. Número inventado ⇒ texto descartado, entram os modelos.
// Puro: testado em conferir.test.ts.

import type { Entrada } from "./entrada.ts";

export interface Saida {
  resumo: string;
  reconhecimentos: Array<{ codigo: string; texto: string }>;
  pontos_acao: Array<{ codigo: string; texto: string; impacto: string }>;
  plano: Array<{ prioridade: number; codigo: string; acao: string; meta_proxima_semana: string; frequencia: string }>;
  perguntas_one_on_one: string[];
}

export type Conferencia = { ok: true; saida: Saida } | { ok: false; motivo: string };

/** Pequenos inteiros de linguagem ("2 horários", "3 nomes", "1 áudio") passam sempre. */
const SEMPRE_PERMITIDOS = [0, 1, 2, 3, 4, 5];

interface NumeroLido {
  valor: number;
  casas: number;
  bruto: string;
}

/** Lê "1.260" (milhar), "44,7", "44.7", "1.260,50". */
function lerNumero(bruto: string): NumeroLido | null {
  let t = bruto;
  let casas = 0;
  if (t.includes(",")) {
    const [int, dec = ""] = t.split(",");
    t = `${int.replace(/\./g, "")}.${dec}`;
    casas = dec.length;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, "");
  } else if (t.includes(".")) {
    casas = t.split(".")[1]?.length ?? 0;
  }
  const valor = Number(t);
  return Number.isFinite(valor) ? { valor, casas, bruto } : null;
}

/**
 * Números citados num texto. Ignora: datas (16/12), códigos de indicador (I04, C05_INT),
 * ordinais (1º, 2ª). Tempo "2h40" vira minutos (160).
 */
export function numerosDoTexto(texto: string): NumeroLido[] {
  const out: NumeroLido[] = [];
  let t = String(texto ?? "");
  t = t.replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, " ");
  t = t.replace(/\b(\d{1,2})\s?h\s?(\d{2})\b/gi, (_m, h, m) => {
    out.push({ valor: Number(h) * 60 + Number(m), casas: 0, bruto: `${h}h${m}` });
    return " ";
  });
  const re = /(?<![A-Za-z_\d])\d+(?:[.,]\d+)*(?![ºª°\d])/g;
  for (const m of t.matchAll(re)) {
    const n = lerNumero(m[0].replace(/[.,]$/, ""));
    if (n) out.push(n);
  }
  return out;
}

/** Inteiro antes de "ponto(s)"/"pts" (fora "pontos de ação", "pontos fortes"…, que são contagem). */
const PONTO_INTEIRO = new RegExp(
  String.raw`(?<![A-Za-z_\d.,])(\d+(?:\.\d{3})*)(?![.,]?\d)` +
  String.raw`(?=\s?(?:pontos?|pts)(?![A-Za-zÀ-ú])(?!\s+(?:de\s+(?:ação|atenção|melhoria|contato)|fortes|fracos)))`,
  "g",
);

/**
 * Regra de ouro 5 (2 casas sempre): a IA às vezes copia 17.5 da entrada como "17,5". Número com
 * uma casa só ganha a segunda ("17,5" → "17,50"). Ponto nunca é contagem: inteiro antes de
 * "ponto(s)"/"pts" ganha ",00" ("× 2 = 20 pontos" → "20,00 pontos"; a conta do C04 do SDR, desde
 * 17/12/2026, tem muito ponto inteiro). Códigos (I04,5) e contagens não mudam.
 */
export function duasCasas(texto: string): string {
  return String(texto ?? "")
    .replace(/(?<![A-Za-z_\d])(\d+(?:\.\d{3})*),(\d)(?!\d)/g, "$1,$20")
    .replace(PONTO_INTEIRO, "$1,00");
}

/** Todos os números que a IA pode citar: os da entrada e os das orientações da função. */
export function numerosPermitidos(entrada: Entrada, orientacoes: string): number[] {
  const conj = new Set<number>(SEMPRE_PERMITIDOS);
  const juntar = (v: unknown) => {
    // Valor absoluto também: a variação −6,12 é escrita "caiu 6,12".
    if (typeof v === "number" && Number.isFinite(v)) conj.add(v).add(Math.abs(v));
    else if (typeof v === "string") for (const n of numerosDoTexto(v)) conj.add(n.valor);
    else if (Array.isArray(v)) v.forEach(juntar);
    else if (v && typeof v === "object") Object.values(v).forEach(juntar);
  };
  juntar(entrada);
  for (const n of numerosDoTexto(orientacoes)) conj.add(n.valor);
  // Tempo de ligação: a IA pode escrever em horas ("1,07 hora") o que veio em minutos.
  for (const i of entrada.indicadores) {
    if (i.unidade === "min por dia") conj.add(Math.round((i.valor / 60) * 100) / 100);
  }
  return [...conj];
}

/** O número escrito bate com algum permitido, na precisão em que foi escrito? */
export function numeroPermitido(n: NumeroLido, permitidos: number[]): boolean {
  const fator = 10 ** Math.min(n.casas, 4);
  return permitidos.some((p) => {
    const arred = Math.round((p + Number.EPSILON) * fator) / fator;
    return Math.abs(arred - n.valor) < 1e-9 || Math.abs(p - n.valor) < 1e-9;
  });
}

const textoOk = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;

export function conferirSaida(bruta: unknown, entrada: Entrada, orientacoes: string): Conferencia {
  const s = bruta as Partial<Saida> | null;
  if (!s || typeof s !== "object") return { ok: false, motivo: "resposta vazia ou fora do formato" };
  if (!textoOk(s.resumo, 600)) return { ok: false, motivo: "resumo vazio ou longo demais" };
  if (!Array.isArray(s.reconhecimentos) || !Array.isArray(s.pontos_acao) || !Array.isArray(s.plano)
      || !Array.isArray(s.perguntas_one_on_one)) {
    return { ok: false, motivo: "faltou um dos campos pedidos" };
  }
  const cor = new Map(entrada.indicadores.map((i) => [i.codigo, i.cor]));
  for (const r of s.reconhecimentos) {
    if (cor.get(r?.codigo) !== "VERDE" || !textoOk(r?.texto, 600)) {
      return { ok: false, motivo: `reconhecimento de indicador que não está verde (${r?.codigo ?? "?"})` };
    }
  }
  for (const p of s.pontos_acao) {
    const c = cor.get(p?.codigo);
    if ((c !== "AMARELO" && c !== "VERMELHO") || !textoOk(p?.texto, 600) || typeof p?.impacto !== "string") {
      return { ok: false, motivo: `ponto de ação de indicador que não está amarelo nem vermelho (${p?.codigo ?? "?"})` };
    }
  }
  const codigosPlano = s.plano.map((p) => p?.codigo);
  if (codigosPlano.join(",") !== entrada.prioridades_plano.join(",")) {
    return { ok: false, motivo: `plano fora das prioridades (${codigosPlano.join(", ") || "vazio"})` };
  }
  for (const p of s.plano) {
    if (!textoOk(p?.acao, 500) || typeof p?.meta_proxima_semana !== "string" || typeof p?.frequencia !== "string") {
      return { ok: false, motivo: `ação do plano incompleta (${p?.codigo})` };
    }
  }
  const perguntas = s.perguntas_one_on_one.filter((q) => textoOk(q, 400)).slice(0, 3);

  const permitidos = numerosPermitidos(entrada, orientacoes);
  const textos: string[] = [
    s.resumo as string,
    ...s.reconhecimentos.map((r) => r.texto),
    ...s.pontos_acao.flatMap((p) => [p.texto, p.impacto]),
    ...s.plano.flatMap((p) => [p.acao, p.meta_proxima_semana, p.frequencia]),
    ...perguntas,
  ];
  for (const t of textos) {
    for (const n of numerosDoTexto(t)) {
      if (!numeroPermitido(n, permitidos)) return { ok: false, motivo: `número que não existe na entrada: ${n.bruto}` };
    }
  }

  return {
    ok: true,
    saida: {
      resumo: (s.resumo as string).trim(),
      reconhecimentos: s.reconhecimentos.map((r) => ({ codigo: r.codigo, texto: r.texto.trim() })),
      pontos_acao: s.pontos_acao.map((p) => ({ codigo: p.codigo, texto: p.texto.trim(), impacto: p.impacto.trim() })),
      plano: s.plano.map((p, k) => ({
        prioridade: k + 1, codigo: p.codigo, acao: p.acao.trim(),
        meta_proxima_semana: p.meta_proxima_semana.trim(), frequencia: p.frequencia.trim(),
      })),
      perguntas_one_on_one: perguntas.map((q) => q.trim()),
    },
  };
}
