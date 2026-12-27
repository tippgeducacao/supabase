import { describe, expect, it } from "vitest";
import { lerNumeros, numerosDevidos, pct, textoGeral, textoPorPessoa } from "./numerosDia.ts";

// A saída de comercial_numeros_periodo em 22/12/2026 (terça), sem nomes completos.
const DIA_22 = {
  periodo: { de: "2026-12-22", ate: "2026-12-22" },
  jornada: { chegaram: 211, reunioes: 67, avaliadas: 54, compareceram: 31, convertidas: 7 },
  safra: { leads: 211, agendaram: 19, compareceram: 10, converteram: 3 },
  origens: { google: 3, metaads: 102, sem_utm: 22, link_bio: 8, organico: 60, indicacao: 16 },
  quadro: [
    { quem: "vendedor", idade: "ate_60", vendas: 2, geradas: 7, marcadas: 8, compareceram: 3 },
    { quem: "ia", idade: "mais_60", vendas: 0, geradas: 8, marcadas: 13, compareceram: 3 },
    { quem: "vendedor", idade: "mais_60", vendas: 2, geradas: 4, marcadas: 3, compareceram: 3 },
    { quem: "sdr", idade: "mais_60", vendas: 0, geradas: 4, marcadas: 5, compareceram: 1 },
    { quem: "sdr", idade: "ate_60", vendas: 1, geradas: 7, marcadas: 11, compareceram: 6 },
    { quem: "ia", idade: "ate_60", vendas: 2, geradas: 20, marcadas: 27, compareceram: 15 },
  ],
  sdrs: [
    { sdr_id: "cap", nome: "Bia", ativo: true, organicos_cadastrados: 9, indicacoes_cadastradas: 0, agendamentos: 0, comparecimentos: 0, matriculas: 0, leads_contatados_whatsapp: 8, mensagens_humanas_enviadas: 51 },
    { sdr_id: "rea", nome: "Val", ativo: true, organicos_cadastrados: 0, indicacoes_cadastradas: 0, agendamentos: 2, comparecimentos: 1, matriculas: 0, leads_contatados_whatsapp: 37, mensagens_humanas_enviadas: 120 },
    { sdr_id: "ind", nome: "Jo", ativo: true, organicos_cadastrados: 0, indicacoes_cadastradas: 0, agendamentos: 10, comparecimentos: 4, matriculas: 0, leads_contatados_whatsapp: 45, mensagens_humanas_enviadas: 188 },
    { sdr_id: "par", nome: "Lu", ativo: true, organicos_cadastrados: 0, indicacoes_cadastradas: 0, agendamentos: 0, comparecimentos: 0, matriculas: 0, leads_contatados_whatsapp: 0, mensagens_humanas_enviadas: 0 },
    { sdr_id: "sai", nome: "Saiu", ativo: false, organicos_cadastrados: 0, indicacoes_cadastradas: 0, agendamentos: 0, comparecimentos: 0, matriculas: 0, leads_contatados_whatsapp: 0, mensagens_humanas_enviadas: 0 },
    { sdr_id: "ia", nome: "IA SDR", ativo: true, organicos_cadastrados: 0, indicacoes_cadastradas: 0, agendamentos: 40, comparecimentos: 18, matriculas: 4, leads_contatados_whatsapp: 0, mensagens_humanas_enviadas: 0 },
  ],
  reunioes_por_sdr: [
    { sdr_id: "rea", novas: 1, reativadas: 2 },
    { sdr_id: "ind", novas: 4, reativadas: 2 },
    { sdr_id: "ia", novas: 20, reativadas: 8 },
  ],
  funcoes_sdr: [
    { sdr_id: "cap", funcao: "captacao" }, { sdr_id: "rea", funcao: "reativacao" }, { sdr_id: "ia", funcao: "automacao" },
  ],
};
const P = { ini: "2026-12-22", fim: "2026-12-22" };

describe("números do comercial: quando sai", () => {
  it("terça às 8h sai o dia anterior; ao meio-dia não sai nada", () => {
    expect(numerosDevidos("2026-12-22", 8)).toEqual({ dia: { ini: "2026-12-21", fim: "2026-12-21" }, semana: null });
    expect(numerosDevidos("2026-12-22", 12)).toEqual({ dia: null, semana: null });
  });
  it("segunda traz sábado e domingo; domingo não sai", () => {
    expect(numerosDevidos("2026-12-28", 8).dia).toEqual({ ini: "2026-12-26", fim: "2026-12-27" });
    expect(numerosDevidos("2026-12-27", 8).dia).toBeNull();
  });
  it("quarta: o dia às 8h e a semana (quarta a terça) do meio-dia às 19h59", () => {
    expect(numerosDevidos("2026-12-23", 8)).toEqual({ dia: { ini: "2026-12-22", fim: "2026-12-22" }, semana: null });
    expect(numerosDevidos("2026-12-23", 12).semana).toEqual({ ini: "2026-12-16", fim: "2026-12-22" });
    expect(numerosDevidos("2026-12-23", 19).semana).not.toBeNull();
    expect(numerosDevidos("2026-12-23", 20).semana).toBeNull();
    expect(numerosDevidos("2026-12-24", 12).semana).toBeNull();
  });
});

