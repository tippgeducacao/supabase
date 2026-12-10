// Leitura dos números PÚBLICOS dos canais dos podcasts na YouTube Data API v3.
// Cota: channels.list, playlistItems.list e videos.list custam 1 unidade por chamada (10.000/dia
// grátis); os 4 canais têm ~5.000 vídeos (com cortes e shorts) = ~210 unidades por rodada. Sem Deno.* de propósito: roda no vitest.
// Alcance (impressões), tempo assistido e inscritos ganhos/perdidos NÃO estão aqui: só pela
// YouTube Analytics/Reporting API com o login do dono do canal (fase 2, ver docs/Marketing — Podcasts.md).

export const API_YOUTUBE = "https://www.googleapis.com/youtube/v3";
export const ESCOPO_YOUTUBE = "https://www.googleapis.com/auth/youtube.readonly";

interface ItemYt {
  id?: string;
  statistics?: Record<string, string | undefined>;
  contentDetails?: { relatedPlaylists?: { uploads?: string }; videoId?: string };
  snippet?: { channelId?: string; title?: string; publishedAt?: string; description?: string };
}
export interface RespostaYt {
  items?: ItemYt[];
  nextPageToken?: string;
}
export type Buscar = (url: string) => Promise<RespostaYt>;

export interface Canal {
  canal_id: string;
  inscritos: number;
  visualizacoes: number;
  videos: number;
  uploads: string | null;
}

export interface Video {
  video_id: string;
  canal_id: string;
  titulo: string;
  publicado_em: string;
  visualizacoes: number;
  curtidas: number;
  comentarios: number;
  patrocinadores: string[];
}

// Bloco padrão da descrição dos episódios completos, uma linha "- Nome (link)" por empresa:
//   desde ~09/2026: "*O SuinoCast só é possível com o apoio de empresas inovadoras como:"
//   antes:          "*Este episódio chega até você através do apoio das empresas:"
// A ordem da lista é mantida (a 1ª empresa costuma ser a do episódio).
const BLOCO_APOIO = /(?:s[óo] [ée] poss[íi]vel com o apoio de|chega at[ée] voc[êe] atrav[ée]s do apoio d)[^\n]*\n/i;
const INVISIVEIS = /[\u200B-\u200D\u2060\uFEFF]/g;
const CASA = "ppgvet"; // quem produz os podcasts: não é patrocinador

/** Patrocinadores do bloco de apoio da descrição (vazio se o vídeo não traz o bloco). */
export function patrocinadoresDaDescricao(descricao: string | undefined): string[] {
  const m = descricao ? BLOCO_APOIO.exec(descricao) : null;
  if (!m || !descricao) return [];
  const nomes: string[] = [];
  for (const linha of descricao.slice(m.index + m[0].length).split("\n")) {
    const l = linha.replace(INVISIVEIS, "").trim();
    if (!l) {
      if (nomes.length) break;
      continue;
    }
    const item = /^[-•*–]\s*(.+?)\s*(?:\(|https?:\/\/|$)/.exec(l);
    if (!item) break;
    // "- Ceva - (link)" e "- American Nutrients: link": o separador antes do link não faz parte do nome.
    const nome = item[1].replace(/[\s\-–—:|]+$/, "").trim();
    if (nome && nome.toLowerCase() !== CASA && !nomes.some((n) => n.toLowerCase() === nome.toLowerCase())) nomes.push(nome);
  }
  return nomes;
}

/** A mesma empresa vem escrita de jeitos diferentes nas descrições ("Akso" e "AKSO"): todos os vídeos passam
 *  a usar a grafia mais comum (empate: a primeira em ordem alfabética), para o filtro da tela ter uma opção só. */
export function unificarPatrocinadores(videos: Video[]): Video[] {
  const grafias = new Map<string, Map<string, number>>();
  for (const v of videos) for (const p of v.patrocinadores) {
    const g = grafias.get(p.toLowerCase()) ?? new Map<string, number>();
    g.set(p, (g.get(p) ?? 0) + 1);
    grafias.set(p.toLowerCase(), g);
  }
  const canonica = new Map(
    [...grafias].map(([chave, g]) => [chave, [...g].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0]]),
  );
  return videos.map((v) => ({ ...v, patrocinadores: v.patrocinadores.map((p) => canonica.get(p.toLowerCase()) ?? p) }));
}

