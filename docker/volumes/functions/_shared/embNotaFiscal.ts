// Nota fiscal e comprovante do Programa de Embaixadores (10/12/2026). Peças puras (sem Deno nem rede):
// as edges emb-cadastro-publico (o embaixador manda a nota) e emb-acessos (a equipe anexa o comprovante)
// usam, e os testes do front importam direto daqui. Ver docs/Embaixadores.md → "Nota fiscal e comprovante".

export const LIMITE_ARQUIVO_BYTES = 10 * 1024 * 1024;
const MINIMO_ARQUIVO_BYTES = 200;

export type TipoArquivo = "pdf" | "xml" | "jpg" | "png";
/** A nota pode vir em PDF, XML da NF-e ou foto; o comprovante, em PDF ou foto. */
export const TIPOS_NF: readonly TipoArquivo[] = ["pdf", "xml", "jpg", "png"];
export const TIPOS_COMPROVANTE: readonly TipoArquivo[] = ["pdf", "jpg", "png"];

const MIME_DO_TIPO: Record<TipoArquivo, string> = {
  pdf: "application/pdf", xml: "application/xml", jpg: "image/jpeg", png: "image/png",
};
const TIPO_DO_MIME: Record<string, TipoArquivo> = {
  "application/pdf": "pdf", "application/xml": "xml", "text/xml": "xml", "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png",
};

export interface ArquivoRecebido {
  tipo: TipoArquivo;
  mime: string;
  bytes: Uint8Array;
}

const comeca = (b: Uint8Array, assinatura: number[]) => assinatura.every((x, i) => b[i] === x);

/** O conteúdo bate com o tipo declarado? (o navegador manda o mime pela extensão; aqui vale o arquivo). */
function conteudoConfere(tipo: TipoArquivo, b: Uint8Array): boolean {
  if (tipo === "pdf") return comeca(b, [0x25, 0x50, 0x44, 0x46]); // %PDF
  if (tipo === "png") return comeca(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (tipo === "jpg") return comeca(b, [0xff, 0xd8, 0xff]);
  // XML da NF-e: texto que começa por "<" (com ou sem BOM). Sem script nem XHTML: o arquivo é servido por
  // link assinado e um XML com XHTML (ou com folha XSL, que gera HTML) rodaria script no domínio da API.
  const inicio = new TextDecoder("utf-8", { fatal: false }).decode(b.subarray(0, Math.min(b.length, 200_000)));
  const texto = inicio.replace(/^﻿/, "").trimStart();
  if (!texto.startsWith("<")) return false;
  return !/<\s*script|xhtml|javascript:|<\s*!entity|<\s*!doctype|xml-stylesheet/i.test(texto);
}

/** Data URL do arquivo → bytes conferidos (tipo, tamanho e assinatura do conteúdo); null se não serve. */
export function arquivoDoDataUrl(dataUrl: string | undefined | null, aceitos: readonly TipoArquivo[]): ArquivoRecebido | null {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl ?? "").trim());
  if (!m) return null;
  const tipo = TIPO_DO_MIME[m[1].toLowerCase()];
  if (!tipo || !aceitos.includes(tipo)) return null;
  const base64 = m[2].replace(/\s+/g, "");
  if (Math.floor((base64.length * 3) / 4) > LIMITE_ARQUIVO_BYTES + 4) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  } catch {
    return null; // base64 quebrado: trata como arquivo inválido
  }
  if (bytes.length < MINIMO_ARQUIVO_BYTES || bytes.length > LIMITE_ARQUIVO_BYTES) return null;
  if (!conteudoConfere(tipo, bytes)) return null;
  return { tipo, mime: MIME_DO_TIPO[tipo], bytes };
}

/** "2026-11" ou "2026-11-01" → "2026-11-01"; qualquer outra coisa → null. */
export function mesDoPedido(valor: unknown): string | null {
  const m = /^(\d{4})-(\d{2})(?:-01)?$/.exec(String(valor ?? "").trim());
  if (!m) return null;
  const ano = Number(m[1]);
  const mes = Number(m[2]);
  if (ano < 2026 || ano > 2100 || mes < 1 || mes > 12) return null;
  return `${m[1]}-${m[2]}-01`;
}

