// Newsletter semanal do blog (pedido do usuário, 02/12/2026): o HTML do e-mail e o nome da edição.
// Sem Deno nem banco aqui, para o teste rodar no vitest. A UTM o email-send põe no envio
// (`email / email / <nome do modelo>`, _shared/emailBuilder/links.ts); o rodapé de descadastro também.

export interface PosDoPost { nome: string; url: string }
export interface PostDaEdicao {
  titulo: string;
  resumo: string;
  url: string;
  capa: string | null;
  categoria: string | null;
  pos: PosDoPost[];
}

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const MAGENTA = "#B84482"; // magenta da marca com texto branco legível (marca.md, 24/11/2026)
const TEXTO = "#1A1A1A";
const FUNDO = "#FAF9FB";
const FONTE = "Montserrat, Arial, Helvetica, sans-serif";

/** Data em São Paulo (a edição sai segunda às 8h; o servidor roda em UTC). */
function dataEmSP(agora: Date) {
  const [dia, mes, ano] = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric",
  }).format(agora).split("/");
  return { dia, mes, ano };
}

/** "Newsletter Blog PPGVET semana 07/12 dez-2026": vira a campanha `newsletter-blog-ppgvet-semana-dez-2026`. */
export function nomeDaEdicao(agora: Date): string {
  const { dia, mes, ano } = dataEmSP(agora);
  return `Newsletter Blog PPGVET semana ${dia}/${mes} ${MESES[Number(mes) - 1]}-${ano}`;
}

