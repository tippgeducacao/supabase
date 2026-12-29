// Inscrição em um toque (dono, 29/12/2026): o botão do convite de aula leva os dados de quem recebeu, cifrados,
// depois do `#` (não vai ao servidor nem ao referrer). O site da aula abre com a mesma chave
// (`src/lib/convite.server.ts` de aulagratuitappgvet) e mostra só partes deles: a pessoa toca em "Confirmar minha vaga".
// A chave sai do secret da porta dos sites (integração `sites` = `CRM_SECRET_SITES` do site): trocou lá, vale aqui.

export interface DadosDaVaga {
  evento: string;
  nome: string;
  email: string;
  whatsapp: string;
  profissao: string | null;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** AES-256-GCM: iv (12 bytes) + texto cifrado + tag. O evento vai dentro: o código de uma aula não abre outra. */
export async function cifrarVaga(d: DadosDaVaga, segredo: string, iv = crypto.getRandomValues(new Uint8Array(12))): Promise<string> {
  const te = new TextEncoder();
  const chave = await crypto.subtle.importKey(
    "raw", await crypto.subtle.digest("SHA-256", te.encode(`vaga-da-aula:v1:${segredo}`)), "AES-GCM", false, ["encrypt"],
  );
  const cifrado = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, chave, te.encode(JSON.stringify([d.evento, d.nome, d.email, d.whatsapp, d.profissao])),
  ));
  const tudo = new Uint8Array(iv.length + cifrado.length);
  tudo.set(iv);
  tudo.set(cifrado, iv.length);
  return base64url(tudo);
}

/** Só o link da página daquela aula ganha o código; os outros voltam iguais. */
export function linkComVaga(href: string, evento: string, codigo: string): string {
  try {
    const u = new URL(href);
    if (u.host !== "aulas.ppgvet.com.br" || u.pathname.replace(/\/$/, "") !== `/${evento}` || u.hash) return href;
    return `${href}#v=${codigo}`;
  } catch {
    return href;
  }
}

/** O relatório de cliques guarda o link sem o código, que é de uma pessoa só. */
export const semCodigoDaVaga = (url: string) => url.replace(/#v=[\w-]+$/, "");
