import { describe, expect, it, vi } from "vitest";
import { consultarMx, corrigirEmail, dominioDigitadoErrado, dominioDoEmail, registrarEmailCorrigido, situacaoMxDoEmail, substitutoDoDominioParado, type ConsultaDns, type RespostaDns } from "./dominioEmail.ts";

/** DNS falso: por tipo, a resposta do dns.google. Sem resposta = respondeu vazio (Status 0). */
const dns = (respostas: Partial<Record<"MX" | "A" | "AAAA", RespostaDns>>): ConsultaDns => async (_d, tipo) => respostas[tipo] ?? { Status: 0 };
const MX = (data: string): RespostaDns => ({ Status: 0, Answer: [{ type: 15, data }] });

describe("consultarMx: só diz que não recebe quando é certeza", () => {
  it.each<[string, ConsultaDns, string]>([
    ["MX válido", dns({ MX: MX("10 mx.x.com.") }), "tem_mx"],
    ["sem MX mas com A (RFC 5321)", dns({ A: { Status: 0, Answer: [{ type: 1, data: "104.21.14.235" }] } }), "tem_mx"],
    ["sem MX mas com AAAA", dns({ AAAA: { Status: 0, Answer: [{ type: 28, data: "2606:4700::1" }] } }), "tem_mx"],
    ["domínio não existe (NXDOMAIN)", dns({ MX: { Status: 3 } }), "sem_mx"],
    ["MX nulo (RFC 7505), mesmo com A", dns({ MX: MX("0 ."), A: { Status: 0, Answer: [{ type: 1, data: "1.1.1.1" }] } }), "sem_mx"],
    ["existe sem MX, A nem AAAA", dns({}), "sem_mx"],
    ["DNS falhou no MX (SERVFAIL)", dns({ MX: { Status: 2 } }), "desconhecido"],
    ["DNS falhou no A", dns({ A: { Status: 2 } }), "desconhecido"],
    ["sem resposta", async () => { throw new Error("timeout"); }, "desconhecido"],
  ])("%s", async (_caso, consultar, esperado) => {
    expect(await consultarMx("x.com", consultar)).toBe(esperado);
  });
});

describe("situacaoMxDoEmail (cache de 7 dias)", () => {
  const banco = (linha: unknown) => {
    const upsert = vi.fn(async () => ({ error: null }));
    const q = { select: () => q, eq: () => q, gte: () => q, maybeSingle: async () => ({ data: linha }), upsert };
    return { cliente: { from: () => q }, upsert };
  };

  it("cache fresco responde sem DNS", async () => {
    const { cliente } = banco({ tem_mx: false });
    const resolver = vi.fn();
    expect(await situacaoMxDoEmail(cliente, "a@dominio-ruim.com", resolver)).toBe("sem_mx");
    expect(resolver).not.toHaveBeenCalled();
  });

  it("provedor grande nem consulta", async () => {
    const { cliente } = banco(null);
    const resolver = vi.fn();
    expect(await situacaoMxDoEmail(cliente, "a@gmail.com", resolver)).toBe("tem_mx");
    expect(resolver).not.toHaveBeenCalled();
  });

  it("sem cache: consulta e grava", async () => {
    const { cliente, upsert } = banco(null);
    expect(await situacaoMxDoEmail(cliente, "a@novo.com.br", dns({ MX: MX("10 mx.") }))).toBe("tem_mx");
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ dominio: "novo.com.br", tem_mx: true }), { onConflict: "dominio" });
  });
});

/** Provedores de verdade parecidos com os da lista: nunca mudam e nunca são barrados. */
const REAIS = ["gmail.com", "hotmail.com", "outlook.com", "icloud.com", "yahoo.com", "yahoo.com.br", "outlook.com.br", "hotmail.com.br",
  "ymail.com", "outlook.pt", "outlook.es", "hotmail.fr", "hotmail.es", "hotmail.it", "yahoo.com.mx", "yahoo.com.ar", "yahoo.es", "yahoo.de",
  "yahoo.ca", "yahoo.co.uk", "live.com.pt", "live.com.br", "mail.com", "hmail.com", "email.com", "googlemail.com", "rocketmail.com",
  "protonmail.com", "empresa.com.br", "ourofino.com"];

