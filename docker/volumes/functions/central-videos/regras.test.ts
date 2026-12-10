import { describe, expect, it } from "vitest";
import { caminhoDoVideo, descricaoDaTarefa, jaFeitos, validarPedido } from "./regras";

const CLIPE = "1AbCdEfGhIjKlMnOp-_1";
const pedido = {
  chave: "2026-12-14-maisrumen", clipes: [CLIPE], perfil: "maisrumen", dia: "2026-12-15",
  titulo: "Vaca no carrossel", legenda: "Legenda", collabs: ["ppgvet_oficial"],
};

describe("central-videos: regras", () => {
  it("o nome do arquivo guarda a semana e os clipes, e dá para ler de volta", () => {
    const caminho = caminhoDoVideo("2026-12-14-sexta", [CLIPE, `${CLIPE}x`])!;
    expect(jaFeitos([`https://x/storage/v1/object/public/ig-media/${caminho}`, "https://x/outro.mp4"]))
      .toEqual({ chaves: ["2026-12-14-sexta"], clipes: [CLIPE, `${CLIPE}x`] });
  });

  it("não deixa sair da pasta nem inventar chave", () => {
    for (const [chave, clipes] of [["../x", [CLIPE]], ["2026-12-14-maisrumen", ["../../x"]], ["2026-12-14-maisrumen", []], ["2026-12-14-maisrumen", ["a/b/c/d/e/f/g"]]] as const) {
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

  it("a descrição da tarefa não deixa passar HTML da legenda", () => {
    const html = descricaoDaTarefa({ legenda: "<img src=x>\nDois", aviso: "Confira" }, "https://x/v.mp4");
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toContain("<img");
    expect(html).toContain('href="https://x/v.mp4"');
  });
});
