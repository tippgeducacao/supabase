/**
 * MOLDURA "VARIANTE A" — topo e rodapé de todo e-mail que sai do construtor.
 *
 * Escolhida pelo dono em 23/12/2026 (pacote sites, `conhecimento/email.md`, seção
 * "Moldura visual"): uma moldura só para o sistema, a Central e a Academy. A Central já
 * aplica a mesma em `quizppgvet/supabase/functions/_shared/emails/moldura.ts`; mudou lá,
 * muda aqui. O MIOLO continua sendo dos blocos do documento: a moldura só põe
 *   - topo: faixa de 5px na cor da marca + logo colorida da marca (esquerda, 34px) e a
 *     do produto (direita, até 48px);
 *   - rodapé: fundo na cor do rodapé dos sites, logo branca, slogan (só PPGVET), motivo do
 *     envio, "<produto> é da PPGVET.", dados da empresa, Política de Privacidade e, só em
 *     marketing, o descadastro.
 *
 * ⚠️ Arquivo do diretório FONTE ÚNICA (front + edge + vitest): TypeScript puro, sem
 * dependência e sem API de plataforma. Ver o cabeçalho de `types.ts`.
 */
import type { GlobaisDoc } from "./types.ts";
import { escaparHtml as esc } from "./mergeTags.ts";

export type MarcaEmail = "ppgvet" | "ppg";
export type ProdutoEmail = "maisrumen" | "oaviario" | "suinocast" | "petfood" | "escola" | "academy";

/**
 * Pasta FIXA e versionada no bucket público `email-imagens` (mesma regra do
 * `logoTopo.ts`: arquivo publicado é imutável; trocar a arte = pasta `v2`, nunca
 * reescrever, porque e-mail já enviado busca este caminho para sempre).
 * Os PNGs (até 480px de largura, `sips`) estão em `docs/email-templates/moldura-a/v1/`
 * e são publicados no Cloudflare Pages do midia. (infra/email-publico, build.mjs) em /images/marca/v1/.
 */
export const BASE_IMAGENS_MOLDURA = "https://midia.ppgvet.com.br/images/marca/v1";

export const FONTE_MOLDURA = "Montserrat, Arial, Helvetica, sans-serif";
export const COR_TEXTO_MOLDURA = "#3d3541";
/** Botão sempre teal, nas duas marcas. */
export const COR_BOTAO_MOLDURA = "#00857c";
export const POLITICA_DE_PRIVACIDADE = "https://site.ppgvet.com.br/politica-de-privacidade";
/** O link de saída abre a página de preferências (28/12/2026): o texto diz o que ele faz, igual em todo e-mail. */
export const TEXTO_PREFERENCIAS = "Preferências de e-mail ou descadastro";
/** Os modelos salvos até 29/12/2026 guardam o texto antigo do link: troca no envio e em toda prévia. */
export function textoDoLinkDePreferencias(html: string): string {
  return html.replace(
    /(<a\b[^>]*href="\{\{\s*descadastro_url\s*\}\}"[^>]*>)\s*(?:Não quero mais receber|Descadastrar)\s*(<\/a>)/gi,
    `$1${TEXTO_PREFERENCIAS}$2`,
  );
}
export const EMPRESA = "PPGVET Serviços de Ensino LTDA · CNPJ 45.524.281/0001-10 · Av. Zilda Arns, 183, Ampére/PR";

/**
 * Newsletter dos podcasts fica FORA da moldura até a fase dos podcasts (decisão do dono,
 * 28/12/2026): episódio salvo compila como antes, sem o topo e o rodapé novos.
 * Reconhece pelo nome ("Mais Rúmen - …") ou pela pasta "Podcast" da tela de Templates.
 */
export function ehModeloPodcast(nome?: string | null, pasta?: string | null): boolean {
  return /^(O Aviário|Mais Rúmen|Mundo Pet|Pet Food|SuinoCast) - /.test(nome ?? "") || pasta?.trim().toLowerCase() === "podcast";
}

interface Logo { arquivo: string; largura: number; altura: number; alt: string }

