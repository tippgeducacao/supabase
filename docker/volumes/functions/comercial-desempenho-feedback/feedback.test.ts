// Casos de teste do capítulo 14 da especificação do João (Semana 49) e as travas do capítulo 12.
import { describe, expect, it } from "vitest";
import { type Base, caminhoAteMeta, type FaixaBase, type IndicadorBase, montarEntrada, prioridadesDoPlano, type ValorBase } from "./entrada.ts";
import { conferirSaida, duasCasas, numerosDoTexto, type Saida } from "./conferir.ts";
import { completarPontos, textosModelo } from "./modelos.ts";
import { ORIENTACOES } from "./prompt.ts";

const faixa = (verde_min: number | null, verde_max: number | null, amarelo_min: number | null = null,
  amarelo_max: number | null = null): FaixaBase => ({ verde_min, verde_max, amarelo_min, amarelo_max });

let ordem = 0;
const ind = (codigo: string, unidade: IndicadorBase["unidade"], prioridade: number | null,
  regra: IndicadorBase["regra"] = "faixa", principal = false): IndicadorBase =>
  ({ codigo, rotulo: codigo, nome: `Nome ${codigo}`, unidade, regra, principal, prioridade_plano: prioridade, ordem: ++ordem });

const val = (valor: number | null, cor: ValorBase["cor"], f: FaixaBase | null = null,
  numerador: number | null = null, denominador: number | null = null, detalhe: Record<string, number> | null = null): ValorBase =>
  ({ valor, cor, faixa: f, numerador, denominador, detalhe });

/** Vendedor A, Semana 49 (capítulos 9 e 14). */
function vendedorA(): Base {
  return {
    semana: { inicio: "2026-12-02", fim: "2026-12-08", numero: 48, ano: 2026, dias_uteis: 5 },
    proxima_dias_uteis: 5,
    funcao: "VENDEDOR",
    primeiro_nome: "Ana",
    indicadores: [
      ind("I01", "num", 1), ind("I02", "dec", null), ind("I03", "pct", 4), ind("I04", "pct", 2),
      ind("I05", "pct", 3, "faixa", true), ind("I06", "pct", null), ind("I07", "min_dia", 7), ind("I08", "dec", 8),
      ind("I09", "dec", 9), ind("I10", "pct", 5), ind("I11", "num", 6), ind("D01", "pct", null, "acompanhamento"),
    ],
    valores: {
      I01: val(35, "vermelho", faixa(100, null), 35, null),
      I02: val(21.2, "vermelho", faixa(15, 20), 106, 5),
      I03: val(52, "verde", faixa(50, null), 13, 25),
      I04: val(44.7368421, "vermelho", faixa(65, null, 50, 64.99), 17, 38),
      I05: val(70.5882353, "verde", faixa(30, null, 20, 29.99), 12, 17),
      I06: val(120, "verde", faixa(100, null, 80, 99.99), 12, 10),
      I07: val(64, "verde", faixa(60, null, 45, 59.99), 320, 5),
      I08: val(4.4758065, "vermelho", faixa(7, null, 5, 6.99), 555, 124),
      I09: val(11, "verde", faixa(10, 15), 1364, 124),
      I10: val(66, "amarelo", faixa(70, null, 60, 69.99), 66, 100),
      I11: val(0, "verde", faixa(null, 0, 1, 3), 0, null),
      D01: val(11.3207547, "sem_cor", null, 12, 106),
    },
    anterior: { I01: 47, I04: 50.8421053, I05: 62.3882353 },
    ultimas4: {
      pessoa: { pontos: 35, realizadas: 100, compareceram: 55, avaliadas: 100 },
      equipe: { pontos: 70, realizadas: 140, compareceram: 80, avaliadas: 120 },
    },
  };
}

/** SDR Reativação B, Semana 49. */
function sdrReativacaoB(): Base {
  return {
    semana: { inicio: "2026-12-02", fim: "2026-12-08", numero: 48, ano: 2026, dias_uteis: 5 },
    proxima_dias_uteis: 5,
    funcao: "SDR_REATIVACAO",
    primeiro_nome: "Bia",
    indicadores: [
      ind("R01", "num", null, "acompanhamento"), ind("R02", "pct", 1, "faixa", true), ind("R03", "num", null, "acompanhamento"),
      ind("R04", "pct", 2), ind("R05", "min_dia", 3), ind("R06", "dec", 4, "mediana"), ind("R08", "dec", 6, "mediana"),
    ],
    valores: {
      R01: val(420, "sem_cor", null, 420, null),
      R02: val(8.0952381, "amarelo", faixa(10, null, 7, 9.99), 34, 420),
      R03: val(34, "sem_cor", null, 34, null),
      R04: val(61.7647059, "amarelo", faixa(65, null, 50, 64.99), 21, 34),
      R05: val(160, "amarelo", faixa(180, null, 150, 179.99), 800, 5),
      R06: val(5.7, "sem_cor", null, 2394, 420, { mediana_equipe: 6.8 }),
      R08: val(0.5, "vermelho", null, 210, 420, { mediana_equipe: 1.1 }),
    },
    anterior: {},
    ultimas4: null,
  };
}

