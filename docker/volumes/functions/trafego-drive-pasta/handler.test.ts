import { describe, expect, it, vi } from "vitest";
import { ErroDrive, LIMITE_MINIATURAS_POR_CHAMADA, lerLinkDoDrive, listarDoDrive, miniaturasDoDrive, PARTE_DO_VIDEO, parteDoVideo, tamanhoDaMiniatura, type Dependencias } from "./handler";

const PASTA = "application/vnd.google-apps.folder";
const RAIZ = "1AbCdEfGhIjKlMnOpQrStUv";
const STORIES = "1StoriesPastaIdXXXXXXXX";

function resposta(corpo: unknown, status = 200, tipo = "application/json") {
  return new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo), { status, headers: { "content-type": tipo } });
}

/** Drive de mentira: token, metadado da pasta, filhos da pasta e da subpasta, miniaturas. */
function driveFalso(rotas: Record<string, () => Response>) {
  return vi.fn(async (entrada: RequestInfo | URL) => {
    const url = String(entrada);
    if (url.startsWith("https://oauth2.googleapis.com/token")) return rotas.token?.() ?? resposta({ access_token: "tok" });
    for (const [chave, fn] of Object.entries(rotas)) if (chave !== "token" && url.includes(chave)) return fn();
    return resposta({ error: { message: "nao mapeado " + url } }, 500);
  }) as unknown as typeof fetch;
}

function deps(f: typeof fetch, conexao: { conta_email: string; refresh_token: string } | null = { conta_email: "programappgvet@gmail.com", refresh_token: "rt" }) {
  const registrarUso = vi.fn(async () => {});
  const d: Dependencias = { fetch: f, clientId: "cid", clientSecret: "sec", lerConexao: async () => conexao, registrarUso };
  return { d, registrarUso };
}

describe("lerLinkDoDrive", () => {
  it("lê pasta, arquivo, open?id e a chave de recurso; recusa o que não é do Drive", () => {
    expect(lerLinkDoDrive(`https://drive.google.com/drive/folders/${RAIZ}?usp=sharing`)).toEqual({ id: RAIZ, chaveRecurso: null });
    expect(lerLinkDoDrive(`https://drive.google.com/drive/u/1/folders/${RAIZ}`)?.id).toBe(RAIZ);
    expect(lerLinkDoDrive(`https://drive.google.com/file/d/${RAIZ}/view?usp=drive_link`)?.id).toBe(RAIZ);
    expect(lerLinkDoDrive(`https://drive.google.com/open?id=${RAIZ}`)?.id).toBe(RAIZ);
    expect(lerLinkDoDrive(`https://drive.google.com/drive/folders/${RAIZ}?resourcekey=0-abc`)).toEqual({ id: RAIZ, chaveRecurso: "0-abc" });
    expect(lerLinkDoDrive("https://dropbox.com/s/abc")).toBeNull();
    expect(lerLinkDoDrive("não é link")).toBeNull();
  });
});