export const MARCAS: Record<MarcaEmail, {
  nome: string; cor: string; rodape: string; slogan: string | null; site: string; logo: Logo; logoBranca: Logo;
}> = {
  ppgvet: {
    nome: "PPGVET", cor: "#d24ba8", rodape: "#c2459b", slogan: "Nossa bandeira é a prática", site: "https://ppgvet.com.br/",
    logo: { arquivo: "ppgvet-cor.png", largura: 172, altura: 34, alt: "PPGVET" },
    logoBranca: { arquivo: "ppgvet-branco.png", largura: 131, altura: 26, alt: "PPGVET" },
  },
  ppg: {
    nome: "PPG Educação", cor: "#1670c2", rodape: "#093877", slogan: null, site: "https://ppgeducacao.com.br/",
    logo: { arquivo: "ppg-cor.png", largura: 103, altura: 34, alt: "PPG Educação" },
    logoBranca: { arquivo: "ppg-branco.png", largura: 79, altura: 26, alt: "PPG Educação" },
  },
};

/** Produto no canto direito do topo. A altura respeita o teto de 48px da moldura. */
export const PRODUTOS: Record<ProdutoEmail, { nome: string; motivo: string; logo: Logo }> = {
  maisrumen: { nome: "Mais Rúmen", motivo: "Você recebeu porque se cadastrou para receber os episódios do podcast Mais Rúmen.", logo: { arquivo: "maisrumen.png", largura: 84, altura: 48, alt: "Mais Rúmen" } },
  oaviario: { nome: "O Aviário", motivo: "Você recebeu porque se cadastrou para receber os episódios do podcast O Aviário.", logo: { arquivo: "oaviario.png", largura: 78, altura: 48, alt: "O Aviário" } },
  suinocast: { nome: "SuinoCast", motivo: "Você recebeu porque se cadastrou para receber os episódios do podcast SuinoCast.", logo: { arquivo: "suinocast.png", largura: 94, altura: 48, alt: "SuinoCast" } },
  petfood: { nome: "Mundo Pet", motivo: "Você recebeu porque se cadastrou para receber os episódios do podcast Mundo Pet.", logo: { arquivo: "petfood.png", largura: 78, altura: 48, alt: "Mundo Pet" } },
  escola: { nome: "Escola de Especialização", motivo: "Você recebeu porque se inscreveu na Escola de Especialização.", logo: { arquivo: "escola-de-especializacao.png", largura: 64, altura: 48, alt: "Escola de Especialização PPGVET" } },
  academy: { nome: "PPGVET Academy", motivo: "Você recebeu porque tem uma conta na PPGVET Academy.", logo: { arquivo: "ppgvet-academy.png", largura: 130, altura: 40, alt: "PPGVET Academy" } },
};

export const ROTULOS_PRODUTO: Array<{ valor: ProdutoEmail | ""; rotulo: string }> = [
  { valor: "", rotulo: "Nenhum (só a marca)" },
  ...(Object.keys(PRODUTOS) as ProdutoEmail[]).map((p) => ({ valor: p, rotulo: PRODUTOS[p].nome })),
];

export interface OpcoesMoldura {
  /** Link de descadastro já resolvido (prévia/edge). Ganha da variável. */
  descadastroUrl?: string | null;
  descadastroTexto?: string;
  /** `email_templates.uso`. Só "marketing" leva descadastro (transacional vai sem). */
  uso?: string | null;
  /** O documento já tem `{{descadastro_url}}` num bloco: não repetir o link. */
  docJaTemDescadastro?: boolean;
}

const img = (l: Logo, classe: string, cor: string) =>
  `<img src="${esc(`${BASE_IMAGENS_MOLDURA}/${l.arquivo}`)}" width="${l.largura}" height="${l.altura}" alt="${esc(l.alt)}" class="${classe}" style="display:block;width:${l.largura}px;height:${l.altura}px;border:0;outline:none;color:${cor};font-family:${FONTE_MOLDURA};font-size:16px;font-weight:800;" />`;

function marcaDe(g: GlobaisDoc) {
  return MARCAS[g.marca === "ppg" ? "ppg" : "ppgvet"];
}
function produtoDe(g: GlobaisDoc) {
  return g.produto && PRODUTOS[g.produto] ? PRODUTOS[g.produto] : null;
}

export function motivoDoEnvio(g: GlobaisDoc): string {
  const m = (g.motivo ?? "").trim();
  if (m) return m;
  return produtoDe(g)?.motivo ?? `Você recebeu porque se cadastrou na ${marcaDe(g).nome}.`;
}

/** O descadastro do rodapé: URL pronta, a variável que o `email-send` troca, ou nada. */
export function hrefDescadastro(o: OpcoesMoldura): string | null {
  // Modelo antigo com o link num bloco: um descadastro só no e-mail.
  if (o.docJaTemDescadastro) return null;
  if (o.descadastroUrl) return o.descadastroUrl;
  return o.uso === "marketing" ? "{{descadastro_url}}" : null;
}

