import { describe, expect, it } from "vitest";
import { conferirListaNegra, dominioRaiz, dominiosValidos, MAX_DOMINIOS, paraConferir, resumirDominiosResend, type ResolverA } from "./dominiosConta.ts";

const naoExiste = () => Object.assign(new Error("no record"), { name: "NotFound" });

/** Resolvedor de mentira: respostas por nome; sem resposta = nome inexistente. */
function resolver(respostas: Record<string, string[]>): ResolverA {
  return async (nome) => {
    if (nome in respostas) return respostas[nome];
    throw naoExiste();
  };
}

describe("domínios pedidos pela tela", () => {
  it("aceita só nome de domínio, em minúsculas e sem repetir", () => {
    expect(dominiosValidos(["PPGVET.com", "ppgvet.com", " email.ppgeducacao.com ", "x", "a b.com", 3, "../etc", "http://x.com"]))
      .toEqual(["ppgvet.com", "email.ppgeducacao.com"]);
  });
  it("corta no teto de consultas", () => {
    const muitos = Array.from({ length: MAX_DOMINIOS + 10 }, (_, i) => `d${i}.com.br`);
    expect(dominiosValidos(muitos)).toHaveLength(MAX_DOMINIOS);
  });
  it("entrada que não é lista vira lista vazia", () => {
    expect(dominiosValidos(undefined)).toEqual([]);
    expect(dominiosValidos("ppgvet.com")).toEqual([]);
  });
});

describe("o que vai para a lista negra", () => {
  it("leva o domínio-pai de cada um, inclusive dos que só estão no Resend", () => {
    expect(dominioRaiz("vagas.ppgvet.com.br")).toBe("ppgvet.com.br");
    expect(dominioRaiz("email.ppgeducacao.com")).toBe("ppgeducacao.com");
    expect(paraConferir(["email.ppgeducacao.com"], ["vagas.ppgvet.com.br", "ppgvet.com"]).sort()).toEqual([
      "email.ppgeducacao.com", "ppgeducacao.com", "ppgvet.com", "ppgvet.com.br", "vagas.ppgvet.com.br",
    ]);
  });
});

describe("resumo dos domínios do Resend", () => {
  it("guarda nome, situação, região, data e envio, sem id", () => {
    const r = resumirDominiosResend([
      { id: "2", name: "vagas.ppgvet.com.br", status: "verified", region: "sa-east-1", created_at: "2026-12-17", capabilities: { sending: "enabled" } },
      { id: "1", name: "PPGVET.com", status: "pending" },
    ]);
    expect(r).toEqual([
      { nome: "ppgvet.com", status: "pending", regiao: null, criado_em: null, envio: null },
      { nome: "vagas.ppgvet.com.br", status: "verified", regiao: "sa-east-1", criado_em: "2026-12-17", envio: "enabled" },
    ]);
    expect(JSON.stringify(r)).not.toContain('"id"');
  });
});

describe("lista negra da Spamhaus", () => {
  it("marca o domínio listado e o limpo quando o teste da Spamhaus responde certo", async () => {
    const r = await conferirListaNegra(["ppgeducacao.com", "ppgvet.com"], resolver({
      "dbltest.com.dbl.spamhaus.org": ["127.0.1.2"],
      "ppgeducacao.com.dbl.spamhaus.org": ["127.0.1.2"],
    }));
    expect(r).toEqual({ conferido: true, dominios: { "ppgeducacao.com": "127.0.1.2", "ppgvet.com": null } });
  });

  it("não afirma nada quando a Spamhaus recusa a consulta (DNS público)", async () => {
    const r = await conferirListaNegra(["ppgvet.com"], resolver({ "dbltest.com.dbl.spamhaus.org": ["127.255.255.254"] }));
    expect(r.conferido).toBe(false);
    expect(r.motivo).toMatch(/recusou/);
    expect(r.dominios).toEqual({});
  });

  it("não afirma nada quando o teste volta vazio (o resolvedor não fala com a Spamhaus)", async () => {
    const r = await conferirListaNegra(["ppgvet.com"], resolver({}));
    expect(r.conferido).toBe(false);
  });

  it("recusa no meio das consultas também anula o resultado", async () => {
    const r = await conferirListaNegra(["a.com", "b.com"], resolver({
      "dbltest.com.dbl.spamhaus.org": ["127.0.1.2"],
      "b.com.dbl.spamhaus.org": ["127.255.255.255"],
    }));
    expect(r.conferido).toBe(false);
  });

  it("erro de DNS que não é 'não existe' vira não conferido, sem estourar", async () => {
    const r = await conferirListaNegra(["a.com"], async () => {
      throw new Error("timeout");
    });
    expect(r).toMatchObject({ conferido: false });
  });
});
