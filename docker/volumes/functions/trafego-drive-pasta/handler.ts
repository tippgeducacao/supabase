// Tráfego Pago (04/12/2026): lê uma PASTA (ou um arquivo) do Google Drive com a conexão da conta da
// casa (`trafego_drive_conexao`, gravada pelo modo `drive` da `google-calendar-oauth`) e devolve o
// que pode virar anúncio. Pedido do diretor: colar o link da pasta dos criativos na tarefa e o
// sistema puxar tudo sozinho.
//
// - Só imagem e vídeo que a Meta aceita. PSD, PDF, AI e o resto ficam de fora e voltam CONTADOS
//   (os designers costumam deixar o PSD na mesma pasta: não pode virar anúncio nem sumir calado).
// - Pasta + subpastas de um nível (Feed, Stories...). Mais fundo do que isso não desce.
// - Miniatura: o `thumbnailLink` do Drive só abre com o token (arquivo não público), então vem
//   pronta aqui, em data URL pequena, para a tela mostrar a peça antes de adicionar.
//
// Sem import por URL: carrega no vitest (o fetch e o banco entram por `Dependencias`).

export const MIMES_ACEITOS: Record<string, "imagem" | "video"> = {
  "image/jpeg": "imagem",
  "image/png": "imagem",
  "image/webp": "imagem",
  "video/mp4": "video",
  "video/quicktime": "video",
  "video/webm": "video",
};

const PASTA = "application/vnd.google-apps.folder";
const ATALHO = "application/vnd.google-apps.shortcut";
const API = "https://www.googleapis.com/drive/v3";
const CAMPOS =
  "id,name,mimeType,size,thumbnailLink,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis)";
export const LIMITE_ARQUIVOS = 150;
const LIMITE_MINIATURAS = 60;

export class ErroDrive extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem);
    this.name = "ErroDrive";
  }
}

export interface LinkDoDrive {
  id: string;
  chaveRecurso: string | null;
}

/** Id do link do Drive (pasta ou arquivo). Quem diz se é pasta é o Drive, pelo mimeType. */
export function lerLinkDoDrive(link: string): LinkDoDrive | null {
  let url: URL;
  try {
    url = new URL((link ?? "").trim());
  } catch {
    return null;
  }
  if (!/(^|\.)drive\.google\.com$/i.test(url.hostname)) return null;
  const chaveRecurso = url.searchParams.get("resourcekey");
  const noCaminho = url.pathname.match(/\/(?:folders|file\/d|d)\/([\w-]{10,})/);
  if (noCaminho) return { id: noCaminho[1], chaveRecurso };
  const id = url.searchParams.get("id");
  if (id && /^[\w-]{10,}$/.test(id)) return { id, chaveRecurso };
  return null;
}

export interface ArquivoDrive {
  id: string;
  nome: string;
  mime: string;
  tipo: "imagem" | "video";
  largura: number | null;
  altura: number | null;
  duracao_s: number | null;
  tamanho: number | null;
  subpasta: string | null;
  miniatura: string | null;
  url: string;
}

export interface ResultadoDrive {
  conta: string;
  pasta: string | null;
  arquivos: ArquivoDrive[];
  ignorados: { nome: string; tipo: string }[];
  cortado: boolean;
}

export interface Dependencias {
  fetch: typeof fetch;
  clientId: string;
  clientSecret: string;
  lerConexao: () => Promise<{ conta_email: string; refresh_token: string } | null>;
  /** Marca o uso (e o erro, se houver) na conexão, para a tela da diretoria mostrar. */
  registrarUso: (erro: string | null) => Promise<void>;
}

interface ItemDrive {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  thumbnailLink?: string;
  imageMediaMetadata?: { width?: number; height?: number };
  videoMediaMetadata?: { width?: number; height?: number; durationMillis?: string };
}

interface FalhaDrive {
  falhaDrive: true;
  status: number;
  motivo: string;
  mensagem: string;
}

function rotuloDoTipo(item: ItemDrive): string {
  const ext = item.name.match(/\.([a-z0-9]{2,5})$/i)?.[1];
  if (ext) return ext.toUpperCase();
  if (item.mimeType === "application/pdf") return "PDF";
  if (item.mimeType.startsWith("application/vnd.google-apps.")) return "arquivo do Google";
  return "outro";
}