// likeCount/commentCount somem quando o canal esconde o número: vira 0.
const num = (v: unknown) => Number(v ?? 0) || 0;

function lotesDe50<T>(itens: T[]): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += 50) lotes.push(itens.slice(i, i + 50));
  return lotes;
}

export function diaEmSaoPaulo(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
}

export async function lerCanais(buscar: Buscar, ids: string[]): Promise<Canal[]> {
  const canais: Canal[] = [];
  for (const lote of lotesDe50(ids)) {
    const r = await buscar(`${API_YOUTUBE}/channels?part=statistics,contentDetails&maxResults=50&id=${lote.join(",")}`);
    for (const c of r.items ?? []) {
      canais.push({
        canal_id: c.id ?? "",
        inscritos: num(c.statistics?.subscriberCount),
        visualizacoes: num(c.statistics?.viewCount),
        videos: num(c.statistics?.videoCount),
        uploads: c.contentDetails?.relatedPlaylists?.uploads ?? null,
      });
    }
  }
  return canais;
}

export async function idsDosVideos(buscar: Buscar, playlist: string): Promise<string[]> {
  const ids: string[] = [];
  let pagina = "";
  do {
    const r = await buscar(
      `${API_YOUTUBE}/playlistItems?part=contentDetails&maxResults=50&playlistId=${playlist}${pagina ? `&pageToken=${pagina}` : ""}`,
    );
    for (const it of r.items ?? []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    pagina = r.nextPageToken ?? "";
  } while (pagina);
  return ids;
}

/** 5 lotes de 50 ao mesmo tempo: em sequência, ~100 chamadas por canal passavam do tempo da edge. */
export async function lerVideos(buscar: Buscar, ids: string[], paralelo = 5): Promise<Video[]> {
  const videos: Video[] = [];
  const lotes = lotesDe50(ids);
  const respostas: RespostaYt[] = [];
  for (let i = 0; i < lotes.length; i += paralelo) {
    respostas.push(...await Promise.all(
      lotes.slice(i, i + paralelo).map((lote) => buscar(`${API_YOUTUBE}/videos?part=snippet,statistics&maxResults=50&id=${lote.join(",")}`)),
    ));
  }
  for (const r of respostas) {
    for (const v of r.items ?? []) {
      if (!v.id || !v.snippet?.publishedAt) continue;
      videos.push({
        video_id: v.id,
        canal_id: v.snippet?.channelId ?? "",
        titulo: v.snippet?.title ?? "",
        publicado_em: v.snippet.publishedAt,
        visualizacoes: num(v.statistics?.viewCount),
        curtidas: num(v.statistics?.likeCount),
        comentarios: num(v.statistics?.commentCount),
        patrocinadores: patrocinadoresDaDescricao(v.snippet?.description),
      });
    }
  }
  return videos;
}

export function linhasDoDia(c: Canal, dia: string, agora: string) {
  return (["inscritos", "visualizacoes", "videos"] as const).map((metrica) => ({
    plataforma: "youtube",
    conta_id: c.canal_id,
    dia,
    metrica,
    valor: c[metrica],
    atualizado_em: agora,
  }));
}

/** Curtidas e comentários do canal no dia = soma dos vídeos (o canal não tem esse total na API).
 *  Guardar o total por dia é o que permite mostrar o ganho no período. */
export function linhasDeCurtidasDoDia(videos: Video[], dia: string, agora: string) {
  const porCanal = new Map<string, { curtidas: number; comentarios: number }>();
  for (const v of videos) {
    const t = porCanal.get(v.canal_id) ?? { curtidas: 0, comentarios: 0 };
    t.curtidas += v.curtidas;
    t.comentarios += v.comentarios;
    porCanal.set(v.canal_id, t);
  }
  return [...porCanal].flatMap(([conta_id, t]) => (["curtidas", "comentarios"] as const).map((metrica) => ({
    plataforma: "youtube", conta_id, dia, metrica, valor: t[metrica], atualizado_em: agora,
  })));
}
