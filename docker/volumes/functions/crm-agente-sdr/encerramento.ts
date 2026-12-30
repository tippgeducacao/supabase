// FONTE ÚNICA da pergunta "esta rodada terminou o atendimento, e de que jeito?".
//
// Mora aqui (e não no crm-webchat) pelo mesmo motivo do escolaGratuita.ts: os DOIS agentes
// precisam da mesma resposta, e o runtime resolve import entre pastas de function
// (crm-webchat/agente.ts já importa '../crm-agente-sdr/escolaGratuita.ts'). Uma cópia por
// agente vira divergência silenciosa na primeira vez que alguém ajustar só um lado.
//
// Desde 14/09/2026, o texto dos encerramentos conhecidos também é compartilhado:
// o preâmbulo da tool é interno, nunca uma despedida (incidente Adriana).

import { DESPEDIDA_RETORNO_COM_DATA, DESPEDIDA_RETORNO_SEM_DATA, TIPO_OUTRA_POS_FECHADA } from './outraPosEmAndamento.ts';

/** Sinal de que uma tool de encerramento rodou nesta rodada. */
export type Encerramento = { tool: string; input: Record<string, unknown> };

export type MotivoEncerramento =
  | 'sem_graduacao'
  | 'sem_graduacao_na_area'
  | 'sem_agenda'
  | 'humano'
  | 'ligacao'
  | 'aluno'
  | 'incompativel'
  | 'proxima_turma'
  | 'cancelamento'
  | 'desinteresse';

// `ligacao` fica de fora de propósito (28/12/2026, pedido do Gustavo): "já vou te ligar" saía para quem marcou hora
// ("Liga 19:30"), para quem pediu outro dia e até para quem pediu para NÃO ligarem: 9 de 15 em 14 dias. Nos dois
// canais a IA responde ao que a pessoa disse.
const DESPEDIDAS: Record<Exclude<MotivoEncerramento, 'ligacao'>, string> = {
  sem_graduacao: 'nossas pós seguem o modelo lato sensu, que pede graduação completa pra matrícula. '
    + 'fica à vontade pra nos procurar quando concluir, vai ser um prazer marcar essa conversa.',
  // 07/12/2026: sem graduação e trabalha na área. Não é arquivado: alguém do time continua a conversa.
  sem_graduacao_na_area: 'nossas pós seguem o modelo lato sensu, que pede graduação completa pra matrícula. '
    + 'vou passar seu contato pra alguém do time falar com vc.',
  // 07/12/2026: a agenda não tem o que oferecer (pós sem vendedor ou sem vaga). A IA para e o time assume;
  // quem declara é a consulta de agenda (tools.ts, consultaDisponibilidade).
  sem_agenda: 'só um momento, por favor.',
  humano: 'claro, já te passo pra alguém do time aqui.',
  aluno: 'esse convite era pra quem ainda não é aluno, desculpa a confusão. '
    + 'vou te direcionar pra alguém do suporte, que cuida da sua turma.',
  // 16/10/2026: "pede graduação completa compatível" fazia quem TEM graduação perguntar "o que seria
  // compatível?" (2 leads no mesmo dia). A frase diz que a graduação dele não está entre as aceitas.
  incompativel: 'essa pós aceita algumas formações específicas, e a sua graduação não está entre elas. '
    + 'fica à vontade pra nos procurar futuramente, vai ser um prazer te ajudar.',
  proxima_turma: 'fechado, deixo anotado pra te chamar quando abrir a próxima turma. obrigado!',
  cancelamento: 'tranquilo, já vou verificar isso pra vc aqui.',
  desinteresse: 'tranquilo, agradeço sua preferência pelo Grupo PPG e fico à disposição se precisar. 🙌',
};

export const DESPEDIDA_GENERICA = DESPEDIDAS.desinteresse;
export const PASSAGEM_PARA_O_TIME = DESPEDIDAS.humano;

// 16/10/2026 (caso Antônio): a pausa de PASSAGEM para o time (tipo "pausa": remarcar, falar com alguém) recebia a
// mesma instrução da despedida, e saiu "agradeço sua preferência pelo Grupo PPG" para quem tinha reunião marcada.
export const INSTRUCAO_POS_PASSAGEM = '[SISTEMA — você acabou de passar este atendimento para o time. NÃO relate isso e NÃO descreva o estado do atendimento.]\n'
  + 'Isto NÃO é despedida: não agradeça a preferência e não se despeça. Se ele pediu algo (remarcar, falar com alguém, ligação), '
  + 'diga numa frase curta que alguém do time já vai cuidar disso, por exemplo: "beleza, já peço pro time ajustar isso pra vc aqui."';

/** As tools legadas também devolvem falha no campo resultado, sem status. */
export function toolConcluida(output: Record<string, unknown> | undefined): boolean {
  if (!output || output.status === 'bloqueado' || output.status === 'erro' || output.ok === false) return false;
  return !/^(?:Erro ao executar|Não consegui agendar)\b/i.test(String(output.resultado ?? ''));
}