describe("números do comercial: o geral", () => {
  const d = lerNumeros(DIA_22);
  it("os quadros somam o mesmo que o painel (67 reuniões, 31 comparecidas, 7 vendas)", () => {
    const soma = (campo: "marcadas" | "compareceram" | "vendas" | "geradas") =>
      (["ate_60", "mais_60"] as const).flatMap((i) => (["vendedor", "sdr", "ia"] as const).map((q) => d.quadro[i][q][campo])).reduce((a, b) => a + b, 0);
    expect(soma("marcadas")).toBe(d.reunioes);
    expect(soma("compareceram")).toBe(d.compareceram);
    expect(soma("vendas")).toBe(d.vendas);
    expect(soma("geradas")).toBe(50);
  });
  it("texto com as contas e sem nome de pessoa", () => {
    const t = textoGeral(P, d, "dia");
    expect(t).toContain("Terça, 22/12");
    expect(t).toContain("Chegaram: *211*");
    expect(t).toContain("Captados pelo time (orgânico e indicação): *76*");
    expect(t).toContain("Marcaram reunião: *19* (9,00% dos que chegaram)");
    expect(t).toContain("*Reuniões marcadas no dia: 50*");
    expect(t).toContain("Lead até 60 dias: *34* (vendedor 7 · SDR 7 · IA 20)");
    expect(t).toContain("Reativação, lead com mais de 60 dias: *16* (vendedor 4 · SDR 4 · IA 8)");
    expect(t).toContain("Compareceram: *31* (57,41% das 54 avaliadas)");
    expect(t).toContain("Conversão da reunião: *22,58%*");
    expect(t).toContain("Conversão geral (vendas ÷ leads que chegaram): *3,32%*");
    expect(t).toContain("Lead até 60 dias: *24/5* (vendedor 3/2 · SDR 6/1 · IA 15/2)");
    expect(t).toContain("Lead com mais de 60 dias: *7/2* (vendedor 3/2 · SDR 1/0 · IA 3/0)");
    for (const nome of ["Bia", "Val", "Jo,", "Lu,"]) expect(t).not.toContain(nome);
  });
  it("a semana muda o título e os rótulos", () => {
    const t = textoGeral({ ini: "2026-12-16", fim: "2026-12-22" }, d, "semana");
    expect(t).toContain("*Números do comercial · semana*");
    expect(t).toContain("16/12 a 22/12");
    expect(t).toContain("*Reuniões marcadas na semana: 50*");
    expect(t).toContain("*Reuniões da semana: 67*");
  });
  it("sem base, o percentual é um traço; nada de arredondar", () => {
    expect(pct(0, 0)).toBe("—");
    expect(pct(1, 3)).toBe("33,33%");
    expect(textoGeral(P, lerNumeros({}), "dia")).toContain("Conversão da reunião: *—*");
  });
  it("lead sem cadastro entra em até 60 dias e quem desconhecido vira vendedor", () => {
    const x = lerNumeros({ quadro: [{ quem: "x", idade: "sem_cadastro", geradas: 2, marcadas: 1, compareceram: 1, vendas: 0 }] });
    expect(x.quadro.ate_60.vendedor).toEqual({ geradas: 2, marcadas: 1, compareceram: 1, vendas: 0 });
  });
});

describe("números do comercial: por pessoa", () => {
  const t = textoPorPessoa(P, lerNumeros(DIA_22));
  it("cada pessoa na sua função, com o que é dela", () => {
    expect(t).toContain("*Reativação*\n• *Val*: marcou 3 reuniões, 2 de reativação (lead com mais de 60 dias); falou com 37 leads em 120 mensagens; reuniões que aconteceram: 2, com 1 comparecimento e 0 matrículas.");
    expect(t).toContain("*Captação*\n• *Bia*: captou 9 leads (9 orgânico e 0 indicação); falou com 8 leads em 51 mensagens.");
    expect(t).toContain("*Função a definir*\n• *Jo*: captou 0 leads (0 orgânico e 0 indicação); marcou 6 reuniões, 2 de reativação");
  });
  it("a IA fica à parte, quem não registrou nada é listado e inativo parado some", () => {
    expect(t).toContain("• IA SDR: marcou 28 reuniões, 8 de reativação.");
    expect(t).toContain("Sem atividade registrada: Lu.");
    expect(t).not.toContain("Saiu");
  });
  it("ordem dos blocos: reativação, captação, a definir, automação", () => {
    const i = (s: string) => t.indexOf(s);
    expect(i("*Reativação*")).toBeLessThan(i("*Captação*"));
    expect(i("*Captação*")).toBeLessThan(i("*Função a definir*"));
    expect(i("*Função a definir*")).toBeLessThan(i("*Automação*"));
  });
  it("período sem ninguém avisa", () => {
    expect(textoPorPessoa(P, lerNumeros({}))).toContain("Ninguém do time com atividade registrada no período.");
  });
  it("fim de semana: o time inteiro parado não vira lista de nomes", () => {
    const parado = { ...DIA_22, reunioes_por_sdr: [], sdrs: DIA_22.sdrs.map((x) => ({ sdr_id: x.sdr_id, nome: x.nome, ativo: x.ativo })) };
    const fds = textoPorPessoa({ ini: "2026-12-26", fim: "2026-12-27" }, lerNumeros(parado));
    expect(fds).toContain("Ninguém do time com atividade registrada no período.");
    expect(fds).not.toContain("Sem atividade registrada:");
  });
});
