// Qual conjunto de textos a IA principal lê: o da produção (Claude, todos os leads) ou o da Luna
// (canário, prompts-luna.ts). 29/09/2026: a Luna ganhou a sua cópia para ser cortada e testada sem
// mudar o João dos outros leads. O PEDIDO é o mesmo, na mesma ordem (agente.ts); só muda a fonte.
// 01/12/2026: 'luna-v2' = regras v2 (prompts-luna-v2.ts), só com a chave regras_v2 (regrasV2.ts).
import { AGENTE_QUALIFICADOR, AGENTE_VALIDACAO } from './prompts.ts';
import { INSTRUCAO_MEMORIA_HUMANA } from './memoriaHumana.ts';
import { INSTRUCAO_FATOS_DO_LEAD } from './fatosLead.ts';
import { INSTRUCAO_ALUNO_PPG } from './evidenciaAlunoPpg.ts';
import { INSTRUCAO_DISPONIBILIDADE_CONTATO } from './disponibilidadeContato.ts';
import { INSTRUCAO_EVENTOS } from './instrucaoEventos.ts';
import { INSTRUCAO_FICHA } from './fichaAtendimento.ts';
import { INSTRUCAO_VOZ } from './vozDoJoao.ts';
import { INSTRUCAO_CANAL_RESPOSTA } from './canalResposta.ts';
import {
  LUNA_AGENTE_QUALIFICADOR, LUNA_AGENTE_VALIDACAO, LUNA_CANAL_RESPOSTA, LUNA_DISPONIBILIDADE, LUNA_EVENTOS,
  LUNA_FATOS_DO_LEAD, LUNA_FICHA, LUNA_MEMORIA_HUMANA, LUNA_VOZ, LUNA_ROTEAMENTO_FERRAMENTAS,
} from './prompts-luna.ts';
import {
  V2_AGENTE_AULA, V2_AGENTE_CAMPANHA_DIRETA, V2_AGENTE_QUALIFICADOR, V2_AGENTE_RECONTATO, V2_AGENTE_VALIDACAO,
  V2_CANAL_RESPOSTA, V2_DISPONIBILIDADE, V2_EVENTOS, V2_FATOS_COMPLETOS, V2_FICHA, V2_INSTRUCAO_AULA, V2_MEMORIA_HUMANA, V2_VOZ,
} from './prompts-luna-v2.ts';

export type ConjuntoPrompt = 'producao' | 'luna' | 'luna-v2';

export interface BlocosDoPrompt {
  /** Persona de abertura (antes do horário) e de fechamento, já com elegibilidade + materiais no fim. */
  validacao: string;
  qualificador: string;
  memoriaHumana: string;
  fatosDoLead: string;
  disponibilidade: string;
  eventos: string;
  ficha: string;
  voz: string;
  canalResposta: string;
  /**
   * Só na v2: as outras personas e a instrução da aula. Ausente = os textos de sempre
   * (AGENTE_AULA, AGENTE_RECONTATO, AGENTE_CAMPANHA_DIRETA, INSTRUCAO_AULA_PILOTO), escolhidos por quem monta.
   */
  aula?: string;
  recontato?: string;
  campanha?: string;
  instrucaoAula?: string;
}

const PRODUCAO: BlocosDoPrompt = {
  validacao: AGENTE_VALIDACAO, qualificador: AGENTE_QUALIFICADOR, memoriaHumana: INSTRUCAO_MEMORIA_HUMANA,
  fatosDoLead: INSTRUCAO_FATOS_DO_LEAD, disponibilidade: INSTRUCAO_DISPONIBILIDADE_CONTATO, eventos: INSTRUCAO_EVENTOS,
  ficha: INSTRUCAO_FICHA, voz: INSTRUCAO_VOZ, canalResposta: INSTRUCAO_CANAL_RESPOSTA,
};
const LUNA: BlocosDoPrompt = {
  validacao: LUNA_AGENTE_VALIDACAO, qualificador: LUNA_AGENTE_QUALIFICADOR, memoriaHumana: LUNA_MEMORIA_HUMANA,
  fatosDoLead: [INSTRUCAO_ALUNO_PPG, LUNA_FATOS_DO_LEAD, LUNA_ROTEAMENTO_FERRAMENTAS].join('\n\n'), disponibilidade: LUNA_DISPONIBILIDADE, eventos: LUNA_EVENTOS,
  ficha: LUNA_FICHA, voz: LUNA_VOZ, canalResposta: LUNA_CANAL_RESPOSTA,
};
const LUNA_V2: BlocosDoPrompt = {
  validacao: V2_AGENTE_VALIDACAO, qualificador: V2_AGENTE_QUALIFICADOR, memoriaHumana: V2_MEMORIA_HUMANA,
  fatosDoLead: V2_FATOS_COMPLETOS, disponibilidade: V2_DISPONIBILIDADE, eventos: V2_EVENTOS,
  ficha: V2_FICHA, voz: V2_VOZ, canalResposta: V2_CANAL_RESPOSTA,
  aula: V2_AGENTE_AULA, recontato: V2_AGENTE_RECONTATO, campanha: V2_AGENTE_CAMPANHA_DIRETA, instrucaoAula: V2_INSTRUCAO_AULA,
};

export function blocosDoPrompt(conjunto: ConjuntoPrompt): BlocosDoPrompt {
  return conjunto === 'luna-v2' ? LUNA_V2 : conjunto === 'luna' ? LUNA : PRODUCAO;
}
