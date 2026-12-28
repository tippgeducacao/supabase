/**
 * LIMPEZA EM LOTE dos modelos só-HTML da cadência por pós (210) e do checkout da matrícula (3),
 * para entrarem na moldura A (24/12/2026). Os 213 têm o mesmo esqueleto: cabeçalho com logo,
 * banner da pós (só cadência) ou faixa escura com o título (só checkout), miolo, faixa
 * colorida e rodapé escuro com o descadastro.
 *
 * O que muda: sai cabeçalho, banner e rodapé (a moldura já tem topo e rodapé); a faixa escura
 * do checkout vira rótulo + título no branco; botões ficam teal `#00857C` com texto branco e
 * canto 12px; destaques e links vão para o magenta da marca; o texto vai para `#3D3541`; a
 * fonte vai para a da moldura. TODO o texto do miolo fica igual.
 *
 * As MESMAS regras rodam no Postgres (`regexp_replace`, flag `gi`) pelo script de aplicação
 * (`scripts/email-limpeza-automaticos.mjs` gera o SQL a partir de `REGRAS_MIOLO`). Por isso
 * os padrões usam só sintaxe que os dois motores leem igual, e a troca usa `$1` (o gerador
 * converte para `\1`).
 *
 * ⚠️ Arquivo do diretório FONTE ÚNICA (front + edge + vitest): TypeScript puro.
 */

/** Do primeiro bloco do miolo (ou da faixa escura do checkout) até a faixa colorida do rodapé. */
export const PADRAO_MIOLO =
  '(<tr><td class="px" (bgcolor="#6A2460" style="background-color:#6A2460|style="background-color:#FFFFFF;padding:).*)<tr><td height="4"';

const FONTE_ANTIGA = "'Poppins','Segoe UI',Arial,Helvetica,sans-serif";
const FONTE_NOVA = "Montserrat,Arial,Helvetica,sans-serif";

/** [padrão, troca] na ordem em que rodam. Todos com flag `gi`. */
export const REGRAS_MIOLO: Array<[string, string]> = [
  // Checkout: a faixa escura com o título vira o começo do miolo, no branco.
  ['<tr><td class="px" bgcolor="#6A2460" style="background-color:#6A2460;padding:30px 40px 32px 40px;">',
    '<tr><td class="px" style="background-color:#FFFFFF;padding:30px 40px 0 40px;">'],
  ['(class="h1m" style="[^"]*)color:#FFFFFF;', "$1color:#3D3541;"],
  ["color:#A8E6DC", "color:#C2459B"],
  // Botão secundário (contorno verde) vira teal cheio, texto branco.
  ["border:[0-9.]+px solid #41B6AA;border-radius:10px;background-color:#FFFFFF;", "border-radius:12px;background-color:#00857C;"],
  ["font-weight:600;color:#1E7D72;text-decoration:none;border-radius:10px;", "font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:12px;"],
  // Botão principal (roxo) vira teal.
  ['bgcolor="#7D2F72"', 'bgcolor="#00857C"'],
  ["background-color:#7D2F72", "background-color:#00857C"],
  ["border-radius:10px", "border-radius:12px"],
  // Destaques e links: magenta da marca.
  ["color:#1E7D72", "color:#C2459B"],
  ["color:#7D2F72", "color:#C2459B"],
  ["solid #7D2F72", "solid #D24BA8"],
  ["#AB599D", "#D24BA8"],
  ["#41B6AA", "#D24BA8"],
  // Texto: a cor da moldura.
  ["#241A26|#4A4150|#5E5563", "#3D3541"],
  [FONTE_ANTIGA, FONTE_NOVA],
];

/** Partes do original que a moldura reaproveita (texto do topo e do rodapé antigos). */
export const PADRAO_TITULO = "<title>(.*?)</title>";
export const PADRAO_PREHEADER = '<div style="display:none[^>]*>([^<&]*)';
export const PADRAO_MOTIVO = "(Você recebeu este e-mail porque[^<]*)";

export interface MioloCadencia { miolo: string; titulo: string; preheader: string; motivo: string }

/** `null` quando o HTML não tem o esqueleto esperado (fica de fora do lote). */
export function limparMioloCadencia(html: string): MioloCadencia | null {
  const m = new RegExp(PADRAO_MIOLO, "s").exec(html);
  if (!m) return null;
  let miolo = m[1];
  for (const [p, t] of REGRAS_MIOLO) miolo = miolo.replace(new RegExp(p, "gi"), t);
  const pega = (p: string) => (new RegExp(p, "s").exec(html)?.[1] ?? "").trim();
  return { miolo, titulo: pega(PADRAO_TITULO), preheader: pega(PADRAO_PREHEADER), motivo: pega(PADRAO_MOTIVO) };
}

/** CSS de celular que o `<head>` antigo dava ao miolo (as classes continuam no HTML). */
export const CSS_CELULAR_CADENCIA =
  "@media only screen and (max-width:620px){.px{padding-left:22px!important;padding-right:22px!important}"
  + ".h1m{font-size:24px!important;line-height:31px!important}.dsk{display:none!important}"
  + ".btn-cell{display:block!important;width:100%!important;padding:0 0 10px 0!important}}";
