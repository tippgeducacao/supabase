/**
 * Sigla da pós nos sites (`/pos-gcc`, `/pos-sa`…, registro `pos.ts` em ~/projetos/compartilhado) →
 * `slug` de `comercial_cursos`. DONO ÚNICO do mapa: a ementa pública (`src/config/ementaPublica.ts`),
 * o job do PDF (`scripts/ementas/gerar-cache.mjs`, que lê ESTE arquivo por regex) e as edges das
 * Landing Pages (`mkt-professores-da-pos`, `mkt-ementa-da-pos`).
 *
 * ⚠️ Pós nova no site precisa de linha aqui, senão a ementa responde "curso não encontrado" e o
 * site fica com a lista de professores do código. Curso sem `pos_graduacao_id` não tem grade.
 */
export const EMENTA_SIGLA_TO_SLUG: Record<string, string> = {
  sa: "sanidade-avicola",
  pc: "mba-postura-comercial",
  qsaoa: "qualidade-seguranca-poa",
  ps: "producao-suinos",
  ngb: "nutricao-gestao-bovinos",
  suz: "saude-unica-zoonoses",
  cmcb: "clinica-medica-cirurgica-bovinos",
  cbea: "comportamento-bea-animal",
  cmmv: "cannabis-medicinal",
  gpera: "mba-gestao-pessoas-extensao-rural",
  gcc: "gestao-cooperativas-credito",
  crcv: "mba-em-credito-rural-cooperativismo-e-vendas",
  gpl: "mba-gestao-pecuaria-leiteira",
  rngb: "reproducao-nutricao-gestao-bovinos",
  // As 5 pós das páginas que ainda não tinham ementa pública (Landing Pages, 01/12/2026).
  mifv: "medicina-integrativa-e-fitoterapia-com-enfase-em-caes-e-gatos",
  gia: "gestao-da-industria-de-alimentos-enfase-em-tecnologia-e-inteligencia-artificial",
  mva: "pos-graduacao-em-marketing-e-vendas-no-agronegocio",
  ppt: "piscicultura-e-producao-de-tilapia",
  gpdca: "gestao-de-pessoas-e-desenvolvimento-de-carreira-no-agronegocio",
  // Volta em dez/2026 para campanha (site.ppgvet.com.br/pos-cbeap, 08/12/2026).
  cbeap: "comportamento-e-bem-estar-animal-enfase-em-producao-animal",
  // Lançamento de dez/2026 (site.ppgvet.com.br/pos-mf, 22/12/2026).
  mf: "medicina-felina",
  // Pós nova no site da PPG (site.ppgeducacao.com.br/pos-cmam, 23/12/2026).
  cmam: "cannabis-medicinal-para-atuacao-multiprofissional",
};