/**
 * O encerramento que a própria ferramenta executou e declarou no retorno. A verificação de compatibilidade
 * que constata "sem graduação" pausa ou arquiva em código: para o motor, vale como a pausa que ela fez.
 */
export function encerramentoDeclarado(output: Record<string, unknown> | undefined): Encerramento | null {
  const e = output?.encerramento as { tool?: unknown; input?: unknown } | undefined;
  if (!e || typeof e.tool !== 'string' || !toolConcluida(output)) return null;
  return { tool: e.tool, input: e.input && typeof e.input === 'object' ? e.input as Record<string, unknown> : {} };
}

export function despedidaDe(e: Encerramento | null): string | null {
  if (!e) return null;
  const motivo = motivoDoEncerramento(e);
  return motivo && motivo !== 'ligacao' ? DESPEDIDAS[motivo] : null;
}

/**
 * A pós EXCLUSIVA de médico veterinário que reprovou este lead, lida do resultado mais recente da
 * conferência de compatibilidade no histórico. null = a última conferência não foi esse caso.
 */
export function posExclusivaDaConversa(historico: readonly { role?: string; content?: unknown }[] | null | undefined): string | null {
  const r = ultimaReprovacao(historico);
  return r?.exclusiva ? r.nome : null;
}

/** A pós que a conferência mais recente reprovou (exclusiva de vet ou não); null = a última não reprovou. */
export function posReprovadaDaConversa(historico: readonly { role?: string; content?: unknown }[] | null | undefined): string | null {
  return ultimaReprovacao(historico)?.nome ?? null;
}

function ultimaReprovacao(historico: readonly { role?: string; content?: unknown }[] | null | undefined): { nome: string; exclusiva: boolean } | null {
  for (let i = (historico?.length ?? 0) - 1; i >= 0; i--) {
    const conteudo = historico![i]?.content;
    if (!Array.isArray(conteudo)) continue;
    for (let j = conteudo.length - 1; j >= 0; j--) {
      const bloco = conteudo[j] as { type?: string; content?: unknown } | null;
      if (bloco?.type !== 'tool_result' || typeof bloco.content !== 'string') continue;
      let r: Record<string, unknown> | null = null;
      try { r = JSON.parse(bloco.content); } catch { continue; }
      if (!r || typeof r !== 'object' || !('pode_cursar' in r || 'curso_exclusivo_veterinario' in r)) continue;
      const nome = String(r.curso_solicitado ?? '').replace(/^\s*(?:P[ÓO]S|MBA)\s*\|\s*/i, '').trim();
      return r.pode_cursar === false && nome ? { nome, exclusiva: r.curso_exclusivo_veterinario === true } : null;
    }
  }
  return null;
}

/**
 * Só usar DEPOIS de confirmar que a ferramenta concluiu, nunca pela intenção do modelo.
 * `posExclusiva` (13/10/2026, caso Regislaine): formada e com duas pós, recusou a alternativa e
 * recebeu "pede graduação completa compatível", que soa como se ela não tivesse formação. Quando a
 * pós pedida é exclusiva de veterinário, a despedida diz isso.
 */
/**
 * O FATO tem de concordar (03/12/2026, caso de 02/12): a despedida de formação incompatível é escolhida pelo
 * texto livre do motivo da pausa, e "informação" contém "formação". Uma lead com a formação APROVADA recebeu
 * "sua graduação não está entre as aceitas" porque a IA pausou com o motivo "informação não disponível no
 * atendimento". Em 14 dias, 86 pausas saíram como incompatível pelo texto.
 * Quem chama informa o que a verificação de formação disse nesta conversa; sem reprovação registrada, a
 * frase de incompatível NÃO sai e a fala fica com o modelo. Sem a informação (chamadores antigos), nada muda.
 */
export function incompativelSemFato(e: Encerramento, formacao: 'pendente' | 'aprovada' | 'reprovada' | undefined): boolean {
  return formacao !== undefined && formacao !== 'reprovada' && motivoDoEncerramento(e) === 'incompativel';
}

// Regras v2 (P6): a despedida de desinteresse sem "fico à disposição" nem emoji.
const DESPEDIDA_V2 = 'tranquilo, agradeço sua preferência pelo Grupo PPG.';

export function respostaDoEncerramento(e: Encerramento | null,
  opcoes: { posExclusiva?: string | null; posReprovada?: string | null; regrasV2?: boolean; formacao?: 'pendente' | 'aprovada' | 'reprovada' } = {}): string | null {
  if (e && incompativelSemFato(e, opcoes.formacao)) return null;
  const r = respostaV1DoEncerramento(e, opcoes);
  return opcoes.regrasV2 && r === DESPEDIDAS.desinteresse ? DESPEDIDA_V2 : r;
}

