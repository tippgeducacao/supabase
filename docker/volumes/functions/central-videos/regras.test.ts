import { describe, expect, it } from "vitest";
import { caminhoDaParte, caminhoDoVideo, jaFeitos, validarPedido } from "./regras";

const CLIPE = "1AbCdEfGhIjKlMnOp-_1";
const pedido = {
  chave: "2026-12-14-maisrumen", clipes: [CLIPE], perfil: "maisrumen", dia: "2026-12-15",
  titulo: "Vaca no carrossel", legenda: "Legenda", collabs: ["ppgvet_oficial"],
  edicao: { modelo: "branco", estilo: "cheio", frases: ["Oi"], trechos: [0, 8], conta: { nome: "Mais Rúmen", arroba: "maisrumenpc", foto: "rumen" } },
};

describe("central-videos: regras", () => {
  it("o nome do arquivo guarda a semana e os clipes, e dá para ler de volta", () => {
    const caminho = caminhoDoVideo("2026-12-14-sexta", [CLIPE, `${CLIPE}x`])!;
    expect(jaFeitos([`https://x/storage/v1/object/public/ig-media/${caminho}`, "https://x/outro.mp4"]))
      .toEqual({ chaves: ["2026-12-14-sexta"], clipes: [CLIPE, `${CLIPE}x`] });
  });

  it("aceita o nº do vídeo na chave (2 por conta)", () => {
    expect(caminhoDoVideo("2026-12-14-maisrumen-2", [CLIPE])).toBe(`robo-videos/2026-12-14-maisrumen-2/${CLIPE}.mp4`);
  });

  it("não deixa sair da pasta nem inventar chave", () => {
    for (const [chave, clipes] of [["../x", [CLIPE]], ["2026-12-14-maisrumen-10", [CLIPE]], ["2026-12-14-maisrumen", ["../../x"]], ["2026-12-14-maisrumen", []], ["2026-12-14-maisrumen", ["a/b/c/d/e/f/g"]]] as const) {
      expect(caminhoDoVideo(chave, clipes)).toBeNull();
    }
  });

  it("aceita o pedido certo e recusa o errado dizendo o motivo", () => {
    expect(validarPedido(pedido)).toMatchObject({ perfil: "maisrumen", dia: "2026-12-15" });
    expect(validarPedido({ ...pedido, perfil: "rafael" })).toBe("perfil fora da lista");
    expect(validarPedido({ ...pedido, dia: "amanhã" })).toBe("dia inválido");
    expect(validarPedido({ ...pedido, legenda: " " })).toBe("legenda vazia ou longa demais");
    expect(validarPedido({ ...pedido, collabs: ["a", "b", "c", "d"] })).toBe("collabs inválidos");
  });

  it("recusa arquivo de edição que não dá para redesenhar", () => {
    for (const ruim of [undefined, { ...pedido.edicao, estilo: "neon" }, { ...pedido.edicao, trechos: [0] }, { ...pedido.edicao, frases: [] }]) {
      expect(validarPedido({ ...pedido, edicao: ruim })).toBe("arquivo de edição inválido");
    }
  });

  it("os vídeos sem texto ficam na pasta da peça, só com os nomes previstos", () => {
    expect(caminhoDaParte("2026-12-14-maisrumen", [CLIPE], "caixa")).toBe("robo-videos/2026-12-14-maisrumen/base-caixa.mp4");
    expect(caminhoDaParte("2026-12-14-maisrumen", [CLIPE], "../x")).toBeNull();
  });
});
