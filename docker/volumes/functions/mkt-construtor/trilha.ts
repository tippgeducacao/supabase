// Régua pura do Construtor de trilhas (Landing Pages › Construtor, 02/12/2026): formato lido do repo,
// conferência (as mesmas regras do src/trilhas/conteudo.test.ts do trilhas-ppgvet), junção de uma
// edição e os dois arquivos da pasta da trilha. Sem rede: a edge (index.ts) busca e grava.

export type Json = Record<string, unknown>;
export type Trilha = { meta: Json; conteudo: Json };
export type Formato = {
  areas: string[];
  pos: { sigla: string; nome: string; marca: string }[];
  /** Pastas de src/trilhas na main (slug novo não pode repetir). */
  slugs: string[];
};

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
// Igual ao TAG_PERMITIDA do conteudo.test.ts do site.
const TAG = /^<\/?(b|strong|em|i|sup|sub|br|a)(\s+href="(https?:\/\/|\/|#|mailto:)[^"]*")?\s*\/?>$/i;
const TIPOS_DE_MATERIAL = ["Trilha", "E-book", "Apostila", "Guia", "Manual", "Livro"];
const VARIANTES = ["conceito", "nota", "evidencia", "atencao", "resumo"];
const RESERVADOS = ["abertura", "glossario", "referencias"];

/** Valores de uma união de strings do TypeScript: `export type Nome = | "a" | "b";`. */
export function valoresDoTipo(fonte: string, nome: string): string[] {
  const corpo = fonte.match(new RegExp(`export type ${nome}\\s*=([^;]+);`))?.[1] ?? "";
  return [...corpo.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

/** Nome e marca de cada pós do registro (`  sa: {\n    nome: "…", … site: "ppgvet"`). */
export function posDoRegistro(registro: string, siglas: string[]): Formato["pos"] {
  return siglas.map((sigla) => {
    const bloco = registro.match(new RegExp(`\\n\\s{2}${sigla}: \\{([\\s\\S]*?)\\n\\s{2}\\}`))?.[1] ?? "";
    return {
      sigla,
      nome: bloco.match(/nome: "([^"]+)"/)?.[1] ?? sigla,
      marca: bloco.match(/site: "([^"]+)"/)?.[1] ?? "ppgvet",
    };
  });
}

function textos(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(textos);
  if (v && typeof v === "object") return Object.values(v).flatMap(textos);
  return [];
}

const ehTexto = (v: unknown) => typeof v === "string" && v.trim() !== "";
const ehLista = (v: unknown) => Array.isArray(v) && v.length > 0;

/** Campos obrigatórios de cada bloco (o typecheck do site confere o resto). */
const OBRIGATORIOS: Record<string, string[]> = {
  texto: ["paragrafos"],
  subtitulo: ["texto"],
  lista: ["itens"],
  destaque: ["variante"],
  citacao: ["texto"],
  topicos: ["itens"],
  tabela: ["cabecalho", "linhas"],
  checklist: ["itens"],
  formula: ["expressao"],
  caso: ["titulo", "texto"],
  numeros: ["itens"],
  linhaDoTempo: ["itens"],
  pergunta: ["pergunta", "resposta"],
  botao: ["texto", "href"],
  ficha: ["nome"],
};
export const TIPOS_DE_BLOCO = Object.keys(OBRIGATORIOS);
// Imagem pede arquivo na pasta: o Construtor não cria, só mantém as que a trilha já tem.
const DE_IMAGEM: Record<string, string[]> = { figura: ["src", "alt"], pessoas: ["itens"] };

const fotosDoBloco = (b: Json): string[] =>
  b.tipo === "figura" ? [String(b.src)]
  : b.tipo === "pessoas" ? ((b.itens as Json[] | undefined) ?? []).map((i) => String(i.foto))
  : [];

/** Imagens que a trilha já usa (figura e retrato): continuam valendo numa edição. */
export function imagensDa(t: Trilha): Set<string> {
  const c = t.conteudo;
  const blocos = [
    ...(((c.abertura as Json | undefined)?.blocos as Json[] | undefined) ?? []),
    ...((c.partes as Json[] | undefined) ?? []).flatMap((p) => (p.blocos as Json[] | undefined) ?? []),
  ];
  return new Set(blocos.flatMap(fotosDoBloco));
}

