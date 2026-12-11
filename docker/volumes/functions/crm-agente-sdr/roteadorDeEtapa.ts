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
import { cortar } from './textoSeguro.ts';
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

// ── Fatos da etapa numa chamada À PARTE (03/12/2026, depois da primeira medição) ─────────────────────────────
// Medido em 135 rodadas conferidas: pedir os fatos na MESMA chamada mudou o campo `agent` em 8 rodadas (7 foram
// para o fechamento sem horário escolhido) e o acerto dele caiu de 97,78% para 96,30%. A regra é não baixar a
// assertividade, então o roteador fica intocado e os fatos vêm de uma segunda chamada, com prompt próprio.
export const PROMPT_SO_FATOS_DA_ETAPA = `# FATOS DE UM ATENDIMENTO POR WHATSAPP

Você lê a conversa entre o SDR de uma escola de pós-graduação e um lead. O objetivo do atendimento é marcar uma reunião curta do lead com um monitor, no meet. Responda três perguntas de sim ou não sobre a conversa inteira, pelo estado de AGORA. Sem análise, sem explicação.

Quem fala: \`assistant\` é o SDR; [ATENDIMENTO_HUMANO] no começo de uma fala do assistant marca um vendedor humano; \`user\` é o lead.

## convite_feito
O lead já foi convidado, NA CONVERSA, para a reunião com o monitor?
- true: o SDR, respondendo o lead, ou um vendedor chamou o lead para a conversa com o monitor, para o meet ou para uma reunião, ofereceu horário ou perguntou quando ele pode conversar ("procuro um encaixe pra ainda hoje?", "consegue conversar hoje?", "tenho 15h ou 16h30").
- false: ninguém convidou ainda.
- Mensagens de campanha ou disparo enviadas ANTES de o lead escrever qualquer coisa NÃO contam, mesmo que ofereçam horário ou tragam botão. Se todos os convites vieram antes da primeira fala do lead, responda false.
- Convite para AULA, live ou evento não é convite para a reunião.
- Pergunta de qualificação (formação, atuação, interesse) não é convite.
- Convite antigo conta, desde que tenha vindo depois de o lead ter escrito.

## lead_quer_horario
O lead já pediu, escolheu ou propôs horário para a reunião, e isso continua valendo agora?
- true: pediu para marcar ("quero agendar", "pode marcar", "que horas tem?"), aceitou um horário oferecido, propôs dia ou hora, ou disse em que período pode ("amanhã à tarde", "depois das 18h").
- true: respondeu "sim", "pode ser", "claro" ou um emoji de positivo logo depois de um convite para a reunião ou de uma pergunta sobre conversar.
- false: só tirou dúvida, pediu material ou preço, objetou, recusou, ou disse que agora não pode sem dizer quando pode.
- false: adiou sem data ("vou ver e te aviso", "depois eu falo", "só ano que vem").
- false: só tocou num botão de campanha, respondeu enquete ou mandou resposta automática.
- false: a hora que ele cita não é para a reunião (trabalho, aula, evento).
- false: a reunião de que falavam já aconteceu ou foi cancelada e ele não pediu outra.

## cabe_convite_agora
Pelo que o lead disse por último, este é um momento em que cabe chamá-lo para a reunião e oferecer horário?
- false: recusou ou disse que não tem interesse ("não quero", "não tenho interesse", "não se encaixa no que eu busco"), pediu para não receber mais mensagem, ou está se despedindo.
- false: adiou ("só ano que vem", "agora não", "no momento não vou conseguir", "depois eu vejo", "vou analisar e retorno").
- false: disse que já faz, já fez ou fechou outra pós, ou que precisa terminar outra antes.
- false: disse que ainda é estudante, que não concluiu a graduação ou que não é formado, e não disse que se forma nos próximos meses.
- false: disse que não tem como pagar, que não tem tempo ou que não tem cabeça para isso agora, sem mostrar que quer fazer.
- true: respondeu o que o SDR perguntou, cumprimentou, mostrou interesse, pediu valor, material ou informação, tirou dúvida, perguntou do que se trata ou como funciona.
- true: quer fazer a pós ou disse que se interessou, e levantou a questão do valor ou do orçamento ("quero fazer, mas a questão são os valores", "me interessei, mas hoje não cabe no meu orçamento"). Interesse declarado vence a objeção de dinheiro.
- true: perguntou ou falou de horário para a reunião.
- Vale a última mensagem: quem recusou antes e agora voltou a perguntar ou a mostrar interesse é true.
- Na dúvida, true.`;

