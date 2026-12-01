import { describe, expect, it } from "vitest";
import {
  alertasDaLinha, calcularIndicadores, cplCentavos, entradaIa, fmtDec, fmtMoeda, fmtPct, fmtTempo,
  lerTextosIa, linhasSdrs, linhasVendedores, montarSnapshot, nomeArquivoPdf, nomeCurto, periodoValido,
  classificarEnvio, janelasDoDia, paraPdf, relatoriosDevidos, seloDaMeta, textoAlerta, textoWhatsapp, tituloPeriodo, totalizar, TETO_LEGENDA, type LinhaTime,
  colunasQuadro, compararValores, criadoEmDasMetas, montarQuadro, periodoAnterior, REGRAS_QUADRO,
} from "./relatorioTime.ts";
import { limparSaidaIA } from "../_shared/limparSaidaIA.ts";
import * as jspdfMod from "jspdf";
import { autoTable } from "jspdf-autotable";
import { renderRelatorioPdf } from "./relatorioTimePdf.ts";
// A conta da planilha de Métricas do Time: o relatório tem de dar o MESMO número.
import { calcularIndicadores as calcularPlanilha, totalizarPlanilha, type LinhaPlanilhaVendedor } from "@/lib/metricasComerciais/planilhaVendedores";

import { comparativoSemana, dadosSemana, V } from "./relatorioTime.fixture.ts";

describe("quando sai cada relatório", () => {
  const h = (hh: number, mm = 0) => hh * 60 + mm;
  const so = (js: Array<{ tipo: string; de: string; ate: string }>) => js.map(({ tipo, de, ate }) => ({ tipo, de, ate }));

  it("segunda traz a SEXTA (o pedido do áudio), não o fim de semana", () => {
    expect(so(relatoriosDevidos("2026-11-30", h(8)))).toEqual([{ tipo: "diario", de: "2026-11-27", ate: "2026-11-27" }]);
  });
  it("o diário gera a partir de 07:45 e envia a partir de 08:00, até 13:59", () => {
    const [d] = janelasDoDia("2026-12-01");
    expect(d).toMatchObject({ tipo: "diario", de: "2026-11-30", geraDesde: h(7, 45), enviaDesde: h(8), fim: h(14) });
    expect(relatoriosDevidos("2026-12-01", h(7, 44))).toEqual([]);
    expect(so(relatoriosDevidos("2026-12-01", h(7, 45)))).toEqual([{ tipo: "diario", de: "2026-11-30", ate: "2026-11-30" }]);
    expect(so(relatoriosDevidos("2026-12-04", h(13, 59)))).toEqual([{ tipo: "diario", de: "2026-12-03", ate: "2026-12-03" }]);
    expect(relatoriosDevidos("2026-12-04", h(14))).toEqual([]);
  });
  it("quarta: diário de manhã; semanal (quarta a terça) do meio-dia às 19h59", () => {
    expect(so(relatoriosDevidos("2026-12-02", h(8)))).toEqual([{ tipo: "diario", de: "2026-12-01", ate: "2026-12-01" }]);
    expect(so(relatoriosDevidos("2026-12-02", h(12)))).toEqual([
      { tipo: "diario", de: "2026-12-01", ate: "2026-12-01" },
      { tipo: "semanal", de: "2026-11-25", ate: "2026-12-01" },
    ]);
    expect(so(relatoriosDevidos("2026-12-02", h(19, 59)))).toEqual([{ tipo: "semanal", de: "2026-11-25", ate: "2026-12-01" }]);
    expect(relatoriosDevidos("2026-12-02", h(20))).toEqual([]);
  });
  it("sábado e domingo: nada", () => {
    expect(janelasDoDia("2026-11-28")).toEqual([]);
    expect(janelasDoDia("2026-11-29")).toEqual([]);
  });
  it("período válido: diário de um dia; semanal de quarta a terça", () => {
    expect(periodoValido({ tipo: "diario", de: "2026-11-27", ate: "2026-11-27" })).toBe(true);
    expect(periodoValido({ tipo: "diario", de: "2026-11-26", ate: "2026-11-27" })).toBe(false);
    expect(periodoValido({ tipo: "semanal", de: "2026-11-18", ate: "2026-11-24" })).toBe(true);
    expect(periodoValido({ tipo: "semanal", de: "2026-11-19", ate: "2026-11-25" })).toBe(false);
    expect(periodoValido({ tipo: "semanal", de: "2026-11-18", ate: "2026-11-25" })).toBe(false);
  });
});

describe("formatação (duas casas em tudo que não é contagem)", () => {
  it("percentual, decimal, moeda e tempo", () => {
    expect(fmtPct(50)).toBe("50,00%");
    expect(fmtPct(null)).toBe("—");
    expect(fmtDec(5.6)).toBe("5,60");
    expect(fmtMoeda(158000)).toBe("R$ 1.580,00");
    expect(fmtTempo(3725)).toBe("1:02:05");
    expect(fmtTempo(null)).toBe("—");
  });
  it("nome curto para a mensagem", () => {
    expect(nomeCurto("Walmyr Correia Monteiro Junior")).toBe("Walmyr Correia");
    expect(nomeCurto("Jaine De Quadros De Oliveira")).toBe("Jaine De Quadros");
    expect(nomeCurto("Flávia")).toBe("Flávia");
  });
});

