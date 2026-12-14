// Leitura de UM comprovante: texto do PDF + IA (Gemini) + conferência.
//
// Sem Deno.env e sem banco de propósito: o index.ts injeta a chave e os modelos, e o mesmo
// código roda fora do servidor para testar contra comprovantes reais.
//
// O caminho:
//   1. PDF com texto  → o texto do próprio PDF é o texto-base (exato, maiúsculas preservadas).
//      Imagem ou PDF escaneado → o texto-base é uma TRANSCRIÇÃO literal feita por um segundo
//      modelo, diferente do que faz a leitura estruturada. São duas leituras independentes:
//      um código só passa se as duas o virem igual.
//   2. Leitura estruturada (JSON) do arquivo inteiro: a IA aponta onde está cada campo.
//   3. `conferirLeitura` guarda só o que está escrito no texto-base (ver comprovantePagamento.ts).
import { extractText, getDocumentProxy } from "npm:unpdf@3.1.0";
import {
  conferirLeitura,
  type LeituraIA,
  type ResultadoConferencia,
} from "../_shared/comprovantePagamento.ts";

export interface ModelosLeitura {
  /** Leitura estruturada (JSON). */
  leitura: string;
  /** Transcrição literal de imagem/PDF escaneado — de preferência um modelo DIFERENTE. */
  transcricao: string;
}

export const MODELOS_PADRAO: ModelosLeitura = {
  leitura: "gemini-2.5-flash",
  transcricao: "gemini-2.5-pro",
};

export interface ResultadoLeitura extends ResultadoConferencia {
  /** "texto_pdf" = conferido contra o texto do PDF; "imagem" = contra a transcrição. */
  leitura: "texto_pdf" | "imagem";
  bruto: {
    modelo_leitura: string;
    modelo_transcricao: string | null;
    leitura_ia: LeituraIA;
    texto_base: string;
    descartes: ResultadoConferencia["descartes"];
  };
}

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const TIMEOUT_MS = 90_000;
/** Menos que isto de letras e números no texto do PDF = PDF escaneado (só imagem). */
const MINIMO_TEXTO_PDF = 40;

export const PROMPT_LEITURA = `Você lê o arquivo anexado a uma despesa de uma empresa brasileira. Normalmente é um COMPROVANTE de pagamento emitido por banco (Pix, boleto, TED, transferência).
Devolva APENAS um JSON válido, sem markdown, exatamente com estas chaves:

{
  "tipo_documento": "comprovante" | "boleto" | "nota_fiscal" | "outro",
  "forma": "pix" | "boleto" | "ted" | "transferencia" | "outro" | null,
  "pix_id": string | null,
  "linha_digitavel": string | null,
  "num_agendamento": string | null,
  "nosso_numero": string | null,
  "autenticacao": string | null,
  "data_pagamento": "AAAA-MM-DD" | null,
  "valor_pago": number | null,
  "favorecido": string | null,
  "favorecido_doc": string | null
}

O que é cada campo:
- tipo_documento: "comprovante" = documento que PROVA um pagamento já feito (Comprovante, Pix enviado, Pagamento efetivado, Transferência realizada). "boleto" = a cobrança para pagar, sem prova de pagamento. "nota_fiscal" = NF-e, NFS-e, DANFE, DANFSe. "outro" = qualquer outra coisa.
- forma: como o dinheiro saiu, segundo o comprovante.
- pix_id: o identificador da transação Pix ("ID da transação", "ID Transação", "Identificador", "End to End", "E2E"). Tem 32 caracteres e começa com a letra E. Copie caractere por caractere, mantendo MAIÚSCULAS e minúsculas. Se estiver quebrado em duas linhas, junte as partes sem espaço.
- linha_digitavel: a linha digitável do boleto ou da conta paga, como impressa.
- num_agendamento: só quando o comprovante tem um campo chamado agendamento (ex.: "Número do agendamento"). Protocolo, NSU, "TRAN" e controle não são agendamento.
- nosso_numero: só o campo "Nosso número", copiado como impresso, com os zeros à esquerda.
- autenticacao: "Autenticação", "Código de autenticação", "Autenticação mecânica" ou "Autenticação bancária", copiado como impresso.
- data_pagamento: a data em que o pagamento foi FEITO ("Data do pagamento", "Pagamento", "Data da transação", "Data e hora", "Data/Hora", "Transferido em", "Realizado", "Efetivado em"). NUNCA use a data de geração/impressão do comprovante ("Gerado em", a data e hora no cabeçalho ou no rodapé da página), nem o vencimento, nem a data que aparece dentro do ID da transação.
- valor_pago: o valor efetivamente pago, em reais, como número com ponto decimal (ex.: 63662.11).
- favorecido: quem RECEBEU o dinheiro ("Destinatário", "Recebedor", "Quem recebeu", "Favorecido", "Beneficiário" no boleto). NUNCA o pagador ("Pagador", "Quem pagou", o "Cliente" da conta).
- favorecido_doc: o CPF ou CNPJ do favorecido EXATAMENTE como impresso, inclusive mascarado (ex.: ***.882.119-** ou **.157.022/0001-**).

Regras:
- Não invente, não deduza e não complete nada. Campo que não está impresso = null.
- Copie os códigos exatamente como impressos.
- Se tipo_documento não for "comprovante", deixe todos os outros campos null.`;