export async function tokenDeAcesso(deps: Dependencias, refreshToken: string): Promise<string> {
  const r = await deps.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: deps.clientId,
      client_secret: deps.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }).toString(),
  });
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; error?: string };
  if (r.ok && j.access_token) return j.access_token;
  if (j.error === "invalid_grant") {
    await deps.registrarUso("autorizacao_revogada");
    throw new ErroDrive(
      412,
      "A conexão com o Google Drive caiu (a autorização foi tirada ou venceu). A diretoria conecta de novo em Tráfego Pago › Nomenclatura.",
    );
  }
  await deps.registrarUso(`token_${r.status}`);
  throw new ErroDrive(502, "Não deu para falar com o Google agora. Tente de novo em instantes.");
}

export async function chamarDrive<T>(deps: Dependencias, token: string, caminho: string, chave?: LinkDoDrive): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (chave?.chaveRecurso) headers["X-Goog-Drive-Resource-Keys"] = `${chave.id}/${chave.chaveRecurso}`;
  const r = await deps.fetch(`${API}${caminho}`, { headers });
  if (r.ok) return (await r.json()) as T;
  const j = (await r.json().catch(() => ({}))) as {
    error?: { message?: string; status?: string; errors?: { reason?: string }[] };
  };
  const falha: FalhaDrive = {
    falhaDrive: true,
    status: r.status,
    motivo: j.error?.errors?.[0]?.reason ?? j.error?.status ?? "",
    mensagem: j.error?.message ?? "",
  };
  throw falha;
}

async function listarFilhos(deps: Dependencias, token: string, pastaId: string, chave?: LinkDoDrive): Promise<ItemDrive[]> {
  const itens: ItemDrive[] = [];
  let pagina: string | undefined;
  do {
    const q = encodeURIComponent(`'${pastaId}' in parents and trashed = false`);
    const campos = encodeURIComponent(`nextPageToken,files(${CAMPOS})`);
    const caminho = `/files?q=${q}&fields=${campos}&pageSize=200&orderBy=folder,name_natural`
      + `&supportsAllDrives=true&includeItemsFromAllDrives=true${pagina ? `&pageToken=${encodeURIComponent(pagina)}` : ""}`;
    const r = await chamarDrive<{ files?: ItemDrive[]; nextPageToken?: string }>(deps, token, caminho, chave);
    itens.push(...(r.files ?? []));
    pagina = r.nextPageToken;
  } while (pagina && itens.length < LIMITE_ARQUIVOS * 2);
  return itens;
}

