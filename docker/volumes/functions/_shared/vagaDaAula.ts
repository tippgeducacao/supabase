// Inscrição e pedido de contato em um toque (dono, 29/12/2026): o botão do convite de aula e o da página de pós na
// campanha levam os dados de quem recebeu, cifrados, depois do `#` (não vai ao servidor nem ao referrer). O site da aula abre com a mesma chave
// (`src/lib/convite.server.ts` de aulagratuitappgvet, paginappgvet e p-gina-ppg) e mostra só partes deles: a pessoa toca em "Confirmar minha vaga".
// A chave sai do secret da porta dos sites (integração `sites` = `CRM_SECRET_SITES` do site): trocou lá, vale aqui.

export interface DadosDaVaga {
  /** A aula (`13-01-27`) ou `DESTINO_POS`. */
  evento: string;
  nome: string;
  email: string;
  whatsapp: string;
  profissao: string | null;
  /** Segundos (epoch). A aula não precisa: a página fecha quando ela começa. */
  validade?: number;
}

/** Qualquer página de pós dos sites da PPGVET e da PPG. */
export const DESTINO_POS = "pos";
export const temLinkDePos = (html: string) => /site\.(ppgvet|ppgeducacao)\.com\.br\/pos-[a-z0-9]+/i.test(html);

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** AES-256-GCM: iv (12 bytes) + texto cifrado + tag. O evento vai dentro: o código de uma aula não abre outra. */
export async function cifrarVaga(d: DadosDaVaga, segredo: string, iv = crypto.getRandomValues(new Uint8Array(12))): Promise<string> {
  const te = new TextEncoder();
  const chave = await crypto.subtle.importKey(
    "raw", await crypto.subtle.digest("SHA-256", te.encode(`vaga-da-aula:v1:${segredo}`)), "AES-GCM", false, ["encrypt"],
  );
  const cifrado = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, chave, te.encode(JSON.stringify([d.evento, d.nome, d.email, d.whatsapp, d.profissao, ...(d.validade ? [d.validade] : [])])),
  ));
  const tudo = new Uint8Array(iv.length + cifrado.length);
  tudo.set(iv);
  tudo.set(cifrado, iv.length);
  return base64url(tudo);
}

/** Só o link da página daquela aula (ou das pós) ganha o código; os outros voltam iguais. */
export function linkComVaga(href: string, evento: string, codigo: string): string {
  try {
    const u = new URL(href);
    const caminho = u.pathname.replace(/\/$/, "");
    const nossa = evento === DESTINO_POS
      ? /^site\.(ppgvet|ppgeducacao)\.com\.br$/.test(u.host) && /^\/pos-[a-z0-9]+$/i.test(caminho)
      : u.host === "aulas.ppgvet.com.br" && caminho === `/${evento}`;
    if (!nossa || u.hash) return href;
    return `${href}#v=${codigo}`;
  } catch {
    return href;
  }
}

/** O relatório de cliques guarda o link sem o código, que é de uma pessoa só. */
export const semCodigoDaVaga = (url: string) => url.replace(/#v=[\w-]+$/, "");
