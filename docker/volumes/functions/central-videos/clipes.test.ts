import { describe, expect, it, vi } from "vitest";
import type { Dependencias } from "../trafego-drive-pasta/handler";
import { listarClipes } from "./clipes";

const PASTA = "application/vnd.google-apps.folder";

describe("listarClipes", () => {
  it("entra nas subpastas, junta as páginas e não fica em laço", async () => {
    const respostas = [
      { files: [{ id: "sub", name: "Vídeos", mimeType: PASTA }, { id: "v1", name: "a.mp4", mimeType: "video/mp4", size: "10", videoMediaMetadata: { durationMillis: "4500" } }], nextPageToken: "p2" },
      { files: [{ id: "v2", name: "b.mov", mimeType: "video/quicktime" }] },
      { files: [{ id: "raiz", name: "volta", mimeType: PASTA }, { id: "v1", name: "a.mp4", mimeType: "video/mp4", size: "10", videoMediaMetadata: { durationMillis: "4500" } }] },
    ];
    const f = vi.fn(async () => new Response(JSON.stringify(respostas.shift())));
    const r = await listarClipes(["raiz"], { fetch: f } as unknown as Dependencias, "t");
    expect(r).toEqual([
      { id: "v1", nome: "a.mp4", duracao_s: 4.5, tamanho: 10 },
      { id: "v2", nome: "b.mov", duracao_s: null, tamanho: null },
    ]);
    expect(f).toHaveBeenCalledTimes(3);
  });
});