export function topoMoldura(g: GlobaisDoc): string {
  const marca = marcaDe(g);
  const produto = produtoDe(g);
  const direita = produto ? img(produto.logo, "logo-produto", marca.rodape) : "";
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" class="container" width="${g.larguraContainer}" style="width:${g.larguraContainer}px;max-width:${g.larguraContainer}px;">`
    + `<tr><td height="5" bgcolor="${marca.cor}" style="height:5px;background-color:${marca.cor};border-radius:16px 16px 0 0;font-size:0;line-height:0;">&nbsp;</td></tr>`
    + `<tr><td class="mold-dentro" bgcolor="#ffffff" style="padding:22px 32px;background-color:#ffffff;border-bottom:1px solid #eee6ee;">`
    + `<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"><tr>`
    + `<td valign="middle"><a href="${marca.site}" target="_blank" style="text-decoration:none;">${img(marca.logo, "logo-marca", marca.rodape)}</a></td>`
    + `<td valign="middle" align="right" style="padding:0 0 0 12px;">${direita}</td>`
    + `</tr></table></td></tr></table>`;
}

export function rodapeMoldura(g: GlobaisDoc, o: OpcoesMoldura): string {
  const marca = marcaDe(g);
  const produto = produtoDe(g);
  const branco = `color:#ffffff;font-family:${FONTE_MOLDURA};font-size:12px;line-height:18px;`;
  const link = (href: string, rotulo: string) =>
    `<a href="${esc(href)}" target="_blank" style="color:#ffffff;text-decoration:underline;white-space:nowrap;">${esc(rotulo)}</a>`;
  const sair = hrefDescadastro(o);
  const links = [link(POLITICA_DE_PRIVACIDADE, "Política de Privacidade"), ...(sair ? [link(sair, o.descadastroTexto ?? TEXTO_PREFERENCIAS)] : [])]
    .join("&nbsp;&nbsp;·&nbsp;&nbsp;");
  return `<table role="presentation" border="0" cellpadding="0" cellspacing="0" class="container" width="${g.larguraContainer}" style="width:${g.larguraContainer}px;max-width:${g.larguraContainer}px;">`
    // O respiro branco entre o último bloco e o rodapé (o "cartão" continua até aqui).
    + `<tr><td height="24" bgcolor="${g.corFundo}" style="height:24px;background-color:${g.corFundo};font-size:0;line-height:0;">&nbsp;</td></tr>`
    + `<tr><td class="mold-dentro" bgcolor="${marca.rodape}" style="padding:26px 32px;background-color:${marca.rodape};border-radius:0 0 16px 16px;">`
    + img(marca.logoBranca, "logo-branca", "#ffffff")
    + (marca.slogan ? `<p style="margin:12px 0 0;color:#ffffff;font-family:${FONTE_MOLDURA};font-size:13px;line-height:19px;font-weight:600;">${esc(marca.slogan)}</p>` : "")
    + `<p style="margin:12px 0 0;${branco}">${esc(motivoDoEnvio(g))}</p>`
    + (produto && g.marca !== "ppg" ? `<p style="margin:10px 0 0;${branco}font-weight:600;">${esc(produto.nome)} é da PPGVET.</p>` : "")
    + `<p style="margin:${produto ? "4px" : "10px"} 0 0;${branco}">${esc(EMPRESA)}</p>`
    + `<p style="margin:10px 0 0;${branco}font-weight:600;">${links}</p>`
    + `</td></tr></table>`;
}

/** O mesmo rodapé na parte text/plain (quem lê só texto também precisa do motivo e da saída). */
export function rodapeTextoMoldura(g: GlobaisDoc, o: OpcoesMoldura): string {
  const produto = produtoDe(g);
  const sair = hrefDescadastro(o);
  return [
    "---",
    motivoDoEnvio(g),
    produto && g.marca !== "ppg" ? `${produto.nome} é da PPGVET.` : null,
    EMPRESA,
    `Política de Privacidade: ${POLITICA_DE_PRIVACIDADE}`,
    sair ? `${o.descadastroTexto ?? TEXTO_PREFERENCIAS}: ${sair}` : null,
  ].filter(Boolean).join("\n");
}

/** CSS progressivo da moldura no celular (o desktop é todo inline). */
export const CSS_MOBILE_MOLDURA =
  ".mold-dentro{padding-left:20px!important;padding-right:20px!important}"
  + ".logo-marca{width:auto!important;height:26px!important}"
  + ".logo-produto{width:auto!important;height:36px!important}";
