// Tráfego Pago (21/12/2026): a peça aprovada pelo diretor ganha uma CÓPIA na pasta da pós no Google Drive
// (`2026 - Tráfego › <pós>`, conta programappgvet), já com o nome do anúncio. Pedido do diretor: o
// comercial usa essas pastas no dia a dia (arte para mandar, disparo), e desde que a nomenclatura passou
// para o sistema (04/12) ninguém mais copiava.
//
// Regras (vídeo de treinamento da Laura, 04/12/2026, e o diretor, 21/12/2026):
// - COPIAR, nunca mover: o original fica na pasta do designer (referência e contagem por designer).
// - O nome da cópia = o nome reservado + a extensão do arquivo (`ad05090_NGB_AV_v01_c01_e03_12-01-27.png`).
// - A cópia acompanha o nome: mudou o nome depois da aprovação, ela é renomeada; mudou a pós, ela vai para
//   a pasta da pós nova. Nunca uma segunda cópia: a cópia leva a marca `trafegoCriativo` (appProperties,
//   que só o app do sistema enxerga) com o id da peça, e é por ela que o sistema se acha quando o id não
//   chegou a ser gravado.
// - Só mexe em arquivo com a marca da peça. Arquivo sem a marca (um id gravado errado, uma cópia feita à
//   mão) não é renomeado nem movido: o sistema faz uma cópia própria.
// - Peça de link do Drive: cópia dentro do Google (`files/{id}/copy`), sem baixar nada. Peça enviada ou
//   anexo: sobe para o Drive em pedaços de 8 MB (upload retomável), sem carregar o vídeo inteiro na memória.
//
// Sem import por URL: carrega no vitest (o fetch e o banco entram por `Dependencias`).
import { ErroDrive, lerLinkDoDrive, tokenDeAcesso, type Dependencias as DepsDrive } from "../trafego-drive-pasta/handler.ts";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const PASTA = "application/vnd.google-apps.folder";
/** A marca da cópia (appProperties): `trafegoCriativo = <id da peça>`. */
export const MARCA = "trafegoCriativo";
/** Pedaço do upload retomável: múltiplo de 256 KiB, como o Google exige. */
export const PEDACO = 8 * 1024 * 1024;
const LOTE = 5;
const VOLTAS = 30;
const TEMPO_POR_CHAMADA = 90_000;

export interface PecaParaCopiar {
  criativo_id: string;
  pedido_id: string;
  origem: "upload" | "anexo" | "drive";
  url: string;
  storage_path: string | null;
  nome_original: string | null;
  tipo: "imagem" | "video";
  nome_final: string;
  pos_id: string;
  pos_sigla: string | null;
  pasta_id: string;
  drive_copia_id: string | null;
  drive_copia_nome: string | null;
  drive_copia_pos: string | null;
  tentativas: number;
}

export interface CamposDaCopia {
  drive_copia_id?: string | null;
  drive_copia_nome?: string | null;
  drive_copia_pos?: string | null;
  drive_copia_pasta?: string | null;
  drive_copia_em?: string | null;
  drive_copia_erro?: string | null;
  drive_copia_tentativas?: number;
  drive_copia_lock_em?: string | null;
}

/** Peça enviada ou anexo: o arquivo, de preferência em fluxo. `tamanho` em bytes, obrigatório. */
export interface ArquivoParaEnviar {
  corpo: ReadableStream<Uint8Array> | Uint8Array;
  tamanho: number;
  mime: string | null;
}

export interface Dependencias {
  fetch: typeof fetch;
  /** A conexão da casa com o Drive (a mesma da lista de arquivos do pedido). */
  drive: DepsDrive;
  pegarFila: (pedido: string | null, limite: number, forcar: boolean) => Promise<PecaParaCopiar[]>;
  gravar: (criativoId: string, campos: CamposDaCopia) => Promise<void>;
  abrirArquivo: (peca: PecaParaCopiar) => Promise<ArquivoParaEnviar>;
  agora?: () => number;
}

export interface ResumoDaCopia {
  copiadas: number;
  renomeadas: number;
  movidas: number;
  /** A cópia já estava certa (achada pela marca, por exemplo). */
  conferidas: number;
  erros: { criativo_id: string; erro: string }[];
  /** Sem conexão com o Drive: nada foi tentado e as peças seguem na fila. */
  semConexao: string | null;
}

/** O que não deu certo numa peça, com a frase para a tela. */
export class ErroDaCopia extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "ErroDaCopia";
  }
}

