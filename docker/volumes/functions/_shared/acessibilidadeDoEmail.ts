/**
 * Acessibilidade do e-mail na hora do envio (29/12/2026): vale para o modelo novo, o antigo e o que a equipe montar.
 * Regras da Resend (email-best-practices, accessibility): idioma e direção no <html> e no filho do <body>, porque vários
 * leitores de e-mail apagam os do <html>; imagem com link sempre tem descrição.
 *
 * Só completa o que está vazio, nunca troca o que alguém escreveu:
 *  - imagem com link: diz para onde leva;
 *  - a 1ª imagem sem link e sem descrição, se for a arte principal (400 px ou mais): o assunto do e-mail.
 * As outras ficam com alt="" (o leitor de tela pula). Arte com texto dentro precisa de descrição escrita no construtor.
 */
import { escaparHtml } from "./emailBuilder/mergeTags.ts";

const DESTINOS: [RegExp, string][] = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, "Assistir no YouTube"],
  [/(^|\.)spotify\.com$/, "Ouvir no Spotify"],
  [/(^|\.)podcasts\.apple\.com$/, "Ouvir no Apple Podcasts"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/(^|\.)(wa\.me|whatsapp\.com)$/, "WhatsApp"],
];

function descricaoDoLink(href: string): string | null {
  try {
    const url = new URL(href.replace(/&amp;/g, "&"));
    if (!/^https?:$/.test(url.protocol)) return null;
    const host = url.hostname.replace(/^www\./, "");
    const perfil = url.pathname.split("/").filter(Boolean)[0];
    const destino = DESTINOS.find(([re]) => re.test(host))?.[1];
    if (destino === "Instagram" && perfil && perfil !== "p" && perfil !== "reel") return `Instagram de ${perfil}`;
    return destino ?? `Abrir o site ${host}`;
  } catch {
    return null;
  }
}

const semDescricao = (img: string) => !/\salt\s*=/i.test(img) || /\salt\s*=\s*(""|'')/i.test(img);
const comDescricao = (img: string, alt: string) => {
  const atributo = ` alt="${escaparHtml(alt)}"`;
  return /\salt\s*=/i.test(img) ? img.replace(/\salt\s*=\s*(""|'')/i, () => atributo) : img.replace(/^<img/i, (t) => t + atributo);
};
const largura = (img: string) => Number(/\swidth\s*=\s*"?(\d+)/i.exec(img)?.[1] ?? 0);

export function acessibilidadeDoEmail(html: string, assunto: string): string {
  // 1) Imagem dentro de link sem texto.
  let saida = html.replace(/(<a\b[^>]*?\shref\s*=\s*"([^"]*)"[^>]*>)([\s\S]*?)(<\/a>)/gi, (tudo, abre, href, miolo, fecha) => {
    if (!/<img\b/i.test(miolo) || miolo.replace(/<[^>]+>/g, "").replace(/&nbsp;|\s/g, "")) return tudo;
    const alt = descricaoDoLink(href);
    if (!alt) return tudo;
    return abre + miolo.replace(/<img\b[^>]*>/gi, (img: string) => (semDescricao(img) ? comDescricao(img, alt) : img)) + fecha;
  });

  // 2) A arte principal.
  let feita = false;
  const titulo = assunto.trim();
  if (titulo) {
    saida = saida.replace(/<img\b[^>]*>/gi, (img) => {
      if (feita || !semDescricao(img) || largura(img) < 400) return img;
      feita = true;
      return comDescricao(img, titulo);
    });
  }

  // 3) Idioma e direção.
  saida = saida.replace(/<html\b[^>]*>/i, (tag) => {
    const lang = /\slang\s*=/i.test(tag) ? "" : ' lang="pt-BR"';
    const dir = /\sdir\s*=/i.test(tag) ? "" : ' dir="ltr"';
    return tag.replace(/>$/, `${lang}${dir}>`);
  });
  if (/<body\b[^>]*>[\s\S]*<\/body>/i.test(saida) && !/<body\b[^>]*>\s*<div lang=/i.test(saida)) {
    saida = saida.replace(/<body\b[^>]*>/i, (tag) => `${tag}<div lang="pt-BR" dir="ltr">`).replace(/<\/body>(?![\s\S]*<\/body>)/i, "</div></body>");
  }
  return saida;
}
