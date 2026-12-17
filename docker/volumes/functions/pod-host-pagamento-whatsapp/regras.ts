// Regras puras do envio de WhatsApp do pagamento do host (guia de Podcasts v20, Etapa 06).
// Sem import por URL: os testes (vitest) carregam este arquivo direto.

export type AcaoWa = "pedir_nf" | "previa_comprovante" | "comprovante";

export interface ParametroTexto { type: "text"; text: string }

export function ehAcao(v: unknown): v is AcaoWa {
  return v === "pedir_nf" || v === "previa_comprovante" || v === "comprovante";
}

/** Uso do modelo do pedido: quem emite NF recebe pagamento_nf_host; quem não emite, o de recibo. */
export function usoDoPedido(emiteNf: boolean | null | undefined): string {
  return emiteNf === false ? "podcast_pagamento_recibo" : "podcast_pagamento_nf";
}

/** 1234.5 → "1.234,50" (sem "R$": o modelo já escreve "R$ {{3}}"). */
export function valorSemMoeda(v: number): string {
  const n = Number.isFinite(v) ? v : 0;
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function quantidadeEpisodios(n: number): string {
  return n === 1 ? "1 episódio" : `${n} episódios`;
}

export function primeiroNome(nome: string | null | undefined): string {
  const limpo = String(nome ?? "").replace(/^(dr|dra|me|ma|m\.?v|esp|prof|profa)\.?\s+/i, "").trim();
  return limpo.split(/\s+/)[0] || "tudo bem";
}

/** "Mais Rúmen", "Suinocast" → "Mais Rúmen e Suinocast". */
export function juntarPodcasts(nomes: (string | null | undefined)[]): string {
  const u = [...new Set(nomes.map((x) => String(x ?? "").trim()).filter(Boolean))];
  if (u.length === 0) return "PPGVET";
  if (u.length === 1) return u[0];
  return `${u.slice(0, -1).join(", ")} e ${u[u.length - 1]}`;
}

/** A Meta recusa parâmetro com quebra de linha, tab ou 4+ espaços seguidos. */
export function limparParam(s: string): string {
  return String(s).replace(/[\n\r\t]+/g, " ").replace(/ {4,}/g, "   ").trim();
}

export interface DadosEnvio {
  nomeHost: string | null | undefined;
  podcasts: (string | null | undefined)[];
  total: number;
  episodios: number;
}

/** Valor de cada variável conhecida dos modelos de pagamento. */
export function valorDaVariavel(nome: string, d: DadosEnvio): string | null {
  switch (nome) {
    case "nome_host": return primeiroNome(d.nomeHost);
    case "nome_podcast": return juntarPodcasts(d.podcasts);
    case "valor_pagamento": return valorSemMoeda(d.total);
    case "quantidade_episodios": return quantidadeEpisodios(d.episodios);
    default: return null;
  }
}

/** Parâmetros na ordem {{1}}, {{2}}… do mapping do modelo. Variável desconhecida ⇒ vazios. */
export function parametrosPagamento(mapping: unknown, d: DadosEnvio): { params: ParametroTexto[]; vazios: string[] } {
  const m = (mapping && typeof mapping === "object") ? mapping as Record<string, unknown> : {};
  const chaves = Object.keys(m).map(Number).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  const params: ParametroTexto[] = [];
  const vazios: string[] = [];
  for (const k of chaves) {
    const nome = String(m[String(k)] ?? "");
    const v = valorDaVariavel(nome, d);
    if (v == null || v === "") vazios.push(nome || String(k));
    params.push({ type: "text", text: limparParam(v ?? "") });
  }
  return { params, vazios };
}

/** Pagamento pode receber o pedido de nota? */
export function motivoNaoPedirNf(p: { status: string; tarefa_gestor_id: string | null }): string | null {
  if (p.status === "cancelado") return "Pagamento cancelado.";
  if (p.status === "pago") return "Pagamento já está pago.";
  if (!p.tarefa_gestor_id) return "Este pagamento não tem tarefa no Gestor: confirme pelo Controle para gerar a tarefa.";
  return null;
}

export function motivoNaoComprovante(p: { status: string }): string | null {
  if (p.status === "cancelado") return "Pagamento cancelado.";
  return null;
}

const PALAVRAS_COMPROVANTE = /(comprovante|pix|pgto|pagamento|transfer[êe]ncia|ted|dep[óo]sito|banking|recibo de pagamento)/i;
const NAO_E_COMPROVANTE = /(\bnf\b|nota[\s_-]*fiscal|danfe|\.xml(\?|#|$))/i;

export interface ArquivoTarefa { nome: string; url: string; criado_em: string }

/**
 * Entre os anexos da tarefa, o comprovante: o mais novo cujo nome fala em pagamento e que não é a
 * nota fiscal. Sem nome claro, não adivinha (devolve null) — melhor pedir o arquivo do que mandar a NF.
 */
export function escolherComprovanteDaTarefa(arqs: ArquivoTarefa[]): ArquivoTarefa | null {
  const ok = arqs
    .filter((a) => /^https?:\/\//i.test(a.url))
    .filter((a) => PALAVRAS_COMPROVANTE.test(`${a.nome} ${a.url}`) && !NAO_E_COMPROVANTE.test(`${a.nome} ${a.url}`))
    .sort((a, b) => b.criado_em.localeCompare(a.criado_em));
  return ok[0] ?? null;
}

export function nomeDoArquivo(nome: string | null | undefined, url: string): string {
  const n = String(nome ?? "").trim();
  if (n) return n;
  try {
    const ultimo = decodeURIComponent(new URL(url).pathname.split("/").pop() || "");
    return ultimo || "comprovante.pdf";
  } catch {
    return "comprovante.pdf";
  }
}