describe("prioridades do plano", () => {
  it("vendedor: I01, I04 e I08 vermelhos (I10 amarelo e I02 fora) → I01, I04, I08", () => {
    const b = vendedorA();
    expect(prioridadesDoPlano(b.indicadores, b.valores)).toEqual(["I01", "I04", "I08"]);
  });
  it("SDR reativação: R02 amarelo entra em 1º, mesmo com R08 abaixo da mediana", () => {
    const b = sdrReativacaoB();
    expect(prioridadesDoPlano(b.indicadores, b.valores)).toEqual(["R02", "R04", "R05"]);
  });
  it("tudo verde = plano vazio", () => {
    const b = vendedorA();
    for (const v of Object.values(b.valores)) if (v.cor !== "sem_cor") v.cor = "verde";
    expect(prioridadesDoPlano(b.indicadores, b.valores)).toEqual([]);
  });
});

describe("entrada da IA", () => {
  it("números com 2 casas, contas prontas e sem o que não tem dado", () => {
    const b = vendedorA();
    b.valores.I09 = val(null, "sem_dados", faixa(10, 15));
    const e = montarEntrada(b);
    const i04 = e.indicadores.find((i) => i.codigo === "I04")!;
    expect(i04.valor).toBe(44.74);
    expect(i04.perdidas).toBe(21);
    expect(i04.falta).toBe(8); // 65% de 38 = 24,7 → 25 reuniões; 25 − 17
    expect(i04.meta).toBe("≥ 65,00%");
    expect(i04.variacao).toBe(-6.11);
    const i01 = e.indicadores.find((i) => i.codigo === "I01")!;
    expect(i01.falta).toBe(65);
    expect(i01.falta_por_dia).toBe(13);
    expect(e.indicadores.some((i) => i.codigo === "I09")).toBe(false); // sem dados: sem feedback (RN-13)
    expect(e.indicadores.find((i) => i.codigo === "D01")?.cor).toBe("ACOMPANHAMENTO");
    expect(e.semana).toBe("Semana 48 de 2026");
    expect(e.periodo).toBe("02/12 a 08/12");
    expect(e.proxima_semana).toBe("09/12 a 15/12");
    expect(e.meta_semana_pontos).toBe(10);
    expect(JSON.stringify(e)).not.toMatch(/telefone|@/);
  });
  it("R02: 420 janelas e 34 agendadas → 8,10% e faltam 8 reuniões", () => {
    const e = montarEntrada(sdrReativacaoB());
    const r02 = e.indicadores.find((i) => i.codigo === "R02")!;
    expect(r02.valor).toBe(8.1);
    expect(r02.falta).toBe(8);
    expect(e.indicadores.find((i) => i.codigo === "R08")?.mediana_equipe).toBe(1.1);
    expect(e.caminho_meta).toBeNull();
  });
  it("C04 (pontos oficiais, 17/12/2026): a conta pronta e o que falta em reuniões que aconteceram", () => {
    // Brenda, semana 49: 10 reuniões × 2 + 1 conversão + 3,60 de extras = 24,60.
    const b: Base = {
      ...sdrReativacaoB(),
      funcao: "SDR_CAPTACAO",
      indicadores: [ind("C04", "pts", null, "faixa", true)],
      valores: {
        C04: {
          ...val(24.6, "vermelho", faixa(40, null, 32, 39.99)),
          detalhe: { reunioes: 10, pts_reunioes: 20, conversoes: 1, extras: 3.6, venda_rapida: 0, meta_oficial: 40 },
        },
      },
    };
    const c04 = montarEntrada(b).indicadores[0];
    expect(c04.falta).toBe(15.4);
    expect(c04.reunioes_equivalentes).toBe(8);
    expect(c04.reunioes_que_aconteceram).toBe(10);
    expect(c04.pontos_reunioes).toBe(20);
    expect(c04.conversoes).toBe(1);
    expect(c04.pontos_extras).toBe(3.6);
    expect(c04.pontos_venda_rapida).toBeUndefined();
    const m = textosModelo(montarEntrada(b), { C04: "pts" }, "C04");
    expect(m.pontos_acao.find((p) => p.codigo === "C04")?.texto)
      .toBe("24,60 pontos; faltaram 15,40. Isso equivale a 8 reuniões que aconteceram.");
  });
});

