// Regras da porta do robô de vídeos (scripts/central-videos). Sem rede e sem banco, para dar para testar.

/** Pastas do Drive de onde saem os clipes, por espécie: [nome, id]. Subpastas entram sozinhas. */
export const PASTAS: Record<string, [string, string][]> = {
  aves: [
    ["Sanidade Avícola", "1IkR77dIeRE-OwKwCnQrwE6ML62daYl2n"],
    ["Postura Comercial", "1IXKUjqJisTdVFuyJrxy9F5YTuaCgAqlc"],
    ["Aves e Suínos", "1bwZ83HOzgRP1-gXigN05KvsxJrHZr2ah"],
  ],
  suinos: [
    ["Produção de Suínos", "1aM6bNAc_a-9WT-BKfz89EJQzV5TPaDjI"],
    ["Aula de suíno", "1dPfy9WNSW8YroRR7iyIgNlZQhdu9Md22"],
    ["Pós Sanidade e Produção de Suínos", "1WnxF12JPBb3UKgdnGNz6HUm5giBHhqQG"],
    ["Produção de Suínos (conteúdo)", "1KT-s5pgdqu0m7qj9JqNbgAoCLihYjwKg"],
    ["Aves e Suínos", "1bwZ83HOzgRP1-gXigN05KvsxJrHZr2ah"],
  ],
  bovinos: [
    ["Reprodução, Nutrição e Gestão de Bovinos", "1UsPV4vDMXbXSsb-AUwLelmdjbOqvWluh"],
    ["Reprodução de bovinos", "1xk8FiaJBuO1Ya8Pc2h-ls2gzWtgz_ksv"],
    ["Nutrição de Bovinos", "1mpDeXRifMtmtLE5gIJSTRtSO7iwdn0yV"],
    ["Clínica Médica e Cirúrgica de Bovinos", "1rtnsAMvMY9IQfbw_LFY5GywYng9O3m3x"],
    ["Gestão Pecuária", "1FSplmkn3Q4-3g8Vfs91mBHw3OzppbNhh"],
    ["Animais: Bovinos", "1do1iVmCjSmkjg9OgpWzCGqTmwT8P5Xss"],
    ["Granja Molinetti", "1r92P4ae9KRvrK4_5WriG1PJLIq0sQCnG"],
    ["Captações Patos de Minas", "1FlDQERSk4Hg5Qr35DSIXl33Alc_fxccK"],
  ],
};

/** Contas (perfil de marca do Planner) em que o robô pode criar card. */
export const PERFIS = ["ppgvet", "maisrumen", "bovinos", "suinocast", "academiasuina", "oaviario"];

/** Três, o limite de colaboradores da Meta (LIMITE_DE_COLABORADORES no front). */
const MAX_COLLABS = 3;
const ID_DRIVE = "[A-Za-z0-9_-]{10,60}";
const CHAVE = /^\d{4}-\d{2}-\d{2}-[a-z]{3,20}(-[1-9])?$/;

/** `chave` = semana + conta + nº do vídeo (ex.: 2026-12-14-maisrumen-2; sem nº nas de antes de 16/12/2026): impede repetir a peça. */
export function caminhoDoVideo(chave: unknown, clipes: unknown): string | null {
  if (typeof chave !== "string" || !CHAVE.test(chave)) return null;
  if (!Array.isArray(clipes) || clipes.length < 1 || clipes.length > 6) return null;
  if (!clipes.every((c) => typeof c === "string" && new RegExp(`^${ID_DRIVE}$`).test(c))) return null;
  // Os clipes vão no nome do arquivo: é assim que o robô sabe quais já usou, sem tabela nova.
  return `robo-videos/${chave}/${clipes.join(".")}.mp4`;
}