describe("corrigirEmail: lista fixa, nunca por semelhança (28/12/2026)", () => {
  it.each([
    ["gmail.com", "gmail.con gmail.com.br gmail.com.com gmail.coma gmail.comj gmail.coml gmail.vom gmail.cim gmail.co gmail.combr gmail.com1989 "
      + "gnail.com gamil.com gmal.com gmil.com gmai.com gemail.com gemil.com gamail.com gmaill.com gmael.com gmial.com gimail.com gmali.com gmaim.com gmeil.com gmai.con gemail.com.br"],
    ["hotmail.com", "hotmail.con hotmail.com.com hotmail.comm hotmail.co hormail.com homail.com hotmal.com hotmai.com hotnail.com hitmail.com gotmail.com hotmial.com hotmil.com"],
    ["hotmail.com.br", "hormail.com.br hotmal.com.br hotmail.com.com.br hotmail.combr"],
    ["outlook.com", "outlook.con outlook.xom outllok.com outook.com outloo.com"],
    ["outlook.com.br", "outlook.com.brl"],
    ["icloud.com", "icloud.con icloud.com.br iclod.com"],
    ["yahoo.com.br", "yahoo.combr yahoo.con.br yahoo.vom.br yahoo.com.brr yaho.com.br"],
  ])("vira %s", (certo, errados) => {
    for (const d of errados.split(" ")) expect(corrigirEmail(` Ana.S@${d.toUpperCase()} `), d).toBe(`ana.s@${certo}`);
  });
  it.each(REAIS)("%s não muda", (d) => expect(corrigirEmail(`ana@${d}`)).toBeNull());
  it("sem e-mail ou sem domínio: nada", () => {
    for (const v of [null, undefined, "", "ana", "ana@gmail", "a@b@gmail.con"]) expect(corrigirEmail(v)).toBeNull();
  });
  it("dominioDoEmail", () => {
    expect(dominioDoEmail(" A@B.Com ")).toBe("b.com");
    expect(dominioDoEmail("sem-arroba")).toBeNull();
  });
});

describe("registrarEmailCorrigido: o que a pessoa digitou, uma vez só", () => {
  const banco = (jaTem: unknown[]) => {
    const insert = vi.fn(async (_linha: Record<string, unknown>) => ({ error: null }));
    const q = { select: () => q, eq: () => q, limit: async () => ({ data: jaTem }), insert };
    return { cliente: { from: () => q }, insert };
  };
  it("grava de X para Y", async () => {
    const { cliente, insert } = banco([]);
    await registrarEmailCorrigido(cliente, "lead-1", "ana@gmail.con", "LP");
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ lead_id: "lead-1", titulo: "E-mail corrigido de ana@gmail.con para ana@gmail.com" }));
  });
  it("já registrado, e-mail certo ou sem lead: não grava", async () => {
    const { cliente, insert } = banco([{ id: 1 }]);
    await registrarEmailCorrigido(cliente, "lead-1", "ana@gmail.con", "LP");
    await registrarEmailCorrigido(banco([]).cliente, "lead-1", "ana@gmail.com", "LP");
    await registrarEmailCorrigido(cliente, null, "ana@gmail.con", "LP");
    expect(insert).not.toHaveBeenCalled();
  });
});

describe("dominioDigitadoErrado: lista fixa, nunca por semelhança", () => {
  it.each(["gnail.com", "gamil.com", "hotmial.com", "gmai.com", "gmil.com", "gemil.com", "outllok.com", "outook.com", "gmaim.com",
    "gmail.com.com", "gmeil.com", "hotmil.com", "outloo.com"])("%s barra e tem correção", (d) => {
    expect(dominioDigitadoErrado(`Ana@${d.toUpperCase()} `)).toBe(true);
    expect(corrigirEmail(`ana@${d}`)).toMatch(/^ana@(gmail|hotmail|outlook)\.com$/);
  });
  it.each(REAIS)("%s passa", (d) => expect(dominioDigitadoErrado(`ana@${d}`)).toBe(false));
});

describe("domínio antigo parado (29/12/2026)", () => {
  it("consultor troca para o .com.br, disparo não sai, teste sai pelo novo", () => {
    expect(substitutoDoDominioParado("JoaoPedro@comercial.ppgeducacao.com ", true)).toEqual({ parado: true, por: "joaopedro@comercial.ppgeducacao.com.br" });
    expect(substitutoDoDominioParado("contato@email.ppgeducacao.com", true)).toEqual({ parado: true, por: null });
    expect(substitutoDoDominioParado("contato@email.ppgeducacao.com", false)).toEqual({ parado: true, por: "novidades@news.ppgvet.com.br" });
  });
  it.each(["tcc@ppgeducacao.com", "joaopedro@comercial.ppgeducacao.com.br", "maisrumen@news.ppgvet.com.br", "x@outroemail.ppgeducacao.com", ""])("%s não muda", (de) => {
    expect(substitutoDoDominioParado(de, true).parado).toBe(false);
  });
});

describe("migration do cache de MX", () => {
  it("tabela com RLS, sem acesso de fora", async () => {
    const { readFileSync } = await import("node:fs");
    const s = readFileSync("supabase/migrations/20261224210700_email_dominios_mx.sql", "utf-8");
    expect(s).toContain("alter table public.email_dominios_mx enable row level security;");
    expect(s).toContain("revoke all on table public.email_dominios_mx from anon, authenticated, public;");
  });
});
