// Testes da parte pura da leitura de comprovante. Tudo SINTÉTICO: nenhum ID, linha ou nome
// de pagamento real entra no repositório (os casos reais da O.S. foram conferidos fora dele).
import { describe, expect, it } from "vitest";
import {
  acharCodigoNoTexto,
  acharIdsPix,
  acharLinhasDigitaveis,
  codigoBarrasParaLinha,
  conferirLeitura,
  dataEstaNoTexto,
  ehIdPixValido,
  formatarLinhaDigitavel,
  linhaDigitavelValida,
  nomeEstaNoTexto,
  rotuloForma,
  valorEstaNoTexto,
} from "./comprovantePagamento";

// "E" + ISPB (8) + AAAAMMDDHHmm (12) + 11 alfanuméricos = 32.
const ID_PIX = "E12345678202612042243aBcDeFgHiJk";

/** Boleto sintético: acha o DV geral que torna o código de barras válido. */
function boletoSintetico(): { codigoBarras: string; linha: string } {
  const banco = "999"; // nenhum banco de verdade
  const resto = "1000" + "0000028097" + "1234567890123456789012345"; // fator + valor + campo livre
  for (let dv = 1; dv <= 9; dv++) {
    const cb = `${banco}9${dv}${resto}`;
    const linha = codigoBarrasParaLinha(cb);
    if (linha) return { codigoBarras: cb, linha };
  }
  throw new Error("nenhum DV fechou — o teste está errado");
}

describe("ID Pix", () => {
  it("aceita o formato do Bacen e recusa data impossível ou tamanho errado", () => {
    expect(ID_PIX).toHaveLength(32);
    expect(ehIdPixValido(ID_PIX)).toBe(true);
    expect(ehIdPixValido(ID_PIX.replace("20261204", "20261304"))).toBe(false); // mês 13
    expect(ehIdPixValido(ID_PIX.slice(0, 31))).toBe(false);
    expect(ehIdPixValido(ID_PIX.replace(/^E/, "D"))).toBe(false);
  });

  it("junta o ID quebrado em duas linhas e preserva maiúsculas e minúsculas", () => {
    const texto = `ID da transação\n${ID_PIX.slice(0, 26)}\n${ID_PIX.slice(26)}\nValor R$ 10,00`;
    expect(acharIdsPix(texto)).toEqual([ID_PIX]);
  });

  it("não junta pedaços separados por mais de uma quebra", () => {
    const texto = `${ID_PIX.slice(0, 10)}\n${ID_PIX.slice(10, 20)}\n${ID_PIX.slice(20)}`;
    expect(acharIdsPix(texto)).toEqual([]);
  });

  it("não aceita o ID grudado em outra palavra", () => {
    expect(acharIdsPix(`X${ID_PIX}`)).toEqual([]);
    expect(acharIdsPix(`${ID_PIX}9`)).toEqual([]);
  });
});

