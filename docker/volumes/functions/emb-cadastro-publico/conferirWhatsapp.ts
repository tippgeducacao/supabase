// Ação conferir_whatsapp (15/12/2026): antes de o embaixador trocar o número em "Meus dados", o painel pergunta
// se o número novo tem WhatsApp, pela mesma linha que manda os avisos (emb_whatsapp_config.wa_conexao_id, a
// linha do TI). Não manda mensagem. Só o embaixador logado chama, com freio por conta, para a consulta não
// virar um verificador de números de terceiros. Ver docs/Embaixadores.md → "Número conferido antes de salvar".

/** Erro do campo WhatsApp no cadastro inicial (ação cadastrar), quando a linha responde que o número não tem WhatsApp. */
export const SEM_WHATSAPP_CADASTRO = "Este número não tem WhatsApp. Confira o DDD e os dígitos.";

/** Mesma régua do banco (emb_portal_perfil_salvar): só dígitos, sem 00, 55 + DDD (11 a 99) + 8 ou 9 dígitos. */
export function whatsappNormalizado(texto: unknown): string | null {
  let d = String(texto ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if (!d.startsWith("55") || (d.length !== 12 && d.length !== 13)) return null;
  if (Number(d.slice(2, 4)) < 11) return null;
  return d;
}

// ── Freio por conta (em memória, por worker): 10 consultas a cada 10 min ────────────────────────────
const JANELA_MS = 10 * 60_000;
export const MAX_CONSULTAS = 10;
const balde = new Map<string, { n: number; ate: number }>();
export function consultaPermitida(contaId: string, agora = Date.now()): boolean {
  if (balde.size > 5000) for (const [k, v] of balde) if (agora > v.ate) balde.delete(k);
  const t = balde.get(contaId);
  if (!t || agora > t.ate) { balde.set(contaId, { n: 1, ate: agora + JANELA_MS }); return true; }
  t.n += 1;
  return t.n <= MAX_CONSULTAS;
}

export type RespostaConferencia =
  | { status: 200; corpo: { ok: true; conferido: true; tem_whatsapp: boolean } }
  | { status: 200; corpo: { ok: true; conferido: false } }
  | { status: 400 | 403 | 429; corpo: { error: string } };

export interface Dependencias {
  /** Pergunta à linha dos avisos; null = não deu para conferir (sem linha, linha fora, resposta estranha). */
  temWhatsapp: (numero: string) => Promise<boolean | null>;
}

export async function conferirWhatsapp(
  emb: { id: string; status: string }, whatsapp: unknown, dep: Dependencias, agora = Date.now(),
): Promise<RespostaConferencia> {
  if (emb.status === "encerrado") {
    return { status: 403, corpo: { error: "A participação foi encerrada: o perfil fica só para consulta." } };
  }
  const numero = whatsappNormalizado(whatsapp);
  if (!numero) return { status: 400, corpo: { error: "WhatsApp com DDD, por exemplo (49) 99999-0000" } };
  if (!consultaPermitida(emb.id, agora)) {
    return { status: 429, corpo: { error: "Muitas conferências seguidas. Espere alguns minutos e tente de novo." } };
  }
  const tem = await dep.temWhatsapp(numero);
  if (tem === null) return { status: 200, corpo: { ok: true, conferido: false } };
  return { status: 200, corpo: { ok: true, conferido: true, tem_whatsapp: tem } };
}
