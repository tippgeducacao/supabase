import { describe, expect, it } from "vitest";
import { erroDoPedido, lerMetricas, lerQuebra, METRICAS_SOMAVEIS, pedacosDoPeriodo, somar, somarPedacos, somarQuebras } from "./insights";

describe("pod-ig-insights", () => {
  it("30 dias cabem num pedaço; 31 viram dois, sem buraco nem sobreposição", () => {
    expect(pedacosDoPeriodo("2026-11-10", "2026-12-09")).toHaveLength(1);
    const dois = pedacosDoPeriodo("2026-11-09", "2026-12-09");
    expect(dois).toHaveLength(2);
    expect(dois[1].since).toBe(dois[0].until + 1);
    // começa à 0h e termina às 23:59:59 de São Paulo
    expect(new Date(dois[0].since * 1000).toISOString()).toBe("2026-11-09T03:00:00.000Z");
    expect(new Date(dois[1].until * 1000).toISOString()).toBe("2026-12-10T02:59:59.000Z");
  });

  it("um dia só é um pedaço de 24 h", () => {
    const [p] = pedacosDoPeriodo("2026-12-09", "2026-12-09");
    expect(p.until - p.since).toBe(86_399);
  });

  it("lê total_value e série diária", () => {
    expect(lerMetricas({ data: [
      { name: "views", total_value: { value: 10 } },
      { name: "likes", values: [{ value: 2 }, { value: 3 }] },
    ] })).toEqual({ views: 10, likes: 5 });
  });

  it("lê a quebra do maior para o menor", () => {
    const r = { data: [{ total_value: { breakdowns: [{ results: [
      { dimension_values: ["F"], value: 3 }, { dimension_values: ["M"], value: 7 },
    ] }] } }] };
    expect(lerQuebra(r)).toEqual([{ chave: "M", valor: 7 }, { chave: "F", valor: 3 }]);
    expect(lerQuebra({})).toEqual([]);
  });

  it("soma os pedaços", () => {
    expect(somar({ views: 1 }, { views: 2, likes: 1 })).toEqual({ views: 3, likes: 1 });
    // Pedaço que falhou tira a métrica do total: "—", nunca um número menor sem aviso.
    expect(somarPedacos([{ views: 1, likes: 1 }, { views: 2 }])).toEqual({ views: 3 });
    expect(METRICAS_SOMAVEIS).toContain('profile_views');
  });

  it("valida o pedido", () => {
    expect(erroDoPedido("2026-12-01", "2026-12-09", ["a"])).toBeNull();
    expect(erroDoPedido("2026-12-10", "2026-12-09", ["a"])).toMatch(/depois/);
    expect(erroDoPedido("2025-01-01", "2026-12-09", ["a"])).toMatch(/400/);
    expect(erroDoPedido("2026-12-01", "2026-12-09", [])).toMatch(/Contas/);
    expect(erroDoPedido("ontem", "2026-12-09", ["a"])).toMatch(/inválido/);
  });

  it("soma seguiu e deixou de seguir entre pedaços", () => {
    expect(somarQuebras([
      [{ chave: "FOLLOWER", valor: 10 }, { chave: "NON_FOLLOWER", valor: 3 }],
      [{ chave: "FOLLOWER", valor: 5 }],
      [],
    ])).toEqual({ FOLLOWER: 15, NON_FOLLOWER: 3 });
  });
});