/** Lê de volta, dos endereços gravados nos cards, o que já saiu. */
export function jaFeitos(urls: string[]): { chaves: string[]; clipes: string[] } {
  const chaves = new Set<string>();
  const clipes = new Set<string>();
  for (const url of urls) {
    const m = url.match(/\/robo-videos\/([^/]+)\/([^/?#]+)\.mp4/);
    if (!m) continue;
    chaves.add(m[1]);
    for (const c of m[2].split(".")) clipes.add(c);
  }
  return { chaves: [...chaves], clipes: [...clipes] };
}

/** Arquivos de uma peça: o vídeo pronto e os dois vídeos sem texto (o quadro do estilo branco e a tela cheia). */
export const PARTES = ["video", "caixa", "cheia"] as const;

export function caminhoDaParte(chave: unknown, clipes: unknown, parte: unknown = "video"): string | null {
  const video = caminhoDoVideo(chave, clipes);
  if (!video || !PARTES.includes(parte as typeof PARTES[number])) return null;
  return parte === "video" ? video : `robo-videos/${chave}/base-${parte}.mp4`;
}

export interface PedidoDeVideo {
  caminho: string;
  perfil: string;
  dia: string;
  titulo: string;
  legenda: string;
  aviso: string;
  collabs: string[];
  edicao: Edicao;
}

/** O que é preciso para redesenhar o texto do vídeo sem chamar a IA. */
export interface Edicao {
  modelo: "branco" | "emocional";
  estilo: "branco" | "cheio" | "cartao" | "emocional";
  frases: string[];
  /** Segundo em que cada frase começa; o último é onde o texto acaba. */
  trechos: number[];
  conta: { nome: string; arroba: string; foto: string | null };
}

export function validarEdicao(v: unknown): Edicao | null {
  const e = v as Partial<Edicao> | undefined;
  if (!e || !["branco", "emocional"].includes(e.modelo as string)) return null;
  if (!["branco", "cheio", "cartao", "emocional"].includes(e.estilo as string)) return null;
  const { frases, trechos, conta } = e;
  if (!Array.isArray(frases) || frases.length < 1 || frases.length > 4 || !frases.every((f) => texto(f, 140))) return null;
  if (!Array.isArray(trechos) || trechos.length !== frases.length + 1 || !trechos.every((t) => Number.isFinite(t) && t >= 0 && t <= 60)) return null;
  if (!conta || !texto(conta.nome, 60) || !texto(conta.arroba, 40)) return null;
  const foto = conta.foto == null ? null : texto(conta.foto, 30);
  return { modelo: e.modelo!, estilo: e.estilo!, frases, trechos, conta: { nome: conta.nome, arroba: conta.arroba, foto } };
}

const texto = (v: unknown, max: number): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  return t && t.length <= max ? t : null;
};

/** O pedido do robô, conferido. Devolve a mensagem de erro quando algo não serve. */
export function validarPedido(corpo: Record<string, unknown>): PedidoDeVideo | string {
  const caminho = caminhoDoVideo(corpo.chave, corpo.clipes);
  if (!caminho) return "chave ou clipes inválidos";
  const perfil = String(corpo.perfil ?? "");
  if (!PERFIS.includes(perfil)) return "perfil fora da lista";
  const dia = String(corpo.dia ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || Number.isNaN(Date.parse(dia))) return "dia inválido";
  const titulo = texto(corpo.titulo, 120);
  if (!titulo) return "título vazio ou longo demais";
  const legenda = texto(corpo.legenda, 2200);
  if (!legenda) return "legenda vazia ou longa demais";
  const collabs = Array.isArray(corpo.collabs) ? corpo.collabs : [];
  if (collabs.length > MAX_COLLABS || !collabs.every((c) => typeof c === "string" && /^[a-z0-9._]{1,30}$/.test(c))) return "collabs inválidos";
  const edicao = validarEdicao(corpo.edicao);
  if (!edicao) return "arquivo de edição inválido";
  return { caminho, perfil, dia, titulo, legenda, aviso: texto(corpo.aviso, 500) ?? "", collabs, edicao };
}
