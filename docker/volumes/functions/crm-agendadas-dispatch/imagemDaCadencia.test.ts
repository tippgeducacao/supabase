import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { arquivoDoEnvioPermitido, imagemDaCadenciaPermitida, PASTA_IMAGENS_CADENCIA } from "./arquivoDoEnvio.ts";

const PASTA = "https://sistemappgvet.ppgeducacao.site/cadencia-d60";

describe("imagem da pós na cadência D8–D60 (21/12/2026)", () => {
  it("aceita só .jpg da pasta da cadência no site", () => {
    expect(imagemDaCadenciaPermitida(`${PASTA}/cba_c01.jpg`)).toBe(`${PASTA}/cba_c01.jpg`);
    expect(imagemDaCadenciaPermitida(` ${PASTA}/sui_c10.jpg `)).toBe(`${PASTA}/sui_c10.jpg`);
  });

  it.each([
    `${PASTA}/../index.html`,
    `${PASTA}/sub/cba_c01.jpg`,
    `${PASTA}/cba_c01.png`,
    `${PASTA}/CBA_C01.jpg`,
    `${PASTA}/cba_c01.jpg?x=1`,
    "http://sistemappgvet.ppgeducacao.site/cadencia-d60/cba_c01.jpg",
    "https://sistemappgvet.ppgeducacao.site.golpe.example/cadencia-d60/cba_c01.jpg",
    "https://api.ppgeducacao.site/storage/v1/object/public/whatsapp-anexos/template-headers/x-prova_utility.png",
    "", null, undefined,
  ])("recusa %s", (url) => {
    expect(imagemDaCadenciaPermitida(url)).toBeNull();
  });

  it("imagem não vira PDF e PDF não vira imagem", () => {
    expect(arquivoDoEnvioPermitido(`${PASTA}/cba_c01.jpg`)).toBeNull();
    expect(imagemDaCadenciaPermitida("https://api.ppgeducacao.site/storage/v1/object/public/ementas/x.pdf")).toBeNull();
  });

  it("as 132 imagens (22 pós x 6 contatos) estão na pasta e passam na régua", () => {
    const arquivos = readdirSync(join(process.cwd(), "public", "cadencia-d60"));
    expect(arquivos).toHaveLength(132);
    for (const a of arquivos) expect(imagemDaCadenciaPermitida(`${PASTA_IMAGENS_CADENCIA}${a}`)).not.toBeNull();
    const porPos = new Map<string, number>();
    for (const a of arquivos) porPos.set(a.replace(/_c\d+\.jpg$/, ""), (porPos.get(a.replace(/_c\d+\.jpg$/, "")) ?? 0) + 1);
    expect(porPos.size).toBe(22);
    expect([...porPos.values()].every((n) => n === 6)).toBe(true);
  });

  it("a régua do banco é a mesma e o despachante manda como IMAGE", () => {
    const pasta = join(process.cwd(), "supabase", "migrations");
    const sql = readFileSync(join(pasta, readdirSync(pasta).find((m) => m.endsWith("_crm_cadencia_imagem_d60.sql"))!), "utf8");
    expect(sql).toContain("'^https://sistemappgvet\\.ppgeducacao\\.site/cadencia-d60/[a-z0-9_]{1,40}\\.jpg$'");
    expect(sql).toContain("elsif public.crm_cadencia_imagem__permitida(v_url) then");
    expect(sql).toContain("'header_media_format', 'IMAGE'");
    expect(sql).toContain("REVOKE EXECUTE ON FUNCTION public.crm_cadencia_imagem__permitida(text) FROM anon, PUBLIC, authenticated;");
    const edge = readFileSync(join(process.cwd(), "supabase", "functions", "crm-agendadas-dispatch", "index.ts"), "utf8");
    expect(edge).toContain('sendBody.header_media_format = "IMAGE";');
  });
});