describe("custo por lead (cplMarketingCentavos)", () => {
  it("com Meta e Google no período: verba ÷ leads pagos", () => {
    expect(cplCentavos({ cobertura: { dias_meta: 7, dias_google: 7 }, leads_pago: 1000, verba_centavos: 3_500_000 }).centavos).toBe(3500);
  });
  it("sem Google no período: indisponível, dizendo desde quando (a coleta parou em 16/11/2026)", () => {
    const r = cplCentavos({ cobertura: { dias_meta: 7, dias_google: 0, ultima_coleta_google: "2026-11-16T18:40:03Z" }, leads_pago: 859, verba_centavos: 1_881_593 });
    expect(r.centavos).toBeNull();
    expect(r.motivo).toBe("sem coleta do Google Ads no período (a última foi em 16/11/2026)");
  });
  it("histórico parcial e sem dado também ficam indisponíveis", () => {
    expect(cplCentavos({ cobertura: { dias_meta: 7, dias_google: 7, historico_parcial: true }, leads_pago: 1, verba_centavos: 1 }).centavos).toBeNull();
    expect(cplCentavos(null).centavos).toBeNull();
  });
});

describe("paridade com a planilha de Métricas do Time", () => {
  const linha: LinhaTime = {
    id: "a", nome: "A", cargo: "vendedor", ativo: true, leads: 40, agendamentos: 10, comparecimentos: 5, matriculas: 2,
    naoCompareceram: 3, canceladas: 2, semResultado: 0, indicacoes: 3, organicos: 1, ligacaoSegundos: 600,
    interacoes: 90, interacoesComLead: 80, leadsContatados: 20,
  };
  const daPlanilha = (l: LinhaTime): LinhaPlanilhaVendedor => ({
    id: l.id, nome: l.nome, foto: null, ativo: l.ativo, leads: l.leads, agendamentos: l.agendamentos,
    comparecimentos: l.comparecimentos, matriculas: l.matriculas, indicacoes: l.indicacoes, organicos: l.organicos,
    ligacaoSegundos: l.ligacaoSegundos, interacoes: l.interacoes, interacoesComLead: l.interacoesComLead, leadsInteragidos: l.leadsContatados,
  });

  it("os mesmos indicadores, linha a linha", () => {
    const nosso = calcularIndicadores(linha, 7, 3500);
    const planilha = calcularPlanilha(daPlanilha(linha), 7, 3500);
    expect(nosso).toEqual({ ...planilha });
    expect(nosso.cacCentavos).toBe(70000); // 40 × R$ 35,00 ÷ 2
    expect(nosso.captacoesComparecimento).toBe(0.8);
  });

  it("os mesmos totais (razão das somas; falta de dado deixa o total sem valor)", () => {
    const b: LinhaTime = { ...linha, id: "b", leads: 10, agendamentos: 0, comparecimentos: 0, matriculas: 0, ligacaoSegundos: null };
    const total = totalizar([linha, b], "Total");
    const totalPlanilha = totalizarPlanilha([daPlanilha(linha), daPlanilha(b)]);
    expect(calcularIndicadores(total, 7, 3500)).toEqual({ ...calcularPlanilha(totalPlanilha, 7, 3500) });
    expect(total.ligacaoSegundos).toBeNull();
  });
});

describe("linhas", () => {
  it("vendedores: chegada + atividade + atividade complementar, sem quem não é do comercial", () => {
    const avisos: string[] = [];
    const linhas = linhasVendedores(dadosSemana(), avisos);
    const por = Object.fromEntries(linhas.map((l) => [l.nome, l]));
    expect(Object.keys(por).sort()).toEqual(["Adones", "Ana Ligia", "João Pedro Colombo", "Leticia Carolina", "Suéli"]);
    expect(por["Adones"]).toMatchObject({ leads: 99, agendamentos: 20, comparecimentos: 12, matriculas: 5, indicacoes: 8, organicos: 2, ligacaoSegundos: 3725 });
    expect(por["João Pedro Colombo"].leads).toBe(0);
    expect(por["Ana Ligia"]).toMatchObject({ leads: 0, agendamentos: 0, organicos: 1 });
    expect(por["Leticia Carolina"].ligacaoSegundos).toBeNull();
    expect(avisos).toEqual([]);
  });

  it("atividade complementar de outro período não se mistura (fica sem valor e avisa)", () => {
    const avisos: string[] = [];
    const d = dadosSemana({ vendedores_extras: { periodo: { de: "2026-11-01", ate: "2026-11-24" }, linhas: [] } });
    const linhas = linhasVendedores(d, avisos);
    expect(linhas.every((l) => l.interacoes === null && l.indicacoes === null)).toBe(true);
    expect(avisos[0]).toMatch(/Atividade dos vendedores/);
  });

  it("SDRs: leads recebidos + atividade própria; inativo sem nada sai", () => {
    const avisos: string[] = [];
    const linhas = linhasSdrs(dadosSemana(), avisos);
    expect(linhas.map((l) => l.nome)).toEqual(["Brenda Aparecida", "Flávia", "Hallana", "IA SDR"]);
    expect(linhas.find((l) => l.nome === "Flávia")).toMatchObject({ leads: 90, agendamentos: 13, naoCompareceram: 1, matriculas: 6 });
  });

  it("SDR com leads e sem atividade entra só com os leads e o relatório avisa (a planilha travaria)", () => {
    const avisos: string[] = [];
    const d = dadosSemana();
    d.sdrs_recebidos.linhas.push({ usuario_id: V("16"), nome: "Nova", ativo: true, leads_recebidos: 7 });
    const nova = linhasSdrs(d, avisos).find((l) => l.nome === "Nova");
    expect(nova).toMatchObject({ leads: 7, interacoes: null });
    expect(avisos[0]).toMatch(/Nova/);
  });
});

