// Leitura do comprovante de pagamento: a parte PURA (sem rede, sem Deno, sem banco).
//
// Quem usa: a edge `financeiro-ler-comprovante` (lê o arquivo e grava em
// `fin_lancamento_comprovante`) e o front (formata a linha digitável no Exportar e no
// formulário). Testes em `comprovantePagamento.test.ts`.
//
// A regra de ouro da O.S. (Derick, 14/12/2026) é "nunca preencher por suposição". Por isso
// nada que a IA devolve é gravado sem conferência contra um TEXTO-BASE:
//   - PDF com texto: o texto do próprio PDF (exato, com maiúsculas e minúsculas);
//   - imagem ou PDF escaneado: uma transcrição literal feita por OUTRA chamada de IA.
// Um código só passa se estiver escrito no texto-base. O ID Pix e a linha digitável nem
// dependem da IA: são achados por padrão no texto-base e conferidos (formato do Bacen e
// dígitos verificadores da Febraban).

export type FormaPagamento = "pix" | "boleto" | "ted" | "transferencia" | "outro";
export const FORMAS_PAGAMENTO: FormaPagamento[] = ["pix", "boleto", "ted", "transferencia", "outro"];

export type TipoDocumento = "comprovante" | "boleto" | "nota_fiscal" | "outro";

/** Os campos que a O.S. pede e que a leitura grava. */
export interface DadosComprovante {
  forma: FormaPagamento | null;
  pix_id: string | null;
  /** Só dígitos (47 = boleto bancário, 48 = conta de consumo/tributo). */
  linha_digitavel: string | null;
  num_agendamento: string | null;
  nosso_numero: string | null;
  autenticacao: string | null;
  /** AAAA-MM-DD — a data IMPRESSA no comprovante, nunca a que vem embutida no ID Pix. */
  data_pagamento: string | null;
  valor_pago: number | null;
  favorecido: string | null;
  /** Como aparece no comprovante, inclusive mascarado (ex.: ***.882.119-**). */
  favorecido_doc: string | null;
}

export const CAMPOS_COMPROVANTE = [
  "forma",
  "pix_id",
  "linha_digitavel",
  "num_agendamento",
  "nosso_numero",
  "autenticacao",
  "data_pagamento",
  "valor_pago",
  "favorecido",
  "favorecido_doc",
] as const satisfies readonly (keyof DadosComprovante)[];

export type CampoComprovante = (typeof CAMPOS_COMPROVANTE)[number];

export function dadosVazios(): DadosComprovante {
  return {
    forma: null,
    pix_id: null,
    linha_digitavel: null,
    num_agendamento: null,
    nosso_numero: null,
    autenticacao: null,
    data_pagamento: null,
    valor_pago: null,
    favorecido: null,
    favorecido_doc: null,
  };
}

/** O que a leitura estruturada (IA) devolve, antes da conferência. */
export interface LeituraIA extends Partial<Record<CampoComprovante, unknown>> {
  tipo_documento?: unknown;
}

const ehAlnum = (c: string | undefined) => !!c && /[0-9A-Za-zÀ-ÿ]/.test(c);

// ───────────────────────────── ID Pix (End-to-End) ─────────────────────────────
//
// Formato do Bacen: "E" + ISPB do banco (8 dígitos) + AAAAMMDDHHmm (12) + 11 caracteres
// alfanuméricos = 32. A data embutida é a da GERAÇÃO do ID, em UTC — por isso a O.S. manda
// nunca usá-la como data do pagamento (um Pix às 22h de Brasília já tem o dia seguinte no ID).

const RE_ID_PIX = /^E\d{8}(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})[A-Za-z0-9]{11}$/;

export function ehIdPixValido(id: string | null | undefined): boolean {
  if (!id) return false;
  const m = RE_ID_PIX.exec(id);
  if (!m) return false;
  const [ano, mes, dia, hora, min] = m.slice(1).map(Number);
  return ano >= 2020 && ano <= 2099 && mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31 && hora <= 23 && min <= 59;
}

/**
 * Texto sem espaços/quebras + o mapa de volta para a posição original. É o que permite achar
 * um código partido em duas linhas ("E1234...aBcDe" / "FgHiJk") sem perder a noção de onde
 * ele começa e termina no texto de verdade.
 */
function semEspacos(texto: string): { limpo: string; origem: number[] } {
  let limpo = "";
  const origem: number[] = [];
  for (let i = 0; i < texto.length; i++) {
    if (/\s/.test(texto[i])) continue;
    limpo += texto[i];
    origem.push(i);
  }
  return { limpo, origem };
}