describe("linha digitável", () => {
  const { codigoBarras, linha } = boletoSintetico();

  it("converte o código de barras e confere os dígitos verificadores", () => {
    expect(linha).toHaveLength(47);
    expect(linhaDigitavelValida(linha)).toBe(true);
    // Um dígito lido errado reprova a linha inteira.
    const errada = linha.slice(0, 12) + ((Number(linha[12]) + 1) % 10) + linha.slice(13);
    expect(linhaDigitavelValida(errada)).toBe(false);
  });

  it("formata como o banco imprime", () => {
    const f = formatarLinhaDigitavel(linha);
    expect(f).toMatch(/^\d{5}\.\d{5} \d{5}\.\d{6} \d{5}\.\d{6} \d \d{14}$/);
    expect(f.replace(/\D/g, "")).toBe(linha);
  });

  it("acha a linha impressa em duas linhas do comprovante", () => {
    const f = formatarLinhaDigitavel(linha);
    const texto = `Linha digitável: ${f.slice(0, 30)}\n${f.slice(30)}\nPago em 01/12/2026`;
    expect(acharLinhasDigitaveis(texto)).toEqual([linha]);
  });

  it("acha o código de barras (44) e devolve a linha", () => {
    expect(acharLinhasDigitaveis(`Código de barras ${codigoBarras}`)).toEqual([linha]);
  });

  it("não toma a chave de 44 dígitos de uma NF-e por código de barras (moeda ≠ 9)", () => {
    // Módulo 11 do boleto, reescrito aqui para montar um número com o DV geral CERTO: assim
    // quem recusa é a trava da moeda, não o acaso do DV.
    const mod11 = (n: string) => {
      let soma = 0;
      let peso = 2;
      for (let i = n.length - 1; i >= 0; i--) {
        soma += Number(n[i]) * peso;
        peso = peso === 9 ? 2 : peso + 1;
      }
      const dv = 11 - (soma % 11);
      return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
    };
    // 43 dígitos de uma chave de NF-e (cUF 41 + AAMM 2612 + CNPJ + modelo + série + número +
    // emissão + código), com o DV de boleto encaixado na 5ª posição: 44 dígitos, 4ª posição "6".
    const semDv = "412612" + "12345678000190" + "55" + "001" + "000012345" + "1" + "00000000";
    expect(semDv).toHaveLength(43);
    const chave = semDv.slice(0, 4) + mod11(semDv) + semDv.slice(4);
    expect(chave).toHaveLength(44);
    expect(chave[3]).toBe("6");
    expect(codigoBarrasParaLinha(chave)).toBeNull();
    expect(acharLinhasDigitaveis(`Chave de acesso ${chave.replace(/(\d{4})(?=\d)/g, "$1 ")}`)).toEqual([]);
    // Controle: o mesmo número com a moeda 9 e o DV refeito passa — a trava é a moeda.
    const comMoeda = semDv.slice(0, 3) + "9" + semDv.slice(4);
    const boleto = comMoeda.slice(0, 4) + mod11(comMoeda) + comMoeda.slice(4);
    expect(codigoBarrasParaLinha(boleto)).toHaveLength(47);
  });

  it("aceita conta de consumo/tributo (48 dígitos, começa com 8)", () => {
    const cb = "8" + "3" + "6" + "1".repeat(41);
    const l = codigoBarrasParaLinha(cb);
    expect(l).toHaveLength(48);
    expect(linhaDigitavelValida(l)).toBe(true);
    expect(formatarLinhaDigitavel(l)).toMatch(/^(\d{11}-\d ){3}\d{11}-\d$/);
  });
});

describe("conferência contra o texto", () => {
  it("código só vale como token inteiro", () => {
    expect(acharCodigoNoTexto("Agendamento 99887766", "9988")).toBeNull();
    expect(acharCodigoNoTexto("Agendamento 99887766", "99887766")).toBe("99887766");
    expect(acharCodigoNoTexto("Nosso número 000123-4", "0001234")).toBe("000123-4");
  });

  it("documento mascarado sai inteiro, como impresso", () => {
    expect(acharCodigoNoTexto("CPF ***.456.789-** Banco", "456.789", { documento: true })).toBe("***.456.789-**");
  });

  it("data e valor precisam estar impressos", () => {
    const t = "Data do pagamento 04/12/2026 Valor R$ 12.345,67";
    expect(dataEstaNoTexto(t, "2026-12-04")).toBe(true);
    expect(dataEstaNoTexto(t, "2026-12-05")).toBe(false);
    expect(valorEstaNoTexto(t, 12345.67)).toBe(true);
    expect(valorEstaNoTexto(t, 2345.67)).toBe(false);
  });

  it("nome confere sem acento e sem caixa", () => {
    expect(nomeEstaNoTexto("Destinatário: JOÃO DA SILVA LTDA", "João da Silva")).toBe(true);
    expect(nomeEstaNoTexto("Destinatário: JOÃO DA SILVA LTDA", "Maria")).toBe(false);
  });
});