function respostaV1DoEncerramento(e: Encerramento | null,
  opcoes: { posExclusiva?: string | null; posReprovada?: string | null }): string | null {
  if (e && opcoes.posExclusiva && motivoDoEncerramento(e) === 'incompativel') {
    return `a pós de ${opcoes.posExclusiva.toLowerCase()} é exclusiva para médicos veterinários. `
      + 'fica à vontade pra nos procurar futuramente, vai ser um prazer te ajudar.';
  }
  if (e && opcoes.posReprovada && motivoDoEncerramento(e) === 'incompativel') {
    return `a pós de ${opcoes.posReprovada.toLowerCase()} aceita algumas formações específicas, e a sua graduação não está entre elas. `
      + 'fica à vontade pra nos procurar futuramente, vai ser um prazer te ajudar.';
  }
  if (e?.tool === 'agendar_retorno' && e.input.tipo === 'formatura') {
    // 21/09/2026 (teste do usuário): a despedida precisa dizer POR QUE — a pós é lato sensu.
    return 'como a pós é lato sensu e exige graduação concluída pra matrícula, não vou marcar a reunião agora. '
      + 'deixo anotado pra te procurar quando estiver mais perto de se formar. bons estudos.';
  }
  // Outra pós (outraPosEmAndamento.ts, 30/12/2026): quem volta quando terminar e quem fechou em outra (a fala da tabela).
  if (e?.tool === 'agendar_retorno' && e.input.tipo === 'outra_pos') return e.input.sem_data === true ? DESPEDIDA_RETORNO_SEM_DATA : DESPEDIDA_RETORNO_COM_DATA;
  if (e?.tool === 'pausa_ia' && e.input.tipo === TIPO_OUTRA_POS_FECHADA) return String(e.input.despedida ?? '').trim() || null;
  return despedidaDe(e);
}

/**
 * Classifica o encerramento pelo que a tool recebeu. O `tipo` manda; o `motivo` é texto
 * livre do modelo e só serve de desempate — nunca o contrário (é a mesma régua do
 * arquivamento no tools.ts: o discriminador é o ENUM, não a redação).
 *
 * ⚠️ Motivo que não bate com nada devolve **null** de propósito. `pausa_ia` é chamada pra
 * coisas que não são despedida — cancelamento e remarcação, por exemplo — e chutar
 * "desinteresse" no desconhecido trocaria uma frase certa por uma errada.
 */
export function motivoDoEncerramento(e: Encerramento): MotivoEncerramento | null {
  if (e.tool === 'temporizador_proxima_turma') return 'proxima_turma';
  if (e.tool !== 'pausa_ia') return null;

  const tipo = String(e.input?.tipo ?? '').toLowerCase();
  if (tipo === 'sem_graduacao') return 'sem_graduacao';
  if (tipo === 'sem_graduacao_na_area') return 'sem_graduacao_na_area';
  if (tipo === 'sem_agenda') return 'sem_agenda';
  if (tipo === 'nao_perturbe') return 'desinteresse';

  const motivo = String(e.input?.motivo ?? '').toLowerCase();
  if (/human[oa]|atendente|pessoa de verdade/.test(motivo)) return 'humano';
  if (/liga(ç|c)(ã|a)o|telefon/.test(motivo)) return 'ligacao';
  if (/alun[oa]|matriculad|pagou a matr|paguei/.test(motivo)) return 'aluno';
  // 16/10/2026 (caso Antônio): "mudar a reunião já agendada de 17h para 17h30" caía em null e saía a despedida.
  if (/cancel|remarc|desmarc|(?:mudar|trocar|alterar|mudan[cç]a)[^.]{0,40}(?:reuni|hor[aá]rio)/.test(motivo)) return 'cancelamento';
  if (/incompat|forma(ç|c)(ã|a)o/.test(motivo)) return 'incompativel';
  if (/desinteress|sem interesse|n(ã|a)o quer|parar de/.test(motivo)) return 'desinteresse';
  return null;
}

// Nem toda pausa é adeus. Em `humano`, `ligacao`, `aluno` e `cancelamento` o atendimento
// CONTINUA — alguém do time assume. Só nos outros a conversa acabou de verdade.
const NAO_SAO_ADEUS = new Set<MotivoEncerramento>(['humano', 'ligacao', 'aluno', 'cancelamento', 'sem_graduacao_na_area', 'sem_agenda']);

/**
 * Alguém do time vai assumir daqui? (ligação, atendente, suporte de aluno, remarcação)
 *
 * Repare que isto é RECONHECER a continuação, não reconhecer a despedida — e a diferença
 * importa, porque os dois lados falham para lados opostos. Ver `ehDespedidaDeVerdade` e
 * `mereceOPresente` (escolaGratuita.ts): um é default-não, o outro é default-sim, de
 * propósito.
 */
export function alguemDoTimeAssume(e: Encerramento | null): boolean {
  if (!e) return false;
  const motivo = motivoDoEncerramento(e);
  return Boolean(motivo) && NAO_SAO_ADEUS.has(motivo as MotivoEncerramento);
}

/**
 * O atendimento acabou mesmo? **Default-NÃO**: motivo que o classificador não reconhece
 * devolve `false`. Quem usa isto TROCA o texto do modelo pelo nosso, e trocar uma frase
 * certa por uma errada é pior que não trocar.
 */
export function ehDespedidaDeVerdade(e: Encerramento | null): boolean {
  if (!e) return false;
  const motivo = motivoDoEncerramento(e);
  return Boolean(motivo) && !NAO_SAO_ADEUS.has(motivo as MotivoEncerramento);
}
