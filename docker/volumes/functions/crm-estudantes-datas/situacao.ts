// Em que pé está a formatura de cada estudante (funil 2.5 ESTUDANTES). Puro: a edge lê e grava.
//
// A leitura da data e o prazo de matrícula são os MESMOS da IA (elegibilidadeFormatura.ts). Aqui só se decide
// qual das fontes vale e a partir de quando a pessoa é chamada: no dia em que o prazo de matrícula abre para ela
// (decisão do dono, 29/12/2026: 3 meses antes da formatura; a turma de dezembro e janeiro, em agosto).
import { avaliarConclusao, lerConclusao, limiteFormatura } from "../crm-agente-sdr/elegibilidadeFormatura.ts";

export type Situacao = "sem_data" | "espera" | "cabe" | "formado" | "nao_estudante";
export type Origem = "ficha" | "campo" | "retorno";

export interface Pendente {
  canon: string;
  /** O que a IA anotou na conversa. */
  concluida: string | null;
  tempo: string | null;
  ficha_em: string | null;
  /** O campo "Data prevista de formação" do contato, que uma pessoa pode corrigir. */
  campo_data: string | null;
  campo_em: string | null;
  /** O que foi escrito ao agendar o retorno; só vale quando não há ficha nem campo. */
  retorno_motivo: string | null;
  retorno_em: string | null;
  /** O que já estava guardado. */
  formatura: string | null;
  origem: Origem | null;
  ficha_tempo: string | null;
  ficha_concluida: string | null;
  ficha_lida_em: string | null;
}

export interface Calculado {
  canon: string;
  formatura: string | null;
  origem: Origem | null;
  situacao: Situacao;
  chamar_a_partir: string | null;
  ficha_tempo: string | null;
  ficha_concluida: string | null;
  ficha_em: string | null;
}

const UM_DIA_MS = 24 * 60 * 60 * 1000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const instante = (v: string | null) => {
  const n = Date.parse(v ?? "");
  return Number.isFinite(n) ? n : null;
};

/** O dia em que o prazo de matrícula abre para essa formatura: 3 meses antes. Dezembro e janeiro, 1º de agosto. */
export function chamarAPartirDe(formatura: string): string {
  const [ano, mes] = formatura.split("-").map(Number);
  if (mes === 12) return `${ano}-08-01`;
  if (mes === 1) return `${ano - 1}-08-01`;
  return iso(new Date(Date.UTC(ano, mes - 4, 1)));
}

/** O prazo de matrícula de hoje, em AAAA-MM-DD. */
export const limiteDeHoje = (agora: Date): string => iso(limiteFormatura(agora));

/** null = ainda cedo para concluir: a conversa é de agora e a data pode chegar na próxima mensagem. */
export function calcular(p: Pendente, agora: Date): Calculado | null {
  const concluida = (p.concluida ?? "").trim().toLowerCase() || null;
  const tempo = (p.tempo ?? "").trim() || null;
  // A ficha é regravada a cada conversa. Só conta como fala nova quando o que ela diz da formatura mudou:
  // senão "em 2 anos" andaria junto com o relógio e passaria por cima da correção feita por uma pessoa.
  const fichaMudou = tempo !== (p.ficha_tempo ?? null) || concluida !== (p.ficha_concluida ?? null);
  const fichaEm = (fichaMudou ? p.ficha_em : p.ficha_lida_em) ?? p.ficha_em;
  const ditoEm = instante(fichaEm);
  const base = { canon: p.canon, ficha_tempo: tempo, ficha_concluida: concluida, ficha_em: fichaEm };
  const fora = (situacao: Situacao): Calculado => ({ ...base, formatura: null, origem: null, situacao, chamar_a_partir: null });

  const leitura = avaliarConclusao(tempo, null, ditoEm === null ? agora : new Date(ditoEm)).leitura;
  let data = leitura.tipo === "data" ? iso(leitura.data) : null;
  let origem: Origem | null = data ? "ficha" : null;

  // Vale a informação mais nova entre a conversa e o campo do contato.
  const campoEm = instante(p.campo_em);
  const campoVence = !!p.campo_data && (!data || (campoEm !== null && (ditoEm === null || campoEm > ditoEm)));
  const fichaFalaPorUltimo = campoEm === null || ditoEm === null || ditoEm >= campoEm;
  if (concluida === "sim" && fichaFalaPorUltimo) return fora("formado");
  if (concluida === "nao" && fichaFalaPorUltimo) return fora("nao_estudante");
  if (campoVence) {
    data = p.campo_data;
    origem = "campo";
  }
  if (!data && p.retorno_motivo) {
    const dito = instante(p.retorno_em);
    const l = lerConclusao(p.retorno_motivo.replace("[formatura]", ""), dito === null ? agora : new Date(dito));
    if (l.tipo === "data") {
      data = iso(l.data);
      origem = "retorno";
    }
  }
  // "Ainda estou cursando" sem data não apaga a data que já se sabia, a não ser que alguém tenha limpado o campo.
  if (!data && p.formatura && p.origem !== "campo") {
    data = p.formatura;
    origem = p.origem;
  }

  if (!data) {
    const estuda = concluida === "cursando" || !!p.retorno_motivo || p.origem === "campo";
    if (!estuda) return fora("nao_estudante");
    if (ditoEm !== null && agora.getTime() - ditoEm < UM_DIA_MS) return null;
    return fora("sem_data");
  }
  // Data já passada, dita antes de passar: provavelmente formou, mas quem confirma é a pessoa. Data que já nasceu
  // passada, sem dizer que cursa, não é de estudante.
  if (origem === "ficha" && concluida !== "cursando" && ditoEm !== null && data < iso(new Date(ditoEm))) {
    return fora("nao_estudante");
  }
  return {
    ...base,
    formatura: data,
    origem,
    situacao: data <= limiteDeHoje(agora) ? "cabe" : "espera",
    chamar_a_partir: chamarAPartirDe(data),
  };
}
