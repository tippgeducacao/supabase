// Confirmação da reunião: nasce da ferramenta, não da fala do modelo (07/12/2026).
//
// Reunião criada (confirmar_agendamento) ou remarcada (remarcar_agendamento): a ferramenta devolve
// `confirmacao` (data, monitor, link) e o motor manda o texto abaixo ao lead na hora, em código
// (index.ts, logo depois de executar a ferramenta). O modelo não escreve a confirmação.
//
// Dois cenários (decisão do usuário em 07/12/2026):
//  · pausa: um atendente pausou a IA ou a equipe falou com o lead enquanto ela agendava. Sai SÓ a
//    confirmação (a reunião já está na agenda do monitor) e a rodada acaba;
//  · conversa normal: depois da confirmação o modelo tem a vez dele para o que ficou pendente na
//    mensagem do lead (cumprimento, aviso do material enviado, resposta a uma pergunta). O retorno da
//    ferramenta leva AVISO_CONFIRMACAO_ENTREGUE, para ele não repetir a confirmação.
//
// O que havia antes (24/09 a 07/12/2026): o modelo escrevia a confirmação copiando um molde que vivia
// em quatro prompts, e quatro saídas de reserva em código cobriam modelo calado, fala barrada, fala sem
// link e limite de voltas. Medido em 30 dias, 291 agendamentos: 16 confirmações saíram em formato
// próprio do modelo, 3 precisaram de uma saída de reserva e 3 reuniões ficaram sem mensagem nenhuma
// (IA pausada ou equipe falando). O molde e as quatro saídas foram apagados: a causa era a confirmação
// depender da fala.
//
// Módulo puro: sem banco, sem envio.

export type ConfirmacaoAgendamento = { data: string; monitor: string; link: string };

/** Ferramentas cujo sucesso põe uma reunião na agenda ou muda a que existe. */
const FERRAMENTAS_DA_REUNIAO = new Set(['confirmar_agendamento', 'remarcar_agendamento']);

/**
 * Linha de fatos no `resultado` de confirmar_agendamento, lida pelo modelo e pelo chat do site.
 * ⚠️ O link FECHA a linha: o chat do site extrai com /link:\s*(\S+)/ (crm-webchat/guardas.ts).
 */
export function resultadoConfirmacao(agendamentoId: string, c: ConfirmacaoAgendamento): string {
  return `Agendamento confirmado. id: ${agendamentoId}, data: ${c.data}, monitor: ${c.monitor}, link: ${c.link}`;
}

/** Vai no retorno da ferramenta depois da entrega: o modelo sabe o que o lead já recebeu e segue só com o resto. */
export const AVISO_CONFIRMACAO_ENTREGUE = 'O sistema já enviou ao lead a mensagem de confirmação com esta data, este monitor e este link. '
  + 'Não repita a confirmação nem o link. Responda agora só o que ficou pendente na última mensagem do lead; '
  + 'se não ficou nada pendente, não escreva nada.';

/** A fala seguinte do modelo repetiu a confirmação? (só mede: evento confirmacao_repetida_pelo_modelo) */
export function repeteConfirmacao(fala: string, confirmacoes: readonly ConfirmacaoAgendamento[]): boolean {
  return /hor[aá]rio reservado/i.test(fala) || confirmacoes.some((c) => Boolean(c.link) && fala.includes(c.link));
}

/** O texto que o lead recebe. No WhatsApp, é o único lugar onde ele existe. */
export function textoConfirmacaoAgendamento(c: ConfirmacaoAgendamento): string {
  return [
    'Horário reservado pra você:',
    // "de Brasília" (11/12/2026, pedido do Gustavo): o cartão é o que fica salvo na conversa, e 8,20% dos leads têm DDD de outro fuso.
    `📅 ${c.data} de Brasília`,
    // Monitor sem nome cadastrado: a linha sai, em vez de mostrar um código ao lead.
    ...(c.monitor ? [`👨‍💼 Monitor ${c.monitor}`] : []),
    // Sem link devolvido pela agenda, a linha sai: link inventado manda o lead pra sala errada.
    ...(c.link ? [`🔗 Link do meet: ${c.link}`] : []),
    // Só os dados da reunião (17/12/2026, pedido do Gustavo): sem pedido de aviso com 2h e sem frase de fecho.
  ].join('\n');
}

/**
 * A mensagem que vai logo abaixo da confirmação (17/12/2026, texto do Gustavo): o horário está travado para o lead.
 * Nome só quando o cadastro tem uma palavra de letras; nome estranho (número, emoji, sigla de uma letra) sai sem vocativo.
 */
export function textoHorarioTravado(primeiroNome: string | null | undefined): string {
  const nome = String(primeiroNome ?? '').trim();
  return /^\p{L}{2,}$/u.test(nome)
    ? `${nome}, esse horário está travado na minha agenda para você.`
    : 'Esse horário está travado na minha agenda para você.';
}

/** Só uma reunião de fato criada ou remarcada (id + data) tem confirmação. */
export function confirmacaoDoResultado(output: unknown): ConfirmacaoAgendamento | null {
  if (!output || typeof output !== 'object') return null;
  const o = output as Record<string, unknown>;
  // Recusa da trava de horário, bloqueio ou erro: a ferramenta foi chamada, a reunião não nasceu.
  if (o.status === 'erro' || o.status === 'bloqueado' || o.ok === false || o.trava) return null;
  const c = o.confirmacao as Record<string, unknown> | undefined;
  if (typeof o.agendamento_id !== 'string' || !o.agendamento_id || !c || typeof c !== 'object') return null;
  const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const data = texto(c.data);
  if (!data) return null;
  return { data, monitor: texto(c.monitor), link: texto(c.link) };
}

/** A confirmação que o retorno desta ferramenta obriga a mandar; null quando não há reunião nova ou mudada. */
export function confirmacaoDaReuniao(ferramenta: string, output: unknown): ConfirmacaoAgendamento | null {
  return FERRAMENTAS_DA_REUNIAO.has(ferramenta) ? confirmacaoDoResultado(output) : null;
}
