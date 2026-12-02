import { describe, expect, it } from "vitest";
import {
  arquivos, completarMeta, jsonDaResposta, lerArquivo, mensagemDaVersao, mesclar, posDoRegistro, problemas, valoresDoTipo,
  versaoDoCommit, semCrase, imagensDa,
  type Formato, type Trilha,
} from "./trilha";

const FORMATO: Formato = {
  areas: ["avicultura", "lideranca"],
  pos: [{ sigla: "sa", nome: "Sanidade Avícola", marca: "ppgvet" }],
  slugs: ["salmonella"],
};

const boa = (): Trilha => ({
  meta: completarMeta({
    slug: "doenca-x", tipo: "Trilha", titulo: "Doença X", subtitulo: "Do campo ao laboratório",
    descricao: "Trilha gratuita da PPGVET sobre a doença X: transmissão, diagnóstico e controle, em camadas técnicas, do campo à indústria.",
    area: "avicultura", pos: "sa", capa: { alt: "Galinhas num galpão" },
  }, null),
  conteudo: {
    partes: [{ id: "camada-1", rotulo: "Camada 1", titulo: "Início", blocos: [{ tipo: "texto", paragrafos: ["Um <b>texto</b>."] }] }],
  },
});

describe("formato lido do repo", () => {
  it("valores de uma união de strings", () => {
    expect(valoresDoTipo('export type AreaId =\n  | "avicultura"\n  | "pet-food";', "AreaId")).toEqual(["avicultura", "pet-food"]);
  });
  it("nome e marca das pós do registro", () => {
    const reg = 'const CADASTRO = {\n  sa: {\n    nome: "Sanidade Avícola",\n    site: "ppgvet",\n  },\n  gcc: {\n    nome: "Gestão de Cooperativas",\n    site: "ppg",\n  },\n};';
    expect(posDoRegistro(reg, ["sa", "gcc"])).toEqual([
      { sigla: "sa", nome: "Sanidade Avícola", marca: "ppgvet" },
      { sigla: "gcc", nome: "Gestão de Cooperativas", marca: "ppg" },
    ]);
  });
});

describe("conferência (as regras do conteudo.test.ts do site)", () => {
  it("trilha certa passa", () => expect(problemas(boa(), FORMATO, true)).toEqual([]));

  it("barra endereço repetido, área e pós inexistentes e descrição curta", () => {
    const t = boa();
    Object.assign(t.meta, { slug: "salmonella", area: "peixes", pos: "xx", descricao: "curta" });
    const e = problemas(t, FORMATO, true).join(" | ");
    expect(e).toContain("já existe");
    expect(e).toContain('área "peixes"');
    expect(e).toContain('pós "xx"');
    expect(e).toContain("110 a 160");
  });

  it("barra tag fora da lista, bloco desconhecido e id reservado", () => {
    const t = boa();
    t.conteudo.partes = [
      { id: "glossario", rotulo: "C", titulo: "T", blocos: [{ tipo: "texto", paragrafos: ['<script>x</script>'] }, { tipo: "figura", src: "a" }] },
    ];
    const e = problemas(t, FORMATO, true).join(" | ");
    expect(e).toContain("reservado");
    expect(e).toContain("imagem nova");
    expect(e).toContain("<script>");
  });

  it("editar a trilha já criada não reclama do próprio endereço", () => {
    const t = boa();
    expect(problemas(t, { ...FORMATO, slugs: ["doenca-x"] }, false)).toEqual([]);
  });
});

describe("mesclar uma edição", () => {
  it("troca a meta campo a campo e a parte pelo id, e põe parte nova depois da indicada", () => {
    const t = boa();
    (t.conteudo.partes as unknown[]).push({ id: "camada-2", rotulo: "Camada 2", titulo: "Fim", blocos: [] });
    const r = mesclar(t, {
      meta: { subtitulo: "Novo" },
      partes: [
        { id: "camada-1", rotulo: "Camada 1", titulo: "Início revisto", blocos: [] },
        { id: "extra", depoisDe: "camada-1", rotulo: "Extra", titulo: "Meio", blocos: [] },
      ],
    });
    expect(r.meta.subtitulo).toBe("Novo");
    expect(r.meta.titulo).toBe("Doença X");
    expect((r.conteudo.partes as { id: string; titulo: string }[]).map((p) => p.id)).toEqual(["camada-1", "extra", "camada-2"]);
    expect((r.conteudo.partes as { titulo: string }[])[0].titulo).toBe("Início revisto");
  });

  it("remove parte e mantém a capa quando muda só o alt", () => {
    const r = mesclar(boa(), { remover: ["camada-1"], meta: { capa: { alt: "Outro" } } });
    expect(r.conteudo.partes).toEqual([]);
    expect((r.meta.capa as { src: string; alt: string }).src).toBe("/capas/doenca-x");
    expect((r.meta.capa as { alt: string }).alt).toBe("Outro");
  });
});

