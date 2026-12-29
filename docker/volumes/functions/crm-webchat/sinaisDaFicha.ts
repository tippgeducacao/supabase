// O que o chat do site pode saber do cadastro sem contar nada a quem só digitou o telefone (29/12/2026).
// Chave de ensaio `webchat_sinais_da_ficha` (crm_agente_sdr_config), desligada.
//
// Conversa marcada: a orientação é a MESMA para todo visitante, exista reunião ou não, e nada do lead é lido. Se ela só
// aparecesse para quem tem reunião, a diferença na resposta contaria o fato, e o que a IA sabe ela pode falar.
//
// Formação já informada: NÃO existe este sinal, de propósito. Para calar a pergunta só de quem já tem formação no cadastro,
// a IA se comportaria diferente com o número de um lead: bastaria testar dois números. E para marcar, a pós precisa ser
// conferida com a formação: usar a do cadastro diria a um estranho se aquela pessoa pode ou não cursar.
import { chaveDeEnsaioLigada } from '../_shared/chaveDeEnsaio.ts';

export const CHAVE_SINAIS = 'webchat_sinais_da_ficha';

const CONVERSA_MARCADA = '\n\nCONVERSA MARCADA FORA DESTE CHAT: se a pessoa disser que já tem conversa ou reunião marcada, ou perguntar por uma, '
  + 'diga que a equipe confirma pelo WhatsApp do próprio número. Vale para todo mundo, exista ou não: você não tem como saber, '
  + 'então não confirme, não negue e não dê data, monitor nem link. Reunião marcada aqui, nesta conversa, segue normal.';

/** '' com a chave desligada. Só lê a chave: nenhuma consulta ao lead. */
export const sinaisDaFicha = async (supabase: Parameters<typeof chaveDeEnsaioLigada>[0], telefone: string): Promise<string> =>
  await chaveDeEnsaioLigada(supabase, CHAVE_SINAIS, telefone) ? CONVERSA_MARCADA : '';