export const PROMPT_TRANSCRICAO = `Transcreva LITERALMENTE todo o texto visível deste documento, linha por linha, na ordem de leitura.
Copie caractere por caractere: mantenha maiúsculas e minúsculas, números, pontuação e símbolos (como *, /, -) exatamente como aparecem.
Não corrija, não traduza, não resuma e não complete nada. Trecho ilegível vira [?].
Devolva só o texto transcrito.`;

function base64(bytes: Uint8Array): string {
  let binario = "";
  const bloco = 0x8000;
  for (let i = 0; i < bytes.length; i += bloco) {
    binario += String.fromCharCode(...bytes.subarray(i, i + bloco));
  }
  return btoa(binario);
}

/** Configuração de "pensamento" de cada família: 2.5 Flash desliga; Pro não deixa (mínimo 128). */
function configPensamento(modelo: string): Record<string, unknown> | undefined {
  if (/^gemini-2\.5-flash/.test(modelo)) return { thinkingBudget: 0 };
  if (/^gemini-2\.5-pro/.test(modelo)) return { thinkingBudget: 128 };
  if (/^gemini-3/.test(modelo)) return { thinkingLevel: "low" };
  return undefined;
}

async function chamarGemini(
  chave: string,
  modelo: string,
  sistema: string,
  arquivo: { mime: string; b64: string },
  json: boolean,
): Promise<string> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const pensamento = configPensamento(modelo);
    const r = await fetch(`${GEMINI_BASE}/${modelo}:generateContent?key=${chave}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: ctrl.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: sistema }] },
        contents: [{ role: "user", parts: [{ inlineData: { mimeType: arquivo.mime, data: arquivo.b64 } }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 8192,
          ...(json ? { responseMimeType: "application/json" } : {}),
          ...(pensamento ? { thinkingConfig: pensamento } : {}),
        },
      }),
    });
    if (!r.ok) throw new Error(`Gemini ${modelo} ${r.status}: ${(await r.text()).slice(0, 300)}`);
    const j = await r.json();
    const cand = j?.candidates?.[0];
    const texto = (cand?.content?.parts ?? [])
      .filter((p: { thought?: boolean }) => !p.thought)
      .map((p: { text?: string }) => p.text ?? "")
      .join("");
    if (!texto.trim()) throw new Error(`Gemini ${modelo} devolveu vazio (${cand?.finishReason ?? "sem motivo"})`);
    return texto;
  } finally {
    clearTimeout(t);
  }
}

function lerJson(texto: string): LeituraIA {
  try {
    return JSON.parse(texto);
  } catch {
    const m = texto.match(/\{[\s\S]*\}/);
    if (m) {
      try { return JSON.parse(m[0]); } catch { /* cai no vazio */ }
    }
  }
  return {};
}

export async function textoDoPdf(bytes: Uint8Array): Promise<string> {
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    const { text } = await extractText(pdf, { mergePages: false });
    return (Array.isArray(text) ? text.join("\n") : String(text ?? "")).trim();
  } catch {
    return "";
  }
}

export function tipoDoArquivo(nome: string, mimeInformado?: string | null): string | null {
  const n = nome.toLowerCase();
  if (n.endsWith(".pdf")) return "application/pdf";
  if (n.endsWith(".png")) return "image/png";
  if (n.endsWith(".jpg") || n.endsWith(".jpeg")) return "image/jpeg";
  if (n.endsWith(".webp")) return "image/webp";
  if (n.endsWith(".heic")) return "image/heic";
  if (n.endsWith(".heif")) return "image/heif";
  if (mimeInformado && /^(application\/pdf|image\/)/.test(mimeInformado)) return mimeInformado;
  return null;
}

export async function lerComprovante(
  bytes: Uint8Array,
  mime: string,
  chave: string,
  modelos: ModelosLeitura = MODELOS_PADRAO,
): Promise<ResultadoLeitura> {
  const arquivo = { mime, b64: base64(bytes) };
  const textoPdf = mime === "application/pdf" ? await textoDoPdf(bytes) : "";
  const temTexto = textoPdf.replace(/[^0-9A-Za-z]/g, "").length >= MINIMO_TEXTO_PDF;

  const [respostaLeitura, transcricao] = await Promise.all([
    chamarGemini(chave, modelos.leitura, PROMPT_LEITURA, arquivo, true),
    temTexto ? Promise.resolve(null) : chamarGemini(chave, modelos.transcricao, PROMPT_TRANSCRICAO, arquivo, false),
  ]);

  const leituraIa = lerJson(respostaLeitura);
  const textoBase = temTexto ? textoPdf : (transcricao ?? "");
  const conferido = conferirLeitura(textoBase, leituraIa);

  return {
    ...conferido,
    leitura: temTexto ? "texto_pdf" : "imagem",
    bruto: {
      modelo_leitura: modelos.leitura,
      modelo_transcricao: temTexto ? null : modelos.transcricao,
      leitura_ia: leituraIa,
      texto_base: textoBase.slice(0, 6000),
      descartes: conferido.descartes,
    },
  };
}