/**
 * Todos os IDs Pix distintos do texto, com maiúsculas e minúsculas preservadas, juntando o
 * que veio quebrado em até duas linhas. O ID precisa ser um "token" inteiro: grudado em letra
 * ou número dos dois lados, é pedaço de outra coisa e não conta.
 */
export function acharIdsPix(texto: string): string[] {
  if (!texto) return [];
  const { limpo, origem } = semEspacos(texto);
  const achados = new Set<string>();
  const re = /E\d{20}[A-Za-z0-9]{11}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(limpo))) {
    const ini = origem[m.index];
    const fim = origem[m.index + m[0].length - 1];
    const trecho = texto.slice(ini, fim + 1);
    // No máximo uma quebra/espaço no meio: "juntar quando vier quebrado em duas linhas".
    const quebras = (trecho.match(/\s+/g) ?? []).length;
    const antes = texto[ini - 1];
    const depois = texto[fim + 1];
    if (quebras <= 1 && !ehAlnum(antes) && !ehAlnum(depois) && ehIdPixValido(m[0])) {
      achados.add(m[0]);
    }
    // Recomeça logo depois do "E" para não perder um ID que comece dentro deste trecho.
    re.lastIndex = m.index + 1;
  }
  return [...achados];
}

// ───────────────────────────── Linha digitável ─────────────────────────────

