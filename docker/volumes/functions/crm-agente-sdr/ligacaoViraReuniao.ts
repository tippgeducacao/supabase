// "Me liga", "liga 19:30", "pode ligar agora?" (28/12/2026, chave `ligacao_vira_reuniao`).
//
// Medido em 30 dias: 25 pedidos de ligação de 21 pessoas, todos pausados pela regra "ligação = passa para o time".
// Em 22 a pessoa estava aceitando conversar: 10 já diziam a hora (três delas, uma das que a gente tinha acabado de
// oferecer) e 12 queriam falar logo. Ninguém tinha recusado o Meet, e a IA não explicou que a conversa é por vídeo
// em nenhum. Das 18 sem reunião marcada, 13 ficaram sem. Pedido do Gustavo: dizer que é online, por chamada de vídeo
// no Google Meet, e levar para o agendamento; quem quer falar agora fica com o primeiro horário livre.
//
// Enquanto a chave não liga para todos, a regra entra por troca de texto. Ligou: o texto vai para a fonte
// (prompts-luna-v2.ts e tools-luna-v2.ts) e as trocas saem daqui.
export const CHAVE_LIGACAO_VIRA_REUNIAO = 'ligacao_vira_reuniao';

export const LINHA_LIGACAO_ANTES = '| Humano, ligação, matrícula paga ou vínculo com a PPG comprovado | pausa_ia tipo=pausa para o time. "Já faço pós" sem instituição não é vínculo. Não prometa ligação imediata. |';
export const LINHA_LIGACAO_DEPOIS = '| Humano, matrícula paga ou vínculo com a PPG comprovado | pausa_ia tipo=pausa para o time. "Já faço pós" sem instituição não é vínculo. |\n'
  + '| "me liga", "pode ligar", "liga às 19h30", "podemos falar por ligação?" | Quem pede para ligar quase sempre está aceitando a conversa com o monitor, que é online, por chamada de vídeo no Google Meet, uns 10 minutos: diga isso e siga para o horário na mesma mensagem. Disse hora ou período: é a escolha dele, consulta_disponibilidade nesse horário. Quer falar logo ("liga agora", "pode ligar"): consulta_disponibilidade com periodo_desejado=agora. "Meu tempo é corrido" junto do pedido é o motivo de ele querer o horário mais cedo, não objeção de tempo. |\n'
  + '| Só aceita telefone (já sabe que é por vídeo e insiste, ou não consegue fazer vídeo), a equipe já combinou a ligação com ele, ou já tem reunião marcada e quer falar antes | pausa_ia tipo=pausa para o time. Não prometa ligação imediata. |';

const PAUSA_ANTES = 'pausa para atendimento humano, ligação, matrícula paga';
const PAUSA_DEPOIS = 'pausa para atendimento humano, quem só aceita telefone, matrícula paga';
const PERIODO_AGORA = 'agora = ele quer falar logo ("liga agora", "pode ligar"): traz o primeiro horário livre da equipe';

/** As ferramentas da rodada com a regra da ligação: a saída da pausa e o período "agora" na agenda. */
export function comLigacaoViraReuniao<T extends { name: string; description?: string }>(tools: readonly T[]): T[] {
  return tools.map((t) => {
    if (t.name === 'pausa_ia') {
      return { ...t, description: (t.description ?? '').replace(LINHA_LIGACAO_ANTES, () => LINHA_LIGACAO_DEPOIS).replace(PAUSA_ANTES, () => PAUSA_DEPOIS) };
    }
    if (t.name !== 'consulta_disponibilidade') return t;
    // deno-lint-ignore no-explicit-any
    const copia = structuredClone(t) as any;
    for (const esquema of [copia.parameters, copia.input_schema]) {
      const periodo = esquema?.properties?.periodo_desejado;
      if (!Array.isArray(periodo?.enum)) continue;
      if (!periodo.enum.includes('agora')) periodo.enum.push('agora');
      periodo.description = `${periodo.description ?? ''} ${PERIODO_AGORA}.`.trim();
    }
    return copia;
  });
}

/** Até onde vai o "agora": os horários são de meia em meia hora, então cabem os dois próximos. */
const JANELA_DE_AGORA_MIN = 60;
export const querAgora = (input: { periodo_desejado?: unknown; horario_inicio_desejado?: unknown } | null | undefined): boolean =>
  String(input?.periodo_desejado ?? '').trim().toLowerCase() === 'agora' && !String(input?.horario_inicio_desejado ?? '').trim();

/**
 * A janela da próxima hora. A agenda olha primeiro o monitor dono do lead e só passa para os outros quando ele não tem
 * NENHUM horário na janela: com o dia inteiro, o dono livre só às 18h escondia o colega livre em 10 minutos.
 */
export function janelaDeAgora(agora: Date): { de: string; ate: string } {
  return { de: agora.toISOString(), ate: new Date(agora.getTime() + JANELA_DE_AGORA_MIN * 60_000).toISOString() };
}

type Consulta = { slots: { inicio: string }[]; erro: string | null };
/**
 * Sem vaga na próxima hora, o dia de hoje da EQUIPE: os horários do dono do lead e os dos colegas numa lista só, do mais
 * cedo para o mais tarde. No mesmo horário fica o dono. Uma das duas consultas falhou: vale a outra.
 */
export function agendaDaEquipe<T extends Consulta>(dono: T, equipe: T, limite = 6): T {
  if (equipe.erro) return dono;
  if (dono.erro) return equipe;
  const porHora = new Map([...equipe.slots, ...dono.slots].map((s) => [Date.parse(s.inicio), s]));
  const slots = [...porHora].sort(([a], [b]) => a - b).map(([, s]) => s).filter((_, i) => i < limite);
  return { ...dono, slots };
}

/** O que a agenda diz para quem quer falar agora. `achou` = há vaga na próxima hora. */
export function textoDeAgora(achou: boolean): string {
  return achou
    ? 'Ele quer falar agora, e o primeiro horário acima é o mais cedo da equipe: proponha só esse e, na mesma mensagem, pergunte só o que falta '
      + 'para marcar (a formação, se ainda não foi conferida; se já foi, se pode ser). A resposta dele vale como a escolha desse horário: crie a '
      + 'reunião em seguida, sem outra pergunta. Se o horário já tiver passado, consulte de novo e use o próximo.'
    : '\nEle queria falar agora, mas não há vaga na próxima hora: diga isso em poucas palavras e ofereça os primeiros horários acima.';
}
