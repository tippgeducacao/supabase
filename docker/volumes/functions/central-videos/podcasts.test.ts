import { describe, expect, it } from "vitest";
import { caminhoDaArte, caminhoDaCapa, episodiosFeitos, episodiosNovos, validarStories } from "./podcasts";

const ID = "dQw4w9WgXcQ";
const video = (o: Record<string, unknown>) => ({
  video_id: ID, titulo: "COCCIDIOSE EM BEZERRAS - Dr. Matheus", publicado_em: "2026-12-07T10:00:00Z", resultado: "sem_episodio", podcast: "Mais Rúmen", ...o,
});

describe("episodiosNovos", () => {
  it("fica só com episódio completo, de canal conhecido, e com o envio mais novo do mesmo título", () => {
    const r = episodiosNovos([
      video({ video_id: "bbbbbbbbbbb", publicado_em: "2026-12-08T10:00:00Z", titulo: "Coccidiose em bezerras - Dr. Matheus" }),
      video({}),
      video({ video_id: "ccccccccccc", resultado: "sem_nome", titulo: "95% DOS CASOS" }),
      video({ video_id: "ddddddddddd", podcast: "Outro canal" }),
      video({ video_id: "eeeeeeeeeee", podcast: "Mundo Pet", titulo: "OBESIDADE PET - Dra. Ana" }),
    ]);
    expect(r.map((v) => [v.video_id, v.perfil])).toEqual([["eeeeeeeeeee", "petfood"], ["bbbbbbbbbbb", "maisrumen"]]);
  });
});

describe("caminhoDaArte e episodiosFeitos", () => {
  it("monta e lê de volta o caminho", () => {
    const c = caminhoDaArte(ID, 3);
    expect(c).toBe(`robo-podcasts/${ID}/03.png`);
    expect(episodiosFeitos([`https://x/storage/v1/object/public/ig-media/${c}`, "https://x/robo-videos/a/b.mp4"])).toEqual([ID]);
  });
  it("recusa id ou número fora do padrão", () => {
    expect(caminhoDaArte("../../etc", 1)).toBeNull();
    expect(caminhoDaArte(ID, 0)).toBeNull();
    expect(caminhoDaArte(ID, 11)).toBeNull();
    expect(caminhoDaArte(ID, 1.5)).toBeNull();
  });
});

describe("validarStories", () => {
  const ok = {
    video_id: ID, perfil: "maisrumen", dia: "2026-12-14", titulo: "Stories: coccidiose", resumo: "Episódio sobre coccidiose.",
    plano: [
      { arte: 2, dia: "2026-12-15", tipo: "Quiz", figurinha: "Quiz: A ou B", instrucao: "Cole o quiz.", estilo: "claro", titulo: "Quanto?" },
      { arte: 1, dia: "2026-12-14", tipo: "Lançamento", figurinha: "", instrucao: "Cole o link.", estilo: "foto", titulo: "Episódio novo" },
    ],
  };
  it("aceita o pedido e ordena o plano por dia", () => {
    const p = validarStories(ok);
    if (typeof p === "string") throw new Error(p);
    expect(p.plano.map((l) => l.arte)).toEqual([1, 2]);
    expect(p.caminhos).toEqual([`robo-podcasts/${ID}/01.png`, `robo-podcasts/${ID}/02.png`]);
  });
  it("recusa perfil, dia, arte repetida e linha sem instrução", () => {
    expect(validarStories({ ...ok, perfil: "ppg" })).toBe("perfil fora da lista");
    expect(validarStories({ ...ok, dia: "amanhã" })).toBe("dia inválido");
    expect(validarStories({ ...ok, plano: [ok.plano[0], ok.plano[0]] })).toBe("arte repetida no plano");
    expect(validarStories({ ...ok, plano: [{ ...ok.plano[0], instrucao: "" }] })).toBe("linha do plano inválida");
  });
  it("guarda o texto de cada arte e recusa arte sem título ou de estilo inventado", () => {
    const p = validarStories(ok);
    if (typeof p === "string") throw new Error(p);
    expect(p.plano[0]).toMatchObject({ estilo: "foto", titulo: "Episódio novo", kicker: "", sub: "", palavra: "" });
    expect(validarStories({ ...ok, plano: [{ ...ok.plano[0], titulo: " " }] })).toBe("texto da arte inválido");
    expect(validarStories({ ...ok, plano: [{ ...ok.plano[0], estilo: "neon" }] })).toBe("texto da arte inválido");
    expect(caminhoDaCapa(ID)).toBe(`robo-podcasts/${ID}/capa.jpg`);
    expect(caminhoDaCapa("../x")).toBeNull();
  });
});
