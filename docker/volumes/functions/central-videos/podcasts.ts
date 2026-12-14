// Stories dos podcasts (robô scripts/central-videos/podcasts.py): episódio novo no YouTube vira ~8 artes
// num card do Planner em aprovação. Regras puras aqui; a porta é a index.ts.

/** Canal (nome em ped_podcasts) → perfil do Planner (marketing_profiles.key). O Mundo Pet é o Petfood a partir de 2027. */
export const PERFIL_DO_PODCAST: Record<string, string> = {
  "Mais Rúmen": "maisrumen",
  "O Aviário": "oaviario",
  "Suinocast": "suinocast",
  "Petfood": "petfood",
  "Mundo Pet": "petfood",
};

const ID_YOUTUBE = /^[A-Za-z0-9_-]{11}$/;
export const MAX_ARTES = 10;

export interface VideoDoCanal {
  video_id: string;
  titulo: string;
  publicado_em: string;
  resultado: string | null;
  podcast: string;
}

const normalizar = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Episódio completo = título com o nome do convidado ("TEMA - Dr. Fulano"); o canal marca os cortes como `sem_nome`.
 * O mesmo episódio às vezes sobe duas vezes: fica o mais novo (o antigo costuma sair do ar).
 */
export function episodiosNovos(videos: VideoDoCanal[]): (VideoDoCanal & { perfil: string })[] {
  const vistos = new Set<string>();
  return [...videos]
    .filter((v) => v.resultado !== "sem_nome" && ID_YOUTUBE.test(v.video_id) && PERFIL_DO_PODCAST[v.podcast])
    .sort((a, b) => b.publicado_em.localeCompare(a.publicado_em))
    .filter((v) => {
      const chave = `${v.podcast}|${normalizar(v.titulo)}`;
      if (vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    })
    .reverse()
    .map((v) => ({ ...v, perfil: PERFIL_DO_PODCAST[v.podcast] }));
}

export function caminhoDaArte(videoId: unknown, n: unknown): string | null {
  if (typeof videoId !== "string" || !ID_YOUTUBE.test(videoId)) return null;
  if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > MAX_ARTES) return null;
  return `robo-podcasts/${videoId}/${String(n).padStart(2, "0")}.png`;
}

/** Episódios que já viraram card (pelo endereço das artes gravado no card). */
export function episodiosFeitos(urls: string[]): string[] {
  const ids = new Set<string>();
  for (const u of urls) {
    const m = u.match(/\/robo-podcasts\/([A-Za-z0-9_-]{11})\//);
    if (m) ids.add(m[1]);
  }
  return [...ids];
}

export interface DiaDoPlano {
  arte: number;
  dia: string;
  tipo: string;
  figurinha: string;
  instrucao: string;
  /** O texto desenhado na arte, para o time corrigir sem chamar a IA. */
  estilo: string;
  kicker: string;
  titulo: string;
  sub: string;
  palavra: string;
}

const ESTILOS = ["claro", "magenta", "foto"];

export function caminhoDaCapa(videoId: unknown): string | null {
  return typeof videoId === "string" && ID_YOUTUBE.test(videoId) ? `robo-podcasts/${videoId}/capa.jpg` : null;
}

export interface PedidoDeStories {
  videoId: string;
  perfil: string;
  dia: string;
  titulo: string;
  resumo: string;
  caminhos: string[];
  plano: DiaDoPlano[];
}

const texto = (v: unknown, max: number): string | null => {
  const t = typeof v === "string" ? v.trim() : "";
  return t && t.length <= max ? t : null;
};
const ehDia = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

export function validarStories(corpo: Record<string, unknown>): PedidoDeStories | string {
  const videoId = String(corpo.video_id ?? "");
  if (!ID_YOUTUBE.test(videoId)) return "video_id inválido";
  const perfil = String(corpo.perfil ?? "");
  if (!Object.values(PERFIL_DO_PODCAST).includes(perfil)) return "perfil fora da lista";
  const dia = String(corpo.dia ?? "");
  if (!ehDia(dia)) return "dia inválido";
  const titulo = texto(corpo.titulo, 120);
  if (!titulo) return "título vazio ou longo demais";
  const resumo = texto(corpo.resumo, 2200);
  if (!resumo) return "resumo vazio ou longo demais";
  const plano = Array.isArray(corpo.plano) ? corpo.plano : [];
  if (plano.length < 1 || plano.length > MAX_ARTES) return "plano vazio ou grande demais";
  const linhas: DiaDoPlano[] = [];
  for (const l of plano as Record<string, unknown>[]) {
    const arte = Number(l?.arte);
    const d = String(l?.dia ?? "");
    const tipo = texto(l?.tipo, 40);
    const instrucao = texto(l?.instrucao, 600);
    if (!caminhoDaArte(videoId, arte) || !ehDia(d) || !tipo || !instrucao) return "linha do plano inválida";
    const estilo = String(l?.estilo ?? "");
    const titulo = texto(l?.titulo, 90);
    if (!ESTILOS.includes(estilo) || !titulo) return "texto da arte inválido";
    linhas.push({
      arte, dia: d, tipo, figurinha: texto(l?.figurinha, 300) ?? "", instrucao, estilo, titulo,
      kicker: texto(l?.kicker, 28) ?? "", sub: texto(l?.sub, 110) ?? "", palavra: texto(l?.palavra, 8) ?? "",
    });
  }
  if (new Set(linhas.map((l) => l.arte)).size !== linhas.length) return "arte repetida no plano";
  linhas.sort((a, b) => a.dia.localeCompare(b.dia) || a.arte - b.arte);
  return { videoId, perfil, dia, titulo, resumo, plano: linhas, caminhos: linhas.map((l) => caminhoDaArte(videoId, l.arte)!) };
}