describe("conferirLeitura", () => {
  const textoPix = [
    "Comprovante de Pix",
    "Data e hora 04/12/2026 19:43",
    "Valor R$ 2.500,00",
    "Quem recebeu: EMPRESA EXEMPLO LTDA",
    "CNPJ **.345.678/0001-**",
    "ID da transação",
    ID_PIX.slice(0, 20),
    ID_PIX.slice(20),
  ].join("\n");

  it("Pix: pega o ID do texto e só o que está impresso", () => {
    const r = conferirLeitura(textoPix, {
      tipo_documento: "comprovante",
      forma: "pix",
      pix_id: ID_PIX,
      data_pagamento: "2026-12-04",
      valor_pago: 2500,
      favorecido: "EMPRESA EXEMPLO LTDA",
      favorecido_doc: "345.678/0001",
    });
    expect(r.status).toBe("lido");
    expect(r.dados).toMatchObject({
      forma: "pix",
      pix_id: ID_PIX,
      data_pagamento: "2026-12-04",
      valor_pago: 2500,
      favorecido: "EMPRESA EXEMPLO LTDA",
      favorecido_doc: "**.345.678/0001-**",
    });
  });

  it("a data embutida no ID (UTC) não vira data do pagamento", () => {
    // O ID diz 04/12 22h43 UTC; se a IA devolver outra data que não está impressa, ela cai.
    const r = conferirLeitura(textoPix, { tipo_documento: "comprovante", data_pagamento: "2026-12-05" });
    expect(r.dados.data_pagamento).toBeNull();
    expect(r.descartes.data_pagamento).toBeTruthy();
  });

  it("ID que a IA inventou (não está no texto) não entra", () => {
    const outro = ID_PIX.replace("aBcDe", "zzzzz");
    const r = conferirLeitura("Comprovante\nValor R$ 10,00", { tipo_documento: "comprovante", pix_id: outro });
    expect(r.dados.pix_id).toBeNull();
    expect(r.descartes.pix_id).toBeTruthy();
  });

  it("nota fiscal anexada como comprovante não grava nada", () => {
    const r = conferirLeitura("DANFSe Nota Fiscal de Serviço Valor 100,00", {
      tipo_documento: "nota_fiscal",
      valor_pago: 100,
    });
    expect(r.status).toBe("nao_e_comprovante");
    expect(Object.values(r.dados).every((v) => v === null)).toBe(true);
  });

  it("boleto: linha do texto, agendamento e autenticação conferidos; nosso número não pode ser a linha", () => {
    const { linha } = boletoSintetico();
    const texto = [
      "Comprovante de pagamento de boleto",
      `Linha digitável ${formatarLinhaDigitavel(linha)}`,
      "Número do agendamento 55443322",
      "Autenticação A1B2.C3D4.E5F6",
      "Data do pagamento 01/12/2026",
      "Valor pago 280,97",
    ].join("\n");
    const r = conferirLeitura(texto, {
      tipo_documento: "comprovante",
      forma: "boleto",
      linha_digitavel: formatarLinhaDigitavel(linha),
      num_agendamento: "55443322",
      autenticacao: "A1B2C3D4E5F6",
      nosso_numero: linha,
      data_pagamento: "2026-12-01",
      valor_pago: "280,97",
    });
    expect(r.dados).toMatchObject({
      forma: "boleto",
      linha_digitavel: linha,
      num_agendamento: "55443322",
      autenticacao: "A1B2.C3D4.E5F6",
      nosso_numero: null,
      data_pagamento: "2026-12-01",
      valor_pago: 280.97,
    });
  });

  it("rótulos da forma", () => {
    expect(rotuloForma("pix")).toBe("Pix");
    expect(rotuloForma("transferencia")).toBe("Transferência");
    expect(rotuloForma(null)).toBe("");
  });
});
