import { describe, expect, it, vi } from "vitest";
import { emPedacos, extensaoDaPeca, MARCA, nomeDaCopia, PEDACO, rodar, type CamposDaCopia, type Dependencias, type PecaParaCopiar } from "./handler";

const PASTA_NGB = "1yxJjpkni0qTycGqcRUV9yG2tsJTdSFGn";
const PASTA_RNGB = "1Cjd19rDYk2wdBaeG-xLQvuoFrpBIXtJx";
const ORIGINAL = "1OriginalDoDesignerXXXXXX";
const COPIA = "1CopiaNaPastaDaPosXXXXXXX";
const POS_NGB = "11111111-1111-1111-1111-111111111111";
const POS_RNGB = "22222222-2222-2222-2222-222222222222";
const PECA = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

function resposta(corpo: unknown, status = 200, cabecalhos: Record<string, string> = {}) {
  return new Response(corpo === null ? null : JSON.stringify(corpo), { status, headers: { "content-type": "application/json", ...cabecalhos } });
}

function peca(campos: Partial<PecaParaCopiar> = {}): PecaParaCopiar {
  return {
    criativo_id: PECA,
    pedido_id: "pppppppp-pppp-pppp-pppp-pppppppppppp",
    origem: "drive",
    url: `https://drive.google.com/file/d/${ORIGINAL}/view`,
    storage_path: null,
    nome_original: "AULA AO VIVO - ARTE 1.png",
    tipo: "imagem",
    nome_final: "ad05090_NGB_AV_v01_c01_e03_12-01-27",
    pos_id: POS_NGB,
    pos_sigla: "NGB",
    pasta_id: PASTA_NGB,
    drive_copia_id: null,
    drive_copia_nome: null,
    drive_copia_pos: null,
    tentativas: 0,
    ...campos,
  };
}

interface Chamada { metodo: string; url: string; corpo: unknown; cabecalhos: Record<string, string> }

/** Drive de mentira: cada rota é "MÉTODO trecho-da-url" e devolve a resposta; tudo o que passou fica em `chamadas`. */
function driveFalso(rotas: Record<string, (c: Chamada) => Response>) {
  const chamadas: Chamada[] = [];
  const f = vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const url = String(entrada);
    const metodo = (init?.method ?? "GET").toUpperCase();
    const lerJson = (s: string) => { try { return JSON.parse(s); } catch { return s; } };
    const corpo = typeof init?.body === "string" ? lerJson(init.body) : init?.body ?? null;
    const c: Chamada = { metodo, url, corpo, cabecalhos: (init?.headers ?? {}) as Record<string, string> };
    chamadas.push(c);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return resposta({ access_token: "tok" });
    for (const [chave, fn] of Object.entries(rotas)) {
      const [m, trecho] = chave.split(" ");
      if (m === metodo && url.includes(trecho)) return fn(c);
    }
    return resposta({ error: { message: `nao mapeado ${metodo} ${url}` } }, 500);
  }) as unknown as typeof fetch;
  return { f, chamadas };
}

function montar(f: typeof fetch, filas: PecaParaCopiar[][], extra: Partial<Dependencias> = {}) {
  const gravados: { id: string; campos: CamposDaCopia }[] = [];
  const registrarUso = vi.fn(async () => {});
  let i = 0;
  const deps: Dependencias = {
    fetch: f,
    drive: {
      fetch: f,
      clientId: "cid",
      clientSecret: "sec",
      lerConexao: async () => ({ conta_email: "programappgvet@gmail.com", refresh_token: "rt" }),
      registrarUso,
    },
    pegarFila: vi.fn(async () => filas[i++] ?? []),
    gravar: vi.fn(async (id, campos) => { gravados.push({ id, campos }); }),
    abrirArquivo: vi.fn(async () => { throw new Error("não devia abrir"); }),
    ...extra,
  };
  return { deps, gravados, registrarUso };
}

