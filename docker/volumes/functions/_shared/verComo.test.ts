import { describe, expect, it } from "vitest";
import {
  assinarJwt, base32Codificar, base32Decodificar, claimsVerComo, codigoDoPasso, conferirCodigo,
  gerarSegredo, lerJwtAssinado, origemLocal, otpauthUri, passoDe, VER_COMO_DURACAO_SEG,
} from "./verComo";

// RFC 6238, apêndice B: segredo ASCII "12345678901234567890", SHA1, 8 dígitos.
// Com 6 dígitos o código é o final dos 8 do vetor oficial.
const SEGREDO_RFC = base32Codificar(new TextEncoder().encode("12345678901234567890"));
const VETORES: [number, string][] = [
  [59, "94287082"], [1111111109, "07081804"], [1111111111, "14050471"],
  [1234567890, "89005924"], [2000000000, "69279037"],
];

describe("base32", () => {
  it("ida e volta", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(20));
    expect(base32Decodificar(base32Codificar(bytes))).toEqual(bytes);
  });
  it("segredo novo tem 32 letras do alfabeto base32", () => {
    expect(gerarSegredo()).toMatch(/^[A-Z2-7]{32}$/);
  });
});

describe("código do autenticador (RFC 6238)", () => {
  it.each(VETORES)("t=%s", async (t, oito) => {
    expect(await codigoDoPasso(base32Decodificar(SEGREDO_RFC), passoDe(t))).toBe(oito.slice(2));
  });

  it("aceita o passo atual e devolve o passo usado", async () => {
    expect(await conferirCodigo(SEGREDO_RFC, "005924", 1234567890, 0)).toBe(passoDe(1234567890));
  });

  it("aceita relógio do celular 30 s fora", async () => {
    expect(await conferirCodigo(SEGREDO_RFC, "005924", 1234567890 + 30, 0)).toBe(passoDe(1234567890));
    expect(await conferirCodigo(SEGREDO_RFC, "005924", 1234567890 - 30, 0)).toBe(passoDe(1234567890));
  });

  it("recusa código de 2 minutos atrás", async () => {
    expect(await conferirCodigo(SEGREDO_RFC, "005924", 1234567890 + 120, 0)).toBeNull();
  });

  it("não aceita o mesmo código duas vezes (anti-repetição)", async () => {
    const passo = await conferirCodigo(SEGREDO_RFC, "005924", 1234567890, 0);
    expect(passo).not.toBeNull();
    expect(await conferirCodigo(SEGREDO_RFC, "005924", 1234567890, passo!)).toBeNull();
  });

  it("recusa formato errado", async () => {
    for (const c of ["", "12345", "1234567", "abcdef", "00592a"]) {
      expect(await conferirCodigo(SEGREDO_RFC, c, 1234567890, 0)).toBeNull();
    }
  });

  it("otpauth leva segredo, emissor e 6 dígitos", () => {
    const uri = otpauthUri("ABC234", "jose@ppgvet.com");
    expect(uri.startsWith("otpauth://totp/")).toBe(true);
    expect(uri).toContain("secret=ABC234");
    expect(uri).toContain("digits=6");
    expect(uri).toContain("issuer=PPGVET%20Ver%20como");
  });
});

describe("acesso de somente leitura", () => {
  const SEG = "segredo-de-teste-com-mais-de-32-caracteres!!";
  const claims = claimsVerComo({
    alvo: { id: "alvo-1", email: "a@b.com" }, quemId: "dono", sessionId: "sess-1",
    agoraSeg: 1000, urlSupabase: "https://api.exemplo.com/",
  });

  it("marca quem está vendo, sessão própria e dura 30 min", () => {
    expect(claims).toMatchObject({
      sub: "alvo-1", role: "authenticated", aud: "authenticated", session_id: "sess-1",
      ver_como_por: "dono", iss: "https://api.exemplo.com/auth/v1", exp: 1000 + VER_COMO_DURACAO_SEG,
    });
  });

  it("assinatura confere com o mesmo segredo e falha com outro ou adulterada", async () => {
    const t = await assinarJwt(claims, SEG);
    expect(await lerJwtAssinado(t, SEG)).toMatchObject({ sub: "alvo-1", ver_como_por: "dono" });
    expect(await lerJwtAssinado(t, SEG + "x")).toBeNull();
    const [h, , s] = t.split(".");
    const falso = btoa(JSON.stringify({ ...claims, ver_como_por: "outro" })).replace(/=+$/, "");
    expect(await lerJwtAssinado(`${h}.${falso}.${s}`, SEG)).toBeNull();
    expect(await lerJwtAssinado("lixo", SEG)).toBeNull();
  });
});

describe("só no ambiente local", () => {
  it.each(["http://localhost:8080", "http://localhost", "http://127.0.0.1:5173", "http://[::1]:3000", "http://app.localhost:5199"])(
    "aceita %s", (o) => expect(origemLocal(o)).toBe(true));
  it.each([null, "", "https://sistema.ppgeducacao.site", "https://localhost.evil.com", "http://localhost.evil.com:80", "null"])(
    "recusa %s", (o) => expect(origemLocal(o)).toBe(false));
});