describe("vermelho (limites de atenção da pauta)", () => {
  const base: LinhaTime = {
    id: "x", nome: "X", cargo: "vendedor", ativo: true, leads: 10, agendamentos: 10, comparecimentos: 4, matriculas: 0,
    naoCompareceram: 6, canceladas: 0, semResultado: 0, indicacoes: 0, organicos: 0, ligacaoSegundos: 0,
    interacoes: 0, interacoesComLead: 0, leadsContatados: 0,
  };
  it("comparecimento abaixo de 50,00% e conversão abaixo de 25,00% acendem", () => {
    expect(alertasDaLinha(base, calcularIndicadores(base, 7, null))).toEqual(["agendamentoComparecimento", "comparecimentoVenda"]);
  });
  it("com menos de 3 reuniões na base não acende (1 caso não é tendência)", () => {
    const pouco = { ...base, agendamentos: 2, comparecimentos: 0 };
    expect(alertasDaLinha(pouco, calcularIndicadores(pouco, 7, null))).toEqual([]);
  });
  it("exatamente no limite não acende", () => {
    const limite = { ...base, agendamentos: 10, comparecimentos: 5, matriculas: 2 }; // 50,00% e 40,00%
    expect(alertasDaLinha(limite, calcularIndicadores(limite, 7, null))).toEqual([]);
  });
});

describe("selo da meta", () => {
  const m = (pct: number) => ({ pontos: 1, meta: 8, pct, pontosBase: 1, pontosVr: 0 });
  it("semana fechada: bateu (≥ 100), não bateu (71 a 99,99), abaixo (< 71)", () => {
    expect(seloDaMeta(m(100), false)).toBe("bateu");
    expect(seloDaMeta(m(99.99), false)).toBe("faixa");
    expect(seloDaMeta(m(71), false)).toBe("faixa");
    expect(seloDaMeta(m(70.99), false)).toBe("abaixo");
  });
  it("semana correndo: sem julgamento", () => {
    expect(seloDaMeta(m(10), true)).toBe("parcial");
  });
  it("sem meta", () => {
    expect(seloDaMeta(null, false)).toBe("sem_meta");
    expect(seloDaMeta({ pontos: 0, meta: 0, pct: null, pontosBase: 0, pontosVr: 0 }, false)).toBe("sem_meta");
  });
});

