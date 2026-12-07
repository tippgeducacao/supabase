// "Ver como" (07/12/2026) — regras puras da edge `ver-como`: código do autenticador (TOTP,
// RFC 6238) e o acesso de SOMENTE LEITURA emitido em nome de outra pessoa.
//
// Sem import de Deno nem por URL: roda igual no Deno (edge) e no Node (vitest), só com Web Crypto.
//
// Por que o acesso é seguro (ver docs/SECURITY.md → "Ver como"):
//   - `session_id` aleatório que NÃO existe no GoTrue: ele responde 403 `session_not_found`, então
//     nada de trocar senha/e-mail, e toda edge (que confere quem chama pelo GoTrue) recusa.
//   - claim `ver_como_por`: o porteiro do PostgREST (`seguranca_pre_request`) põe a transação em
//     SOMENTE LEITURA, e o gatilho de `storage.objects` recusa upload/troca/remoção.
//   - vale 30 minutos e pode ser encerrado antes (o `session_id` entra em `seguranca_sessoes_revogadas`).

/** A única conta que usa o "Ver como". Conferida pelo id E pelo e-mail, no servidor. */
export const VER_COMO_DONO_ID = "168d95a3-54fb-4f64-952f-9ddd03860e3a";
export const VER_COMO_DONO_EMAIL = "jose@ppgvet.com";

/**
 * Só no ambiente local (07/12/2026): a edge recusa pedido cuja origem (cabeçalho `Origin`, que o
 * navegador preenche e a página não troca) não seja localhost. Soma-se ao login + autenticador.
 */
export function origemLocal(origem: string | null | undefined): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|[a-z0-9-]+\.localhost)(:\d{1,5})?$/i.test(String(origem ?? ""));
}

/** Quanto dura uma visualização. */
export const VER_COMO_DURACAO_SEG = 30 * 60;
/** Código digitado uma vez libera novas aberturas por 1 h, na mesma sessão do dono. */
export const VER_COMO_LIBERACAO_SEG = 60 * 60;
/** Códigos errados tolerados na janela antes de travar. */
export const VER_COMO_MAX_FALHAS = 5;
export const VER_COMO_JANELA_FALHAS_MIN = 15;

