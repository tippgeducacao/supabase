// Currículo do COORDENADOR escrito para UMA pós (17/12/2026) — a parte pura da edge
// ped-coordenador-curriculo-gerar: o que vai para a IA, o formato de saída e a limpeza.
//
// A IA junta o cadastro do professor (bio, tópicos, titulação, histórico, atuação prática) com o que a pós
// ensina (grade, público, ficha de venda) e devolve uma proposta. Nada é gravado aqui: o Pedagógico edita e
// salva na tela (regra «o Pedagógico tem a palavra final»). O cadastro do professor não muda.

export const MAX_TOPICOS = 6;
export const MAX_MINI_BIO = 1500;
const MAX_TITULO = 40;
const MAX_TEXTO = 280;
const MAX_LACUNAS = 8;
export const MAX_ORIENTACAO = 600;

/** Cadastro do professor como vem de ped_professores (só o que interessa). */
export interface ProfessorCadastro {
  nome: string;
  titulacao?: string | null;
  graduacao?: string | null;
  cargo_atual?: string | null;
  area_expertise?: string | null;
  especialidades?: string[] | null;
  anos_pratica?: number | null;
  anos_docencia?: number | null;
  descricao_ia?: string | null;
  bio_gerada_ia?: string | null;
  bio_curta?: string | null;
  mini_curriculo?: string | null;
  curriculo_topicos?: unknown;
  historico_profissional?: unknown;
  anotacoes_internas?: string | null;
}

const RECUSA_DA_IA =
  /n[ãa]o consigo|dados suficientes|informa[çc][õo]es suficientes|mini-?biografia|\bbrief\b|^infelizmente|conforme as regras|n[ãa]o (?:[ée] poss[íi]vel|foi poss[íi]vel) gerar/i;