describe("a foto do relatório", () => {
  it("semanal: tabelas, grupos dos SDRs, total só de gente, cartões, zerados e validação", () => {
    const s = montarSnapshot(dadosSemana(), "semanal");
    expect(s.versao).toBe(1);
    expect(s.periodo).toEqual({ de: "2026-11-18", ate: "2026-11-24", dias: 7 });

    // Ordem dos vendedores: matrículas, depois comparecimentos.
    expect(s.vendedores.linhas.map((l) => l.nome)).toEqual(["Adones", "João Pedro Colombo", "Leticia Carolina", "Suéli", "Ana Ligia"]);
    expect(s.vendedores.total).toMatchObject({ nome: "Time (5)", leads: 277, agendamentos: 33, comparecimentos: 19, matriculas: 6 });

    // Dados gerais saem da tabela dos vendedores (a mesma reunião não conta duas vezes com o SDR).
    expect(s.gerais).toMatchObject({ matriculas: 6, reunioes: 33, compareceram: 19, naoCompareceram: 10, canceladas: 3, desqualificadas: 1, leadsVendedores: 277, captacoesSdrs: 56 });
    expect(s.gerais.comparecimento).toBeCloseTo((19 / 33) * 100, 10);

    // SDRs em grupos; a IA SDR fica em Automação e fora do total.
    expect(s.sdrs.grupos.map((g) => [g.grupo, g.linhas.map((l) => l.nome)])).toEqual([
      ["captacao", ["Brenda Aparecida"]],
      ["reativacao", ["Flávia"]],
      ["a_definir", ["Hallana"]],
      ["automacao", ["IA SDR"]],
    ]);
    expect(s.sdrs.total).toMatchObject({ nome: "Time (3)", agendamentos: 17, matriculas: 6 });

    // Leticia não fez ponto mas teve reunião: cartão. Suéli recebeu 89 leads e não mexeu: zerada.
    expect(s.pessoas.map((p) => p.nome)).toEqual(["Adones", "João Pedro Colombo", "Leticia Carolina", "Ana Ligia", "Brenda Aparecida", "Flávia"]);
    // Jaine: meta e nenhuma linha na tabela → também zerada. "teste guilherme": conta de teste, fora.
    expect(s.zerados).toEqual([
      { id: V("3"), nome: "Suéli", papel: "vendedor", leads: 89 },
      { id: V("13"), nome: "Hallana", papel: "sdr", leads: 0 },
      { id: V("7"), nome: "Jaine De Quadros De Oliveira", papel: "vendedor", leads: 0 },
    ]);
    expect(s.pessoas.find((p) => p.nome === "Adones")).toMatchObject({ selo: "faixa", rotulo: "vendas" });
    expect(s.pessoas.find((p) => p.nome === "Leticia Carolina")).toMatchObject({ selo: "abaixo", rotulo: "coordenação de vendas" });
    expect(s.pessoas.find((p) => p.nome === "João Pedro Colombo")?.selo).toBe("bateu");
    expect(s.pessoas.find((p) => p.nome === "Brenda Aparecida")?.rotulo).toBe("SDR · captação");

    // Validação: abaixo de 71%, zerados inclusive; sem a IA SDR e sem quem não tem meta (Ana Ligia).
    expect([...s.validacao].sort()).toEqual([V("2"), V("3"), V("11"), V("13"), V("7")].sort());
    expect(s.nomesValidacao[V("7")]).toMatchObject({ nome: "Jaine De Quadros De Oliveira" });
    expect(s.validacao).not.toContain(V("8"));
    // Ana Clara: cadastrada depois do fim do período, não existia na semana.
    expect(s.validacao).not.toContain(V("9"));
    expect(s.zerados.some((z) => z.id === V("9"))).toBe(false);

    // IA SDR: as taxas sobre "os leads dela" ficam sem valor (ela agenda os leads dos outros).
    const ia = s.sdrs.grupos.find((g) => g.grupo === "automacao")!.linhas[0];
    expect(ia.ind.leadAgendamento).toBeNull();
    expect(ia.ind.leadVenda).toBeNull();
    expect(ia.ind.comparecimentoVenda).toBeCloseTo((8 / 30) * 100, 10);

    // Custo por matrícula: 99 leads × R$ 35,00 ÷ 5.
    expect(s.cpl.centavos).toBe(3500);
    expect(s.vendedores.linhas[0].ind.cacCentavos).toBe(69300);
    expect(s.avisos).toEqual([]);
  });

  it("quem saiu da empresa fica na tabela (teve lead no período) mas sem cartão nem validação", () => {
    const d = dadosSemana();
    d.sdrs_atividade.linhas.push({ sdr_id: V("17"), nome: "Vanessa", ativo: false, agendamentos: 0, comparecimentos: 0, nao_compareceram: 0, matriculas: 0, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: null, mensagens_humanas_enviadas: 0, mensagens_com_lead: 0, leads_contatados_whatsapp: 0 });
    d.sdrs_recebidos.linhas.push({ usuario_id: V("17"), nome: "Vanessa", ativo: false, leads_recebidos: 19 });
    d.metas.push({ usuario_id: V("17"), familia: "sdr", pontos: 0, meta: 40, pct: 0, pontos_base: 0, pontos_vr: 0 });
    const s = montarSnapshot(d, "semanal");
    expect(s.sdrs.grupos.flatMap((g) => g.linhas).some((l) => l.nome === "Vanessa")).toBe(true);
    expect(s.zerados.some((z) => z.nome === "Vanessa")).toBe(false);
    expect(s.validacao).not.toContain(V("17"));
  });

  it("singular e plural nos avisos de cobertura", () => {
    const um = montarSnapshot(dadosSemana({ vendedores_cobertura: { reunioes_sem_dono: 0, convertidas_sem_vendedor: 1 } }), "semanal");
    expect(um.avisos).toContain("1 matrícula sem vendedor ficou fora da tabela.");
    const dois = montarSnapshot(dadosSemana({ vendedores_cobertura: { reunioes_sem_dono: 2, convertidas_sem_vendedor: 0 } }), "semanal");
    expect(dois.avisos).toContain("2 reuniões do período sem vendedor responsável ficaram fora da tabela.");
  });

  it("diário de quarta (traz a terça): a semana fechou e o selo é o de verdade", () => {
    const d = dadosSemana({ periodo: { de: "2026-11-24", ate: "2026-11-24" } });
    d.vendedores_extras.periodo = { de: "2026-11-24", ate: "2026-11-24" };
    const s = montarSnapshot(d, "diario");
    expect(s.validacao).toEqual([]);
    expect(s.pessoas.find((p) => p.nome === "Adones")?.selo).toBe("faixa");
  });

  it("diário com a semana correndo: sem validação e o selo é de semana em andamento", () => {
    const d = dadosSemana({ periodo: { de: "2026-11-27", ate: "2026-11-27" }, semana: { ini: "2026-11-25", fim: "2026-12-01", ano: 2026, numero: 47, em_andamento: true } });
    d.vendedores_extras.periodo = { de: "2026-11-27", ate: "2026-11-27" };
    const s = montarSnapshot(d, "diario");
    expect(s.validacao).toEqual([]);
    expect(s.pessoas.filter((p) => p.meta).every((p) => p.selo === "parcial")).toBe(true);
    expect(s.pessoas.find((p) => p.nome === "Ana Ligia")?.selo).toBe("sem_meta");
    expect(s.periodo.dias).toBe(1);
  });

  it("sem Google no período o custo sai sem valor e o motivo vai para os avisos", () => {
    const s = montarSnapshot(dadosSemana({ cpl: { cobertura: { dias_meta: 7, dias_google: 0, ultima_coleta_google: "2026-11-16T18:40:03Z" }, leads_pago: 859, verba_centavos: 1_881_593 } }), "semanal");
    expect(s.vendedores.linhas.every((l) => l.ind.cacCentavos === null)).toBe(true);
    expect(s.avisos[0]).toBe("Custo por matrícula indisponível: sem coleta do Google Ads no período (a última foi em 16/11/2026). É a mesma regra da planilha de Métricas do Time.");
  });
});