describe("caminho até a meta", () => {
  it("meta 10, 0,35 ponto por reunião, comparecimento 55% → 29 reuniões, 53 agendamentos, 11 por dia", () => {
    expect(caminhoAteMeta(vendedorA())).toEqual({
      meta_pontos: 10, pontos_por_reuniao: 0.35, comparecimento: 55, reunioes: 29, agendamentos: 53,
      dias_uteis: 5, por_dia: 11, base: "pessoa",
    });
  });
  it("vendedor novo (sem histórico) usa a equipe", () => {
    const b = vendedorA();
    b.ultimas4!.pessoa = { pontos: 0, realizadas: 0, compareceram: 0, avaliadas: 0 };
    expect(caminhoAteMeta(b)?.base).toBe("equipe");
  });
  it("SDR não tem caminho", () => {
    expect(caminhoAteMeta(sdrReativacaoB())).toBeNull();
  });
});

describe("conferência da resposta da IA", () => {
  const e = montarEntrada(vendedorA());
  const ori = ORIENTACOES.VENDEDOR;
  const boa = (): Saida => ({
    resumo: "Conversão de 70,59%, mais que o dobro da meta. O foco agora é comparecimento (44,74%) e indicações (35 de 100).",
    reconhecimentos: [{ codigo: "I05", texto: "12 matrículas em 17 reuniões: 70,6% de conversão." }],
    pontos_acao: [{ codigo: "I04", texto: "Comparecimento de 44,74%: 21 reuniões não aconteceram.", impacto: "Faltaram 8 reuniões para os 65%." }],
    plano: [
      { prioridade: 1, codigo: "I01", acao: "Pedir 3 nomes em toda reunião", meta_proxima_semana: "100", frequencia: "Toda reunião" },
      { prioridade: 2, codigo: "I04", acao: "Régua de 2 horas, 30 minutos e 5 minutos", meta_proxima_semana: "≥ 65,00%", frequencia: "Todo agendamento" },
      { prioridade: 3, codigo: "I08", acao: "Alternar ligação, áudio e mensagem", meta_proxima_semana: "7", frequencia: "Todo atendimento" },
    ],
    perguntas_one_on_one: ["O que impediu a confirmação das reuniões de 02/12?", "Quantas indicações você pediu por reunião?"],
  });

  it("resposta certa passa", () => {
    const c = conferirSaida(boa(), e, ori);
    expect(c.ok).toBe(true);
  });
  it("número inventado derruba (faltaram 9, mas a entrada diz 8)", () => {
    const s = boa();
    s.pontos_acao[0].impacto = "Faltaram 9 reuniões para os 65%.";
    const c = conferirSaida(s, e, ori);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.motivo).toMatch(/^número/);
  });
  it("variação negativa pode ser escrita sem sinal", () => {
    const s = boa();
    s.resumo = "O comparecimento caiu 6,11 pontos em relação à semana anterior.";
    expect(conferirSaida(s, e, ori).ok).toBe(true);
  });
  it("plano fora da ordem das prioridades derruba", () => {
    const s = boa();
    s.plano = [s.plano[1], s.plano[0], s.plano[2]];
    expect(conferirSaida(s, e, ori).ok).toBe(false);
  });
  it("reconhecimento de indicador vermelho derruba", () => {
    const s = boa();
    s.reconhecimentos.push({ codigo: "I01", texto: "Boas indicações." });
    expect(conferirSaida(s, e, ori).ok).toBe(false);
  });
  it("lê números em português e ignora datas, códigos e ordinais", () => {
    expect(numerosDoTexto("1.260 mensagens, 44,7% no I04, 1º lugar em 16/12, 2h40 por dia").map((n) => n.valor))
      .toEqual([160, 1260, 44.7]);
  });
});