/** O pedido só dos fatos: prompt próprio, o mesmo histórico em texto que o roteador recebe. */
export function pedidoFatosDaEtapa(historicoLimpo: Msg[]): Record<string, unknown> {
  const base = pedidoRouter(historicoLimpo) as Record<string, unknown>;
  return {
    model: base.model,
    max_tokens: 256,
    thinking: { type: 'disabled' },
    system: [{ type: 'text', text: PROMPT_SO_FATOS_DA_ETAPA, cache_control: { type: 'ephemeral' } }],
    messages: historicoLimpo,
    tools: [{
      name: 'fatos_output',
      description: 'Informa os três fatos da etapa do atendimento.',
      input_schema: {
        type: 'object',
        properties: { convite_feito: { type: 'boolean' }, lead_quer_horario: { type: 'boolean' }, cabe_convite_agora: { type: 'boolean' } },
        required: ['convite_feito', 'lead_quer_horario', 'cabe_convite_agora'],
        additionalProperties: false,
      },
    }],
    tool_choice: { type: 'tool', name: 'fatos_output' },
  };
}

/**
 * `cabe_convite_agora` (10/12/2026): o lead recusou, adiou, disse que faz outra pós ou que ainda é estudante?
 * É o que segura o áudio de abertura (audioDeAbertura.ts): o áudio é o convite, e convidar logo depois de um
 * "só ano que vem" ou de um "não tenho interesse" se contradiz. Ausente = a leitura não veio: o convite cabe.
 */
export type FatosDaEtapa = { convite_feito: boolean; lead_quer_horario: boolean; cabe_convite_agora?: boolean };

/** A resposta → os dois fatos. Fora do contrato é erro: quem chama cai na reserva, sem inventar fato. */
export function fatosDaResposta(resp: any): FatosDaEtapa {
  const entrada = (resp?.content ?? []).find((b: any) => b.type === 'tool_use')?.input;
  if (typeof entrada?.convite_feito !== 'boolean' || typeof entrada?.lead_quer_horario !== 'boolean') {
    throw new Error(`Fatos da etapa fora do contrato: ${cortar(JSON.stringify(entrada ?? null), 120)}`);
  }
  return { convite_feito: entrada.convite_feito, lead_quer_horario: entrada.lead_quer_horario,
    ...(typeof entrada.cabe_convite_agora === 'boolean' ? { cabe_convite_agora: entrada.cabe_convite_agora } : {}) };
}

export async function chamarFatosDaEtapa(
  historicoLimpo: Msg[],
  aoResponder?: (metadados: MetadadosRespostaRouter) => void,
  provedor: ProvedorIA | null = null,
  observarModelo?: ObservadorModelo,
): Promise<FatosDaEtapa> {
  const resp = await chamarAnthropic(pedidoFatosDaEtapa(historicoLimpo), { 'anthropic-beta': 'structured-outputs-2025-11-13' }, provedor, undefined, observarModelo);
  aoResponder?.({ model: resp.model, usage: resp.usage });
  return fatosDaResposta(resp);
}

/**
 * Os fatos do híbrido: o roteador de sempre diz se há horário escolhido (o `agent`, intocado) e a chamada à
 * parte diz os outros dois. Quem escolheu horário quer horário e foi convidado ou se convidou.
 */
export function leituraDoHibrido(agente: 'agente_validacao' | 'agente_qualificador', fatos: FatosDaEtapa): LeituraDoRoteador {
  const escolheu = agente === 'agente_qualificador';
  return { agente, convite_feito: fatos.convite_feito, lead_quer_horario: escolheu || fatos.lead_quer_horario, escolheu_horario: escolheu };
}
