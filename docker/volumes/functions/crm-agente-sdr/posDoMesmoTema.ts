// Duas pós do mesmo tema, uma só para médico veterinário e outra aberta às demais formações (30/12/2026).
//
// Um biólogo disse "cannabis", a IA abriu a Cannabis Medicinal Veterinária e o dispensou ("é exclusiva para médicos
// veterinários"). Desde 22/12 existe a Cannabis Medicinal para Atuação Multiprofissional, que aceita Biologia. O lead diz o
// tema, não a pós: quem escolhe entre as duas é a formação dele.
import { semPontuacao } from './linhaDaMatriz.ts';

export const CANNABIS_VETERINARIA = { id: '5aedb8e2-2869-468d-a3fe-7732616c9380', nome: 'Cannabis Medicinal Veterinária' };
export const CANNABIS_MULTIPROFISSIONAL = {
  id: '86384086-536c-4d36-b18d-bef4771ee351', nome: 'Cannabis Medicinal para Atuação Multiprofissional',
};
const CURSO_LIVRE = 'Curso de Cannabis Medicinal (curso livre)';

type Lead = { formacao_academica?: unknown; jornada?: unknown } | null | undefined;

/** A graduação que o lead já disse (ficha) ou a do cadastro. Resposta vaga ("formado") não diz qual é. */
export function formacaoConhecida(lead: Lead): string {
  const coleta = (lead?.jornada as { coleta?: { graduacao?: unknown } } | null | undefined)?.coleta;
  for (const v of [coleta?.graduacao, lead?.formacao_academica]) {
    const f = semPontuacao(v);
    if (f.length >= 4 && !/^(formad[oa]?|graduad[oa]?|superior|outr[oa]s?|nao|sim|estudante)( |$)/.test(f)) return String(v).trim();
  }
  return '';
}
const ehVeterinaria = (formacao: string) => /veterin|med ?vet/.test(semPontuacao(formacao));

/** A pós que o lead pediu pelo tema deve ser a multiprofissional? Só com a formação conhecida e sem ele pedir a veterinária. */
export function trocarPelaMultiprofissional(cursoId: unknown, pedidoDoLead: unknown, formacao: string): boolean {
  return cursoId === CANNABIS_VETERINARIA.id && !!formacao && !ehVeterinaria(formacao) && !/veterin/.test(semPontuacao(pedidoDoLead));
}

/** "Cannabis" sem dizer o produto: o curso livre ou a pós. Qual das duas pós, a formação responde. */
export function opcoesDeCannabis(formacao: string): { opcoes: string[]; instrucao: string } {
  const pergunta = 'Pergunte se quer o curso livre ou a pós. Não conclua o produto, não troque o interesse nem aplique requisitos ou preço antes de esclarecer.';
  const vet = `Pós em ${CANNABIS_VETERINARIA.nome}`;
  const multi = `Pós em ${CANNABIS_MULTIPROFISSIONAL.nome}`;
  if (formacao) return { opcoes: [CURSO_LIVRE, ehVeterinaria(formacao) ? vet : multi], instrucao: pergunta };
  return {
    opcoes: [CURSO_LIVRE, `${vet} (só para médicos veterinários)`, `${multi} (para as outras formações)`],
    instrucao: `${pergunta} Não peça que ele escolha entre as duas pós: a formação dele define qual é.`,
  };
}
