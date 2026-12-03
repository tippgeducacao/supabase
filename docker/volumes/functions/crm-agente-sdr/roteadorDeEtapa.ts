// Roteador de etapa (03/12/2026, plano híbrido): a MESMA chamada do roteador, respondendo também os fatos da etapa.
//
// O roteador de hoje responde uma pergunta só ("o lead já escolheu um horário específico?" → abertura ou
// fechamento) e acerta 99,58% das rodadas (medido em 135 rodadas conferidas por dois leitores). A leitura da
// etapa por expressão regular (etapa.ts) mostrou furos no mesmo dia. Decisão: não baixar a assertividade.
//
// Por isso o pedido é o do roteador, sem tirar nem mudar nada: mesmo prompt, mesmos blocos, mesmo histórico e o
// mesmo campo `agent`. Só se ACRESCENTA um bloco com duas perguntas e dois campos na saída:
//   convite_feito       o lead já foi convidado, na conversa, para a reunião com o monitor?
//   lead_quer_horario   o lead já pediu, escolheu ou propôs horário?
// A etapa sai desses fatos por código (`etapaDoRoteador`), e o que é dado do sistema vence o modelo: reunião de
// pé na agenda é reunião marcada, não importa o que a conversa pareça.
import type { Msg } from './historico.ts';
import type { Etapa } from './etapa.ts';
import { agenteDaRespostaRouter, chamarAnthropic, pedidoRouter, type MetadadosRespostaRouter, type ProvedorIA } from './agente.ts';
import type { ObservadorModelo } from './capturaModelo.ts';

export const CHAVE_ROTEADOR_DE_ETAPA = 'roteador_de_etapa';

export const PROMPT_FATOS_DA_ETAPA = `# FATOS DA ETAPA (além do agent)

Além de \`agent\`, que segue EXATAMENTE o critério acima, responda duas perguntas sobre a conversa inteira. Elas não mudam a decisão de \`agent\`.

## convite_feito
O lead já foi convidado, NA CONVERSA, para a reunião com o monitor?
- true: o SDR, respondendo o lead, ou um vendedor ([ATENDIMENTO_HUMANO]) chamou o lead para a conversa com o monitor, para o meet ou para uma reunião, ofereceu horário ou perguntou quando ele pode conversar ("procuro um encaixe pra ainda hoje?", "consegue conversar hoje?", "tenho 15h ou 16h30").
- false: ninguém convidou ainda.
- Mensagem de campanha ou disparo enviada ANTES de o lead escrever qualquer coisa não conta. Se o único convite é esse, false.
- Convite antigo conta, desde que tenha vindo depois de o lead ter escrito.

## lead_quer_horario
O lead já pediu, escolheu ou propôs horário para a reunião?
- true: pediu para marcar ("quero agendar", "pode marcar", "que horas tem?"), aceitou um horário oferecido, propôs dia ou hora, ou disse em que período pode ("amanhã à tarde", "depois das 18h").
- true também: respondeu "sim", "pode ser", "claro" ou um emoji de positivo logo depois de um convite para a reunião ou de uma pergunta sobre conversar.
- false: só tirou dúvida, pediu material ou preço, objetou, recusou, adiou sem dizer quando, ou disse que agora não pode sem dizer quando pode.
- false: a hora que ele cita não é para a reunião (trabalho, aula, evento).
- Se quis e depois desistiu ou recusou de forma clara, vale o estado de agora.
- Se \`agent\` é agente_qualificador, lead_quer_horario é true.`;

/** O pedido do roteador de hoje, com o bloco dos fatos e os dois campos a mais na saída. */
export function pedidoRoteadorDeEtapa(historicoLimpo: Msg[]): Record<string, unknown> {
  const base = pedidoRouter(historicoLimpo) as { system: { type: string; text: string; cache_control?: unknown }[]; tools: any[] } & Record<string, unknown>;
  const system = [...base.system.map(({ cache_control: _c, ...bloco }) => bloco),
    { type: 'text', text: PROMPT_FATOS_DA_ETAPA, cache_control: { type: 'ephemeral' } }];
  const ferramenta = base.tools[0];
  return {
    ...base,
    system,
    tools: [{
      ...ferramenta,
      description: 'Seleciona o agente correto para responder a mensagem e informa os fatos da etapa.',
      input_schema: {
        type: 'object',
        properties: { ...ferramenta.input_schema.properties, convite_feito: { type: 'boolean' }, lead_quer_horario: { type: 'boolean' } },
        required: ['agent', 'convite_feito', 'lead_quer_horario'],
        additionalProperties: false,
      },
    }],
  };
}

export type LeituraDoRoteador = {
  agente: 'agente_validacao' | 'agente_qualificador';
  convite_feito: boolean;
  lead_quer_horario: boolean;
  /** O critério do roteador de sempre: há um horário específico escolhido. */
  escolheu_horario: boolean;
};

/** A resposta do modelo → os fatos. `agent` fora do contrato é erro, como no roteador; fato ausente = false. */
export function leituraDoRoteadorDeEtapa(resp: any): LeituraDoRoteador {
  const agente = agenteDaRespostaRouter(resp);
  const entrada = (resp?.content ?? []).find((b: any) => b.type === 'tool_use')?.input ?? {};
  const escolheu = agente === 'agente_qualificador';
  return {
    agente,
    convite_feito: entrada.convite_feito === true,
    // Quem escolheu um horário específico quer horário, diga o modelo o que disser.
    lead_quer_horario: escolheu || entrada.lead_quer_horario === true,
    escolheu_horario: escolheu,
  };
}

/**
 * A etapa a partir dos fatos. O dado do sistema vence: reunião de pé na agenda é reunião marcada.
 * `reuniaoMarcada: null` (a agenda não pôde ser lida) vale como sem reunião, como em etapa.ts.
 */
export function etapaDoRoteador(l: Pick<LeituraDoRoteador, 'convite_feito' | 'lead_quer_horario'>, fatos: { reuniaoMarcada: boolean | null }): Etapa {
  if (fatos.reuniaoMarcada === true) return 'reuniao_marcada';
  if (l.lead_quer_horario) return 'agendamento';
  if (l.convite_feito) return 'convite';
  return 'abordagem';
}

export async function chamarRoteadorDeEtapa(
  historicoLimpo: Msg[],
  aoResponder?: (metadados: MetadadosRespostaRouter) => void,
  provedor: ProvedorIA | null = null,
  observarModelo?: ObservadorModelo,
): Promise<LeituraDoRoteador> {
  const resp = await chamarAnthropic(pedidoRoteadorDeEtapa(historicoLimpo), { 'anthropic-beta': 'structured-outputs-2025-11-13' }, provedor, undefined, observarModelo);
  aoResponder?.({ model: resp.model, usage: resp.usage,
    ...(resp.raciocinio_encadeado === true ? { raciocinio_encadeado: true, raciocinios_reenviados: resp.raciocinios_reenviados ?? 0 } : {}) });
  return leituraDoRoteadorDeEtapa(resp);
}