describe("textos", () => {
  const s = montarSnapshot(dadosSemana(), "semanal");

  it("título do período e nome do PDF", () => {
    expect(tituloPeriodo(s)).toBe("Semana 46 · quarta 18/11 a terça 24/11/2026");
    expect(tituloPeriodo({ tipo: "diario", periodo: { de: "2026-11-27", ate: "2026-11-27", dias: 1 }, semana: s.semana })).toBe("Sexta, 27/11/2026");
    expect(nomeArquivoPdf(s)).toBe("Relatorio do time - semanal - 18-11 a 24-11.pdf");
  });

  it("legenda do PDF no WhatsApp: números, leitura da IA, quem ficou abaixo e o link da tela", () => {
    const ia = { leituraFunil: "O comparecimento segura o funil.", alertaSdrs: null, pessoas: {} };
    const t = textoWhatsapp(s, ia, "abc");
    expect(t).toContain("📊 *Relatório semanal do time*");
    expect(t).toContain("Matrículas: *6*");
    expect(t).toContain("O comparecimento segura o funil.");
    expect(t).toContain("Abaixo de 71% da meta na semana: Leticia Carolina, Suéli, Brenda Aparecida, Hallana, Jaine De Quadros.");
    expect(t).toContain("https://sistemappgvet.ppgeducacao.site/gestao-comercial/relatorio-time/abc");
    expect(t).not.toMatch(/ — | – /);
    expect(t.length).toBeLessThanOrEqual(TETO_LEGENDA);
    expect(textoWhatsapp(s, null, "abc", true)).toMatch(/^🧪 \*TESTE\*/);
  });

  it("a legenda nunca passa do teto: corta a lista de nomes antes de qualquer número", () => {
    const muitos = { ...s, validacao: Array.from({ length: 80 }, (_, i) => `id${i}`), nomesValidacao: Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`id${i}`, { nome: `Pessoa Número ${i}`, meta: null }])) };
    const t = textoWhatsapp(muitos, { leituraFunil: "x".repeat(250), alertaSdrs: null, pessoas: {} }, "abc");
    expect(t.length).toBeLessThanOrEqual(TETO_LEGENDA);
    expect(t).toContain("Matrículas: *6*");
    expect(t).toMatch(/e mais \d+\./);
  });

  it("alerta ao TI", () => {
    expect(textoAlerta({ tipo: "diario", de: "2026-11-27", ate: "2026-11-27" }, "Não saiu até 14:00.", "abc"))
      .toBe("⚠️ *Relatório do time (diário de 27/11/2026) com problema*\n\nNão saiu até 14:00.\n\nhttps://sistemappgvet.ppgeducacao.site/gestao-comercial/relatorio-time/abc");
  });

  it("resultado do envio: só 4xx (recusou) pode repetir; 5xx e tempo esgotado ficam incertos", () => {
    expect(classificarEnvio({ status: 200 })).toBe("ok");
    expect(classificarEnvio({ status: 400 })).toBe("falhou");
    expect(classificarEnvio({ status: 401 })).toBe("falhou");
    expect(classificarEnvio({ status: 500 })).toBe("incerto");
    expect(classificarEnvio({ status: 502 })).toBe("incerto");
    expect(classificarEnvio({ erro: { name: "AbortError", message: "The signal has been aborted" } })).toBe("incerto");
    expect(classificarEnvio({ erro: { name: "TypeError", message: "error sending request: connection refused" } })).toBe("falhou");
    expect(classificarEnvio({ erro: { name: "TypeError", message: "dns error: failed to lookup address" } })).toBe("falhou");
    expect(classificarEnvio({ erro: { name: "TypeError", message: "connection reset by peer" } })).toBe("incerto");
  });

  it("texto do PDF só com o que a Helvetica tem (um símbolo estragava a linha inteira)", () => {
    expect(paraPdf("conversão → 33,33% ≥ meta — ok “sim” 😀 ✓")).toBe("conversão -> 33,33% >= meta - ok \"sim\"  ");
    expect(paraPdf("Ação · São João Ñ ç")).toBe("Ação · São João Ñ ç");
  });

  it("a entrada da IA leva só quem tem cartão, sem telefone nem e-mail", () => {
    const e = entradaIa(s);
    expect(e.pessoas.map((p) => p.nome)).toEqual(["Adones", "João Pedro", "Leticia Carolina", "Ana Ligia", "Brenda Aparecida", "Flávia"]);
    expect(e.zerados_sem_atividade).toEqual([
      { nome: "Suéli", papel: "vendedor", leads_recebidos: 89 },
      { nome: "Hallana", papel: "sdr", leads_recebidos: 0 },
      { nome: "Jaine De Quadros", papel: "vendedor", leads_recebidos: 0 },
    ]);
    expect(JSON.stringify(e)).not.toMatch(/@|telefone|whatsapp/i);
  });

  it("a resposta da IA: id desconhecido sai, travessão some, texto longo é cortado", () => {
    const adones = s.pessoas[0].id;
    const r = lerTextosIa({
      leitura_funil: "Funil — comparecimento fraco.",
      alerta_sdrs: "",
      pessoas: [
        { id: adones, leitura: "Volume bom — conversão estável.", sugestao: "x".repeat(400) },
        { id: "intruso", leitura: "não deveria entrar", sugestao: "nem isso" },
      ],
    }, s, limparSaidaIA);
    expect(r.leituraFunil).toBe("Funil, comparecimento fraco.");
    expect(r.alertaSdrs).toBeNull();
    expect(Object.keys(r.pessoas)).toEqual([adones]);
    expect(r.pessoas[adones].leitura).toBe("Volume bom, conversão estável.");
    expect(r.pessoas[adones].sugestao.length).toBeLessThanOrEqual(261);
  });

  it("resposta fora do formato vira erro (o relatório sai sem os textos da IA)", () => {
    expect(() => lerTextosIa({ texto: "oi" }, s, limparSaidaIA)).toThrow(/formato/);
  });
});