function mod10(numero: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    let p = Number(numero[i]) * peso;
    if (p > 9) p = Math.floor(p / 10) + (p % 10);
    soma += p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

/** Módulo 11 do código de barras de boleto bancário (pesos 2 a 9; 0, 10 e 11 viram 1). */
function mod11Bancario(numero: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    soma += Number(numero[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const dv = 11 - (soma % 11);
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

/** Módulo 11 de arrecadação (resto 0 ou 1 → 0; senão 11 − resto). */
function mod11Arrecadacao(numero: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numero.length - 1; i >= 0; i--) {
    soma += Number(numero[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r === 0 || r === 1 ? 0 : 11 - r;
}

/**
 * Código de barras de boleto bancário: 44 dígitos, moeda 9 (Real) na 4ª posição e o DV geral
 * (5ª) em módulo 11. A moeda é a trava contra número de 44 dígitos que não é boleto — a chave
 * de acesso de uma NF-e também tem 44 e, sem ela, passaria no DV uma vez em cada dez.
 */
function codigoBarrasBancarioValido(cb: string): boolean {
  if (!/^\d{44}$/.test(cb) || cb[3] !== "9") return false;
  return Number(cb[4]) === mod11Bancario(cb.slice(0, 4) + cb.slice(5));
}

/**
 * Confere os dígitos verificadores. 47 dígitos = boleto bancário (3 campos em módulo 10 +
 * DV geral em módulo 11); 48 = arrecadação (4 blocos de 11 + DV, módulo 10 ou 11 conforme o
 * 3º dígito). Um dígito lido errado reprova a linha inteira — é a trava contra OCR ruim.
 */
export function linhaDigitavelValida(digitos: string | null | undefined): boolean {
  const d = (digitos ?? "").replace(/\D/g, "");
  if (d.length === 47) {
    if (Number(d[9]) !== mod10(d.slice(0, 9))) return false;
    if (Number(d[20]) !== mod10(d.slice(10, 20))) return false;
    if (Number(d[31]) !== mod10(d.slice(21, 31))) return false;
    const cb = d.slice(0, 4) + d[32] + d.slice(33, 47) + d.slice(4, 9) + d.slice(10, 20) + d.slice(21, 31);
    return codigoBarrasBancarioValido(cb);
  }
  if (d.length === 48) {
    if (d[0] !== "8") return false;
    const usaMod10 = d[2] === "6" || d[2] === "7";
    const usaMod11 = d[2] === "8" || d[2] === "9";
    if (!usaMod10 && !usaMod11) return false;
    for (let b = 0; b < 4; b++) {
      const bloco = d.slice(b * 12, b * 12 + 11);
      const dv = Number(d[b * 12 + 11]);
      if (dv !== (usaMod10 ? mod10(bloco) : mod11Arrecadacao(bloco))) return false;
    }
    return true;
  }
  return false;
}

/** Código de barras (44) → linha digitável (47/48). Determinístico: não é suposição. */
export function codigoBarrasParaLinha(codigo: string): string | null {
  const cb = (codigo ?? "").replace(/\D/g, "");
  if (cb.length !== 44) return null;
  if (cb[0] === "8") {
    const usaMod10 = cb[2] === "6" || cb[2] === "7";
    let linha = "";
    for (let b = 0; b < 4; b++) {
      const bloco = cb.slice(b * 11, b * 11 + 11);
      linha += bloco + String(usaMod10 ? mod10(bloco) : mod11Arrecadacao(bloco));
    }
    return linhaDigitavelValida(linha) ? linha : null;
  }
  if (!codigoBarrasBancarioValido(cb)) return null;
  const c1 = cb.slice(0, 4) + cb.slice(19, 24);
  const c2 = cb.slice(24, 34);
  const c3 = cb.slice(34, 44);
  const linha = c1 + mod10(c1) + c2 + mod10(c2) + c3 + mod10(c3) + cb[4] + cb.slice(5, 19);
  return linhaDigitavelValida(linha) ? linha : null;
}

/** Formato do banco: "AAAAA.AAAAA BBBBB.BBBBBB CCCCC.CCCCCC D EEEEEEEEEEEEEE" (47) ou 4 blocos "XXXXXXXXXXX-X" (48). */
export function formatarLinhaDigitavel(digitos: string | null | undefined): string {
  const d = (digitos ?? "").replace(/\D/g, "");
  if (d.length === 47) {
    return `${d.slice(0, 5)}.${d.slice(5, 10)} ${d.slice(10, 15)}.${d.slice(15, 21)} ${d.slice(21, 26)}.${d.slice(26, 32)} ${d[32]} ${d.slice(33)}`;
  }
  if (d.length === 48) {
    return [0, 1, 2, 3].map((b) => `${d.slice(b * 12, b * 12 + 11)}-${d[b * 12 + 11]}`).join(" ");
  }
  return d;
}

/**
 * Linhas digitáveis VÁLIDAS do texto, já só com dígitos. Junta grupos de dígitos separados por
 * espaço, ponto, hífen ou quebra de linha (a Cresol imprime 41 dígitos numa linha e 6 na
 * outra) e testa cada sequência contígua de grupos que some 47 ou 48 dígitos — ou 44, o código
 * de barras, que é convertido. A chave de 50 dígitos de uma nota fiscal não casa: é um grupo só.
 */
export function acharLinhasDigitaveis(texto: string): string[] {
  if (!texto) return [];
  const achadas = new Set<string>();
  // Trechos feitos só de dígitos e separadores; letra, barra, vírgula ou dois-pontos cortam.
  const trechos = texto.match(/[\d][\d\s.\-]*[\d]/g) ?? [];
  for (const trecho of trechos) {
    const grupos = trecho.match(/\d+/g) ?? [];
    for (let i = 0; i < grupos.length; i++) {
      let soma = "";
      for (let j = i; j < grupos.length; j++) {
        soma += grupos[j];
        if (soma.length > 48) break;
        if (soma.length === 47 || soma.length === 48) {
          if (linhaDigitavelValida(soma)) achadas.add(soma);
        } else if (soma.length === 44) {
          const linha = codigoBarrasParaLinha(soma);
          if (linha) achadas.add(linha);
        }
      }
    }
  }
  return [...achadas];
}

// ───────────────────────────── Conferência contra o texto-base ─────────────────────────────

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Para comparar NOMES: sem acento, minúsculo, pontuação vira espaço, espaços colapsados. */
export function normalizarNome(s: string): string {
  return semAcento(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Mapa "só letras e números" → posição original (para devolver o trecho como impresso). */
function soAlnum(texto: string): { limpo: string; origem: number[] } {
  let limpo = "";
  const origem: number[] = [];
  for (let i = 0; i < texto.length; i++) {
    if (!/[0-9A-Za-z]/.test(texto[i])) continue;
    limpo += texto[i].toLowerCase();
    origem.push(i);
  }
  return { limpo, origem };
}

/**
 * Procura um CÓDIGO no texto-base e devolve como está IMPRESSO lá (com pontos, hífens e
 * máscara). Ignora pontuação e maiúsculas na comparação, mas exige token inteiro: "9988" não
 * passa só porque está dentro de "99887766". Sem achar → null (a IA não ganha no grito).
 */
export function acharCodigoNoTexto(
  texto: string,
  valor: unknown,
  opcoes: { documento?: boolean } = {},
): string | null {
  if (typeof valor !== "string" && typeof valor !== "number") return null;
  const bruto = String(valor).trim();
  if (!bruto || !texto) return null;

  // CPF/CNPJ: o trecho achado é estendido até cobrir o documento inteiro como impresso,
  // máscara incluída ("***.882.119-**", "**.157.022/0001-**"): a IA às vezes devolve só o miolo.
  const estender = (ini: number, fim: number): string => {
    let a = ini;
    let b = fim;
    if (opcoes.documento) {
      while (a > 0 && /[0-9*.\-/]/.test(texto[a - 1])) a--;
      while (b < texto.length - 1 && /[0-9*.\-/]/.test(texto[b + 1])) b++;
    }
    return texto.slice(a, b + 1).replace(/\s+/g, " ").trim();
  };

  const verbatim = texto.indexOf(bruto);
  if (verbatim >= 0 && !ehAlnum(texto[verbatim - 1]) && !ehAlnum(texto[verbatim + bruto.length])) {
    return estender(verbatim, verbatim + bruto.length - 1);
  }

  const alvo = bruto.replace(/[^0-9A-Za-z]/g, "").toLowerCase();
  if (alvo.length < 4) return null;
  const { limpo, origem } = soAlnum(texto);
  let pos = limpo.indexOf(alvo);
  while (pos >= 0) {
    const ini = origem[pos];
    const fim = origem[pos + alvo.length - 1];
    if (!ehAlnum(texto[ini - 1]) && !ehAlnum(texto[fim + 1])) return estender(ini, fim);
    pos = limpo.indexOf(alvo, pos + 1);
  }
  return null;
}

/** O nome está escrito no texto-base? (sem acento, sem caixa, sem pontuação) */
export function nomeEstaNoTexto(texto: string, nome: unknown): boolean {
  if (typeof nome !== "string") return false;
  const n = normalizarNome(nome);
  if (n.length < 3) return false;
  return ` ${normalizarNome(texto)} `.includes(` ${n} `);
}

/** AAAA-MM-DD válida? */
export function dataIsoValida(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** A data está impressa no texto-base (dd/mm/aaaa, dd/mm/aa, dd.mm.aaaa, dd-mm-aaaa ou aaaa-mm-dd)? */
export function dataEstaNoTexto(texto: string, iso: unknown): boolean {
  if (!dataIsoValida(iso) || !texto) return false;
  const [a, m, d] = iso.split("-");
  const formas = [`${d}/${m}/${a}`, `${d}/${m}/${a.slice(2)}`, `${d}.${m}.${a}`, `${d}-${m}-${a}`, `${a}-${m}-${d}`];
  return formas.some((f) => {
    const re = new RegExp(`(?<![0-9])${f.replace(/[.\-/]/g, "\\$&")}(?![0-9])`);
    return re.test(texto);
  });
}

function valorEmReais(v: number): { comMilhar: string; semMilhar: string } {
  const [inteiro, centavos] = v.toFixed(2).split(".");
  return {
    comMilhar: `${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${centavos}`,
    semMilhar: `${inteiro},${centavos}`,
  };
}

/** O valor está impresso no texto-base ("63.662,11" ou "63662,11")? */
export function valorEstaNoTexto(texto: string, valor: unknown): boolean {
  const v = typeof valor === "number" ? valor : typeof valor === "string" ? Number(valor) : NaN;
  if (!Number.isFinite(v) || v <= 0 || !texto) return false;
  const { comMilhar, semMilhar } = valorEmReais(v);
  return [comMilhar, semMilhar].some((f) => {
    const re = new RegExp(`(?<![0-9.,])${f.replace(/[.,]/g, "\\$&")}(?![0-9])`);
    return re.test(texto);
  });
}

function numero(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return Math.round(v * 100) / 100;
  if (typeof v === "string" && v.trim()) {
    const s = v.replace(/[^\d.,-]/g, "");
    const n = s.includes(",") ? Number(s.replace(/\./g, "").replace(",", ".")) : Number(s);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
  }
  return null;
}

export interface ResultadoConferencia {
  status: "lido" | "nao_e_comprovante";
  tipo_documento: TipoDocumento | null;
  dados: DadosComprovante;
  /** Por que um campo ficou vazio quando a IA tinha um valor (vai para o log da leitura). */
  descartes: Partial<Record<CampoComprovante, string>>;
}

/**
 * Cruza a leitura da IA com o texto-base e devolve só o que se sustenta. É a única porta por
 * onde um dado lido entra no lançamento.
 */
export function conferirLeitura(textoBase: string, ia: LeituraIA): ResultadoConferencia {
  const dados = dadosVazios();
  const descartes: ResultadoConferencia["descartes"] = {};
  const texto = textoBase ?? "";
  const tipoIa = typeof ia.tipo_documento === "string" ? ia.tipo_documento : null;
  const tipo: TipoDocumento | null =
    tipoIa === "comprovante" || tipoIa === "boleto" || tipoIa === "nota_fiscal" || tipoIa === "outro" ? tipoIa : null;

  // ID Pix: SEMPRE do texto-base. A IA só desempata quando há mais de um.
  const ids = acharIdsPix(texto);
  const idIa = typeof ia.pix_id === "string" ? ia.pix_id.replace(/\s+/g, "") : null;
  if (ids.length === 1) dados.pix_id = ids[0];
  else if (ids.length > 1) {
    if (idIa && ids.includes(idIa)) dados.pix_id = idIa;
    else descartes.pix_id = `mais de um ID Pix no comprovante (${ids.length})`;
  } else if (idIa) descartes.pix_id = "a IA apontou um ID que não está escrito no comprovante";

  // Arquivo que não prova pagamento (nota fiscal, boleto em aberto): não grava nada.
  // Exceção: ID Pix achado no texto — aí é comprovante de Pix, diga a IA o que disser.
  if (tipo && tipo !== "comprovante" && !dados.pix_id) {
    return { status: "nao_e_comprovante", tipo_documento: tipo, dados: dadosVazios(), descartes };
  }

  // Linha digitável: do texto-base, com DV conferido.
  const linhas = acharLinhasDigitaveis(texto);
  const linhaIa = typeof ia.linha_digitavel === "string" ? ia.linha_digitavel.replace(/\D/g, "") : null;
  if (linhas.length === 1) dados.linha_digitavel = linhas[0];
  else if (linhas.length > 1) {
    if (linhaIa && linhas.includes(linhaIa)) dados.linha_digitavel = linhaIa;
    else descartes.linha_digitavel = `mais de uma linha digitável no comprovante (${linhas.length})`;
  } else if (linhaIa) descartes.linha_digitavel = "linha digitável da IA não confere com o texto (ou DV inválido)";

  for (const campo of ["num_agendamento", "nosso_numero", "autenticacao", "favorecido_doc"] as const) {
    const v = ia[campo];
    if (v === null || v === undefined || v === "") continue;
    const achado = acharCodigoNoTexto(texto, v, { documento: campo === "favorecido_doc" });
    if (achado) dados[campo] = achado;
    else descartes[campo] = "não está escrito no comprovante";
  }
  // Nosso número não pode ser a própria linha digitável nem o ID Pix.
  if (dados.nosso_numero) {
    const nn = dados.nosso_numero.replace(/\D/g, "");
    if (nn.length >= 40 || (dados.linha_digitavel && dados.linha_digitavel.includes(nn) && nn.length > 30)) {
      descartes.nosso_numero = "era a linha digitável";
      dados.nosso_numero = null;
    }
  }

  if (ia.data_pagamento) {
    if (dataEstaNoTexto(texto, ia.data_pagamento)) dados.data_pagamento = ia.data_pagamento as string;
    else descartes.data_pagamento = "data não está impressa no comprovante";
  }

  const valor = numero(ia.valor_pago);
  if (valor !== null) {
    if (valorEstaNoTexto(texto, valor)) dados.valor_pago = valor;
    else descartes.valor_pago = "valor não está impresso no comprovante";
  }

  if (typeof ia.favorecido === "string" && ia.favorecido.trim()) {
    if (nomeEstaNoTexto(texto, ia.favorecido)) dados.favorecido = ia.favorecido.replace(/\s+/g, " ").trim();
    else descartes.favorecido = "nome não está escrito no comprovante";
  }

  const formaIa = typeof ia.forma === "string" && (FORMAS_PAGAMENTO as string[]).includes(ia.forma)
    ? (ia.forma as FormaPagamento)
    : null;
  dados.forma = dados.pix_id ? "pix" : dados.linha_digitavel ? "boleto" : formaIa;

  return { status: "lido", tipo_documento: tipo, dados, descartes };
}

/** Rótulo da forma para tela e planilha. */
export function rotuloForma(forma: string | null | undefined): string {
  switch (forma) {
    case "pix": return "Pix";
    case "boleto": return "Boleto";
    case "ted": return "TED";
    case "transferencia": return "Transferência";
    case "outro": return "Outro";
    default: return "";
  }
}