interface ItemDrive {
  id: string;
  name: string;
  mimeType?: string;
  fileExtension?: string;
  parents?: string[];
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

interface FalhaDrive {
  falhaDrive: true;
  status: number;
  motivo: string;
  mensagem: string;
}

const EXTENSAO_DO_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
};

/** Extensão da peça: a do nome do arquivo (ou a que o Drive diz), senão a do tipo. Sem nenhuma, null. */
export function extensaoDaPeca(nome: string | null | undefined, mime?: string | null): string | null {
  const doNome = (nome ?? "").trim().match(/\.([a-z0-9]{2,5})$/i)?.[1] ?? (/^[a-z0-9]{2,5}$/i.test(nome ?? "") ? nome : null);
  if (doNome) return doNome.toLowerCase();
  const tipo = (mime ?? "").split(";")[0].trim().toLowerCase();
  return EXTENSAO_DO_MIME[tipo] ?? null;
}

/** O nome da cópia no Drive: o nome reservado + a extensão. */
export function nomeDaCopia(nomeFinal: string, extensao: string | null): string {
  return extensao ? `${nomeFinal}.${extensao}` : nomeFinal;
}

function falhaDe(status: number, corpo: unknown): FalhaDrive {
  const j = (corpo ?? {}) as { error?: { message?: string; status?: string; errors?: { reason?: string }[] } };
  return {
    falhaDrive: true,
    status,
    motivo: j.error?.errors?.[0]?.reason ?? j.error?.status ?? "",
    mensagem: j.error?.message ?? "",
  };
}

async function chamar<T>(
  deps: Dependencias,
  token: string,
  metodo: "GET" | "POST" | "PATCH",
  url: string,
  corpo?: unknown,
  cabecalhos: Record<string, string> = {},
): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...cabecalhos };
  if (corpo !== undefined) headers["Content-Type"] = "application/json; charset=UTF-8";
  const r = await deps.fetch(url, {
    method: metodo,
    headers,
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(TEMPO_POR_CHAMADA),
  });
  if (r.ok) return (await r.json().catch(() => ({}))) as T;
  throw falhaDe(r.status, await r.json().catch(() => ({})));
}

const ehFalha = (e: unknown): e is FalhaDrive => !!(e as FalhaDrive)?.falhaDrive;

/** Falha do Drive numa etapa → a frase que a pasta da Esteira mostra. */
function traduzir(f: FalhaDrive, etapa: "original" | "pasta" | "copia" | "envio", conta: string, sigla: string | null): ErroDaCopia {
  const texto = `${f.motivo} ${f.mensagem}`;
  if (f.status === 401) return new ErroDaCopia("A conexão com o Google Drive caiu. A diretoria conecta de novo em Tráfego Pago › Nomenclatura.");
  if (f.status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(texto)) {
    return new ErroDaCopia('A "Google Drive API" está desligada no projeto do Google Cloud.');
  }
  if (f.status === 403 && /storageQuotaExceeded|quotaExceeded/i.test(texto)) {
    return new ErroDaCopia(`O Google Drive da conta ${conta} está sem espaço.`);
  }
  if (f.status === 429 || f.status >= 500 || /rateLimitExceeded|userRateLimitExceeded|backendError/i.test(texto)) {
    return new ErroDaCopia("O Google Drive não respondeu agora. O sistema tenta de novo sozinho.");
  }
  if (etapa === "original" && (f.status === 404 || f.status === 403)) {
    return new ErroDaCopia(`O arquivo original não está mais no Drive, ou a conta ${conta} perdeu o acesso a ele.`);
  }
  if (etapa === "pasta" || ((f.status === 404 || f.status === 403) && /parent|pasta|folder/i.test(texto))) {
    return new ErroDaCopia(`A pasta da ${sigla ?? "pós"} no Drive não abre com a conta ${conta}. Confira a pasta em Tráfego Pago › Nomenclatura.`);
  }
  return new ErroDaCopia(`O Google Drive recusou a cópia (${f.status}${f.motivo ? `, ${f.motivo}` : ""}).`);
}

const CAMPOS_DA_COPIA = "id,name,fileExtension,parents,trashed,appProperties";