describe("quadro vendedor a vendedor (pedido do Welinton, 01/12)", () => {
  it("cores e tolerâncias do quadro manual de 30/11 (mesmos casos da imagem)", () => {
    // Suéli: 55,74% -> 53,33% em 15 min caiu 2,41 pontos: piorou.
    expect(compararValores(55.74, 53.33, REGRAS_QUADRO.r15)).toBe("piorou");
    // Wellyngton: 85,19% -> 87,22% (2,03 pontos): dentro dos 2 pontos? Não, passa: melhorou.
    expect(compararValores(85.19, 87.22, REGRAS_QUADRO.r15)).toBe("melhorou");
    expect(compararValores(69.71, 68.39, REGRAS_QUADRO.r15)).toBe("igual");
    // Sem resposta em 24 h: menor é melhor (Amanda 7,59% -> 4,81%).
    expect(compararValores(7.59, 4.81, REGRAS_QUADRO.sem24)).toBe("melhorou");
    expect(compararValores(11.31, 14.19, REGRAS_QUADRO.sem24)).toBe("piorou");
    // Médias: 5% de tolerância (Lucas 5,16 -> 5,03 é igual; Adones 5,20 -> 5,00 também).
    expect(compararValores(5.16, 5.03, REGRAS_QUADRO.msgLead)).toBe("igual");
    expect(compararValores(5.2, 5.0, REGRAS_QUADRO.msgLead)).toBe("igual");
    expect(compararValores(4.65, 5.93, REGRAS_QUADRO.msgLead)).toBe("melhorou");
    // Agenda própria: Letícia 15,38% -> 62,50%.
    expect(compararValores(15.38, 62.5, REGRAS_QUADRO.agendaPropria)).toBe("melhorou");
    // Pontos: 0,2 de tolerância, sem erro de ponto flutuante (5,60 -> 5,80 fica igual).
    expect(compararValores(5.6, 5.8, REGRAS_QUADRO.pontos)).toBe("igual");
    expect(compararValores(5.6, 5.81, REGRAS_QUADRO.pontos)).toBe("melhorou");
    // Vendas: qualquer diferença pinta; sem o número de antes, não compara.
    expect(compararValores(4, 5, REGRAS_QUADRO.vendas)).toBe("melhorou");
    expect(compararValores(5, 5, REGRAS_QUADRO.vendas)).toBe("igual");
    expect(compararValores(null, 5, REGRAS_QUADRO.vendas)).toBeNull();
  });

  it("compara com a semana anterior, ou com o dia útil anterior (segunda volta à sexta)", () => {
    expect(periodoAnterior("semanal", "2026-11-25", "2026-12-01")).toMatchObject({ de: "2026-11-18", ate: "2026-11-24", rotulo: "a semana anterior (18/11 a 24/11)" });
    expect(periodoAnterior("diario", "2026-11-30", "2026-11-30")).toMatchObject({ de: "2026-11-27", ate: "2026-11-27", rotulo: "o dia útil anterior (sexta, 27/11)" });
    expect(periodoAnterior("diario", "2026-11-27", "2026-11-27")).toMatchObject({ de: "2026-11-26", ate: "2026-11-26" });
  });

  const s = montarSnapshot(dadosSemana(), "semanal");
  const { atual, anterior } = comparativoSemana();

  it("semanal: as mesmas pessoas e na mesma ordem da tabela de vendedores", () => {
    const q = montarQuadro(s, atual, anterior);
    expect(q.linhas.map((l) => l.id)).toEqual(s.vendedores.linhas.map((l) => l.id));
    expect(q.anterior.rotulo).toBe("a semana anterior (11/11 a 17/11)");
    expect(q.comSem24).toBe(true);
    const adones = q.linhas.find((l) => l.id === V("1"))!;
    const tabela = s.vendedores.linhas.find((l) => l.id === V("1"))!;
    // Vendas e pontos do período são os da própria tabela/meta (nunca dois números no mesmo PDF).
    expect(adones.vendas).toEqual({ agora: tabela.matriculas, antes: 3, cor: "melhorou" });
    expect(adones.pontos).toMatchObject({ agora: 6, antes: 4.3, cor: "melhorou", meta: 8 });
    expect(adones.r15).toEqual({ agora: 57.67, antes: 50, cor: "melhorou" });
    expect(adones.sem24).toEqual({ agora: 15.63, antes: 20, cor: "melhorou" });
    expect(adones.conversaDia).toEqual({ agora: 28, antes: 20, cor: "melhorou" });
    expect(adones.msgLead.cor).toBe("igual");
    expect(adones.audiosDia).toEqual({ agora: 51.67, antes: 40, cor: "melhorou" });
    expect(adones.agendaPropria).toEqual({ agora: 33.33, antes: 20, cor: "melhorou" });
  });

  it("base pequena mostra o número sem cor; quem não estava no período anterior vende 0 e o resto fica sem 'era'", () => {
    const q = montarQuadro(s, atual, anterior);
    const leticia = q.linhas.find((l) => l.id === V("2"))!;
    expect(leticia.r15).toEqual({ agora: 100, antes: 60, cor: null }); // 2 vezes no período
    expect(leticia.agendaPropria).toEqual({ agora: 15.38, antes: 0, cor: null }); // 2 reuniões antes
    const jp = q.linhas.find((l) => l.id === V("4"))!;
    expect(jp.vendas.antes).toBe(0);
    expect(jp.r15).toEqual({ agora: 66.03, antes: null, cor: null });
  });

  it("cadastrado depois do período anterior: nenhum 'era'", () => {
    const q = montarQuadro(s, atual, anterior, { criadoEm: new Map([[V("5"), "2026-11-20"]]) });
    const ana = q.linhas.find((l) => l.id === V("5"))!;
    expect([ana.vendas.antes, ana.r15.antes, ana.conversaDia.antes, ana.agendaPropria.antes]).toEqual([null, null, null, null]);
    expect(ana.r15.cor).toBeNull();
    // A data de cadastro vem das metas da foto (comercial_relatorio_time_dados).
    expect(criadoEmDasMetas(dadosSemana()).get(V("9"))).toBe("2026-11-26");
  });

  it("diário: sem a coluna de 24 horas e com os pontos da semana até agora, sem comparar", () => {
    const d = dadosSemana({ periodo: { de: "2026-11-27", ate: "2026-11-27" } });
    const sd = montarSnapshot(d, "diario");
    const q = montarQuadro(sd, atual, anterior);
    expect(q.anterior.rotulo).toBe("o dia útil anterior (quinta, 26/11)");
    expect(q.comSem24).toBe(false);
    expect(colunasQuadro(q).map((c) => c.chave)).not.toContain("sem24");
    const adones = q.linhas.find((l) => l.id === V("1"))!;
    expect(adones.pontos).toMatchObject({ agora: 6, antes: null, cor: null });
    const cel = colunasQuadro(q).find((c) => c.chave === "pontos")!.celula(adones);
    expect(cel).toEqual({ valor: "6,00", embaixo: "meta 8,00", cor: null });
  });

  it("diário: o 'era' das vendas é o da FOTO do diário anterior; sem ela, o número aparece sem cor", () => {
    const sd = montarSnapshot(dadosSemana({ periodo: { de: "2026-11-27", ate: "2026-11-27" } }), "diario");
    const tabela = sd.vendedores.linhas.find((l) => l.id === V("1"))!;
    // Sem a foto anterior: o Desempenho recalculado um dia depois tem mais vendas aprovadas.
    const semFoto = montarQuadro(sd, atual, anterior).linhas.find((l) => l.id === V("1"))!;
    expect(semFoto.vendas).toEqual({ agora: tabela.matriculas, antes: 3, cor: null });
    // Com a foto: o mesmo número que o Welinton recebeu no dia anterior, e compara.
    const comFoto = montarQuadro(sd, atual, anterior, { vendasAntes: new Map([[V("1"), tabela.matriculas + 1]]) });
    expect(comFoto.linhas.find((l) => l.id === V("1"))!.vendas).toEqual({ agora: tabela.matriculas, antes: tabela.matriculas + 1, cor: "piorou" });
    // Quem não estava na foto anterior vendeu 0 naquele dia.
    expect(comFoto.linhas.find((l) => l.id === V("4"))!.vendas.antes).toBe(0);
  });

  it("célula: número de cima, 'era' embaixo, duas casas; igual não pinta", () => {
    const q = montarQuadro(s, atual, anterior);
    const adones = q.linhas.find((l) => l.id === V("1"))!;
    const col = (k: string) => colunasQuadro(q).find((c) => c.chave === k)!;
    expect(col("r15").celula(adones)).toEqual({ valor: "57,67%", embaixo: "era 50,00%", cor: "melhorou" });
    expect(col("pontos").celula(adones)).toEqual({ valor: "6,00", embaixo: "era 4,30 · meta 8,00", cor: "melhorou" });
    expect(col("msgLead").celula(adones).cor).toBeNull();
    const jp = q.linhas.find((l) => l.id === V("4"))!;
    expect(col("r15").celula(jp).embaixo).toBe("era \u2014");
    expect(colunasQuadro(q).map((c) => c.titulo)).toEqual([
      "Vendas", "Pontos da semana", "Resposta em 15 min", "Sem resposta em 24 h", "Leads com conversa por dia", "Mensagens por lead", "Áudios por dia", "Agenda própria",
    ]);
  });
});

