// tipo=interactive com interactive_tipo=cta_url (30/12/2026): imagem no cabeçalho + texto + um botão que abre um site.
// Mensagem de SESSÃO: só dentro da janela de 24 h. Limites da Meta: texto do botão 20, corpo 1024, rodapé 60.
export type BotaoDeLink = { conteudo: string; url: string; botao: string; imagem: string; rodape: string };

const https = (v: string) => { try { return new URL(v).protocol === "https:"; } catch { return false; } };

/** Lê e confere o pedido. `erro` = o que falta, para devolver 400. */
export function lerBotaoDeLink(
  b: { conteudo?: unknown; interactive_url?: unknown; interactive_url_botao?: unknown; interactive_imagem?: unknown; interactive_footer?: unknown },
): { erro: string } | BotaoDeLink {
  const t = (v: unknown) => String(v ?? "").trim();
  const p: BotaoDeLink = {
    conteudo: t(b.conteudo), url: t(b.interactive_url), botao: t(b.interactive_url_botao),
    imagem: t(b.interactive_imagem), rodape: t(b.interactive_footer),
  };
  if (!https(p.url)) return { erro: "interactive_url (https) obrigatória para cta_url" };
  if (!p.botao || p.botao.length > 20) return { erro: "interactive_url_botao: de 1 a 20 caracteres" };
  if (p.imagem && !https(p.imagem)) return { erro: "interactive_imagem precisa ser um endereço https" };
  return p;
}

export function interativoDoBotaoDeLink(p: BotaoDeLink): Record<string, unknown> {
  return {
    type: "cta_url",
    ...(p.imagem ? { header: { type: "image", image: { link: p.imagem } } } : {}),
    body: { text: p.conteudo.slice(0, 1024) },
    ...(p.rodape ? { footer: { text: p.rodape.slice(0, 60) } } : {}),
    action: { name: "cta_url", parameters: { display_text: p.botao, url: p.url } },
  };
}

/** No chat e no SAC: a imagem e o texto com o endereço por extenso (é por ele que se sabe que o link já foi). */
export const textoDoBotaoDeLink = (p: BotaoDeLink): string => `${p.conteudo}\n\n${p.url}`;
export const anexoDoBotaoDeLink = (p: BotaoDeLink) => p.imagem
  ? [{ tipo: "image", mime_type: /\.png(\?|$)/i.test(p.imagem) ? "image/png" : "image/jpeg", url: p.imagem, filename: "imagem-do-link.jpg" }]
  : [];