/** Caminho no bucket emb-docs — o banco confere o mesmo formato (emb_pagamento_nf_recebida / _aplicar). */
export const caminhoDaNota = (embaixadorId: string, mes: string, quando: number, tipo: TipoArquivo) =>
  `${embaixadorId}/nf-${mes.slice(0, 7)}-${quando}.${tipo}`;
export const caminhoDoComprovante = (embaixadorId: string, mes: string, quando: number, tipo: TipoArquivo) =>
  `${embaixadorId}/comprovante-${mes.slice(0, 7)}-${quando}.${tipo}`;

/** Erro das funções emb_pagamento_* → status HTTP. A mensagem delas já é para gente ler. */
export function statusDoErroDoBanco(codigo: string | undefined | null): number {
  switch (codigo) {
    case "PT409": return 409;
    case "22023": return 400;
    case "42501": return 403;
    case "P0002": return 404;
    default: return 500;
  }
}

const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
/** "2026-11-01" → "novembro de 2026". */
export function rotuloDoMes(mes: string): string {
  const [a, m] = mes.split("-").map(Number);
  return `${MESES[(m || 1) - 1]} de ${a}`;
}

/** 450 → "R$ 450,00" (sempre 2 casas). */
export function reais(valor: number | string | null | undefined): string {
  const n = Number(valor ?? 0);
  return `R$ ${(Number.isFinite(n) ? n : 0).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** E-mail ao embaixador quando a equipe recusa a nota ou registra o pagamento. */
export function emailDoPagamento(p: {
  nome: string; mes: string; valor: number | string; situacao: "pago" | "recusada"; motivo?: string | null; pagoEm?: string | null; link: string;
}) {
  const rotulo = rotuloDoMes(p.mes);
  const valor = reais(p.valor);
  const dataPago = p.pagoEm && /^\d{4}-\d{2}-\d{2}/.test(p.pagoEm) ? p.pagoEm.slice(0, 10).split("-").reverse().join("/") : null;
  const assunto = p.situacao === "pago"
    ? `Pagamento de ${rotulo} feito — Programa de Embaixadores PPGVET`
    : `Precisamos de outra nota fiscal de ${rotulo} — Programa de Embaixadores PPGVET`;
  const corpo = p.situacao === "pago"
    ? `O pagamento de <strong>${esc(rotulo)}</strong> (${esc(valor)}) foi feito${dataPago ? ` em ${esc(dataPago)}` : ""}. O comprovante está no seu painel, na aba Financeiro.`
    : `A nota fiscal de <strong>${esc(rotulo)}</strong> (${esc(valor)}) não pôde seguir para pagamento.${p.motivo?.trim() ? ` Motivo: <em>${esc(p.motivo.trim())}</em>${/[.!?…]$/.test(p.motivo.trim()) ? "" : "."}` : ""} Mande uma nova nota pelo seu painel, na aba Financeiro.`;
  const botao = p.situacao === "pago" ? "Ver o comprovante" : "Enviar nova nota";
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;font-size:14px;color:#1f2937;line-height:1.55;max-width:520px">
  <p style="margin:0 0 12px">Olá, ${esc(p.nome)}.</p>
  <p style="margin:0 0 18px">${corpo}</p>
  <p style="margin:0 0 18px"><a href="${esc(p.link)}" style="display:inline-block;padding:10px 18px;background:#7B2D7E;color:#fff;text-decoration:none;border-radius:8px;font-weight:600">${botao}</a></p>
  <p style="margin:0;font-size:12px;color:#6b7280">PPGVET Educação · Programa de Embaixadores</p>
</div>`;
  const textoCorpo = corpo.replace(/<[^>]+>/g, "");
  return { assunto, html, texto: `${assunto}\n\n${textoCorpo}\n\n${p.link}` };
}