describe("PDF", () => {
  // jspdf no Node é CJS: o nome pode vir no namespace ou no default (padrão do cronograma).
  // deno-lint-ignore no-explicit-any
  const ns = jspdfMod as any;
  const deps = { jsPDF: ns.jsPDF ?? ns.default?.jsPDF ?? ns.default, autoTable };
  const textoDoPdf = (bytes: Uint8Array) => new TextDecoder("latin1").decode(bytes);

  it("semanal: as cinco partes, com a validação de quem ficou abaixo", () => {
    const s = montarSnapshot(dadosSemana(), "semanal");
    const ia = { leituraFunil: "Leitura do funil de teste.", alertaSdrs: null, pessoas: { [s.pessoas[0].id]: { leitura: "Leitura de teste.", sugestao: "Sugestão de teste." } } };
    const pdf = renderRelatorioPdf(deps, s, ia, { geradoEm: new Date(Date.UTC(2026, 10, 25, 12, 0)), comprimir: false, relatorioUrl: "https://x/abc" });
    const t = textoDoPdf(pdf.bytes);
    expect(pdf.paginas).toBeGreaterThanOrEqual(2);
    expect(pdf.nomeArquivo).toBe("Relatorio do time - semanal - 18-11 a 24-11.pdf");
    for (const trecho of ["Relat", "1. Dados gerais", "2. Vendedores", "3. SDRs", "4. Raio-x individual", "5. Valida", "Adones", "Sem atividade no per"]) {
      expect(t).toContain(trecho);
    }
    // A Helvetica do PDF não tem o travessão: valor ausente sai como hífen.
    expect(t).not.toContain("\u2014");
  });

  it("semanal com o quadro vendedor a vendedor, depois das tabelas dos vendedores", () => {
    const s = montarSnapshot(dadosSemana(), "semanal");
    const { atual, anterior } = comparativoSemana();
    s.quadro = montarQuadro(s, atual, anterior);
    const t = textoDoPdf(renderRelatorioPdf(deps, s, null, { geradoEm: new Date(), comprimir: false }).bytes);
    // O PDF escapa os parênteses das strings: procura sem eles.
    const i = t.indexOf("Vendedor a vendedor, contra a semana anterior");
    expect(i).toBeGreaterThan(t.indexOf("2. Vendedores"));
    expect(i).toBeLessThan(t.indexOf("3. SDRs"));
    for (const trecho of ["Resposta em 15 min", "Agenda pr", "57,67%", "era 50,00%", "era 4,30 \u00b7 meta 8,00", "Verde melhorou"]) {
      expect(t).toContain(trecho);
    }
    expect(t).not.toContain("\u2014");
  });

  it("diário: sem a parte de validação; sem IA, avisa que os textos ficaram de fora", () => {
    const d = dadosSemana({ periodo: { de: "2026-11-27", ate: "2026-11-27" } });
    d.vendedores_extras.periodo = { de: "2026-11-27", ate: "2026-11-27" };
    const s = montarSnapshot(d, "diario");
    const t = textoDoPdf(renderRelatorioPdf(deps, s, null, { geradoEm: new Date(), comprimir: false }).bytes);
    expect(t).not.toContain("5. Valida");
    expect(t).toContain("Indispon");
  });
});
