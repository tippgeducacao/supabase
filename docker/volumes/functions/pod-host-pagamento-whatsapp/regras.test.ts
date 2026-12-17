import { describe, expect, it } from "vitest";
import {
  ehAcao, escolherComprovanteDaTarefa, juntarPodcasts, motivoNaoComprovante, motivoNaoPedirNf, nomeDoArquivo,
  parametrosPagamento, primeiroNome, quantidadeEpisodios, usoDoPedido, valorSemMoeda,
} from "./regras";

const MAP_NF = { "1": "nome_host", "2": "nome_podcast", "3": "valor_pagamento", "4": "quantidade_episodios", "5": "nome_podcast" };

describe("pagamento do host — WhatsApp", () => {
  it("modelo do pedido segue o cadastro: NF ou recibo", () => {
    expect(usoDoPedido(true)).toBe("podcast_pagamento_nf");
    expect(usoDoPedido(null)).toBe("podcast_pagamento_nf");
    expect(usoDoPedido(false)).toBe("podcast_pagamento_recibo");
  });

  it("valor sai com 2 casas e sem R$ (o modelo já tem)", () => {
    expect(valorSemMoeda(300)).toBe("300,00");
    expect(valorSemMoeda(1234.5)).toBe("1.234,50");
  });

  it("quantidade e nome", () => {
    expect(quantidadeEpisodios(1)).toBe("1 episódio");
    expect(quantidadeEpisodios(3)).toBe("3 episódios");
    expect(primeiroNome("Dra. Kellen Oliveira")).toBe("Kellen");
    expect(primeiroNome("M.V. Bruno Barreta")).toBe("Bruno");
    expect(juntarPodcasts(["Mais Rúmen", "Suinocast", "Mais Rúmen"])).toBe("Mais Rúmen e Suinocast");
  });

  it("parâmetros na ordem do mapping, sem quebra de linha", () => {
    const { params, vazios } = parametrosPagamento(MAP_NF, {
      nomeHost: "Dr. Diogo Fleury", podcasts: ["Mais Rúmen"], total: 450, episodios: 3,
    });
    expect(vazios).toEqual([]);
    expect(params.map((p) => p.text)).toEqual(["Diogo", "Mais Rúmen", "450,00", "3 episódios", "Mais Rúmen"]);
  });

  it("variável desconhecida aparece em vazios (o envio é barrado)", () => {
    const { vazios } = parametrosPagamento({ "1": "nome_host", "2": "link_x" }, {
      nomeHost: "Ana", podcasts: [], total: 1, episodios: 1,
    });
    expect(vazios).toEqual(["link_x"]);
  });

  it("pedido de nota só com tarefa e pagamento em aberto", () => {
    expect(motivoNaoPedirNf({ status: "solicitado", tarefa_gestor_id: "t" })).toBeNull();
    expect(motivoNaoPedirNf({ status: "solicitado", tarefa_gestor_id: null })).toMatch(/tarefa/);
    expect(motivoNaoPedirNf({ status: "cancelado", tarefa_gestor_id: "t" })).toMatch(/cancelado/);
    expect(motivoNaoPedirNf({ status: "pago", tarefa_gestor_id: "t" })).toMatch(/pago/);
    expect(motivoNaoComprovante({ status: "cancelado" })).toMatch(/cancelado/);
    expect(motivoNaoComprovante({ status: "solicitado" })).toBeNull();
  });

  it("comprovante da tarefa: nunca manda a nota fiscal nem adivinha", () => {
    const arqs = [
      { nome: "NF 123.pdf", url: "https://x/nf.pdf", criado_em: "2026-12-10" },
      { nome: "nota.xml", url: "https://x/nota.xml", criado_em: "2026-12-11" },
      { nome: "comprovante pix.pdf", url: "https://x/comp.pdf", criado_em: "2026-12-12" },
      { nome: "foto.jpg", url: "https://x/foto.jpg", criado_em: "2026-12-13" },
    ];
    expect(escolherComprovanteDaTarefa(arqs)?.nome).toBe("comprovante pix.pdf");
    expect(escolherComprovanteDaTarefa([arqs[0], arqs[3]])).toBeNull();
    expect(escolherComprovanteDaTarefa([{ nome: "comprovante", url: "pasta/sem-http.pdf", criado_em: "x" }])).toBeNull();
  });

  it("nome do arquivo", () => {
    expect(nomeDoArquivo("Comprovante.pdf", "https://x/y.pdf")).toBe("Comprovante.pdf");
    expect(nomeDoArquivo("", "https://x/pasta/pix%20dez.pdf")).toBe("pix dez.pdf");
  });

  it("ações aceitas", () => {
    expect(ehAcao("pedir_nf")).toBe(true);
    expect(ehAcao("comprovante")).toBe(true);
    expect(ehAcao("previa_comprovante")).toBe(true);
    expect(ehAcao("pagar")).toBe(false);
  });
});
