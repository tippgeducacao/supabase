// Landing Pages — réguas puras do que os sites copiam (testes em landingPages.test.ts, sem rede).

/** Tamanho que cabe nas 5 linhas do card de professor dos sites. */
export const LIMITE_BIO_SITE = 185;

const ABREVIACAO = /^(dr|dra|me|ma|msc|m\.sc|ph\.?d|prof|profa|esp|sr|sra|ltda|s\.a|cia|nº|etc)$/i;

/** 1ª frase da bio, para quando o resumo ainda não existe (cabe no card, não corta no meio). */
export function primeiraFrase(bio: string | null | undefined): string | null {
  const texto = (bio ?? "").replace(/\s+/g, " ").trim();
  if (!texto) return null;
  // Fim de frase = ponto, espaço e maiúscula, depois de 40 caracteres; "Dr." e "M.Sc." no meio não contam.
  let frase = texto;
  for (const m of texto.matchAll(/\.\s+(?=[A-ZÀ-Ú])/g)) {
    const fim = m.index ?? 0;
    const palavra = /([\p{L}.]+)$/u.exec(texto.slice(0, fim))?.[1] ?? "";
    if (fim >= 40 && !ABREVIACAO.test(palavra)) {
      frase = texto.slice(0, fim + 1);
      break;
    }
  }
  if (frase.length <= LIMITE_BIO_SITE) return frase;
  const corte = frase.slice(0, LIMITE_BIO_SITE - 1);
  return `${corte.slice(0, corte.lastIndexOf(" "))}…`;
}

/** O pedido ao Claude: só fatos do texto, autoridade, sem enfeite. */
export function pedidoDaBio(nome: string, bio: string): string {
  return `Resuma a bio abaixo para o card do professor no site de uma pós-graduação em veterinária e agro.

Regras:
- Português do Brasil, terceira pessoa, no máximo ${LIMITE_BIO_SITE} caracteres contando espaços.
- Comece pela profissão e pela maior titulação; depois a experiência profissional mais forte (onde atuou, cargo, anos).
- Use só fatos que estão no texto. Não invente número, lugar, empresa nem título.
- Não repita o nome da pessoa. Sem travessão, sem aspas, sem adjetivos vazios ("renomado", "referência").
- Uma ou duas frases, terminando com ponto.

Responda só com o resumo, sem nada antes ou depois.

Professor: ${nome}
Bio:
${bio}`;
}

/** Confere o resumo do modelo; null = não serve (a edge tenta de novo ou fica com a 1ª frase). */
export function bioSiteValida(texto: string | null | undefined): string | null {
  const t = (texto ?? "").replace(/\s+/g, " ").replace(/^["“]|["”]$/g, "").trim();
  if (t.length < 40 || t.length > LIMITE_BIO_SITE + 15) return null;
  if (/[—–]/.test(t) || !/[.!]$/.test(t)) return null;
  return t;
}
