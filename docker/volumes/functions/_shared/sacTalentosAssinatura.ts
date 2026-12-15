// Mesma implementação da Central (quizppgvet, _shared/sac/assinatura.ts, contrato v1).
/** Quanto o relógio de quem assinou pode estar longe do de quem confere. */
export const TOLERANCIA_SEGUNDOS = 5 * 60;

const PREFIXO = "whsec_";

function paraBase64(bytes: Uint8Array): string {
  let texto = "";
  for (const b of bytes) texto += String.fromCharCode(b);
  return btoa(texto);
}

function deBase64(texto: string): Uint8Array {
  const bin = atob(texto);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/**
 * Os segredos de um valor de configuração: um, ou dois separados por espaço
 * durante a troca de segredo (§6, "troca de segredo sem parar").
 */
export function segredosDe(valor: string | null | undefined): string[] {
  return (valor ?? "").split(/\s+/).map((s) => s.trim()).filter(Boolean);
}

/** A chave do HMAC: o segredo sem o `whsec_`, decodificado de base64. */
export function chaveDoSegredo(segredo: string): Uint8Array {
  const sem = segredo.startsWith(PREFIXO) ? segredo.slice(PREFIXO.length) : segredo;
  if (!sem) throw new Error("segredo vazio");
  const chave = deBase64(sem);
  if (chave.length < 16) throw new Error("segredo curto demais");
  return chave;
}

/** Um segredo novo, no formato `whsec_<base64 de 32 bytes>`. Só para testes e para quem gera. */
export function gerarSegredo(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return PREFIXO + paraBase64(bytes);
}

async function hmac(chave: Uint8Array, texto: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", chave as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const assinatura = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texto));
  return new Uint8Array(assinatura);
}

/** Uma assinatura `v1,...` de cada segredo, separadas por espaço. */
export async function assinar(
  segredos: string | string[],
  id: string,
  timestamp: number,
  corpo: string,
): Promise<string> {
  const lista = Array.isArray(segredos) ? segredos : segredosDe(segredos);
  if (lista.length === 0) throw new Error("sem segredo");
  const conteudo = `${id}.${timestamp}.${corpo}`;
  const partes: string[] = [];
  for (const s of lista) partes.push(`v1,${paraBase64(await hmac(chaveDoSegredo(s), conteudo))}`);
  return partes.join(" ");
}

/** Os três cabeçalhos de uma tentativa (o timestamp é desta tentativa). */
export async function cabecalhosAssinados(
  segredos: string | string[],
  id: string,
  corpo: string,
  agoraMs: number,
): Promise<Record<string, string>> {
  const timestamp = Math.floor(agoraMs / 1000);
  return {
    "webhook-id": id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": await assinar(segredos, id, timestamp, corpo),
  };
}

function iguais(a: string, b: string): boolean {
  // Tempo constante no tamanho do maior: não dá pista de onde diferem.
  const ta = new TextEncoder().encode(a);
  const tb = new TextEncoder().encode(b);
  let dif = ta.length ^ tb.length;
  const n = Math.max(ta.length, tb.length);
  for (let i = 0; i < n; i++) dif |= (ta[i] ?? 0) ^ (tb[i] ?? 0);
  return dif === 0;
}

export type Conferencia =
  | { ok: true }
  | { ok: false; motivo: "cabecalho_faltando" | "horario_fora" | "assinatura_invalida" | "sem_segredo" };

/**
 * Confere uma chamada recebida (§6): cabeçalhos presentes, horário a menos de 5
 * minutos e alguma das assinaturas do cabeçalho feita com algum dos segredos.
 * Quem recebe responde 401 a qualquer recusa.
 */
export async function conferir(
  segredos: string | string[],
  cabecalhos: { id: string | null; timestamp: string | null; assinatura: string | null },
  corpo: string,
  agoraMs: number,
): Promise<Conferencia> {
  const lista = Array.isArray(segredos) ? segredos : segredosDe(segredos);
  if (lista.length === 0) return { ok: false, motivo: "sem_segredo" };
  const { id, timestamp, assinatura } = cabecalhos;
  if (!id || !timestamp || !assinatura) return { ok: false, motivo: "cabecalho_faltando" };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, motivo: "horario_fora" };
  if (Math.abs(Math.floor(agoraMs / 1000) - Number(timestamp)) > TOLERANCIA_SEGUNDOS) {
    return { ok: false, motivo: "horario_fora" };
  }
  const recebidas = assinatura
    .split(" ")
    .filter((p) => p.startsWith("v1,"))
    .map((p) => p.slice(3));
  if (recebidas.length === 0) return { ok: false, motivo: "assinatura_invalida" };
  const conteudo = `${id}.${timestamp}.${corpo}`;
  let confere = false;
  for (const s of lista) {
    let esperada: string;
    try {
      esperada = paraBase64(await hmac(chaveDoSegredo(s), conteudo));
    } catch {
      continue;
    }
    // Sem sair no primeiro acerto: o tempo não depende de qual confere.
    for (const r of recebidas) if (iguais(esperada, r)) confere = true;
  }
  return confere ? { ok: true } : { ok: false, motivo: "assinatura_invalida" };
}