/** A cópia pelo id gravado: só vale se existe, não está na lixeira e tem a marca DESTA peça. */
async function lerCopia(deps: Dependencias, token: string, id: string, criativoId: string): Promise<ItemDrive | null> {
  try {
    const f = await chamar<ItemDrive>(deps, token, "GET", `${API}/files/${encodeURIComponent(id)}?fields=${encodeURIComponent(CAMPOS_DA_COPIA)}&supportsAllDrives=true`);
    if (f.trashed || f.appProperties?.[MARCA] !== criativoId) return null;
    return f;
  } catch (e) {
    if (ehFalha(e) && (e.status === 404 || e.status === 403)) return null;
    throw e;
  }
}

/** A cópia pela marca: a rodada que copiou e caiu antes de gravar o id não pode virar segunda cópia. */
async function acharPelaMarca(deps: Dependencias, token: string, criativoId: string): Promise<ItemDrive | null> {
  const q = `appProperties has { key='${MARCA}' and value='${criativoId.replace(/[^0-9a-f-]/gi, "")}' } and trashed = false`;
  const r = await chamar<{ files?: ItemDrive[] }>(
    deps, token, "GET",
    `${API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(`files(${CAMPOS_DA_COPIA})`)}&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true`,
  );
  return (r.files ?? []).find((f) => !f.trashed && f.appProperties?.[MARCA] === criativoId) ?? null;
}

/** Junta pedaços de um fluxo em blocos de `tamanho` bytes (o último pode ser menor). */
export async function* emPedacos(fonte: ReadableStream<Uint8Array> | Uint8Array, tamanho: number): AsyncGenerator<Uint8Array> {
  if (fonte instanceof Uint8Array) {
    for (let i = 0; i < fonte.length; i += tamanho) yield fonte.subarray(i, i + tamanho);
    return;
  }
  const leitor = fonte.getReader();
  let partes: Uint8Array[] = [];
  let soma = 0;
  const juntar = () => {
    const tudo = new Uint8Array(soma);
    let pos = 0;
    for (const p of partes) { tudo.set(p, pos); pos += p.length; }
    return tudo;
  };
  for (;;) {
    const { value, done } = await leitor.read();
    if (value?.length) { partes.push(value); soma += value.length; }
    while (soma >= tamanho) {
      const tudo = juntar();
      yield tudo.subarray(0, tamanho);
      const resto = tudo.subarray(tamanho);
      partes = resto.length ? [resto] : [];
      soma = resto.length;
    }
    if (done) break;
  }
  if (soma > 0) yield juntar();
}

