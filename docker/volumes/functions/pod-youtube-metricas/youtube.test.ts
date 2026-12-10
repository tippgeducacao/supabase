import { describe, expect, it } from "vitest";
import { type RespostaYt, diaEmSaoPaulo, idsDosVideos, lerCanais, lerVideos, linhasDeCurtidasDoDia, linhasDoDia, patrocinadoresDaDescricao, unificarPatrocinadores } from "./youtube";

describe("pod-youtube-metricas", () => {
  it("lê o canal e o playlist de envios", async () => {
    const urls: string[] = [];
    const canais = await lerCanais(async (u) => {
      urls.push(u);
      return { items: [{ id: "UC1", statistics: { subscriberCount: "1500", viewCount: "99", videoCount: "3" }, contentDetails: { relatedPlaylists: { uploads: "UU1" } } }] };
    }, ["UC1"]);
    expect(canais).toEqual([{ canal_id: "UC1", inscritos: 1500, visualizacoes: 99, videos: 3, uploads: "UU1" }]);
    expect(urls[0]).toContain("id=UC1");
  });

  it("segue as páginas do playlist até acabar", async () => {
    const paginas: Record<string, RespostaYt> = {
      "": { items: [{ contentDetails: { videoId: "a" } }], nextPageToken: "p2" },
      p2: { items: [{ contentDetails: { videoId: "b" } }, { contentDetails: {} }] },
    };
    const ids = await idsDosVideos(async (u) => paginas[new URL(u).searchParams.get("pageToken") ?? ""], "UU1");
    expect(ids).toEqual(["a", "b"]);
  });

  it("pede vídeos em lotes de 50 e curtida escondida vira 0", async () => {
    const lotes: number[] = [];
    const ids = Array.from({ length: 51 }, (_, i) => `v${i}`);
    const videos = await lerVideos(async (u) => {
      const pedidos = new URL(u).searchParams.get("id")!.split(",");
      lotes.push(pedidos.length);
      return { items: pedidos.map((id) => ({ id, snippet: { channelId: "UC1", title: id, publishedAt: "2026-12-01T10:00:00Z" }, statistics: { viewCount: "10" } })) };
    }, ids);
    expect(lotes).toEqual([50, 1]);
    expect(videos[0]).toMatchObject({ video_id: "v0", visualizacoes: 10, curtidas: 0, comentarios: 0 });
  });

  it("o dia é o de São Paulo, não o UTC", () => {
    expect(diaEmSaoPaulo(new Date("2026-12-10T01:30:00Z"))).toBe("2026-12-09");
  });

  it("gera uma linha por métrica do canal", () => {
    const linhas = linhasDoDia({ canal_id: "UC1", inscritos: 1, visualizacoes: 2, videos: 3, uploads: null }, "2026-12-09", "t");
    expect(linhas.map((l) => [l.metrica, l.valor])).toEqual([["inscritos", 1], ["visualizacoes", 2], ["videos", 3]]);
  });

  it("soma curtidas e comentários dos vídeos por canal", () => {
    const v = (canal_id: string, curtidas: number, comentarios: number) =>
      ({ video_id: "x", canal_id, titulo: "", publicado_em: "", visualizacoes: 0, curtidas, comentarios, patrocinadores: [] });
    const linhas = linhasDeCurtidasDoDia([v("A", 2, 1), v("A", 3, 0), v("B", 1, 4)], "2026-12-09", "t");
    expect(linhas.map((l) => [l.conta_id, l.metrica, l.valor])).toEqual([
      ["A", "curtidas", 5], ["A", "comentarios", 1], ["B", "curtidas", 1], ["B", "comentarios", 4],
    ]);
  });

  it("lê os patrocinadores do bloco de apoio, sem a PPGVET e sem caractere invisível", () => {
    const descricao = [
      "Episódio com a Dra. X", "",
      "*O SuinoCast só é possível com o apoio de empresas inovadoras como:", "",
      "- Porcin.ia (https://porcin.ia.br/)",
      "- Elanco\u2060 (https://elanco.com/)",
      "- elanco (https://outro.com/)",
      "- Nds Professional",
      "- PPGVET (https://ppgvet.com.br/)", "",
      "Siga o SuinoCast nas redes sociais: https://linktr.ee/suinocast_",
      "- Não é patrocinador",
    ].join("\n");
    expect(patrocinadoresDaDescricao(descricao)).toEqual(["Porcin.ia", "Elanco", "Nds Professional"]);
  });

  it("vídeo sem o bloco (corte, short) não tem patrocinador", () => {
    expect(patrocinadoresDaDescricao("Episódio “X”, patrocinado por PORCIN.IA.")).toEqual([]);
    expect(patrocinadoresDaDescricao(undefined)).toEqual([]);
  });

  it("junta as grafias do mesmo patrocinador na mais comum", () => {
    const v = (patrocinadores: string[]) =>
      ({ video_id: "x", canal_id: "A", titulo: "", publicado_em: "", visualizacoes: 0, curtidas: 0, comentarios: 0, patrocinadores });
    const saida = unificarPatrocinadores([v(["Akso", "MSD"]), v(["AKSO", "Msd"]), v(["Akso"]), v(["Elanco"])]);
    expect(saida.map((x) => x.patrocinadores)).toEqual([["Akso", "MSD"], ["Akso", "MSD"], ["Akso"], ["Elanco"]]);
  });

  it("lê também o bloco antigo, na ordem da descrição e com marcador *", () => {
    const d = "Texto\n*Este episódio chega até você através do apoio das empresas:\n\n- Novonesis (https://novonesis.com/)\n* Zoetis (https://z.com)\n- PPGVET (https://ppgvet.com.br/)\n- Ceva\n\nSiga";
    expect(patrocinadoresDaDescricao(d)).toEqual(["Novonesis", "Zoetis", "Ceva"]);
  });

  it("tira o separador entre o nome e o link", () => {
    const d = "*Este episódio chega até você através do apoio das empresas:\n- Ceva - https://ceva.com\n- American Nutrients: https://an.com\n- MSD Saúde Animal - (https://msd.com)\n- Bio-Devas (https://b.com)";
    expect(patrocinadoresDaDescricao(d)).toEqual(["Ceva", "American Nutrients", "MSD Saúde Animal", "Bio-Devas"]);
  });
});
