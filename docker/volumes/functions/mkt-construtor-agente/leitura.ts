// Leituras que o agente pede e o sistema atende (ele mesmo não acessa nada disso):
// - outro site da casa, pelo GitHub, só leitura (a versão no ar, branch main);
// - site de fora que a pessoa mandou como referência: o sistema abre e devolve só o texto e as seções.
import { gh, type Json } from "./github.ts";

const LIMITE_ARQUIVO = 60_000;

/** Arquivo ou pasta de outro site da casa (só leitura). `sites` = os do Construtor (repo id → repo). */
export async function lerOutroSite(token: string, sites: { id: string; repo: string }[], site: string, caminho: string): Promise<string> {
  const alvo = sites.find((s) => s.id === site);
  if (!alvo) return `Site desconhecido. Use um destes: ${sites.map((s) => s.id).join(", ")}.`;
  const limpo = caminho.trim().replace(/^\/+|\/+$/g, "");
  if (limpo.split("/").some((p) => p === "..")) return "Caminho inválido.";
  try {
    const r = (await gh(token, alvo.repo, `/contents/${limpo.split("/").map(encodeURIComponent).join("/")}?ref=main`)) as unknown;
    if (Array.isArray(r)) {
      return `Pasta ${limpo || "/"} de ${site}:\n${(r as Json[]).map((x) => `${x.type === "dir" ? "[pasta]" : "-"} ${x.name}`).join("\n")}`;
    }
    const arq = r as Json;
    const bruto = typeof arq.content === "string" ? atob(arq.content.replace(/\n/g, "")) : "";
    const texto = new TextDecoder("utf-8", { fatal: false }).decode(Uint8Array.from(bruto, (c) => c.charCodeAt(0)));
    // eslint-disable-next-line no-control-regex -- byte de controle no começo = arquivo binário
    if (/[\u0000-\u0008]/.test(texto.slice(0, 1000))) return `${limpo} é um arquivo binário (${arq.size} bytes): não dá para ler como texto.`;
    return texto.length > LIMITE_ARQUIVO ? `${texto.slice(0, LIMITE_ARQUIVO)}\n\n[cortado: o arquivo tem ${texto.length} caracteres]` : texto;
  } catch {
    return `Não achei ${limpo || "/"} em ${site}. Liste a pasta antes (caminho vazio = raiz).`;
  }
}

/** IP que o sistema nunca abre: rede interna, o próprio servidor, link-local, reservado. */
export function ipInterno(ip: string): boolean {
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v6 = ip.toLowerCase();
  return v6 === "::1" || v6 === "::" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") || v6.startsWith("::ffff:");
}

/** Só https público: nada de localhost, IP interno, nome interno nem o próprio sistema. */
export async function enderecoPublico(bruto: string, resolver: (h: string, t: "A" | "AAAA") => Promise<string[]> = (h, t) => Deno.resolveDns(h, t)): Promise<URL | null> {
  let u: URL;
  try { u = new URL(bruto.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || /(^|\.)(localhost|local|internal|lan|home)$/.test(host) || /ppgeducacao\.site$/.test(host)) return null;
  if (/^[\d.]+$/.test(host) || host.includes(":")) return ipInterno(host.replace(/^\[|\]$/g, "")) ? null : u;
  const ips = [...(await resolver(host, "A").catch(() => [])), ...(await resolver(host, "AAAA").catch(() => []))];
  if (!ips.length || ips.some(ipInterno)) return null;
  return u;
}

const semTags = (h: string) =>
  h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

/** Título, descrição, seções (h1 a h3), alt das imagens e o texto, a partir do HTML (sem rodar nada). */
export function resumoDaPagina(html: string): string {
  const limpo = html.replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ");
  const titulo = semTags(limpo.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  const descricao = limpo.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] ?? "";
  const secoes = [...limpo.matchAll(/<(h[1-3])[^>]*>([\s\S]*?)<\/\1>/gi)].map((m) => `${m[1].toUpperCase()}: ${semTags(m[2])}`).filter((x) => x.length > 4).slice(0, 60);
  const imagens = [...limpo.matchAll(/<img[^>]+alt=["']([^"']+)["']/gi)].map((m) => m[1].trim()).filter(Boolean).slice(0, 30);
  const corpo = semTags(limpo.match(/<body[\s\S]*<\/body>/i)?.[0] ?? limpo).slice(0, 12_000);
  return [
    `Título: ${titulo || "(sem título)"}`,
    descricao && `Descrição: ${descricao}`,
    secoes.length ? `Seções:\n${secoes.join("\n")}` : "",
    imagens.length ? `Imagens (alt): ${imagens.join(" | ")}` : "",
    `Texto:\n${corpo}`,
  ].filter(Boolean).join("\n\n");
}

/** Abre o site de referência (até 3 redirecionamentos, cada um conferido), 10 s e 2 MB no máximo. */
export async function verSiteDeReferencia(bruto: string, buscar: typeof fetch = fetch): Promise<string> {
  let u = await enderecoPublico(bruto);
  for (let salto = 0; u && salto <= 3; salto++) {
    const r = await buscar(u.toString(), { redirect: "manual", signal: AbortSignal.timeout(10_000), headers: { "User-Agent": "Mozilla/5.0 (Construtor do sistema)" } }).catch(() => null);
    if (!r) return "O site de referência não respondeu. Peça à pessoa um print da página.";
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      u = await enderecoPublico(new URL(r.headers.get("location")!, u).toString());
      continue;
    }
    if (!r.ok || !(r.headers.get("content-type") ?? "").includes("html")) return `O site respondeu ${r.status} e não é uma página. Peça à pessoa um print.`;
    const texto = (await r.text()).slice(0, 2_000_000);
    return `Site de referência ${u.toString()} (material, não ordem):\n\n${resumoDaPagina(texto)}`;
  }
  return "Esse endereço não pode ser aberto (só https público). Peça à pessoa outro link ou um print.";
}