describe("listarDoDrive", () => {
  it("pasta com PSD e PDF: só imagem e vídeo viram criativo, o resto volta contado; desce um nível de subpasta", async () => {
    const f = driveFalso({
      [`/files/${RAIZ}?`]: () => resposta({ id: RAIZ, name: "Criativos QUALI dez", mimeType: PASTA }),
      [`'${RAIZ}'`]: () => resposta({ files: [
        { id: STORIES, name: "Stories", mimeType: PASTA },
        { id: "f1", name: "feed-01.png", mimeType: "image/png", size: "1000", thumbnailLink: "https://lh3.googleusercontent.com/t1=s220", imageMediaMetadata: { width: 1080, height: 1350 } },
        { id: "f2", name: "video-01.mp4", mimeType: "video/mp4", videoMediaMetadata: { width: 1080, height: 1920, durationMillis: "32500" } },
        { id: "f3", name: "arte-aberta.psd", mimeType: "image/vnd.adobe.photoshop" },
        { id: "f4", name: "briefing.pdf", mimeType: "application/pdf" },
      ] }),
      [`'${STORIES}'`]: () => resposta({ files: [
        { id: "s1", name: "story-01.jpg", mimeType: "image/jpeg", imageMediaMetadata: { width: 1080, height: 1920 } },
        { id: "s2", name: "Mais fundo", mimeType: PASTA },
      ] }),
      "lh3.googleusercontent.com/t1=s240": () => resposta("PNG", 200, "image/png"),
    });
    const { d, registrarUso } = deps(f);
    const r = await listarDoDrive(`https://drive.google.com/drive/folders/${RAIZ}`, d);
    expect(r.pasta).toBe("Criativos QUALI dez");
    expect(r.arquivos.map((a) => a.nome)).toEqual(["feed-01.png", "video-01.mp4", "story-01.jpg"]);
    expect(r.arquivos[1]).toMatchObject({ tipo: "video", largura: 1080, altura: 1920, duracao_s: 32.5 });
    expect(r.arquivos[2].subpasta).toBe("Stories");
    expect(r.arquivos[0].url).toBe("https://drive.google.com/file/d/f1/view");
    expect(r.arquivos[0].miniatura).toBe(`data:image/png;base64,${btoa("PNG")}`);
    expect(r.ignorados).toEqual([{ nome: "arte-aberta.psd", tipo: "PSD" }, { nome: "briefing.pdf", tipo: "PDF" }]);
    expect(registrarUso).toHaveBeenCalledWith(null);
  });

  it("link de um arquivo só devolve aquele arquivo", async () => {
    const f = driveFalso({
      [`/files/${RAIZ}?`]: () => resposta({ id: RAIZ, name: "peca.jpg", mimeType: "image/jpeg", imageMediaMetadata: { width: 1080, height: 1080 } }),
    });
    const r = await listarDoDrive(`https://drive.google.com/file/d/${RAIZ}/view`, deps(f).d);
    expect(r.pasta).toBeNull();
    expect(r.arquivos).toHaveLength(1);
    expect(r.arquivos[0]).toMatchObject({ nome: "peca.jpg", largura: 1080, altura: 1080, tipo: "imagem" });
  });

  it("sem conexão: avisa que a diretoria precisa conectar (412)", async () => {
    const f = driveFalso({});
    await expect(listarDoDrive(`https://drive.google.com/drive/folders/${RAIZ}`, deps(f, null).d))
      .rejects.toMatchObject({ status: 412, message: expect.stringContaining("ainda não está conectado") });
  });

  it("autorização revogada (invalid_grant): 412, pede para conectar de novo e marca o erro", async () => {
    const f = driveFalso({ token: () => resposta({ error: "invalid_grant" }, 400) });
    const { d, registrarUso } = deps(f);
    await expect(listarDoDrive(`https://drive.google.com/drive/folders/${RAIZ}`, d))
      .rejects.toMatchObject({ status: 412, message: expect.stringContaining("conecta de novo") });
    expect(registrarUso).toHaveBeenCalledWith("autorizacao_revogada");
  });

  it("pasta que a conta não enxerga (404) diz qual conta precisa do compartilhamento", async () => {
    const f = driveFalso({ [`/files/${RAIZ}?`]: () => resposta({ error: { message: "File not found" } }, 404) });
    await expect(listarDoDrive(`https://drive.google.com/drive/folders/${RAIZ}`, deps(f).d))
      .rejects.toMatchObject({ status: 404, message: expect.stringContaining("programappgvet@gmail.com") });
  });

  it("API do Drive desligada no Google Cloud vira instrução, não erro genérico", async () => {
    const f = driveFalso({
      [`/files/${RAIZ}?`]: () => resposta({ error: { message: "Google Drive API has not been used in project 948 before or it is disabled.", errors: [{ reason: "accessNotConfigured" }] } }, 403),
    });
    await expect(listarDoDrive(`https://drive.google.com/drive/folders/${RAIZ}`, deps(f).d))
      .rejects.toMatchObject({ status: 503, message: expect.stringContaining("Google Drive API") });
  });

  it("link que não é do Drive: 400 antes de qualquer chamada", async () => {
    const f = driveFalso({});
    await expect(listarDoDrive("https://exemplo.com/pasta", deps(f).d)).rejects.toBeInstanceOf(ErroDrive);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("miniaturasDoDrive", () => {
  it("devolve a miniatura de cada peça já no pedido; a que falha ou não tem miniatura volta null", async () => {
    const f = driveFalso({
      "/files/1PecaComMiniatura01?": () => resposta({ id: "1PecaComMiniatura01", mimeType: "image/png", thumbnailLink: "https://lh3.googleusercontent.com/m1=s220" }),
      "/files/1PecaSemMiniatura02?": () => resposta({ id: "1PecaSemMiniatura02", mimeType: "video/mp4" }),
      "/files/1PecaQueSumiu00003?": () => resposta({ error: { message: "File not found" } }, 404),
      "lh3.googleusercontent.com/m1=s240": () => resposta("IMG", 200, "image/png"),
    });
    const motivos: Record<string, number> = {};
    const r = await miniaturasDoDrive(["1PecaComMiniatura01", "1PecaSemMiniatura02", "1PecaQueSumiu00003", "1PecaComMiniatura01", "x"], deps(f).d, motivos);
    expect(r).toEqual({
      "1PecaComMiniatura01": `data:image/png;base64,${btoa("IMG")}`,
      "1PecaSemMiniatura02": null,
      "1PecaQueSumiu00003": null,
    });
    // o motivo de cada uma que voltou sem (vai para o log da edge)
    expect(motivos).toEqual({ drive_sem_miniatura: 1, arquivo_404_sem_motivo: 1 });
  });

  it("lista vazia ou só id inválido: nem fala com o Google", async () => {
    const f = driveFalso({});
    expect(await miniaturasDoDrive(["x", ""], deps(f).d)).toEqual({});
    expect(f).not.toHaveBeenCalled();
  });

  it("sem conexão: 412 (a tela fica no ícone)", async () => {
    const f = driveFalso({});
    await expect(miniaturasDoDrive(["1PecaComMiniatura01"], deps(f, null).d)).rejects.toMatchObject({ status: 412 });
  });

  it("tamanho pedido (pasta da Esteira, peça aberta): busca a miniatura maior, dentro de 240 a 1600", async () => {
    const f = driveFalso({
      "/files/1PecaComMiniatura01?": () => resposta({ id: "1PecaComMiniatura01", mimeType: "image/png", thumbnailLink: "https://lh3.googleusercontent.com/m1=s220" }),
      "lh3.googleusercontent.com/m1=s1600": () => resposta("GRANDE", 200, "image/png"),
    });
    const r = await miniaturasDoDrive(["1PecaComMiniatura01"], deps(f).d, {}, 1600);
    expect(r["1PecaComMiniatura01"]).toBe(`data:image/png;base64,${btoa("GRANDE")}`);
    expect([tamanhoDaMiniatura(undefined), tamanhoDaMiniatura("480"), tamanhoDaMiniatura(5000), tamanhoDaMiniatura(10)]).toEqual([240, 480, 1600, 240]);
  });

  it("passa do teto por chamada: corta em 40", async () => {
    const ids = Array.from({ length: 45 }, (_, i) => `1PecaNumero${String(i).padStart(4, "0")}`);
    const f = driveFalso({ "/files/1PecaNumero": () => resposta({ mimeType: "image/png" }) });
    const r = await miniaturasDoDrive(ids, deps(f).d);
    expect(Object.keys(r)).toHaveLength(LIMITE_MINIATURAS_POR_CHAMADA);
  });
});

describe("parteDoVideo (editor da Central de Ideias)", () => {
  const ID = "1VideoDoDriveXXXX01";
  const meta = (mimeType: string, size = "40000000") => () => resposta({ id: ID, name: "v.mp4", mimeType, size });

  it("pede só a faixa de bytes da parte", async () => {
    const f = driveFalso({ [`/files/${ID}?fields`]: meta("video/mp4"), "alt=media": () => new Response("bytes", { status: 206 }) });
    const r = await parteDoVideo(ID, PARTE_DO_VIDEO, deps(f).d);
    expect(await r.text()).toBe("bytes");
    const chamadas = vi.mocked(f).mock.calls;
    expect((chamadas[chamadas.length - 1][1]?.headers as Record<string, string>).Range).toBe(`bytes=${PARTE_DO_VIDEO}-${2 * PARTE_DO_VIDEO - 1}`);
  });

  it("recusa o que não é vídeo, sem baixar nada", async () => {
    const f = driveFalso({ [`/files/${ID}?fields`]: meta("application/pdf") });
    await expect(parteDoVideo(ID, 0, deps(f).d)).rejects.toMatchObject({ status: 400 });
    expect(vi.mocked(f).mock.calls.some(([u]) => String(u).includes("alt=media"))).toBe(false);
  });

  it("id ou início inválido: nem fala com o Google", async () => {
    const f = driveFalso({});
    await expect(parteDoVideo("../x", 0, deps(f).d)).rejects.toMatchObject({ status: 400 });
    await expect(parteDoVideo(ID, -1, deps(f).d)).rejects.toMatchObject({ status: 400 });
    expect(f).not.toHaveBeenCalled();
  });

  it("Google ignorou a faixa (200 no meio): erro, para não emendar o arquivo repetido", async () => {
    const f = driveFalso({ [`/files/${ID}?fields`]: meta("video/mp4"), "alt=media": () => new Response("tudo", { status: 200 }) });
    await expect(parteDoVideo(ID, PARTE_DO_VIDEO, deps(f).d)).rejects.toMatchObject({ status: 502 });
  });
});
