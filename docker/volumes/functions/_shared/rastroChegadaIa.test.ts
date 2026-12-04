import { describe, expect, it } from "vitest";
import { limparEnvio, montarPedido, normalizarDeducao } from "./rastroChegadaIa";

describe("limparEnvio: só a pista de origem vai para a IA", () => {
  const envio = {
    ip: "168.227.154.210",
    Nome: "Fulana de Tal",
    nome: "Fulana de Tal",
    email: "fulana@gmail.com",
    E_mail: "fulana@gmail.com",
    whatsapp: "5511900000000",
    Seu_WhatsApp: "+5511900000000",
    IP_do_usuario: "168.227.154.210",
    Cidade_do_usuario: "Guarulhos",
    central_nome: "Fulana",
    observacao: "me chama no 11 90000-0000 ou fulana@gmail.com",
    telefone_avulso: "(11) 90000-0000",
    fbc: "fb.2.1796402963481.IwZXh0bgNhZW0",
    fbp: "fb.2.1796402963435.160280229212070243",
    ga_client_id: "749006862.1796402964",
    referrer: "http://m.facebook.com/",
    user_agent: "Mozilla/5.0 (Linux; Android 16) [FB_IAB/FB4A;FBAV/588.0.0.42.55;]",
    pagina: "site.ppgvet.com.br/pos-cmcb",
    pagina_de_entrada: "site.ppgvet.com.br/pos-cmcb",
    dados_completos: { id: "x", full_name: "Fulana", ad_id: "120250434552090355" },
  };
  const limpo = limparEnvio(envio) as Record<string, unknown>;

  it("tira nome, e-mail, telefone, IP e cidade pela chave", () => {
    for (const k of ["ip", "Nome", "nome", "email", "E_mail", "whatsapp", "Seu_WhatsApp", "IP_do_usuario", "Cidade_do_usuario", "central_nome"]) {
      expect(limpo).not.toHaveProperty(k);
    }
    expect(limpo.dados_completos).toEqual({ id: "x", ad_id: "120250434552090355" });
  });

  it("tira e-mail escondido no texto e valor que é inteiro um telefone", () => {
    expect(limpo.observacao).toBe("me chama no [telefone] ou [e-mail]");
    expect(JSON.stringify(limpo)).not.toContain("fulana@gmail.com");
  });

  it("mantém as pistas com números longos (instante do clique, cookies)", () => {
    expect(limpo.fbc).toBe(envio.fbc);
    expect(limpo.fbp).toBe(envio.fbp);
    expect(limpo.ga_client_id).toBe(envio.ga_client_id);
    expect(limpo.referrer).toBe(envio.referrer);
    expect(limpo.user_agent).toBe(envio.user_agent);
    expect(limpo.pagina_de_entrada).toBe(envio.pagina_de_entrada);
  });

  it("o pedido montado não leva o nome nem o e-mail", () => {
    const pedido = montarPedido(
      { id: "1", hora: "04/12/2026 13:50:48", pagina: "Pós CMCB", slug: "form-pos-cmcb", status: "duplicado", payload: envio, query_params: {}, antes: [] },
      "nenhuma pista",
    );
    expect(pedido).not.toMatch(/Fulana|fulana@|168\.227/);
    expect(pedido).toContain("FB_IAB");
  });
});

describe("normalizarDeducao", () => {
  it("rótulo vazio vira null; certeza fora da lista vira baixa", () => {
    expect(normalizarDeducao({ rotulo: " ", explicacao: "Não dá para saber.", certeza: "?" })).toEqual({
      rotulo: null,
      explicacao: "Não dá para saber.",
      certeza: "baixa",
    });
  });
  it("sem explicação não vale", () => {
    expect(normalizarDeducao({ rotulo: "Instagram", explicacao: "" })).toBeNull();
  });
});
