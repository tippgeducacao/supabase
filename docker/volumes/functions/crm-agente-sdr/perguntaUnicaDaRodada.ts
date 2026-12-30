// Uma pergunta por resposta quando a objeção e a agenda são consultadas na mesma rodada (30/12/2026, pedido do Gustavo).
//
// O que havia: cada ferramenta mandava terminar na pergunta DELA. A objeção: "a última frase do texto é a pergunta desta
// resposta". A agenda: "ofereça 2 destes horários numa pergunta de escolha". As duas iam ao lead: "Na quinta, tenho 9h ou 9h30.
// Qual período fica melhor pra vc, de manhã ou no fim do dia?". Em 10 dias, 45 rodadas consultaram as duas.
//
// O que passa a ser: com horário na rodada, a escolha do horário é a pergunta. O argumento da objeção fica; a pergunta dele sai,
// qualquer que seja a ordem das consultas. Vale para uma rodada: crie um por rodada.
type Saida = Record<string, unknown>;

export const INSTRUCAO_OBJECAO_COM_HORARIO = 'Resposta aprovada pelo comercial para esta objeção: use o argumento com as mesmas informações. '
  + 'A agenda já foi consultada nesta resposta: termine oferecendo os horários dela, que são a única pergunta.';
const avisoNaAgenda = (pergunta: string) => '\nA escolha do horário é a única pergunta desta resposta. '
  + `Da resposta da objeção, use só o argumento, sem a pergunta "${pergunta}".`;

export function criarPerguntaUnica(): (saida: Saida) => Saida {
  let perguntaDaObjecao = '';
  let temHorario = false;
  return (saida) => {
    const resposta = typeof saida.resposta_objecao === 'string' ? saida.resposta_objecao : '';
    const pergunta = String(saida.pergunta_final ?? '').trim();
    // A objeção que já fecha nos horários da agenda traz os dois no mesmo retorno: não há conflito.
    if (resposta) {
      if (!pergunta || saida.origem_cta === 'horario_da_agenda') return saida;
      if (!temHorario) { perguntaDaObjecao = pergunta; return saida; }
      if (!resposta.endsWith(pergunta)) return saida;
      const { pergunta_final: _, ...resto } = saida;
      return { ...resto, resposta_objecao: resposta.replace(pergunta, '').trim(), instrucao: INSTRUCAO_OBJECAO_COM_HORARIO };
    }
    if (Array.isArray(saida.slots_raw) && saida.slots_raw.length) {
      temHorario = true;
      if (perguntaDaObjecao) return { ...saida, resultado: `${String(saida.resultado ?? '')}${avisoNaAgenda(perguntaDaObjecao)}` };
    }
    return saida;
  };
}