describe("arquivos", () => {
  it("escreve index.ts e conteudo.ts que voltam iguais", () => {
    const t = boa();
    const a = arquivos(t, "doenca-x.pdf");
    expect(Object.keys(a)).toEqual(["src/trilhas/doenca-x/index.ts", "src/trilhas/doenca-x/conteudo.ts"]);
    expect(a["src/trilhas/doenca-x/index.ts"]).toMatch(/^import type \{ TrilhaMeta \} from "\.\.\/tipos";/);
    expect(lerArquivo(a["src/trilhas/doenca-x/index.ts"])).toEqual(t.meta);
    expect(lerArquivo(a["src/trilhas/doenca-x/conteudo.ts"])).toEqual(t.conteudo);
  });

  it("capa com foto aponta o arquivo na pasta", () => {
    const m = completarMeta({ slug: "a", capa: { alt: "x" } }, "capa-foto.jpg");
    expect((m.capa as { gerada: unknown }).gerada).toEqual({ foto: { arquivo: "capa-foto.jpg", recorte: [0, 0, 1, 1] } });
  });

  it("JSON da resposta mesmo cercado de texto", () => {
    expect(jsonDaResposta('Claro:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });
});

describe("versões", () => {
  it("mensagem do commit volta como rótulo e quem pediu", () => {
    const m = mensagemDaVersao(false, "Troquei o subtítulo\n pela frase do PDF", "Doença X", "Ana Souza");
    expect(m.split("\n")[0]).toBe("fix(trilhas): Troquei o subtítulo pela frase do PDF");
    expect(versaoDoCommit(m)).toEqual({ rotulo: "Troquei o subtítulo pela frase do PDF", quem: "Ana Souza" });
  });
  it("sem resumo usa o título; commit de fora do Construtor mostra só a 1ª linha", () => {
    expect(mensagemDaVersao(true, "", "Doença X", "a@b.c")).toMatch(/^feat\(trilhas\): Doença X\n/);
    expect(versaoDoCommit("chore: outra coisa")).toEqual({ rotulo: "chore: outra coisa", quem: null });
  });
});

describe("trilhas escritas à mão", () => {
  it("troca a constante do caminho e a crase por aspas", () => {
    const f = 'import type { Conteudo } from "../tipos";\nconst F = "/trilhas/x";\nexport const conteudo: Conteudo = { src: `${F}/a.webp`, b: `só texto` };\n';
    expect(lerArquivo(f, (s) => JSON.parse(s.replace(/(\w+):/g, '"$1":')))).toEqual({ src: "/trilhas/x/a.webp", b: "só texto" });
  });
  it("conta calculada não passa", () => {
    expect(() => semCrase("x = `${a + b}`")).toThrow("edite pelo código");
  });
  it("mantém figura e retrato que a trilha já tem e barra imagem nova", () => {
    const t = boa();
    const parte = (t.conteudo.partes as { blocos: unknown[] }[])[0];
    parte.blocos.push({ tipo: "figura", src: "/trilhas/doenca-x/f1.webp", alt: "Figura 1", largura: 800, altura: 600 });
    const imagens = imagensDa(t);
    expect(problemas(t, FORMATO, false, imagens)).toEqual([]);
    parte.blocos.push({ tipo: "pessoas", itens: [{ nome: "Dra. A", texto: "x", foto: "/trilhas/doenca-x/nova.webp" }] });
    expect(problemas(t, FORMATO, false, imagens).join()).toContain("imagem nova");
  });
});