/** Upload retomável: abre a sessão com o nome, a pasta e a marca, e manda o arquivo em pedaços. */
async function enviarArquivo(
  deps: Dependencias,
  token: string,
  arquivo: ArquivoParaEnviar,
  metadados: { name: string; parents: string[]; appProperties: Record<string, string> },
): Promise<ItemDrive> {
  if (!(arquivo.tamanho > 0)) throw new ErroDaCopia("O arquivo da peça está vazio no armazenamento.");
  const mime = arquivo.mime || "application/octet-stream";
  const ini = await deps.fetch(`${UPLOAD}/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent("id,name,parents")}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json; charset=UTF-8",
      "X-Upload-Content-Type": mime,
      "X-Upload-Content-Length": String(arquivo.tamanho),
    },
    body: JSON.stringify({ ...metadados, mimeType: mime }),
    signal: AbortSignal.timeout(TEMPO_POR_CHAMADA),
  });
  if (!ini.ok) throw falhaDe(ini.status, await ini.json().catch(() => ({})));
  const sessao = ini.headers.get("location");
  await ini.body?.cancel().catch(() => {});
  if (!sessao) throw new ErroDaCopia("O Google Drive não abriu o envio do arquivo.");
  let inicio = 0;
  for await (const pedaco of emPedacos(arquivo.corpo, PEDACO)) {
    const fim = inicio + pedaco.length - 1;
    const r = await deps.fetch(sessao, {
      method: "PUT",
      headers: { "Content-Range": `bytes ${inicio}-${fim}/${arquivo.tamanho}` },
      // o fetch manda só os bytes da janela (subarray), não o buffer inteiro
      body: pedaco as unknown as BodyInit,
      signal: AbortSignal.timeout(TEMPO_POR_CHAMADA),
    });
    if (r.status === 308) {
      await r.body?.cancel().catch(() => {});
      inicio = fim + 1;
      continue;
    }
    if (r.ok) return (await r.json()) as ItemDrive;
    throw falhaDe(r.status, await r.json().catch(() => ({})));
  }
  throw new ErroDaCopia("O envio para o Google Drive terminou incompleto (o tamanho do arquivo não bateu).");
}

type Resultado = "copiada" | "renomeada" | "movida" | "conferida";

async function sincronizar(
  deps: Dependencias,
  token: string,
  p: PecaParaCopiar,
  conta: string,
  pastas: Map<string, ErroDaCopia | null>,
): Promise<{ resultado: Resultado; campos: CamposDaCopia }> {
  const agoraIso = new Date((deps.agora ?? Date.now)()).toISOString();
  const pronto = (id: string, pasta: string): CamposDaCopia => ({
    drive_copia_id: id,
    drive_copia_nome: p.nome_final,
    drive_copia_pos: p.pos_id,
    drive_copia_pasta: pasta,
    drive_copia_erro: null,
    drive_copia_tentativas: 0,
    drive_copia_lock_em: null,
  });

  const conferirPasta = async () => {
    if (!pastas.has(p.pasta_id)) {
      let erro: ErroDaCopia | null = null;
      try {
        const f = await chamar<ItemDrive>(deps, token, "GET", `${API}/files/${encodeURIComponent(p.pasta_id)}?fields=id,mimeType,trashed&supportsAllDrives=true`);
        if (f.mimeType !== PASTA || f.trashed) {
          erro = new ErroDaCopia(`O link da ${p.pos_sigla ?? "pós"} em Tráfego Pago › Nomenclatura não é de uma pasta do Drive (ou ela está na lixeira).`);
        }
      } catch (e) {
        if (!ehFalha(e)) throw e;
        erro = traduzir(e, "pasta", conta, p.pos_sigla);
      }
      pastas.set(p.pasta_id, erro);
    }
    const erro = pastas.get(p.pasta_id);
    if (erro) throw erro;
  };

  // 1) A cópia que já existe: pelo id gravado ou, se ele se perdeu, pela marca.
  let copia = p.drive_copia_id ? await lerCopia(deps, token, p.drive_copia_id, p.criativo_id) : null;
  if (!copia) copia = await acharPelaMarca(deps, token, p.criativo_id);
  if (copia) {
    const nome = nomeDaCopia(p.nome_final, extensaoDaPeca(copia.fileExtension || copia.name));
    const pais = copia.parents ?? [];
    // Só a troca de PÓS leva a cópia; a pasta da pós trocada em Nomenclatura vale para as próximas.
    const mover = p.drive_copia_pos !== p.pos_id && !pais.includes(p.pasta_id);
    if (mover) await conferirPasta();
    if (copia.name !== nome || mover) {
      const params = new URLSearchParams({ supportsAllDrives: "true", fields: "id,name,parents" });
      if (mover) {
        params.set("addParents", p.pasta_id);
        if (pais.length) params.set("removeParents", pais.join(","));
      }
      try {
        await chamar<ItemDrive>(deps, token, "PATCH", `${API}/files/${encodeURIComponent(copia.id)}?${params}`, copia.name !== nome ? { name: nome } : {});
      } catch (e) {
        if (ehFalha(e)) throw traduzir(e, mover ? "pasta" : "copia", conta, p.pos_sigla);
        throw e;
      }
    }
    return {
      resultado: mover ? "movida" : copia.name !== nome ? "renomeada" : "conferida",
      campos: pronto(copia.id, mover ? p.pasta_id : pais[0] ?? p.pasta_id),
    };
  }

  // 2) Cópia nova, na pasta da pós.
  await conferirPasta();
  const marca = { [MARCA]: p.criativo_id };
  let nova: ItemDrive;
  if (p.origem === "drive") {
    const link = lerLinkDoDrive(p.url);
    if (!link) throw new ErroDaCopia("O link do Drive da peça não é de um arquivo.");
    const chave: Record<string, string> = link.chaveRecurso ? { "X-Goog-Drive-Resource-Keys": `${link.id}/${link.chaveRecurso}` } : {};
    let original: ItemDrive;
    try {
      original = await chamar<ItemDrive>(
        deps, token, "GET",
        `${API}/files/${encodeURIComponent(link.id)}?fields=id,name,mimeType,fileExtension,trashed&supportsAllDrives=true`,
        undefined, chave,
      );
    } catch (e) {
      if (ehFalha(e)) throw traduzir(e, "original", conta, p.pos_sigla);
      throw e;
    }
    if (original.mimeType === PASTA) throw new ErroDaCopia("O link da peça é de uma pasta, não de um arquivo.");
    const extensao = extensaoDaPeca(original.fileExtension || original.name, original.mimeType) ?? extensaoDaPeca(p.nome_original);
    try {
      nova = await chamar<ItemDrive>(
        deps, token, "POST",
        `${API}/files/${encodeURIComponent(link.id)}/copy?supportsAllDrives=true&fields=${encodeURIComponent("id,name,parents")}`,
        { name: nomeDaCopia(p.nome_final, extensao), parents: [p.pasta_id], appProperties: marca },
        chave,
      );
    } catch (e) {
      if (ehFalha(e)) throw traduzir(e, "copia", conta, p.pos_sigla);
      throw e;
    }
  } else {
    const arquivo = await deps.abrirArquivo(p);
    const extensao = extensaoDaPeca(p.nome_original, arquivo.mime) ?? extensaoDaPeca(p.storage_path);
    try {
      nova = await enviarArquivo(deps, token, arquivo, { name: nomeDaCopia(p.nome_final, extensao), parents: [p.pasta_id], appProperties: marca });
    } catch (e) {
      if (ehFalha(e)) throw traduzir(e, "envio", conta, p.pos_sigla);
      throw e;
    }
  }
  return { resultado: "copiada", campos: { ...pronto(nova.id, p.pasta_id), drive_copia_em: agoraIso } };
}

/**
 * Uma rodada: pega a fila em lotes até acabar ou o prazo vencer. Peça que falha guarda o motivo e conta
 * a tentativa (a fila espera mais a cada vez); peça que sobra no fim do prazo volta para a fila na hora.
 */
export async function rodar(
  deps: Dependencias,
  opcoes: { pedidoId: string | null; forcar?: boolean; prazoMs?: number },
): Promise<ResumoDaCopia> {
  const agora = deps.agora ?? Date.now;
  const inicio = agora();
  const prazo = opcoes.prazoMs ?? 40_000;
  const resumo: ResumoDaCopia = { copiadas: 0, renomeadas: 0, movidas: 0, conferidas: 0, erros: [], semConexao: null };

  const conexao = await deps.drive.lerConexao();
  if (!conexao?.refresh_token) {
    resumo.semConexao = "O Google Drive não está conectado. A diretoria conecta em Tráfego Pago › Nomenclatura.";
    return resumo;
  }
  let token: string;
  try {
    token = await tokenDeAcesso(deps.drive, conexao.refresh_token);
  } catch (e) {
    if (e instanceof ErroDrive) {
      resumo.semConexao = e.message;
      return resumo;
    }
    throw e;
  }

  const pastas = new Map<string, ErroDaCopia | null>();
  const chave: Record<Resultado, keyof Omit<ResumoDaCopia, "erros" | "semConexao">> = {
    copiada: "copiadas", renomeada: "renomeadas", movida: "movidas", conferida: "conferidas",
  };
  for (let volta = 0; volta < VOLTAS && agora() - inicio < prazo; volta++) {
    const fila = await deps.pegarFila(opcoes.pedidoId, LOTE, !!opcoes.forcar);
    if (!fila.length) break;
    for (const p of fila) {
      if (agora() - inicio >= prazo) {
        await deps.gravar(p.criativo_id, { drive_copia_lock_em: null });
        continue;
      }
      try {
        const { resultado, campos } = await sincronizar(deps, token, p, conexao.conta_email, pastas);
        await deps.gravar(p.criativo_id, campos);
        resumo[chave[resultado]]++;
      } catch (e) {
        const erro = e instanceof ErroDaCopia
          ? e.message
          : ehFalha(e)
            ? traduzir(e, "copia", conexao.conta_email, p.pos_sigla).message
            : (e as Error)?.name === "TimeoutError" || (e as Error)?.name === "AbortError"
              ? "O Google Drive demorou demais para responder. O sistema tenta de novo sozinho."
              : "Não deu para copiar agora. O sistema tenta de novo sozinho.";
        if (!(e instanceof ErroDaCopia) && !ehFalha(e)) console.error("[trafego-drive-copiar] peça", e);
        resumo.erros.push({ criativo_id: p.criativo_id, erro });
        await deps.gravar(p.criativo_id, { drive_copia_erro: erro, drive_copia_tentativas: (p.tentativas ?? 0) + 1 });
      }
    }
  }
  if (resumo.copiadas + resumo.renomeadas + resumo.movidas + resumo.conferidas > 0) await deps.drive.registrarUso(null);
  return resumo;
}
