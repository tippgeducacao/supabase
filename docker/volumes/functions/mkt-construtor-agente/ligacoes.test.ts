import { expect, it } from "vitest";
import { erroDaLigacao, erroDoTesteAb, etiquetasDa, metaDaTrilha, modeloServe, montarFicha, paraSlug, pesosDoRegistro, regerarIds } from "./ligacoes";

const U1 = "11111111-1111-4111-8111-111111111111";
const U2 = "22222222-2222-4222-8222-222222222222";
const modelo = () => ({
  acoes: {
    itens: [
      { id: U1, tipo: "criar_oportunidade", params: { titulo: "PISCICULTURA", funilId: "f", etapaId: "e-pisc" } },
      { id: U2, tipo: "modificar_segmentos", params: { adicionar: ["seg-velho"], remover: [] } },
      { id: U2, tipo: "enviar_mensagem_whatsapp", params: { template_id: "aula_inscricao_confirmada_utility", variaveis: ["{webhook=Nome}", "de X", "01/12"] } },
    ],
  },
});
type Cfg = { acoes: { itens: { id?: string; params: Record<string, unknown> }[] } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- params soltos, como no banco
const params = (cfg: unknown) => (cfg as Cfg).acoes.itens.map((i) => i.params as Record<string, any>);

it("regerarIds troca todo id e mantém a mesma troca para o mesmo id", () => {
  let n = 0;
  const novo = regerarIds(modelo(), () => `novo-${++n}`) as unknown as Cfg;
  expect(novo.acoes.itens.map((i) => i.id)).toEqual(["novo-1", "novo-2", "novo-2"]);
  expect(novo.acoes.itens[0].params.titulo).toBe("PISCICULTURA");
});

it("aula: card, segmento, etapa comum, mensagem e nome no padrão", () => {
  const cfg = regerarIds(modelo());
  const l = { tipo: "aula" as const, chave: "08-02-27", nome: "Sanidade em Frangos de Corte", tema: "Sanidade Avícola", data: "08/02", pos: "sa" };
  expect(erroDaLigacao(l, "aulagratuitappgvet")).toBeNull();
  expect(etiquetasDa(l)).toEqual([{ site: "aula", formulario: "evento", pos: "", evento: "08-02-27" }]);
  expect(montarFicha(l, cfg, { aula: { segmento: "seg-sa", etapa: "e-novo" } }))
    .toEqual({ nome: "Aulas | Sanidade Avícola 08/02", base: "aulas-sanidade-avicola-08-02" });
  const [card, seg, zap] = params(cfg);
  expect([card.titulo, card.etapaId, seg.adicionar]).toEqual(["SANIDADE AVÍCOLA", "e-novo", ["seg-sa"]]);
  expect(zap.variaveis).toEqual(["{webhook=Nome}", "de Sanidade em Frangos de Corte", "08/02"]);
});

it("trilha: link, pergunta, PDF e nome", () => {
  const cfg = { acoes: { itens: [
    { id: U1, tipo: "criar_oportunidade", params: { titulo: "SANIDADE AVÍCOLA" } },
    { id: U2, tipo: "enviar_mensagem_whatsapp", params: { template_id: "prova_08_doc", variaveis: ["{webhook=Nome}", "velho"] } },
  ] } };
  const l = { tipo: "trilha" as const, chave: "coccidiose", pergunta: "Você já trabalha com frangos de corte?" };
  expect(erroDaLigacao(l, "trilhas-ppgvet")).toBeNull();
  expect(montarFicha(l, cfg, { trilha: { titulo: "Coccidiose", pdf: "/trilhas/coccidiose/coccidiose-ppgvet.pdf" } }))
    .toEqual({ nome: "Sites | Trilha | Coccidiose", base: "sites-trilha-coccidiose" });
  const zap = params(cfg)[1];
  expect(zap.variaveis[1]).toBe("Seu acesso à trilha está liberado: https://trilhas.ppgvet.com.br/trilha-coccidiose Você já trabalha com frangos de corte?");
  expect([zap.header_media_url, zap.header_media_format]).toEqual(["https://trilhas.ppgvet.com.br/trilhas/coccidiose/coccidiose-ppgvet.pdf", "DOCUMENT"]);
});

it("evento de pós: ficha da pós com [EVENTO] no card, a tag e uma rota por pós", () => {
  const cfg = { acoes: { itens: [
    { id: U1, tipo: "criar_oportunidade", params: { titulo: "SANIDADE AVÍCOLA" } },
    { id: U2, tipo: "modificar_tags", params: { adicionar: ["tag-semestre"] } },
  ] } };
  const l = { tipo: "evento" as const, chave: "feira-nordeste", nome: "Feira Nordeste", siglas: ["sa"] };
  expect(erroDaLigacao(l, "paginappgvet")).toBeNull();
  expect(etiquetasDa({ ...l, siglas: ["sa", "ps"] }).map((e) => e.pos)).toEqual(["sa", "ps"]);
  expect(montarFicha(l, cfg, { evento: { nomeDaPos: "Sanidade Avícola", tag: "tag-feira" } }))
    .toEqual({ nome: "Sites | Evento | Feira Nordeste | Sanidade Avícola", base: "sites-evento-feira-nordeste-sa" });
  const [card, tags] = params(cfg);
  expect([card.titulo, tags.adicionar]).toEqual(["[FEIRA NORDESTE] SANIDADE AVÍCOLA", ["tag-semestre", "tag-feira"]]);
});

it("ligação errada é recusada com o motivo", () => {
  expect(erroDaLigacao({ tipo: "trilha", chave: "x-y", pergunta: "Você já trabalha com isso?" }, "paginappgvet")).toContain("trilhas-ppgvet");
  expect(erroDaLigacao({ tipo: "aula", chave: "Aula Nova", nome: "N", tema: "T", data: "1/2", pos: "sa" }, "aulagratuitappgvet")).not.toBeNull();
  expect(erroDaLigacao({ tipo: "trilha", chave: "abc" }, "trilhas-ppgvet")).toContain("pergunta");
});

it("modelo sem o template da casa não serve (NR 01, Sem rota, guia B2B)", () => {
  expect(modeloServe("aula", modelo())).toBe(true);
  expect(modeloServe("aula", { acoes: { itens: [{ tipo: "criar_oportunidade", params: {} }] } })).toBe(false);
  expect(modeloServe("evento", { acoes: { itens: [{ tipo: "criar_oportunidade", params: {} }] } })).toBe(true);
});

it("metaDaTrilha lê título, pós, PDF e ficha do index.ts", () => {
  const fonte = `export const meta = {\n  slug: "doencas-aviarias",\n  titulo: "Doenças Aviárias",\n  pos: "sa",\n  pdf: { href: "/trilhas/doencas-aviarias/doencas-aviarias-ppgvet.pdf" },\n  fichaCrm: "sites-trilha-doencas-aviarias",\n};`;
  expect(metaDaTrilha(fonte)).toEqual({ titulo: "Doenças Aviárias", pos: "sa", pdf: "/trilhas/doencas-aviarias/doencas-aviarias-ppgvet.pdf", fichaCrm: "sites-trilha-doencas-aviarias" });
  expect(metaDaTrilha("sem nada")).toBeNull();
});

it("paraSlug e teste A/B", () => {
  expect(paraSlug("Gestão & Carreira")).toBe("gestao-carreira");
  const t = { chave: "hero-curto", nome: "Herói curto", hipotese: "Título curto aumenta o envio do formulário", paginas: ["https://site.ppgvet.com.br/pos-sa"] };
  expect(erroDoTesteAb(t, "site.ppgvet.com.br")).toBeNull();
  expect(erroDoTesteAb({ ...t, hipotese: "x".repeat(1001) }, "site.ppgvet.com.br")).not.toBeNull();
  expect(erroDoTesteAb({ ...t, paginas: ["https://outro.com/x"] }, "site.ppgvet.com.br")).not.toBeNull();
});

it("curso: card, segmento, mensagem com o nome e a pergunta", () => {
  const cfg = { acoes: { itens: [
    { id: U1, tipo: "criar_oportunidade", params: { titulo: "NUTRIÇÃO DE BOVINOS" } },
    { id: U2, tipo: "modificar_segmentos", params: { adicionar: ["seg-nb"] } },
    { tipo: "enviar_mensagem_whatsapp", params: { template_id: "prova_07", variaveis: ["{webhook=Nome}", "velho", "velha"] } },
  ] } };
  const l = { tipo: "curso" as const, chave: "msc", nome: "Manejo de Suínos", pergunta: "Você já trabalha com suínos ou está começando?" };
  expect(erroDaLigacao(l, "paginappgvet")).toBeNull();
  expect(etiquetasDa(l)).toEqual([{ site: "ppgvet", formulario: "curso", pos: "msc", evento: "" }]);
  expect(montarFicha(l, cfg, { curso: { segmento: "seg-msc" } })).toEqual({ nome: "Sites | Curso | Manejo de Suínos", base: "sites-curso-msc" });
  const [card, seg, zap] = params(cfg);
  expect([card.titulo, seg.adicionar]).toEqual(["MANEJO DE SUÍNOS", ["seg-msc"]]);
  expect(zap.variaveis).toEqual(["{webhook=Nome}", "Já estou com seu cadastro no nosso Curso de Manejo de Suínos.", "Você já trabalha com suínos ou está começando?"]);
});

it("pós e podcast: etiqueta de cada site e onde valem", () => {
  expect(etiquetasDa({ tipo: "pos", chave: "gia" }, "p-gina-ppg")).toEqual([{ site: "ppg", formulario: "pos", pos: "gia", evento: "" }]);
  expect(etiquetasDa({ tipo: "pos", chave: "gia" }, "paginappgvet")[0].site).toBe("ppgvet");
  expect(etiquetasDa({ tipo: "podcast", chave: "bovcast", nome: "BovCast" })).toEqual([{ site: "ppgvet", formulario: "newsletter", pos: "", evento: "" }]);
  expect(erroDaLigacao({ tipo: "pos", chave: "gia" }, "p-gina-ppg")).toBeNull();
  expect(erroDaLigacao({ tipo: "pos", chave: "gia" }, "trilhas-ppgvet")).toContain("paginappgvet ou p-gina-ppg");
  expect(erroDaLigacao({ tipo: "podcast", chave: "bovcast" }, "paginappgvet")).toContain("sem nome");
  expect(erroDaLigacao({ tipo: "curso", chave: "msc", nome: "Manejo de Suínos" }, "paginappgvet")).toContain("pergunta");
});

it("pesos do teste vêm do registro do site, não do agente", () => {
  const registro = `export const EXPERIMENTOS: Experimento[] = [
  {
    chave: "hero-curto",
    rota: "pos-sa",
    pesos: { a: 0.5, b: 0.5 },
    inicio: "2026-12-04",
  },
  // chave: "comentado", pesos: { a: 0.5, b: 0.5 }
];`;
  expect(pesosDoRegistro(registro, "hero-curto")).toEqual({ a: 0.5, b: 0.5 });
  expect(pesosDoRegistro(registro, "comentado")).toBeNull();
  expect(pesosDoRegistro(registro.replace("b: 0.5", "b: 0.7"), "hero-curto")).toBeNull();
});

it("evento sem siglas é recusado", () => {
  expect(erroDaLigacao({ tipo: "evento", chave: "simposio", nome: "Simpósio", siglas: [] }, "paginappgvet")).toContain("siglas");
});