function limpa(s: unknown, max: number): string {
  return String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function linhasDoHistorico(h: unknown): { experiencias: string[]; atuacoes: string[] } {
  const exps = Array.isArray(h) ? h : (h as { experiencias?: unknown } | null)?.experiencias;
  const atu = h && !Array.isArray(h) ? (h as { atuacoes?: unknown }).atuacoes : null;
  const experiencias = (Array.isArray(exps) ? exps : []).slice(0, 12).map((e) => {
    if (typeof e === "string") return limpa(e, 300);
    const x = (e ?? {}) as Record<string, unknown>;
    const periodo = [x.periodo_inicio ?? x.periodo, x.periodo_fim].filter(Boolean).join("–");
    return limpa([x.cargo, x.instituicao ? `— ${x.instituicao}` : "", periodo ? `(${periodo})` : "", x.descricao ? `— ${x.descricao}` : ""].filter(Boolean).join(" "), 300);
  }).filter(Boolean);
  const atuacoes = (Array.isArray(atu) ? atu : []).slice(0, 20).map((a) => {
    const x = (a ?? {}) as Record<string, unknown>;
    return limpa([x.tipo, x.descricao, x.escala ? `(${x.escala})` : ""].filter(Boolean).join(" "), 300);
  }).filter(Boolean);
  return { experiencias, atuacoes };
}

/** O cadastro do coordenador em texto. É a ÚNICA fonte de fatos sobre a pessoa. */
export function textoDoProfessor(p: ProfessorCadastro): string {
  const bios = [p.bio_curta, p.bio_gerada_ia, p.descricao_ia, p.mini_curriculo]
    .map((b) => limpa(b, 2000))
    .filter((b) => b.length >= 40 && !RECUSA_DA_IA.test(b));
  const unicas = [...new Set(bios)];
  const topicos = Array.isArray(p.curriculo_topicos)
    ? (p.curriculo_topicos as { titulo?: unknown; texto?: unknown }[])
      .map((t) => `${limpa(t?.titulo, 60)}: ${limpa(t?.texto, 300)}`)
      .filter((l) => !l.startsWith(":") && !l.endsWith(": "))
    : [];
  const { experiencias, atuacoes } = linhasDoHistorico(p.historico_profissional);
  const linhas = [
    `Nome (só para a flexão de gênero; não citar): ${limpa(p.nome, 120)}`,
    p.titulacao ? `Titulação: ${limpa(p.titulacao, 200)}` : "",
    p.graduacao ? `Graduação: ${limpa(p.graduacao, 200)}` : "",
    p.cargo_atual ? `Cargo atual: ${limpa(p.cargo_atual, 200)}` : "",
    p.area_expertise ? `Área de expertise: ${limpa(p.area_expertise, 200)}` : "",
    p.especialidades?.length ? `Especialidades: ${p.especialidades.map((e) => limpa(e, 60)).join(", ")}` : "",
    p.anos_pratica != null ? `Anos de prática: ${p.anos_pratica}` : "",
    p.anos_docencia != null ? `Anos de docência: ${p.anos_docencia}` : "",
    unicas.length ? `### Bio(s) do cadastro\n${unicas.map((b) => `- ${b}`).join("\n")}` : "",
    topicos.length ? `### Currículo em tópicos do cadastro\n${topicos.map((t) => `- ${t}`).join("\n")}` : "",
    experiencias.length ? `### Experiências profissionais\n${experiencias.map((e) => `- ${e}`).join("\n")}` : "",
    atuacoes.length ? `### Atuação prática de campo\n${atuacoes.map((e) => `- ${e}`).join("\n")}` : "",
    p.anotacoes_internas ? `### Anotações internas (contexto; não citar literalmente)\n${limpa(p.anotacoes_internas, 1500)}` : "",
  ].filter(Boolean);
  return linhas.join("\n");
}

/** Cadastro curto demais = a IA teria de inventar a pessoa. */
export function cadastroSuficiente(p: ProfessorCadastro): boolean {
  const t = textoDoProfessor({ ...p, nome: "" });
  return t.replace(/^Nome.*$/m, "").trim().length >= 120;
}

export const SISTEMA_COORDENADOR =
  "Você escreve o currículo do COORDENADOR de uma pós-graduação para os materiais de venda (apresentação do " +
  "vendedor ao lead, ementa em PDF). O público são médicos-veterinários, zootecnistas, agrônomos e profissionais do " +
  "agro avaliando a pós. O objetivo é mostrar por que ESTA pessoa é quem deve coordenar ESTA pós: autoridade, " +
  "experiência prática e ligação direta com o que o curso ensina.\n\n" +
  "REGRAS:\n" +
  "- Fatos sobre a pessoa (formação, titulação, instituições, cargos, números, prêmios) vêm SOMENTE do cadastro do " +
  "coordenador. Nunca invente, nunca arredonde número, nunca acrescente instituição. O material da pós serve só para " +
  "escolher o que destacar e para ligar a experiência dele ao conteúdo do curso.\n" +
  "- Se o cadastro não sustenta algo que seria bom dizer, deixe de fora e registre em «lacunas» (curto, o que falta " +
  "cadastrar). Lacuna nunca entra no texto.\n" +
  "- Flexão de gênero pelo nome (Médica/Médico, Doutora/Doutor, Mestranda/Mestrando). Nunca cite o nome dele nem nomes " +
  "de turma: o texto aparece ao lado da foto e do nome.\n" +
  "- Português do Brasil, tom técnico e confiante, frases ativas. Sem clichês («vasta experiência», «amplo conhecimento», " +
  "«renomado»), sem markdown, sem emojis.\n" +
  "- mini_bio: parágrafo único, 3 a 5 frases, 90 a 150 palavras. Abra com formação + titulação mais alta " +
  "(ex.: «Médica Veterinária e Doutora em …»). Feche dizendo o que ele traz para os alunos DESTA pós, citando temas " +
  "da grade que ele domina.\n" +
  "- topicos: 5 a 6 itens {titulo, texto}. titulo com 1 a 3 palavras. texto com até ~20 palavras, uma ideia. Ordem: " +
  "Titulação (primeiro, decisão da diretoria), Formação, Experiência, Atuação em campo, Na coordenação (o que ele faz " +
  "pela pós e pelos alunos, ligado à grade), e um Diferencial opcional. Pule o tópico sem dado real.";

export function pedidoDoCurriculo(material: string, professor: string, posNome: string, orientacao: string): string {
  const o = limpa(orientacao, MAX_ORIENTACAO);
  return [
    `Escreva o currículo do coordenador da pós «${posNome}».`,
    "",
    "## Cadastro do coordenador (a única fonte de fatos sobre a pessoa)",
    professor,
    "",
    "## Material da pós (o que o curso ensina e para quem)",
    material,
    o ? `\n## Pedido do Pedagógico para esta versão\n${o}\n(Siga o pedido no que o cadastro sustentar; o que não sustentar vai para lacunas.)` : "",
  ].join("\n");
}

export const SCHEMA_CURRICULO: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["mini_bio", "topicos", "lacunas"],
  properties: {
    mini_bio: { type: "string" },
    topicos: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["titulo", "texto"],
        properties: { titulo: { type: "string" }, texto: { type: "string" } },
      },
    },
    lacunas: { type: "array", items: { type: "string" } },
  },
};

export interface CurriculoGerado {
  mini_bio: string;
  topicos: { titulo: string; texto: string }[];
  lacunas: string[];
}

/** Confere e limpa a resposta. Sem bio e sem tópico = erro (nada útil para editar). */
export function normalizarCurriculo(bruto: unknown): CurriculoGerado {
  const o = (bruto && typeof bruto === "object" ? bruto : {}) as Record<string, unknown>;
  const mini_bio = String(o.mini_bio ?? "").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim().slice(0, MAX_MINI_BIO);
  const topicos = (Array.isArray(o.topicos) ? o.topicos : [])
    .map((t) => ({ titulo: limpa((t as { titulo?: unknown })?.titulo, MAX_TITULO), texto: limpa((t as { texto?: unknown })?.texto, MAX_TEXTO) }))
    .filter((t) => t.titulo && t.texto)
    .slice(0, MAX_TOPICOS);
  const lacunas = (Array.isArray(o.lacunas) ? o.lacunas : []).map((l) => limpa(l, 200)).filter(Boolean).slice(0, MAX_LACUNAS);
  const bioOk = mini_bio && !RECUSA_DA_IA.test(mini_bio) ? mini_bio : "";
  if (!bioOk && !topicos.length) throw new Error("A IA não devolveu um currículo utilizável. Tente de novo.");
  return { mini_bio: bioOk, topicos, lacunas };
}
