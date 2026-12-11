// A trava de horário inventado separa horário OFERECIDO de horário CITADO (11/12/2026, chave `trava_horario_lida`).
//
// A trava (travasDaFala.ts, 'horario') pega todo horário escrito numa fala que tem "?" e exige que cada um venha
// da agenda, do lead ou de uma reunião criada. Ela não sabe o que é oferta: qualquer hora na mensagem conta.
// De 06 a 11/12 ela barrou 21 respostas em conversas reais e, pelo texto, em nenhuma o horário barrado era um
// horário oferecido: conversão de fuso (8), horário que o lead falou (5), horário negado, "às 17h não tenho
// mais vaga" (4), limite do atendimento, "atendemos até 17h30" (2) e reunião já marcada (2). Em 9 delas a
// resposta foi descartada na segunda vez e o lead ficou sem resposta.
//
// Somar exceção por frase ("não tenho", "até", "depois das") seria a quarta, quinta e sexta em código, e a
// próxima frase diferente cairia de novo. O defeito é adivinhar por texto solto o que é oferta. Duas peças:
//
//  1. A leitura sai do código. A conferência de sempre continua sendo o primeiro filtro (sem suspeita, nada
//     muda e nada é chamado). Havendo suspeita, um leitor pequeno responde uma pergunta só: quais desses
//     horários a mensagem OFERECE para a reunião? O código compara com a agenda e barra só o que foi oferecido
//     e não existe. O modelo lê, o código decide (o mesmo desenho do portão do follow-up e dos fatos da etapa).
//     Leitor fora do ar ou resposta fora do contrato = vale a conferência de sempre.
//
//  2. O silêncio acaba. Barrou duas vezes: no lugar de descartar a resposta, sai a oferta montada pelo código
//     com os horários reais da última consulta ("tenho hoje às 14h30 ou 17h. qual fica melhor pra vc?"). Sem
//     horário válido na conversa não há o que oferecer: aí a resposta segue descartada, como antes.
import type { Msg } from './historico.ts';
import { cortar } from './textoSeguro.ts';
import { chamarAnthropic, pedidoRouter, type MetadadosRespostaRouter, type ProvedorIA } from './agente.ts';
import { horariosAindaValidos } from './agendaEscolhida.ts';
import { escolherHorarios } from './followupToques.ts';
import type { FusoDoLead } from './fusoDoLead.ts';
import { horarioDeSlot } from './horarioNoEnvio.ts';
import { fechoDaQuebra } from './pedidoDeValor.ts';
import { resultadosDeFerramenta } from './travasDeterministicas.ts';

export const CHAVE_TRAVA_HORARIO_LIDA = 'trava_horario_lida';

export const PROMPT_HORARIOS_OFERECIDOS = `Você confere UMA mensagem que um atendente vai enviar a um lead pelo WhatsApp, sobre uma conversa por vídeo com um monitor.
Você recebe a mensagem e uma lista de horários que aparecem nela. Diga quais desses horários a mensagem OFERECE ao lead como opção para a conversa, ou afirma que estão disponíveis ou combinados. Em dúvida entre oferta e citação, é oferta.

É oferta: "tenho 18h ou 19h30", "consigo às 15h", "pode ser às 10h?", "quer garantir o horário das 14h?", "às 15h30 eu consigo", "fica pra hoje às 17h".

Não é oferta, é só citação:
- horário que a mensagem nega ou diz que já passou: "às 17h não tenho mais vaga", "o horário das 15h já passou";
- limite ou início do atendimento: "hoje atendemos até 17h30", "o atendimento começa às 9h";
- o mesmo horário oferecido, dito em outro fuso: "14h30 de Brasília, que são 13h30 aí";
- duração ou diferença: "1h a menos", "uns 10 minutos", "2h de antecedência";
- horário que o lead disse e a mensagem só repete, sem dizer que tem vaga nele: "certo, depois das 16h então", "sobre as 17h, vou conferir";
- horário de aula, evento ou de outra coisa que não é a conversa com o monitor.

Responda só pela ferramenta, com os horários da lista que são oferta, no mesmo formato HH:MM em que vieram. Nenhum é oferta: lista vazia.`;

