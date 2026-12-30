import { describe, expect, it } from "vitest";
import {
  arrobaDoInstagram,
  caminhoDoVideo,
  descricaoDaTarefa,
  lerInscricao,
  recusaDoVideo,
} from "./inscricaoEmbaixador";

const base = {
  nome: "Ana Clara",
  email: "Ana@Exemplo.com",
  telefone: "+55 (41) 99999-0000",
  instagram: "https://instagram.com/Ana_Clara.vet/",
  video_link: "https://youtu.be/abc",
};

describe("inscrição de embaixador", () => {
  it("limpa @ do Instagram", () => {
    expect(arrobaDoInstagram("@@Fulano")).toBe("fulano");
    expect(arrobaDoInstagram("instagram.com/fulano?x=1")).toBe("fulano");
  });

  it("aceita vídeo e recusa outro arquivo ou grande demais", () => {
    expect(recusaDoVideo("eu.MOV", "", 10)).toBeNull();
    expect(recusaDoVideo("eu.pdf", "application/pdf", 10)).not.toBeNull();
    expect(recusaDoVideo("eu.mp4", "video/mp4", 600 * 1024 * 1024)).toMatch(/500 MB/);
  });

  it("caminho do vídeo fica na pasta, sem subir de pasta", () => {
    const c = caminhoDoVideo("../Vídeo da Ána!.mov", "0123456789abcdef");
    expect(c).toBe("gt-task-attachments/embaixadores/0123456789abcdef-Video-da-Ana.mov");
    expect(lerInscricao({ ...base, video_link: "", video_caminho: c })).not.toHaveProperty("erro");
    expect(lerInscricao({ ...base, video_link: "", video_caminho: "gt-task-attachments/apoio/x.pdf" })).toHaveProperty("erro");
  });

  it("limpa os campos, aceita sem vídeo e recusa link que não é https", () => {
    const i = lerInscricao(base);
    expect(i).toMatchObject({ email: "ana@exemplo.com", telefone: "5541999990000", instagram: "ana_clara.vet" });
    const semVideo = lerInscricao({ ...base, video_link: "" });
    if ("erro" in semVideo) throw new Error(semVideo.erro);
    expect(semVideo).toMatchObject({ videoCaminho: null, videoLink: null });
    const html = descricaoDaTarefa(semVideo, { videoUrl: null, videoNome: "", protocolo: "EMB-1", recebidoEm: "agora" });
    expect(html).toContain("pedir depois");
    expect(html).not.toContain('href=""');
    expect(lerInscricao({ ...base, video_link: "javascript:alert(1)" })).toHaveProperty("erro");
    expect(lerInscricao({ ...base, pagina: "javascript:alert(1)" })).toMatchObject({ pagina: "" });
  });

  it("descrição escapa o que veio do formulário", () => {
    const i = lerInscricao({ ...base, nome: "<b>Ana</b>" });
    if ("erro" in i) throw new Error(i.erro);
    const html = descricaoDaTarefa(i, { videoUrl: null, videoNome: "", protocolo: "EMB-1", recebidoEm: "agora" });
    expect(html).not.toContain("<b>Ana");
    expect(html).toContain("https://wa.me/5541999990000");
    expect(html).toContain("@ana_clara.vet");
  });
});