const PERIODO = 30;
const DIGITOS = 6;
const ALFABETO = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Codificar(bytes: Uint8Array): string {
  let bits = 0, valor = 0, saida = "";
  for (const b of bytes) {
    valor = (valor << 8) | b;
    bits += 8;
    while (bits >= 5) {
      saida += ALFABETO[(valor >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) saida += ALFABETO[(valor << (5 - bits)) & 31];
  return saida;
}

export function base32Decodificar(texto: string): Uint8Array {
  const limpo = texto.toUpperCase().replace(/[\s=-]/g, "");
  const saida: number[] = [];
  let bits = 0, valor = 0;
  for (const c of limpo) {
    const i = ALFABETO.indexOf(c);
    if (i < 0) throw new Error("Segredo base32 inválido");
    valor = (valor << 5) | i;
    bits += 5;
    if (bits >= 8) {
      saida.push((valor >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(saida);
}

/** Segredo novo do autenticador: 20 bytes aleatórios (160 bits, o tamanho do HMAC-SHA1). */
export function gerarSegredo(): string {
  return base32Codificar(crypto.getRandomValues(new Uint8Array(20)));
}

export function otpauthUri(segredo: string, conta: string): string {
  const rotulo = encodeURIComponent(`PPGVET Ver como:${conta}`);
  return `otpauth://totp/${rotulo}?secret=${segredo}&issuer=${encodeURIComponent("PPGVET Ver como")}`
    + `&algorithm=SHA1&digits=${DIGITOS}&period=${PERIODO}`;
}

/** Código de 6 dígitos de um passo de 30 s (RFC 6238 com HMAC-SHA1). */
export async function codigoDoPasso(chave: Uint8Array, passo: number): Promise<string> {
  const msg = new Uint8Array(8);
  let resto = passo;
  for (let i = 7; i >= 0; i--) {
    msg[i] = resto & 0xff;
    resto = Math.floor(resto / 256);
  }
  const k = await crypto.subtle.importKey("raw", chave, { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", k, msg));
  const o = h[h.length - 1] & 0x0f;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 10 ** DIGITOS).padStart(DIGITOS, "0");
}

export const passoDe = (agoraSeg: number) => Math.floor(agoraSeg / PERIODO);

/**
 * Confere o código digitado. Aceita o passo atual e um de cada lado (relógio do celular
 * adiantado/atrasado até 30 s). Devolve o passo usado, ou `null`.
 *
 * Anti-repetição: só aceita passo MAIOR que o último aceito, então o mesmo código (ou um
 * anterior) visto por cima do ombro não abre uma segunda visualização.
 */
export async function conferirCodigo(
  segredo: string, codigo: string, agoraSeg: number, ultimoPasso: number,
): Promise<number | null> {
  const digitado = String(codigo ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(digitado)) return null;
  const chave = base32Decodificar(segredo);
  const atual = passoDe(agoraSeg);
  for (const passo of [atual - 1, atual, atual + 1]) {
    if (passo <= ultimoPasso) continue;
    if ((await codigoDoPasso(chave, passo)) === digitado) return passo;
  }
  return null;
}

const b64url = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const textoB64url = (t: string) => b64url(new TextEncoder().encode(t));
const deB64url = (t: string) => {
  const b = t.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(t.length / 4) * 4, "=");
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
};

async function chaveHs256(segredo: string) {
  return crypto.subtle.importKey(
    "raw", new TextEncoder().encode(segredo), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"],
  );
}

export async function assinarJwt(payload: Record<string, unknown>, segredo: string): Promise<string> {
  const corpo = `${textoB64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${textoB64url(JSON.stringify(payload))}`;
  const assinatura = await crypto.subtle.sign("HMAC", await chaveHs256(segredo), new TextEncoder().encode(corpo));
  return `${corpo}.${b64url(new Uint8Array(assinatura))}`;
}

/** Confere a assinatura HS256 e devolve as claims (sem olhar validade: quem chama decide). */
export async function lerJwtAssinado(token: string, segredo: string): Promise<Record<string, unknown> | null> {
  const partes = String(token ?? "").split(".");
  if (partes.length !== 3) return null;
  try {
    const cab = JSON.parse(new TextDecoder().decode(deB64url(partes[0])));
    if (cab?.alg !== "HS256") return null;
    const ok = await crypto.subtle.verify(
      "HMAC", await chaveHs256(segredo), deB64url(partes[2]), new TextEncoder().encode(`${partes[0]}.${partes[1]}`),
    );
    if (!ok) return null;
    return JSON.parse(new TextDecoder().decode(deB64url(partes[1])));
  } catch {
    return null; // token malformado = não assinado por nós
  }
}

export interface AlvoVerComo {
  id: string;
  email: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}

/** Claims do acesso de somente leitura. Mesmo formato de um login normal + `ver_como_por`. */
export function claimsVerComo(p: {
  alvo: AlvoVerComo; quemId: string; sessionId: string; agoraSeg: number; urlSupabase: string;
}): Record<string, unknown> {
  return {
    iss: `${p.urlSupabase.replace(/\/$/, "")}/auth/v1`,
    aud: "authenticated",
    role: "authenticated",
    sub: p.alvo.id,
    email: p.alvo.email ?? "",
    phone: "",
    app_metadata: p.alvo.app_metadata ?? {},
    user_metadata: p.alvo.user_metadata ?? {},
    aal: "aal1",
    amr: [{ method: "ver_como", timestamp: p.agoraSeg }],
    session_id: p.sessionId,
    is_anonymous: false,
    iat: p.agoraSeg,
    exp: p.agoraSeg + VER_COMO_DURACAO_SEG,
    ver_como_por: p.quemId,
  };
}
