// Corte do prompt, primeira parte (03/12/2026, fase 4 do plano conjunto).
//
// A IA do SDR Pós lia cerca de 495 instruções em toda resposta. Parte delas só interessa a uma situação
// (curso livre, aula ou evento, aluno da PPG, quem ainda cursa a graduação) e mesmo assim ia para todo lead.
// Com a chave `prompt_enxuto` ligada, esses quatro blocos entram só quando a conversa tem o assunto.
// Nenhum texto foi reescrito: o bloco entra inteiro, no mesmo lugar, ou não entra.
//
// A leitura é propositalmente larga: na dúvida o bloco FICA. Errar para mais custa só as palavras de
// sempre; errar para menos tiraria da IA a regra que ela precisa.
//
// O que sai quando o assunto não apareceu:
//   eventos       → bloco "AULA OU EVENTO" do system
//   cursosLivres  → bloco "CURSOS LIVRES À VENDA" do system (a ferramenta devolve a mesma instrução no retorno)
//   alunoPpg      → "Vínculo com a PPG e intenção atual" do system (segue na descrição de pausa_ia)
//   estudante     → régua "ELEGIBILIDADE DE QUEM AINDA CURSA A GRADUAÇÃO" do relógio de toda rodada
import type { Msg } from './historico.ts';
import { conversaTexto } from './horariosDaConversa.ts';
import { CURSOS_LIVRES_VENDA } from './cursosLivresVenda.ts';
import { falasPropriasDoLead, temEvidenciaAlunoPpg } from './evidenciaAlunoPpg.ts';

export const CHAVE_PROMPT_ENXUTO = 'prompt_enxuto';

/** true = a conversa tem o assunto, o bloco fica. */
export type SituacoesDoPrompt = { eventos: boolean; cursosLivres: boolean; alunoPpg: boolean; estudante: boolean };

const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Medido em 80 conversas reais (03/12): ler a conversa INTEIRA mantinha quase tudo, porque as nossas falas
// dizem "aulas ao vivo", "nossos alunos", "períodos de atendimento". Por isso aluno e estudante leem só as
// falas do próprio lead, e aula/evento nas nossas falas exige um termo de evento, não a palavra "aula" solta.
const RE_EVENTO_DITO_PELO_LEAD = /\b(?:aula|aulas|aulao|live|lives|evento|eventos|palestra|webinar|transmissao|workshop|masterclass|youtube|congresso|simposio)\b/;
const RE_EVENTO_NAS_NOSSAS_FALAS = /\b(?:live|webinar|palestra|aulao|masterclass|workshop|evento|congresso|simposio)\b|\baula (?:gratuita|aberta|inaugural|de hoje|hoje|ao vivo hoje)\b|\blink da aula\b|\bte espero na aula\b/;
const RE_CURSO_LIVRE = /\bcursos? (?:livres?|rapidos?|avulsos?|curtos?|de extensao)\b|\bcattle clinic\b|\bhotmart\b|\bcurso de cannabis\b|\bdesenvolvimento (?:em )?cannabis\b/;
const RE_ALUNO = /\balun[oa]s?\b|\bex ?alun|\bmatricul/;
const RE_ESTUDANTE = /\b(?:cursando|estudante|estudando|graduando|graduanda|formand[oa]|me formo|vou me formar|formo em|formatura|concluo|vou concluir|termino|vou terminar|semestre|faculdade|ultimo ano|tcc|estagio|estagiari[oa])\b|\bnao (?:me )?formei\b|\bainda (?:nao|estou|to|curso)\b|\b\d{1,2} ?o? periodo\b/;
const RE_VEREDITO_DE_ESTUDANTE = /PRECISA_DATA_CONCLUSAO|REPROVADO_PRAZO|CONFIRMAR_CONCLUSAO/;

// "cannabis" sozinho é também o nome de uma pós: só o nome completo de um curso livre conta.
const ALIASES_DE_CURSO_LIVRE = CURSOS_LIVRES_VENDA.flatMap((c) => c.aliases.filter((a) => a.split(' ').length >= 4).map((a) => ` ${sem(a)} `));

const limpo = (t: string) => ` ${sem(t).replace(/[^a-z0-9]+/g, ' ')} `;

/** Nesta fala o lead diz que ainda estuda, ou quando se forma? */
export const falaDeEstudante = (fala: string): boolean => RE_ESTUDANTE.test(limpo(fala));

export function situacoesDaConversa(messages: readonly Msg[], extra: { temAula: boolean }): SituacoesDoPrompt {
  const bruto = conversaTexto(messages as Msg[]);
  const tudo = limpo(bruto);
  const doLead = ` ${falasPropriasDoLead(messages).join(' ')} `;
  const nossas = limpo(messages.filter((m) => m?.role === 'assistant').map((m) => typeof m.content === 'string' ? m.content
    : Array.isArray(m.content) ? m.content.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text ?? '')).join(' ') : '').join(' '));
  return {
    eventos: extra.temAula || RE_EVENTO_DITO_PELO_LEAD.test(doLead) || RE_EVENTO_NAS_NOSSAS_FALAS.test(nossas),
    cursosLivres: RE_CURSO_LIVRE.test(tudo) || ALIASES_DE_CURSO_LIVRE.some((a) => tudo.includes(a)),
    alunoPpg: temEvidenciaAlunoPpg(messages) || RE_ALUNO.test(doLead),
    estudante: RE_ESTUDANTE.test(doLead) || RE_VEREDITO_DE_ESTUDANTE.test(bruto),
  };
}

/** Quantos dos quatro blocos saíram desta chamada (para a telemetria). */
export function blocosCortados(s: SituacoesDoPrompt): string[] {
  return (Object.keys(s) as (keyof SituacoesDoPrompt)[]).filter((k) => !s[k]);
}