const pastaOk = () => resposta({ id: PASTA_NGB, mimeType: "application/vnd.google-apps.folder", trashed: false });
const semMarca = () => resposta({ files: [] });

describe("extensaoDaPeca e nomeDaCopia", () => {
  it("usa a extensão do arquivo; sem ela, a do tipo; sem nenhuma, o nome fica sem", () => {
    expect(extensaoDaPeca("AULA AO VIVO - ARTE 1.png")).toBe("png");
    expect(extensaoDaPeca("VIDEO 04.MP4")).toBe("mp4");
    expect(extensaoDaPeca("mov")).toBe("mov"); // fileExtension do Drive vem sem ponto
    expect(extensaoDaPeca("arte final", "image/jpeg")).toBe("jpg");
    expect(extensaoDaPeca("ad05090_NGB_AV_v01_c01_e03_12-01-27", null)).toBeNull();
    expect(nomeDaCopia("ad05090_NGB_AV_v01_c01_e03_12-01-27", "png")).toBe("ad05090_NGB_AV_v01_c01_e03_12-01-27.png");
    expect(nomeDaCopia("ad05090_NGB_AV_v01_c01_e03_12-01-27", null)).toBe("ad05090_NGB_AV_v01_c01_e03_12-01-27");
  });
});

describe("rodar: peça do Drive", () => {
  it("copia (não move) para a pasta da pós, com o nome reservado + extensão e a marca da peça", async () => {
    const { f, chamadas } = driveFalso({
      [`GET /files/${PASTA_NGB}?`]: pastaOk,
      "GET appProperties": semMarca,
      [`GET /files/${ORIGINAL}?`]: () => resposta({ id: ORIGINAL, name: "AULA AO VIVO - ARTE 1.png", mimeType: "image/png", fileExtension: "png" }),
      [`POST /files/${ORIGINAL}/copy`]: () => resposta({ id: COPIA, name: "x", parents: [PASTA_NGB] }),
    });
    const { deps, gravados, registrarUso } = montar(f, [[peca()]]);
    const r = await rodar(deps, { pedidoId: null, prazoMs: 60_000 });

    expect(r).toMatchObject({ copiadas: 1, erros: [], semConexao: null });
    const copia = chamadas.find((c) => c.url.includes(`/files/${ORIGINAL}/copy`))!;
    expect(copia.corpo).toEqual({ name: "ad05090_NGB_AV_v01_c01_e03_12-01-27.png", parents: [PASTA_NGB], appProperties: { [MARCA]: PECA } });
    // nada de mexer no original: nenhum PATCH, nenhum removeParents
    expect(chamadas.some((c) => c.metodo === "PATCH")).toBe(false);
    expect(gravados).toEqual([{ id: PECA, campos: expect.objectContaining({
      drive_copia_id: COPIA, drive_copia_nome: "ad05090_NGB_AV_v01_c01_e03_12-01-27", drive_copia_pos: POS_NGB,
      drive_copia_pasta: PASTA_NGB, drive_copia_erro: null, drive_copia_tentativas: 0, drive_copia_lock_em: null,
    }) }]);
    expect(gravados[0].campos.drive_copia_em).toEqual(expect.any(String));
    expect(registrarUso).toHaveBeenCalledWith(null);
  });

  it("a rodada que copiou e caiu antes de gravar: acha a cópia pela marca e não copia de novo", async () => {
    const { f, chamadas } = driveFalso({
      "GET appProperties": () => resposta({ files: [{ id: COPIA, name: "ad05090_NGB_AV_v01_c01_e03_12-01-27.png", fileExtension: "png", parents: [PASTA_NGB], appProperties: { [MARCA]: PECA } }] }),
    });
    const { deps, gravados } = montar(f, [[peca()]]);
    const r = await rodar(deps, { pedidoId: null });
    expect(r.conferidas).toBe(1);
    expect(chamadas.some((c) => c.url.includes("/copy"))).toBe(false);
    expect(gravados[0].campos).toMatchObject({ drive_copia_id: COPIA, drive_copia_pos: POS_NGB });
  });

  it("o nome mudou depois da aprovação (data de parada): renomeia a cópia, mantendo a extensão", async () => {
    const { f, chamadas } = driveFalso({
      [`GET /files/${COPIA}?`]: () => resposta({ id: COPIA, name: "ad05090_NGB_AV_v01_c01_e03_12-01-27.png", fileExtension: "png", parents: [PASTA_NGB], appProperties: { [MARCA]: PECA } }),
      [`PATCH /files/${COPIA}?`]: () => resposta({ id: COPIA }),
    });
    const { deps, gravados } = montar(f, [[peca({
      nome_final: "ad05090_NGB_AV_v01_c01_e03_19-01-27",
      drive_copia_id: COPIA, drive_copia_nome: "ad05090_NGB_AV_v01_c01_e03_12-01-27", drive_copia_pos: POS_NGB,
    })]]);
    const r = await rodar(deps, { pedidoId: null });
    expect(r.renomeadas).toBe(1);
    const patch = chamadas.find((c) => c.metodo === "PATCH")!;
    expect(patch.corpo).toEqual({ name: "ad05090_NGB_AV_v01_c01_e03_19-01-27.png" });
    expect(patch.url).not.toContain("addParents");
    expect(gravados[0].campos.drive_copia_nome).toBe("ad05090_NGB_AV_v01_c01_e03_19-01-27");
  });

  it("a pós mudou: leva a cópia para a pasta da pós nova (e renomeia), sem fazer outra", async () => {
    const { f, chamadas } = driveFalso({
      [`GET /files/${COPIA}?`]: () => resposta({ id: COPIA, name: "ad05090_NGB_v01_c01_e03_ATMP.png", fileExtension: "png", parents: [PASTA_NGB], appProperties: { [MARCA]: PECA } }),
      [`GET /files/${PASTA_RNGB}?`]: () => resposta({ id: PASTA_RNGB, mimeType: "application/vnd.google-apps.folder" }),
      [`PATCH /files/${COPIA}?`]: () => resposta({ id: COPIA }),
    });
    const { deps, gravados } = montar(f, [[peca({
      nome_final: "ad18170_RNGB_v01_c01_e03_ATMP", pos_id: POS_RNGB, pos_sigla: "RNGB", pasta_id: PASTA_RNGB,
      drive_copia_id: COPIA, drive_copia_nome: "ad05090_NGB_v01_c01_e03_ATMP", drive_copia_pos: POS_NGB,
    })]]);
    const r = await rodar(deps, { pedidoId: null });
    expect(r.movidas).toBe(1);
    const patch = chamadas.find((c) => c.metodo === "PATCH")!;
    const params = new URL(patch.url).searchParams;
    expect(params.get("addParents")).toBe(PASTA_RNGB);
    expect(params.get("removeParents")).toBe(PASTA_NGB);
    expect(patch.corpo).toEqual({ name: "ad18170_RNGB_v01_c01_e03_ATMP.png" });
    expect(chamadas.some((c) => c.url.includes("/copy"))).toBe(false);
    expect(gravados[0].campos).toMatchObject({ drive_copia_pos: POS_RNGB, drive_copia_pasta: PASTA_RNGB });
  });

  it("a cópia foi apagada (lixeira) ou o id gravado é de um arquivo sem a marca: faz uma cópia nova e não toca no outro", async () => {
    const { f, chamadas } = driveFalso({
      [`GET /files/${COPIA}?`]: () => resposta({ id: COPIA, name: "outro arquivo.png", parents: ["1QualquerPastaXXXXXXXXXX"], appProperties: {} }),
      "GET appProperties": semMarca,
      [`GET /files/${PASTA_NGB}?`]: pastaOk,
      [`GET /files/${ORIGINAL}?`]: () => resposta({ id: ORIGINAL, name: "ARTE.png", mimeType: "image/png", fileExtension: "png" }),
      [`POST /files/${ORIGINAL}/copy`]: () => resposta({ id: "1CopiaNovaXXXXXXXXXXXXXX" }),
    });
    const { deps, gravados } = montar(f, [[peca({ drive_copia_id: COPIA, drive_copia_nome: "x", drive_copia_pos: POS_NGB })]]);
    const r = await rodar(deps, { pedidoId: null });
    expect(r.copiadas).toBe(1);
    expect(chamadas.some((c) => c.metodo === "PATCH")).toBe(false);
    expect(gravados[0].campos.drive_copia_id).toBe("1CopiaNovaXXXXXXXXXXXXXX");
  });

  it("o original sumiu do Drive: guarda o motivo, conta a tentativa e segue para a próxima peça", async () => {
    const outra = peca({ criativo_id: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb", url: "https://drive.google.com/file/d/1OutroOriginalXXXXXXXXXX/view", tentativas: 2 });
    const { f } = driveFalso({
      [`GET /files/${PASTA_NGB}?`]: pastaOk,
      "GET appProperties": semMarca,
      [`GET /files/${ORIGINAL}?`]: () => resposta({ error: { message: "File not found", errors: [{ reason: "notFound" }] } }, 404),
      "GET /files/1OutroOriginalXXXXXXXXXX?": () => resposta({ id: "1OutroOriginalXXXXXXXXXX", name: "b.jpg", mimeType: "image/jpeg" }),
      "POST /files/1OutroOriginalXXXXXXXXXX/copy": () => resposta({ id: "1CopiaBXXXXXXXXXXXXXXXXX" }),
    });
    const { deps, gravados } = montar(f, [[peca({ tentativas: 2 }), outra]]);
    const r = await rodar(deps, { pedidoId: null });
    expect(r.copiadas).toBe(1);
    expect(r.erros).toEqual([{ criativo_id: PECA, erro: expect.stringContaining("arquivo original não está mais no Drive") }]);
    expect(gravados.find((g) => g.id === PECA)!.campos).toEqual({ drive_copia_erro: expect.any(String), drive_copia_tentativas: 3 });
  });

  it("a pasta da pós não é pasta: nenhuma peça daquela pós é copiada, e o Drive é consultado uma vez só", async () => {
    const { f, chamadas } = driveFalso({
      [`GET /files/${PASTA_NGB}?`]: () => resposta({ id: PASTA_NGB, mimeType: "image/png" }),
      "GET appProperties": semMarca,
    });
    const segunda = peca({ criativo_id: "cccccccc-cccc-cccc-cccc-cccccccccccc" });
    const { deps } = montar(f, [[peca(), segunda]]);
    const r = await rodar(deps, { pedidoId: null });
    expect(r.erros).toHaveLength(2);
    expect(r.erros[0].erro).toContain("Nomenclatura");
    expect(chamadas.filter((c) => c.url.includes(`/files/${PASTA_NGB}?`))).toHaveLength(1);
    expect(chamadas.some((c) => c.url.includes("/copy"))).toBe(false);
  });
});

describe("rodar: conexão e prazo", () => {
  it("sem conexão com o Drive: não pega a fila (as peças não ficam travadas)", async () => {
    const { f } = driveFalso({});
    const { deps } = montar(f, [[peca()]], {});
    deps.drive.lerConexao = async () => null;
    const r = await rodar(deps, { pedidoId: null });
    expect(r.semConexao).toContain("não está conectado");
    expect(deps.pegarFila).not.toHaveBeenCalled();
  });

  it("o prazo venceu no meio do lote: a peça que sobrou volta para a fila na hora", async () => {
    let t = 0;
    const { f } = driveFalso({
      [`GET /files/${PASTA_NGB}?`]: pastaOk,
      "GET appProperties": semMarca,
      [`GET /files/${ORIGINAL}?`]: () => { t += 50_000; return resposta({ id: ORIGINAL, name: "a.png", mimeType: "image/png" }); },
      [`POST /files/${ORIGINAL}/copy`]: () => resposta({ id: COPIA }),
    });
    const sobra = peca({ criativo_id: "dddddddd-dddd-dddd-dddd-dddddddddddd" });
    const { deps, gravados } = montar(f, [[peca(), sobra]], { agora: () => t });
    const r = await rodar(deps, { pedidoId: null, prazoMs: 40_000 });
    expect(r.copiadas).toBe(1);
    expect(gravados.find((g) => g.id === sobra.criativo_id)!.campos).toEqual({ drive_copia_lock_em: null });
    expect(deps.pegarFila).toHaveBeenCalledTimes(1);
  });
});

describe("rodar: peça enviada pelo sistema", () => {
  it("sobe em pedaços pelo upload retomável, com nome, pasta e marca", async () => {
    const tamanho = PEDACO + 10;
    const bytes = new Uint8Array(tamanho).fill(7);
    const sessao = "https://www.googleapis.com/upload/drive/v3/files?upload_id=xyz";
    const { f, chamadas } = driveFalso({
      [`GET /files/${PASTA_NGB}?`]: pastaOk,
      "GET appProperties": semMarca,
      "POST uploadType=resumable": () => resposta(null, 200, { location: sessao }),
      "PUT upload_id=xyz": (c) => (c.cabecalhos["Content-Range"].endsWith(`/${tamanho}`) && c.cabecalhos["Content-Range"].startsWith(`bytes ${PEDACO}-`)
        ? resposta({ id: "1EnviadoXXXXXXXXXXXXXXXX" })
        : resposta(null, 308)),
    });
    const fluxo = new ReadableStream<Uint8Array>({
      start(ctl) { ctl.enqueue(bytes.subarray(0, 3_000_000)); ctl.enqueue(bytes.subarray(3_000_000)); ctl.close(); },
    });
    const { deps, gravados } = montar(f, [[peca({ origem: "upload", storage_path: "pedido/abc.mp4", nome_original: "VIDEO 04.mp4", tipo: "video", url: "" })]], {
      abrirArquivo: vi.fn(async () => ({ corpo: fluxo, tamanho, mime: "video/mp4" })),
    });
    const r = await rodar(deps, { pedidoId: null });
    expect(r.copiadas).toBe(1);
    const inicio = chamadas.find((c) => c.url.includes("uploadType=resumable"))!;
    expect(inicio.corpo).toEqual({ name: "ad05090_NGB_AV_v01_c01_e03_12-01-27.mp4", parents: [PASTA_NGB], appProperties: { [MARCA]: PECA }, mimeType: "video/mp4" });
    expect(inicio.cabecalhos["X-Upload-Content-Length"]).toBe(String(tamanho));
    const puts = chamadas.filter((c) => c.metodo === "PUT").map((c) => c.cabecalhos["Content-Range"]);
    expect(puts).toEqual([`bytes 0-${PEDACO - 1}/${tamanho}`, `bytes ${PEDACO}-${tamanho - 1}/${tamanho}`]);
    expect(gravados[0].campos.drive_copia_id).toBe("1EnviadoXXXXXXXXXXXXXXXX");
  });
});

describe("emPedacos", () => {
  it("junta e corta o fluxo em blocos do tamanho pedido, sem perder byte", async () => {
    const dados = Uint8Array.from({ length: 25 }, (_, i) => i);
    const fluxo = new ReadableStream<Uint8Array>({
      start(ctl) { ctl.enqueue(dados.subarray(0, 7)); ctl.enqueue(dados.subarray(7, 8)); ctl.enqueue(dados.subarray(8)); ctl.close(); },
    });
    const blocos: number[][] = [];
    for await (const b of emPedacos(fluxo, 10)) blocos.push([...b]);
    expect(blocos.map((b) => b.length)).toEqual([10, 10, 5]);
    expect(blocos.flat()).toEqual([...dados]);
  });
});