export function assuntoDaEdicao(posts: PostDaEdicao[]): string {
  return posts.length ? `Os mais lidos da semana no Blog PPGVET: ${posts[0].titulo}`.slice(0, 150) : "Os mais lidos da semana no Blog PPGVET";
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Só link https de verdade entra no e-mail. */
const urlSegura = (u: string | null | undefined) => {
  try {
    const url = new URL(String(u));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

const LOGO = "https://blog.ppgvet.com.br/og-base/logo-ppgvet-branco.png";

/** Uma pós por post (a 1ª da categoria), num cartão discreto: menos links, menos cara de spam. */
function cartaoDaPos(p: PostDaEdicao): string {
  const pos = p.pos.map((x) => ({ nome: x.nome, url: urlSegura(x.url) })).find((x) => x.url);
  if (!pos) return "";
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:12px"><tr>
    <td style="border:1px solid #EBD3E4;border-radius:8px;padding:8px 12px;background:#FDF7FB">
      <a href="${esc(pos.url!)}" style="font:600 13px/1.4 ${FONTE};color:${MAGENTA};text-decoration:none">Pós-Graduação em ${esc(pos.nome)} &rarr;</a>
    </td></tr></table>`;
}

const etiqueta = (p: PostDaEdicao) =>
  p.categoria ? `<p style="margin:0 0 4px;font:700 11px/1.4 ${FONTE};letter-spacing:1px;text-transform:uppercase;color:${MAGENTA}">${esc(p.categoria)}</p>` : "";

/** O 1º post: capa grande, resumo e botão. */
function destaque(p: PostDaEdicao): string {
  const url = urlSegura(p.url)!;
  const capa = urlSegura(p.capa);
  return `
  <tr><td style="padding:0 0 28px 0">
    ${capa ? `<a href="${esc(url)}"><img src="${esc(capa)}" width="560" alt="${esc(p.titulo)}" style="display:block;width:100%;max-width:560px;height:auto;border-radius:12px;border:0;margin-bottom:16px"></a>` : ""}
    ${etiqueta(p)}
    <h2 style="margin:4px 0 8px;font:700 22px/1.3 ${FONTE};color:${TEXTO}"><a href="${esc(url)}" style="color:${TEXTO};text-decoration:none">${esc(p.titulo)}</a></h2>
    ${p.resumo ? `<p style="margin:0 0 16px;font:400 15px/1.6 ${FONTE};color:#444">${esc(p.resumo)}</p>` : ""}
    <a href="${esc(url)}" style="display:inline-block;padding:12px 22px;border-radius:8px;background:${MAGENTA};color:#fff;font:700 14px/1 ${FONTE};text-decoration:none">Ler o artigo</a>
    ${cartaoDaPos(p)}
  </td></tr>`;
}

/** Os outros: capa pequena ao lado do título. */
function itemDaLista(p: PostDaEdicao): string {
  const url = urlSegura(p.url)!;
  const capa = urlSegura(p.capa);
  return `
  <tr><td style="padding:20px 0;border-top:1px solid #EEE">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      ${capa ? `<td width="148" valign="top" style="padding-right:16px"><a href="${esc(url)}"><img src="${esc(capa)}" width="132" alt="" style="display:block;width:132px;height:auto;border-radius:8px;border:0"></a></td>` : ""}
      <td valign="top">
        ${etiqueta(p)}
        <a href="${esc(url)}" style="font:700 16px/1.35 ${FONTE};color:${TEXTO};text-decoration:none">${esc(p.titulo)}</a>
        ${cartaoDaPos(p)}
      </td>
    </tr></table>
  </td></tr>`;
}

export function htmlDaEdicao(posts: PostDaEdicao[]): string {
  const validos = posts.filter((p) => urlSegura(p.url));
  const [primeiro, ...resto] = validos;
  const previa = `${validos.length} artigos do Blog PPGVET que mais chamaram a atenção nos últimos 7 dias.`;
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Os mais lidos da semana</title></head>
<body style="margin:0;padding:0;background:${FUNDO}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(previa)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${FUNDO}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#fff;border-radius:16px;overflow:hidden">
  <tr><td style="background:${MAGENTA};padding:20px 24px">
    <a href="https://blog.ppgvet.com.br/"><img src="${LOGO}" width="150" alt="PPGVET" style="display:block;width:150px;height:auto;border:0"></a>
  </td></tr>
  <tr><td style="padding:28px 20px 8px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      <tr><td style="padding:0 0 24px 0">
        <h1 style="margin:0 0 8px;font:700 26px/1.25 ${FONTE};color:${TEXTO}">Os mais lidos da semana</h1>
        <p style="margin:0;font:400 15px/1.6 ${FONTE};color:#444">Olá! Separamos os artigos do blog que mais chamaram a atenção nos últimos 7 dias.</p>
      </td></tr>
      ${primeiro ? destaque(primeiro) : ""}
      ${resto.map(itemDaLista).join("")}
      <tr><td style="padding:20px 0 24px;border-top:1px solid #EEE">
        <p style="margin:0;font:400 13px/1.6 ${FONTE};color:#555">Mais artigos em <a href="https://blog.ppgvet.com.br/" style="color:${MAGENTA};font-weight:600">blog.ppgvet.com.br</a>. Dúvidas sobre as pós-graduações? É só responder este e-mail.</p>
      </td></tr>
    </table>
  </td></tr>
</table></td></tr></table></body></html>`;
}

export function textoDaEdicao(posts: PostDaEdicao[]): string {
  return [
    "Blog PPGVET: os mais lidos da semana",
    "",
    ...posts.flatMap((p) => [p.titulo, p.url, ...p.pos.slice(0, 1).map((x) => `Pós-Graduação em ${x.nome}: ${x.url}`), ""]),
    "Mais artigos em https://blog.ppgvet.com.br/",
    "Dúvidas sobre as pós-graduações? É só responder este e-mail.",
  ].join("\n");
}

/** O JSON do blog (`/newsletter-semana.json`) conferido: post sem título ou link fica de fora. */
export function postsDoBlog(json: unknown): PostDaEdicao[] {
  const lista = (json as { posts?: unknown })?.posts;
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((p): p is Record<string, unknown> => !!p && typeof p === "object")
    .map((p) => ({
      titulo: String(p.titulo ?? "").trim(),
      resumo: String(p.resumo ?? "").trim(),
      url: String(p.url ?? ""),
      capa: typeof p.capa === "string" ? p.capa : null,
      categoria: typeof p.categoria === "string" ? p.categoria : null,
      pos: Array.isArray(p.pos)
        ? p.pos.filter((x): x is PosDoPost => !!x && typeof x.nome === "string" && typeof x.url === "string")
        : [],
    }))
    .filter((p) => p.titulo && urlSegura(p.url))
    .slice(0, 5);
}