function problemasDosBlocos(blocos: unknown, onde: string, imagens: Set<string>): string[] {
  if (!Array.isArray(blocos)) return [`${onde}: "blocos" precisa ser uma lista`];
  return blocos.flatMap((b, i) => {
    const bloco = b as Json;
    const aqui = `${onde}, bloco ${i + 1}`;
    const campos = OBRIGATORIOS[bloco?.tipo as string] ?? DE_IMAGEM[bloco?.tipo as string];
    if (!campos) return [`${aqui}: tipo "${bloco?.tipo}" não existe no Construtor`];
    if (DE_IMAGEM[bloco.tipo as string] && !fotosDoBloco(bloco).every((f) => imagens.has(f)))
      return [`${aqui}: imagem nova ainda não entra pelo Construtor (só as que a trilha já tem)`];
    const falta = campos.filter((c) => !(ehTexto(bloco[c]) || ehLista(bloco[c])));
    const erros = falta.map((c) => `${aqui} (${bloco.tipo}): falta "${c}"`);
    if (bloco.tipo === "destaque" && !VARIANTES.includes(bloco.variante as string))
      erros.push(`${aqui}: variante "${bloco.variante}" não existe`);
    if (bloco.tipo === "botao" && !/^https:\/\//.test(String(bloco.href)))
      erros.push(`${aqui}: o botão precisa de um link https`);
    return erros;
  });
}

/** Tudo que reprovaria no site. Vazio = pode gravar. */
export function problemas(t: Trilha, f: Formato, nova: boolean, imagens: Set<string> = new Set()): string[] {
  const m = t.meta;
  const erros: string[] = [];
  const slug = String(m.slug ?? "");
  if (!SLUG.test(slug)) erros.push(`endereço "${slug}" inválido (só minúscula, número e hífen)`);
  if (nova && f.slugs.includes(slug)) erros.push(`já existe uma trilha com o endereço "${slug}"`);
  if (!TIPOS_DE_MATERIAL.includes(m.tipo as string)) erros.push(`tipo "${m.tipo}" não existe`);
  for (const c of ["titulo", "subtitulo", "descricao"]) if (!ehTexto(m[c])) erros.push(`falta "${c}"`);
  const d = String(m.descricao ?? "").length;
  if (d && (d < 110 || d > 160)) erros.push(`descrição com ${d} caracteres (precisa de 110 a 160)`);
  if (!f.areas.includes(m.area as string)) erros.push(`área "${m.area}" não existe`);
  if (!f.pos.some((p) => p.sigla === m.pos)) erros.push(`pós "${m.pos}" não existe nas trilhas`);
  if (!ehTexto((m.capa as Json | undefined)?.alt)) erros.push("falta a descrição da capa (alt)");

  const c = t.conteudo;
  const partes = (c.partes ?? []) as Json[];
  if (!ehLista(partes)) erros.push("a trilha não tem nenhuma parte");
  const ids = partes.map((p) => String(p.id ?? ""));
  if (new Set(ids).size !== ids.length) erros.push("duas partes com o mesmo id");
  for (const id of ids) {
    if (!SLUG.test(id)) erros.push(`id de parte "${id}" inválido`);
    if (RESERVADOS.includes(id)) erros.push(`id de parte "${id}" é reservado`);
  }
  partes.forEach((p, i) => {
    if (!ehTexto(p.rotulo) || !ehTexto(p.titulo)) erros.push(`parte ${i + 1}: falta rótulo ou título`);
    erros.push(...problemasDosBlocos(p.blocos, `parte ${i + 1}`, imagens));
  });
  const abertura = c.abertura as Json | undefined;
  if (abertura) erros.push(...problemasDosBlocos(abertura.blocos, "abertura", imagens));

  const tags = textos(t).flatMap((s) => s.match(/<[^>]+>/g) ?? []);
  const ruins = [...new Set(tags.filter((s) => !TAG.test(s)))];
  if (ruins.length) erros.push(`tags não permitidas no texto: ${ruins.slice(0, 5).join(" ")}`);
  return erros;
}

/**
 * Junta uma edição da IA na trilha: `meta` campo a campo; `partes` troca pelo id (id novo entra no
 * fim, ou depois de `depoisDe`); `remover` tira partes; o resto do conteúdo troca inteiro se veio.
 */
export function mesclar(atual: Trilha, mudanca: Json): Trilha {
  const meta = { ...atual.meta, ...((mudanca.meta as Json) ?? {}) };
  if ((mudanca.meta as Json | undefined)?.capa)
    meta.capa = { ...(atual.meta.capa as Json), ...((mudanca.meta as Json).capa as Json) };
  const conteudo: Json = { ...atual.conteudo };
  for (const [k, v] of Object.entries(mudanca)) {
    if (["meta", "partes", "remover"].includes(k) || v === undefined || v === null) continue;
    conteudo[k] = v;
  }
  let partes = [...((atual.conteudo.partes as Json[]) ?? [])];
  const remover = (mudanca.remover as string[] | undefined) ?? [];
  partes = partes.filter((p) => !remover.includes(p.id as string));
  for (const nova of (mudanca.partes as Json[] | undefined) ?? []) {
    const { depoisDe, ...parte } = nova;
    const i = partes.findIndex((p) => p.id === parte.id);
    if (i >= 0) partes[i] = parte;
    else {
      const j = partes.findIndex((p) => p.id === depoisDe);
      partes.splice(j >= 0 ? j + 1 : partes.length, 0, parte);
    }
  }
  conteudo.partes = partes;
  return { meta, conteudo };
}

/** O que o Construtor fixa na meta (capa no estilo A, ficha do CRM, origem). */
export function completarMeta(meta: Json, foto: string | null): Json {
  const slug = String(meta.slug);
  const capa = (meta.capa as Json | undefined) ?? {};
  return {
    ...meta,
    capa: {
      src: `/capas/${slug}`,
      alt: capa.alt ?? "",
      larguras: [400, 600, 800],
      largura: 800,
      altura: 1000,
      gerada: foto ? { foto: { arquivo: foto, recorte: [0, 0, 1, 1] } } : {},
    },
    ficha: meta.ficha ?? {},
    // Sem ficha própria o lead cai em "[Sistema] Sem rota" no CRM até alguém ligar a trilha.
    fichaCrm: meta.fichaCrm ?? "",
    pastaOriginal: meta.pastaOriginal ?? "construtor",
  };
}

const CABECALHO = (tipo: string, origem: string) =>
  `import type { ${tipo} } from "../tipos";\n\n// Feita pelo Construtor do sistema (Landing Pages). Original: ${origem.replace(/\n/g, " ")}\n`;

/** Os dois arquivos da pasta. JSON é TypeScript válido e volta pelo `lerArquivo`. */
export function arquivos(t: Trilha, origem: string): Record<string, string> {
  const dir = `src/trilhas/${t.meta.slug}`;
  return {
    [`${dir}/index.ts`]: `${CABECALHO("TrilhaMeta", origem)}export const meta: TrilhaMeta = ${JSON.stringify(t.meta, null, 2)};\n`,
    [`${dir}/conteudo.ts`]: `${CABECALHO("Conteudo", origem)}export const conteudo: Conteudo = ${JSON.stringify(t.conteudo, null, 2)};\n`,
  };
}

/**
 * Lê de volta um arquivo escrito por `arquivos` (rascunho reaberto). Depois do Prettier o objeto é
 * JSON5 (chave sem aspas, vírgula no fim): a edge passa o JSON5.parse. Nunca `eval`.
 */
export function lerArquivo(fonte: string, parse: (s: string) => unknown = JSON.parse): Json {
  fonte = semCrase(fonte);
  const ini = fonte.indexOf("= {");
  const fim = fonte.lastIndexOf("};");
  if (ini < 0 || fim < 0) throw new Error("arquivo fora do formato do Construtor");
  return parse(fonte.slice(ini + 2, fim + 1)) as Json;
}

/**
 * Trilha escrita à mão com caminho em constante (`const F = "/trilhas/x";` e `${F}/fig.webp`):
 * troca a constante pelo valor e a crase por aspas. Sobrou `${` = formato que o Construtor não lê.
 */
export function semCrase(fonte: string): string {
  const constantes = Object.fromEntries(
    [...fonte.matchAll(/^const (\w+) = "([^"\\]*)";$/gm)].map((m) => [m[1], m[2]]),
  );
  return fonte.replace(/`([^`\\]*)`/g, (_t, corpo: string) => {
    const valor = corpo.replace(/\$\{(\w+)\}/g, (x, nome: string) => constantes[nome] ?? x);
    if (valor.includes("${")) throw new Error("trilha com texto calculado: edite pelo código");
    return JSON.stringify(valor);
  });
}

/** Primeiro objeto JSON de uma resposta em texto (a IA às vezes cerca com ```json). */
export function jsonDaResposta(texto: string): Json {
  const ini = texto.indexOf("{");
  const fim = texto.lastIndexOf("}");
  if (ini < 0 || fim < ini) throw new Error("a IA não devolveu JSON");
  return JSON.parse(texto.slice(ini, fim + 1));
}

// ── Versões: cada gravação é um commit do branch; a 1ª linha diz o que mudou ─────────────────
const PREFIXO_DO_COMMIT = /^(feat|fix)\(trilhas\): /;

/** Mensagem do commit de uma versão (padrão de commit da casa + quem pediu no corpo). */
export function mensagemDaVersao(nova: boolean, resumo: string, titulo: string, quem: string): string {
  const linha = (resumo || titulo).replace(/\s+/g, " ").trim().slice(0, 120);
  return `${nova ? "feat" : "fix"}(trilhas): ${linha}\n\nConstrutor do sistema, pedido de ${quem}.`;
}

/** O que a lista de versões mostra de um commit. */
export function versaoDoCommit(mensagem: string): { rotulo: string; quem: string | null } {
  const [primeira, ...resto] = mensagem.split("\n");
  return {
    rotulo: primeira.replace(PREFIXO_DO_COMMIT, ""),
    quem: resto.join("\n").match(/pedido de (.+?)\.\s*$/m)?.[1] ?? null,
  };
}