/** O pedido ao leitor: a mensagem e os horários suspeitos. O modelo é o do roteador (o pequeno). */
export function pedidoHorariosOferecidos(fala: string, suspeitos: readonly string[]): Record<string, unknown> {
  return {
    model: (pedidoRouter([]) as Record<string, unknown>).model,
    max_tokens: 200,
    thinking: { type: 'disabled' },
    system: [{ type: 'text', text: PROMPT_HORARIOS_OFERECIDOS, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: `Mensagem:\n"""\n${fala}\n"""\n\nHorários da lista: ${suspeitos.join(', ')}` }],
    tools: [{
      name: 'horarios_oferecidos_output',
      description: 'Informa quais horários da lista a mensagem oferece para a conversa com o monitor.',
      input_schema: {
        type: 'object',
        properties: { oferecidos: { type: 'array', items: { type: 'string' } } },
        required: ['oferecidos'],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: 'tool', name: 'horarios_oferecidos_output' },
  };
}

const normal = (h: unknown) => {
  const m = /^(\d{1,2})[:h](\d{2})?$/i.exec(String(h ?? '').trim());
  return m ? `${m[1].padStart(2, '0')}:${m[2] ?? '00'}` : '';
};

/** A resposta → os horários da lista que são oferta. Fora do contrato é erro: quem chama fica com a conferência de sempre. */
export function oferecidosDaResposta(resp: any, suspeitos: readonly string[]): string[] {
  const entrada = (resp?.content ?? []).find((b: any) => b.type === 'tool_use')?.input;
  if (!Array.isArray(entrada?.oferecidos)) throw new Error(`Horários oferecidos fora do contrato: ${cortar(JSON.stringify(entrada ?? null), 120)}`);
  const ditos = new Set((entrada.oferecidos as unknown[]).map(normal));
  return suspeitos.filter((h) => ditos.has(normal(h)));
}

export async function chamarHorariosOferecidos(
  fala: string, suspeitos: readonly string[],
  aoResponder?: (metadados: MetadadosRespostaRouter) => void,
  provedor: ProvedorIA | null = null,
): Promise<string[]> {
  const resp = await chamarAnthropic(pedidoHorariosOferecidos(fala, suspeitos), { 'anthropic-beta': 'structured-outputs-2025-11-13' }, provedor);
  aoResponder?.({ model: resp.model, usage: resp.usage });
  return oferecidosDaResposta(resp, suspeitos);
}

/**
 * A oferta do código que sai no lugar da resposta descartada: os horários da última consulta que ainda valem,
 * do mesmo dia, com a frase de sempre. '' = não há horário válido na conversa (a resposta segue descartada).
 */
export function ofertaNoLugarDoSilencio(historico: readonly Msg[], agora: number, fuso?: FusoDoLead | null): string {
  const hojeIso = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(agora));
  // Só a ÚLTIMA consulta: é a que responde ao que o lead acabou de pedir ("só depois das 18h"). Uma consulta
  // anterior ainda tem horário válido, mas é justamente o que ele recusou.
  const ultima = resultadosDeFerramenta(historico).filter((r) => Array.isArray(r.slots_raw)).at(-1);
  const daUltima = new Set(((ultima?.slots_raw ?? []) as Record<string, unknown>[]).map((s) => `${s.data} ${String(s.horario ?? '').padStart(5, '0')}`));
  const validos = horariosAindaValidos(historico, agora, 20).filter((o) => daUltima.has(`${o.data} ${o.horario}`))
    .map((o) => horarioDeSlot({ ...o, ...(fuso ? { fuso } : {}) }));
  const escolhidos = escolherHorarios(validos, agora, 20, true);
  return escolhidos.length ? fechoDaQuebra(escolhidos, hojeIso) : '';
}
