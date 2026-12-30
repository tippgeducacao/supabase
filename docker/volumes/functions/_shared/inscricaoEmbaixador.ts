// Regras da inscrição no Programa de Embaixadores pela página pública do site
// (paginappgvet `/embaixadores`, pedido do Marketing em 11/12/2026). Usado pela edge
// `submeter-embaixador`. Puro (sem Deno nem DOM) para rodar no vitest.
import { escaparHtml } from "./escaparHtml.ts";

/** Chave manual: a página diz "até 11/01/2027", mas só fecha quando o dono pedir (22/12/2026).
 *  Fechar = `false` aqui e no site (`paginappgvet` `src/lib/inscricaoEmbaixador.ts`). */
export const INSCRICOES_ABERTAS: boolean = true;

export const PASTA_DOS_VIDEOS = "gt-task-attachments/embaixadores";
/** 1 min de celular em 4K passa de 300 MB; 500 MB cobre sem abrir a porta para arquivo enorme. */
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
/** Teto da pasta inteira: o link de envio não limita tamanho, então é isto que segura o disco da VPS. */
export const TETO_DA_PASTA_BYTES = 25 * 1024 * 1024 * 1024;

const EXT_VIDEO = new Set(["mp4", "mov", "m4v", "webm", "3gp", "mkv", "avi"]);

const ext = (nome: string) => (/\.([a-z0-9]+)$/i.exec(nome)?.[1] ?? "").toLowerCase();

/** Motivo da recusa do vídeo, ou null se aceito. */
export function recusaDoVideo(nome: string, tipo: string, tamanho: number): string | null {
  if (!tipo.startsWith("video/") && !EXT_VIDEO.has(ext(nome))) return "Envie um arquivo de vídeo.";
  if (!Number.isFinite(tamanho) || tamanho <= 0) return "Arquivo vazio.";
  if (tamanho > MAX_VIDEO_BYTES) return "O vídeo passa de 500 MB. Mande um link do vídeo.";
  return null;
}

/** Nome do arquivo no storage: sufixo aleatório (o bucket é público) + nome limpo. */
export function caminhoDoVideo(nome: string, aleatorio: string): string {
  const e = EXT_VIDEO.has(ext(nome)) ? ext(nome) : "mp4";
  const base =
    nome
      .replace(/\.[^.]*$/, "")
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "video";
  return `${PASTA_DOS_VIDEOS}/${aleatorio}-${base}.${e}`;
}

/** "https://instagram.com/Fulano/", "@fulano" ou "fulano" → "fulano" (igual ao site). */
export function arrobaDoInstagram(texto: string): string {
  return texto
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, "")
    .replace(/^@+/, "")
    .replace(/[/?#].*$/, "")
    .toLowerCase();
}

export type Inscricao = {
  nome: string;
  email: string;
  telefone: string;
  instagram: string;
  videoCaminho: string | null;
  videoLink: string | null;
  pagina: string;
  utms: Record<string, string>;
  idEnvio: string;
};

const UTMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Confere o corpo do pedido. Devolve a inscrição limpa ou o motivo da recusa. */
export function lerInscricao(corpo: Record<string, unknown>): Inscricao | { erro: string } {
  const nome = texto(corpo.nome, 120);
  const email = texto(corpo.email, 200).toLowerCase();
  const telefone = texto(corpo.telefone, 20).replace(/\D/g, "");
  const instagram = arrobaDoInstagram(texto(corpo.instagram, 200));
  const videoCaminho = texto(corpo.video_caminho, 300) || null;
  const videoLink = texto(corpo.video_link, 500) || null;
  if (nome.length < 2) return { erro: "Informe seu nome." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { erro: "E-mail inválido." };
  if (!/^\d{8,15}$/.test(telefone)) return { erro: "Telefone inválido." };
  if (!/^[a-z0-9._]{1,30}$/.test(instagram)) return { erro: "@ do Instagram inválido." };
  // Sem vídeo também vale: a página não pede mais, o time pede depois (dono, 30/12/2026).
  // Só caminho que esta edge mesma gerou (sem subir de pasta).
  if (videoCaminho && !new RegExp(`^${PASTA_DOS_VIDEOS}/[a-f0-9]{16}-[A-Za-z0-9_-]+\\.[a-z0-9]+$`).test(videoCaminho))
    return { erro: "Vídeo inválido." };
  if (videoLink && !/^https:\/\/[^\s<>"]+$/i.test(videoLink)) return { erro: "O link do vídeo precisa começar com https://" };
  const utms: Record<string, string> = {};
  for (const k of UTMS) if (texto(corpo[k], 200)) utms[k] = texto(corpo[k], 200);
  return {
    nome,
    email,
    telefone,
    instagram,
    videoCaminho,
    videoLink,
    // Vira link na tarefa: só http(s).
    pagina: /^https?:\/\//i.test(texto(corpo.pagina, 500)) ? texto(corpo.pagina, 500) : "",
    utms,
    idEnvio: texto(corpo.id_envio, 64),
  };
}

const li = (rotulo: string, valorHtml: string) => `<li><strong>${rotulo}:</strong> ${valorHtml}</li>`;
const link = (url: string, rotulo = url) =>
  `<a href="${escaparHtml(url)}" target="_blank" rel="noopener">${escaparHtml(rotulo)}</a>`;

/** Descrição HTML da tarefa no Gestor. `videoUrl` = link público do vídeo enviado, se houver. */
export function descricaoDaTarefa(
  i: Inscricao,
  extras: { videoUrl: string | null; videoNome: string; protocolo: string; recebidoEm: string },
): string {
  const wa = i.telefone.length >= 12 ? i.telefone : `55${i.telefone}`;
  const candidato =
    `<p><strong>👤 Candidato(a)</strong></p><ul>` +
    li("Nome", escaparHtml(i.nome)) +
    li("E-mail", escaparHtml(i.email)) +
    li("WhatsApp", `${escaparHtml(`+${i.telefone}`)} · ${link(`https://wa.me/${wa}`, "abrir conversa")}`) +
    li("Instagram", link(`https://www.instagram.com/${i.instagram}/`, `@${i.instagram}`)) +
    `</ul>`;
  // Mesmo HTML do anexo nativo do Gestor: `data-attachment-kind="video"` mostra como vídeo.
  const video = extras.videoUrl
    ? `<p><a href="${escaparHtml(extras.videoUrl)}" target="_blank" rel="noopener" data-attachment-kind="video" ` +
      `data-attachment-name="${escaparHtml(extras.videoNome)}">🎬 ${escaparHtml(extras.videoNome)}</a></p>`
    : i.videoLink
      ? `<p>🔗 ${link(i.videoLink)}</p>`
      : `<p>Não veio na inscrição: pedir depois.</p>`;
  const origem = [
    i.pagina ? li("Página", link(i.pagina)) : "",
    ...Object.entries(i.utms).map(([k, v]) => li(escaparHtml(k), escaparHtml(v))),
  ].join("");
  return [
    candidato,
    `<p><strong>🎥 Vídeo de apresentação</strong></p>\n${video}`,
    origem ? `<p><strong>🧭 Origem</strong></p><ul>${origem}</ul>` : "",
    `<hr/><p><em><strong>Protocolo:</strong> ${escaparHtml(extras.protocolo)} · <strong>Recebido em:</strong> ` +
      `${escaparHtml(extras.recebidoEm)} · Resultado em 12/01 · Origem: inscrição do Programa de Embaixadores (site).</em></p>`,
  ]
    .filter(Boolean)
    .join("\n");
}