function separar(
  itens: ItemDrive[],
  subpasta: string | null,
  arquivos: ArquivoDrive[],
  ignorados: { nome: string; tipo: string }[],
) {
  for (const it of itens) {
    if (it.mimeType === PASTA) continue;
    const tipo = MIMES_ACEITOS[it.mimeType];
    if (!tipo || it.mimeType === ATALHO) {
      ignorados.push({ nome: it.name, tipo: it.mimeType === ATALHO ? "atalho" : rotuloDoTipo(it) });
      continue;
    }
    const medida = tipo === "imagem" ? it.imageMediaMetadata : it.videoMediaMetadata;
    const ms = Number(it.videoMediaMetadata?.durationMillis);
    arquivos.push({
      id: it.id,
      nome: it.name,
      mime: it.mimeType,
      tipo,
      largura: medida?.width ?? null,
      altura: medida?.height ?? null,
      duracao_s: tipo === "video" && Number.isFinite(ms) && ms > 0 ? Math.round(ms / 10) / 100 : null,
      tamanho: it.size ? Number(it.size) : null,
      subpasta,
      miniatura: it.thumbnailLink ?? null,
      url: `https://drive.google.com/file/d/${it.id}/view`,
    });
  }
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Troca o link de miniatura (que só abre com o token) por data URL pequena; o que falhar fica sem. */
async function embutirMiniaturas(deps: Dependencias, token: string, arquivos: ArquivoDrive[]) {
  const alvo = arquivos.slice(0, LIMITE_MINIATURAS);
  for (const a of arquivos.slice(LIMITE_MINIATURAS)) a.miniatura = null;
  for (let i = 0; i < alvo.length; i += 8) {
    await Promise.all(alvo.slice(i, i + 8).map(async (a) => {
      if (!a.miniatura) return;
      try {
        const r = await deps.fetch(a.miniatura.replace(/=s\d+$/, "=s240"), { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) { a.miniatura = null; return; }
        const tipo = r.headers.get("content-type") ?? "image/jpeg";
        a.miniatura = `data:${tipo};base64,${base64(new Uint8Array(await r.arrayBuffer()))}`;
      } catch {
        a.miniatura = null;
      }
    }));
  }
}

function traduzirFalha(f: FalhaDrive, conta: string): ErroDrive {
  if (f.status === 404) {
    return new ErroDrive(404, `Não achei esse link no Drive da conta ${conta}. A pasta precisa ser dessa conta ou estar compartilhada com ela.`);
  }
  if (f.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(`${f.motivo} ${f.mensagem}`)) {
    return new ErroDrive(503, 'A "Google Drive API" está desligada no projeto do Google Cloud. Ela precisa ser ativada uma vez no projeto ppgvet-sistema.');
  }
  if (f.status === 403) {
    return new ErroDrive(403, `A conta ${conta} não tem acesso a esse link. Compartilhe a pasta com ela.`);
  }
  if (f.status === 401) {
    return new ErroDrive(412, "A conexão com o Google Drive caiu. A diretoria conecta de novo em Tráfego Pago › Nomenclatura.");
  }
  return new ErroDrive(502, "O Google Drive não respondeu agora. Tente de novo em instantes.");
}

export async function listarDoDrive(link: string, deps: Dependencias): Promise<ResultadoDrive> {
  const alvo = lerLinkDoDrive(link);
  if (!alvo) throw new ErroDrive(400, "Cole o link de uma pasta ou de um arquivo do Google Drive.");
  const conexao = await deps.lerConexao();
  if (!conexao) {
    throw new ErroDrive(412, "O Google Drive ainda não está conectado ao sistema. A diretoria conecta uma vez em Tráfego Pago › Nomenclatura.");
  }
  const token = await tokenDeAcesso(deps, conexao.refresh_token);
  try {
    const meta = await chamarDrive<ItemDrive>(
      deps, token, `/files/${alvo.id}?fields=${encodeURIComponent(CAMPOS)}&supportsAllDrives=true`, alvo,
    );
    const arquivos: ArquivoDrive[] = [];
    const ignorados: { nome: string; tipo: string }[] = [];
    let cortado = false;
    let pasta: string | null = null;
    if (meta.mimeType === PASTA) {
      pasta = meta.name;
      const filhos = await listarFilhos(deps, token, meta.id, alvo);
      separar(filhos, null, arquivos, ignorados);
      for (const sub of filhos.filter((f) => f.mimeType === PASTA)) {
        if (arquivos.length >= LIMITE_ARQUIVOS) { cortado = true; break; }
        separar(await listarFilhos(deps, token, sub.id), sub.name, arquivos, ignorados);
      }
    } else {
      separar([meta], null, arquivos, ignorados);
    }
    if (arquivos.length > LIMITE_ARQUIVOS) {
      arquivos.length = LIMITE_ARQUIVOS;
      cortado = true;
    }
    await embutirMiniaturas(deps, token, arquivos);
    await deps.registrarUso(null);
    return { conta: conexao.conta_email, pasta, arquivos, ignorados, cortado };
  } catch (e) {
    if ((e as FalhaDrive)?.falhaDrive) throw traduzirFalha(e as FalhaDrive, conexao.conta_email);
    throw e;
  }
}

// Editor de vídeo da Central de Ideias (10/12/2026): o vídeo vem em partes, porque a resposta inteira de
// um arquivo grande passa do tempo da edge e do Cloudflare. Só vídeo: a porta não serve para baixar
// planilha ou documento que a conta da casa enxerga.
export const PARTE_DO_VIDEO = 16 * 1024 * 1024;

export async function parteDoVideo(id: unknown, inicio: unknown, deps: Dependencias): Promise<Response> {
  const de = Number(inicio);
  if (typeof id !== "string" || !/^[\w-]{10,}$/.test(id) || !Number.isSafeInteger(de) || de < 0) {
    throw new ErroDrive(400, "Vídeo inválido.");
  }
  const conexao = await deps.lerConexao();
  if (!conexao) throw new ErroDrive(412, "O Google Drive ainda não está conectado ao sistema.");
  const token = await tokenDeAcesso(deps, conexao.refresh_token);
  let meta: ItemDrive;
  try {
    meta = await chamarDrive<ItemDrive>(deps, token, `/files/${id}?fields=${encodeURIComponent("id,name,mimeType,size")}&supportsAllDrives=true`);
  } catch (e) {
    if ((e as FalhaDrive)?.falhaDrive) throw traduzirFalha(e as FalhaDrive, conexao.conta_email);
    throw e;
  }
  if (MIMES_ACEITOS[meta.mimeType] !== "video") throw new ErroDrive(400, "Esse arquivo não é um vídeo.");
  if (de >= Number(meta.size)) throw new ErroDrive(416, "O vídeo já chegou inteiro.");
  const r = await deps.fetch(`${API}/files/${id}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: `Bearer ${token}`, Range: `bytes=${de}-${de + PARTE_DO_VIDEO - 1}` },
  });
  // 200 no meio do arquivo = o Google ignorou o Range e mandaria tudo de novo.
  if (r.status === 206 || (r.status === 200 && de === 0 && Number(meta.size) <= PARTE_DO_VIDEO)) return r;
  await r.body?.cancel();
  throw new ErroDrive(502, "O Google Drive não entregou o vídeo agora. Tente de novo em instantes.");
}

// Miniatura das peças que JÁ ESTÃO no pedido (09/12/2026, pedido do diretor: "quero que apareça o
// preview do criativo"). A peça do Drive é gravada só com o link, e a miniatura do Drive só abre com
// o token da conexão da casa: sem isto, a lista do pedido e a Esteira mostravam um ícone de disco.
// Uma chamada para a tela inteira (o front junta os ids); o que falhar volta null e a tela fica no
// ícone, sem erro: miniatura é enfeite, não pode travar o pedido.
export const LIMITE_MINIATURAS_POR_CHAMADA = 40;

/** Lado maior da miniatura, em px. 240 na lista; a pasta da Esteira (10/12/2026) pede 480 e a peça aberta, 1600. */
export function tamanhoDaMiniatura(pedido: unknown): number {
  const n = Math.round(Number(pedido));
  return Number.isFinite(n) && n > 0 ? Math.min(1600, Math.max(240, n)) : 240;
}

export async function miniaturasDoDrive(
  ids: string[],
  deps: Dependencias,
  /** Opcional: conta o motivo de cada peça que voltou sem miniatura (vai para o log da edge). */
  motivos: Record<string, number> = {},
  tamanho = 240,
): Promise<Record<string, string | null>> {
  const lado = tamanhoDaMiniatura(tamanho);
  const validos = [...new Set((ids ?? []).filter((id) => typeof id === "string" && /^[\w-]{10,}$/.test(id)))]
    .slice(0, LIMITE_MINIATURAS_POR_CHAMADA);
  const saida: Record<string, string | null> = {};
  if (!validos.length) return saida;
  const conexao = await deps.lerConexao();
  if (!conexao) throw new ErroDrive(412, "O Google Drive ainda não está conectado ao sistema.");
  const token = await tokenDeAcesso(deps, conexao.refresh_token);
  const falhou = (id: string, motivo: string) => {
    saida[id] = null;
    motivos[motivo] = (motivos[motivo] ?? 0) + 1;
  };
  for (let i = 0; i < validos.length; i += 8) {
    await Promise.all(validos.slice(i, i + 8).map(async (id) => {
      let link: string | undefined;
      try {
        const meta = await chamarDrive<ItemDrive>(
          deps, token, `/files/${id}?fields=${encodeURIComponent("id,mimeType,thumbnailLink")}&supportsAllDrives=true`,
        );
        link = meta.thumbnailLink;
      } catch (e) {
        const f = e as FalhaDrive;
        return falhou(id, f?.falhaDrive ? `arquivo_${f.status}_${f.motivo || "sem_motivo"}` : "arquivo_excecao");
      }
      if (!link) return falhou(id, "drive_sem_miniatura");
      try {
        const r = await deps.fetch(link.replace(/=s\d+$/, `=s${lado}`), { headers: { Authorization: `Bearer ${token}` } });
        if (!r.ok) return falhou(id, `miniatura_${r.status}`);
        const tipo = r.headers.get("content-type") ?? "image/jpeg";
        saida[id] = `data:${tipo};base64,${base64(new Uint8Array(await r.arrayBuffer()))}`;
      } catch {
        falhou(id, "miniatura_excecao");
      }
    }));
  }
  return saida;
}