describe("textos-modelo (Anexo B)", () => {
  it("vendedor: um reconhecimento por verde, um ponto por amarelo/vermelho, plano nas prioridades", () => {
    const e = montarEntrada(vendedorA());
    const u = Object.fromEntries(vendedorA().indicadores.map((i) => [i.codigo, i.unidade]));
    const s = textosModelo(e, u, "I05");
    expect(s.reconhecimentos.map((r) => r.codigo)).toEqual(["I03", "I05", "I06", "I07", "I09", "I11"]);
    expect(s.pontos_acao.map((p) => p.codigo)).toEqual(["I01", "I02", "I04", "I08", "I10"]);
    expect(s.plano.map((p) => p.codigo)).toEqual(["I01", "I04", "I08"]);
    expect(s.resumo.startsWith("Nome I05: 70,59%, dentro da meta.")).toBe(true);
    expect(s.pontos_acao.find((p) => p.codigo === "I04")?.texto).toContain("você perdeu 21 reuniões");
    expect(s.pontos_acao.find((p) => p.codigo === "I01")?.texto).toContain("faltaram 65, ou 13,00 por dia");
  });
  it("os modelos só citam números da entrada (passam na mesma conferência da IA)", () => {
    for (const base of [vendedorA(), sdrReativacaoB()]) {
      const e = montarEntrada(base);
      const u = Object.fromEntries(base.indicadores.map((i) => [i.codigo, i.unidade]));
      const s = textosModelo(e, u, base.indicadores.find((i) => i.principal)?.codigo);
      const c = conferirSaida(s, e, ORIENTACOES[base.funcao]);
      expect(c).toMatchObject({ ok: true });
    }
  });
  it("I06 do vendedor traz o caminho até a meta", () => {
    const b = vendedorA();
    b.valores.I06 = val(80, "amarelo", faixa(100, null, 80, 99.99), 8, 10);
    const e = montarEntrada(b);
    const u = Object.fromEntries(b.indicadores.map((i) => [i.codigo, i.unidade]));
    const i06 = textosModelo(e, u).pontos_acao.find((p) => p.codigo === "I06");
    expect(i06?.texto).toBe("8,00 pontos, 80,00% da meta. Para 10,00 pontos na próxima semana: 29 reuniões e 53 agendamentos, cerca de 11 por dia.");
    expect(i06?.impacto).toBe("Faltaram 2,00 pontos para a meta.");
  });
});

describe("duasCasas (regra de ouro 5)", () => {
  it("completa a segunda casa sem mexer em contagem, código, data e número já certo", () => {
    expect(duasCasas("Meta em 218,75% (17,5 pontos para 8).")).toBe("Meta em 218,75% (17,50 pontos para 8).");
    expect(duasCasas("1.260,5 interações; I04,5; 16/12; 2h40; 35 indicações")).toBe("1.260,50 interações; I04,5; 16/12; 2h40; 35 indicações");
    expect(duasCasas("47,22% e 0,5 por dia")).toBe("47,22% e 0,50 por dia");
  });
  it("ponto inteiro ganha ,00 (17/12/2026: a IA escreveu \"20 pontos\" na conta do C04)", () => {
    expect(duasCasas("A pontuação foi 24,60 (10 reuniões que aconteceram × 2 = 20 pontos, 1 conversão e 3,60 de extras)."))
      .toBe("A pontuação foi 24,60 (10 reuniões que aconteceram × 2 = 20,00 pontos, 1 conversão e 3,60 de extras).");
    expect(duasCasas("1 ponto, 40 pts, 1.260 pontos e 17,5 pontos")).toBe("1,00 ponto, 40,00 pts, 1.260,00 pontos e 17,50 pontos");
    expect(duasCasas("6 pontos percentuais")).toBe("6,00 pontos percentuais");
  });
  it("contagem com a palavra ponto não muda", () => {
    const fica = "3 pontos de ação, 2 pontos de atenção, 2 pontos fortes, 40,00 pontos, I04 pontos, 10 reuniões, 2 pontual";
    expect(duasCasas(fica)).toBe(fica);
  });
});

describe("completarPontos (um ponto de ação por amarelo/vermelho)", () => {
  const b = (): Base => ({
    ...sdrReativacaoB(),
    funcao: "SDR_CAPTACAO",
    indicadores: [ind("C02", "num", 1, "faixa", false), ind("C04", "pts", null, "faixa", true)],
    valores: {
      C02: val(9, "amarelo", faixa(10, null, 8, 9.99)),
      C04: {
        ...val(24.6, "vermelho", faixa(40, null, 32, 39.99)),
        detalhe: { reunioes: 10, pts_reunioes: 20, conversoes: 1, extras: 3.6, venda_rapida: 0, meta_oficial: 40 },
      },
    },
  });
  it("indicador que a IA pulou ganha o ponto do modelo, na ordem dos indicadores; o texto da IA fica", () => {
    const e = montarEntrada(b());
    const modelo = textosModelo(e, { C02: "num", C04: "pts" }, "C04");
    const ia: Saida = { ...modelo, pontos_acao: [{ codigo: "C02", texto: "Texto da IA.", impacto: "Impacto da IA." }] };
    const r = completarPontos(ia, modelo);
    expect(r.pontos_acao.map((p) => p.codigo)).toEqual(["C02", "C04"]);
    expect(r.pontos_acao[0].texto).toBe("Texto da IA.");
    expect(r.pontos_acao[1].texto).toBe("24,60 pontos; faltaram 15,40. Isso equivale a 8 reuniões que aconteceram.");
    expect(conferirSaida(r, e, ORIENTACOES.SDR_CAPTACAO)).toMatchObject({ ok: true });
  });
  it("sem falta, devolve a mesma saída", () => {
    const e = montarEntrada(b());
    const modelo = textosModelo(e, { C02: "num", C04: "pts" }, "C04");
    expect(completarPontos(modelo, modelo)).toBe(modelo);
  });
});
