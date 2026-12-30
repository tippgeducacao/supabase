// A entrada da verificação de compatibilidade sai da FICHA do lead (o que ele respondeu na conversa e
// está gravado no banco), nunca do que a IA declara na chamada.
//
// 07/12/2026: até aqui a IA dizia, num parâmetro (contexto_qualificacao), se o lead tinha concluído a
// graduação; sem o parâmetro o código assumia "formado". Um lead que escreveu "não concluí nada" foi
// aprovado e teve reunião marcada. O formulário não serve de prova: 28% dos que marcam Medicina
// Veterinária dizem na conversa que ainda estão cursando.
//
// Uma definição só, usada pelo agente do WhatsApp (compatibilidadeCurso.ts) e pela API REST
// (sdr-api/avaliarElegibilidadeV1.ts), onde ela nasceu.
import { avaliarConclusao } from './elegibilidadeFormatura.ts';
import { avaliarFicha, type FichaCarregada, type Jornada } from './fichaAtendimento.ts';
import { PERGUNTA_CURSO_E_DATA, PERGUNTA_SEM_FORMACAO_DO_CADASTRO, perguntaDeConclusao, perguntaSemAbertura } from './perguntaDeConclusao.ts';

const texto = (valor: unknown) => typeof valor === 'string' ? valor.trim() : '';

export type AvaliacaoPreparada =
  | {
    input?: undefined; ficha?: undefined; evidencia?: undefined; motivo: 'formacao_ausente' | 'conclusao_nao_confirmada'; mensagem: string;
    /** Com a graduação ausente: a conclusão também não foi respondida (as duas coisas faltam). */
    conclusaoTambemFalta?: boolean;
    /** Estudante, ou quem marcou no formulário que não tem formação: a pergunta já leva em conta o que ele disse. */
    perguntaPronta?: string;
  }
  | {
    ficha: FichaCarregada;
    input: { curso_interesse: string; formacao_academica: string; contexto_qualificacao: 'sem_graduacao' | 'estudante' | 'normal'; conclusao_graduacao_bruta?: string; conclusao_graduacao?: string };
    evidencia: { conclusao: string; graduacaoConcluida: string | null; pergunta: string | null };
  };

/**
 * Lê a ficha e monta a entrada da verificação. Sem o nome da graduação ou sem a conclusão respondida,
 * devolve o que falta (`motivo`) em vez de uma entrada: nada é avaliado por suposição.
 * `conclusaoDoCrm` só é usada pela API REST (o agente do WhatsApp vale-se apenas da conversa).
 */
export function prepararAvaliacao(ficha: FichaCarregada, conclusaoDoCrm: unknown, curso: string): AvaliacaoPreparada {
  const coleta = ficha.entrada.jornada.coleta ?? {};
  const conclusao = coleta.tempo_formacao === null ? '' : texto(coleta.tempo_formacao) || texto(conclusaoDoCrm);
  const entrada = { ...ficha.entrada, jornada: { ...ficha.entrada.jornada,
    coleta: { ...coleta, tempo_formacao: conclusao },
  } };
  let avaliacao = avaliarFicha(entrada);
  const { perguntaDoCadastro } = avaliacao;
  const agora = new Date();
  const previsao = conclusao ? avaliarConclusao(conclusao, coleta.conclusao_prevista, agora).leitura : null;
  const estudante = !avaliacao.semGraduacao && !avaliacao.graduacaoConcluida && (
    coleta.graduacao_concluida === 'cursando' || avaliacao.grupo === 'estudante'
    || previsao?.tipo === 'posicao_no_curso' || (previsao?.tipo === 'data' && previsao.data > agora)
  );
  if (estudante) {
    entrada.jornada.coleta.graduacao_concluida = 'cursando';
    avaliacao = avaliarFicha(entrada);
  }
  // O nome guardado de um atendimento anterior só existe na ficha de quem já compareceu a uma reunião ou faltou a uma (fichaAtendimento.ts).
  const formacao = texto(coleta.graduacao) || avaliacao.profissao || texto(ficha.entrada.graduacaoSalva);
  const faltaConclusao = !avaliacao.semGraduacao && !avaliacao.graduacaoConcluida && !estudante && !avaliacao.perguntaConfirmacaoFormacao;
  if (!avaliacao.semGraduacao && !formacao) {
    const perguntaPronta = perguntaDoCadastro ?? (estudante && !conclusao ? PERGUNTA_CURSO_E_DATA : undefined);
    return { motivo: 'formacao_ausente', conclusaoTambemFalta: faltaConclusao, ...(perguntaPronta ? { perguntaPronta } : {}),
      mensagem: 'Pergunte qual é o curso de graduação do lead e registre a resposta para avaliar a compatibilidade.' };
  }
  if (faltaConclusao) {
    return { motivo: 'conclusao_nao_confirmada', mensagem: 'Pergunte somente se o lead já concluiu a graduação ou ainda está cursando. Registre a resposta e refaça a avaliação.' };
  }

  return {
    ficha: { ...ficha, entrada, avaliacao },
    input: {
      curso_interesse: curso,
      formacao_academica: formacao ?? 'Sem formação superior',
      contexto_qualificacao: avaliacao.semGraduacao ? 'sem_graduacao' : estudante ? 'estudante' : 'normal',
      ...(estudante ? { conclusao_graduacao_bruta: conclusao, ...(coleta.conclusao_prevista ? { conclusao_graduacao: coleta.conclusao_prevista } : {}) } : {}),
    },
    evidencia: { conclusao, graduacaoConcluida: coleta.graduacao_concluida ?? null, pergunta: avaliacao.perguntaConfirmacaoFormacao },
  };
}

/**
 * A ficha de um lead que não está no banco: o ensaio (modoTeste) e o simulador guardam o cadastro e a
 * jornada em memória. Mesma forma que `carregarFicha` devolve, sem o texto do bloco.
 */
export function fichaDaMemoria(memoria: { cadastro: string | null; jornada: Jornada }, inicioRodada: string | null = null): FichaCarregada {
  const entrada = { cadastro: memoria.cadastro, jornada: memoria.jornada, inicioRodada };
  return { entrada, avaliacao: avaliarFicha(entrada), texto: '' };
}

/** Só o NOME de um curso de graduação entra na ficha: "estudante", "formado" e afins não são graduação. */
export function nomeDeGraduacao(valor: unknown): string {
  const dito = texto(valor);
  return /^(?:estudante|formad[oa]|graduad[oa]|gradua[cç][aã]o|cursando|superior(?: completo| incompleto)?|sem forma[cç][aã]o(?: superior)?|nenhuma?|sim|n[ãa]o)$/i.test(dito) ? '' : dito;
}

export const FALTA_CONCLUSAO = 'se ele já concluiu a graduação';
export const FALTA_GRADUACAO = 'qual é o curso de graduação dele';
export const FALTA_TER_GRADUACAO = 'se ele tem alguma graduação, concluída ou em andamento';
export const PERGUNTA_GRADUACAO = 'qual é a sua graduação?';
// Decisão do usuário (07/12/2026): faltando as duas coisas, é uma pergunta só, não dois turnos.
export const PERGUNTA_GRADUACAO_E_CONCLUSAO = 'qual é a sua graduação, e vc já se formou?';
// Sem "ou" e com o verbo de ter frequentado: é a forma que a leitura da resposta curta (evidenciaFormacao.ts)
// reconhece. Com "já fez ou está fazendo", o "não" do lead não valia e a função repetia a pergunta.
export const PERGUNTA_TER_GRADUACAO = 'vc chegou a cursar alguma graduação?';

/**
 * A ficha não permite avaliar: o que falta e UMA pergunta pronta que cobre tudo. `null` = nada falta.
 * Faltando a graduação e a conclusão, as duas vão na mesma pergunta; se o lead responder só uma, a
 * chamada seguinte pede a outra.
 */
export function oQueFalta(dados: AvaliacaoPreparada, graduacaoNaFicha: unknown): { falta: string[]; pergunta: string } | null {
  if (dados.input) return null;
  if (dados.perguntaPronta) {
    return { falta: dados.perguntaPronta === PERGUNTA_SEM_FORMACAO_DO_CADASTRO ? [FALTA_TER_GRADUACAO] : [FALTA_GRADUACAO, FALTA_CONCLUSAO], pergunta: dados.perguntaPronta };
  }
  const graduacao = texto(graduacaoNaFicha);
  const faltaGraduacao = dados.motivo === 'formacao_ausente' || !graduacao;
  const faltaConclusao = dados.motivo === 'conclusao_nao_confirmada' || dados.conclusaoTambemFalta === true;
  if (faltaGraduacao && faltaConclusao) return { falta: [FALTA_GRADUACAO, FALTA_CONCLUSAO], pergunta: PERGUNTA_GRADUACAO_E_CONCLUSAO };
  if (faltaGraduacao) return { falta: [FALTA_GRADUACAO], pergunta: PERGUNTA_GRADUACAO };
  return { falta: [FALTA_CONCLUSAO], pergunta: perguntaDeConclusao(graduacao) };
}

/**
 * O retorno de quando falta um dado do lead: a checagem não rodou e a IA recebe o que perguntar. Na resposta
 * dele a IA chama a verificação de novo com o dado, e é a própria verificação que o grava na ficha.
 * `soInformar` (IA de aula): só o fato; a sequência da conversa é do fluxo da persona.
 */
export function retornoFaltaDado(falta: string | readonly string[], pergunta: string, soInformar = false): Record<string, unknown> {
  const faltas = typeof falta === 'string' ? [falta] : [...falta];
  const graduacao = faltas.includes(FALTA_GRADUACAO);
  const conclusao = faltas.includes(FALTA_CONCLUSAO);
  return {
    output: 'CONFIRMAR_CONCLUSAO', compativel: null, pode_cursar: null, falta: faltas,
    ...(soInformar ? {} : { pergunta }),
    resultado: `Falta confirmar com o lead ${faltas.join(' e ')}. A checagem não rodou: nada foi aprovado nem recusado.`,
    ...(soInformar ? {} : { instrucao: `Responda agora perguntando diretamente: "${pergunta}". É uma pergunta simples e vai sozinha: não prometa procurar horário depois dela nem repita o horário que ele pediu. `
      + 'Não peça permissão para confirmar ("posso confirmar?"). Não chame mais ferramentas nesta rodada. '
      + (graduacao && conclusao
        ? 'É uma pergunta só, numa mensagem só. Quando ele responder, chame esta função de novo com a graduação dele em formacao_academica e a resposta sobre a conclusão em graduacao_concluida (se ainda cursa, a frase dele em conclusao_graduacao_bruta). Se ele responder só uma das duas, mande a que respondeu: a função pede a outra.'
        : graduacao
        ? 'Quando ele responder, chame esta função de novo com a graduação dele em formacao_academica (e, se ele já disser se concluiu, a resposta em graduacao_concluida).'
        : 'Quando ele responder, chame esta função de novo com a resposta em graduacao_concluida (e, se ainda cursa, a frase dele em conclusao_graduacao_bruta).') }),
  };
}

// ── A pergunta da função chega ao lead (08/12/2026) ───────────────────────────────────────────────
// A verificação devolve a pergunta pronta e a rodada termina nela. Em 07/12 a IA recebeu "vc já se formou
// em Engenharia Civil e Ambiental?" e escreveu o convite para a conversa com o monitor: a pergunta não saiu
// e o lead ficou sem aprovação. O texto do retorno pede; quem garante é o motor (index.ts), com isto.
const RE_PERGUNTA_DE_FORMACAO = /gradua|formou|formad|se forma\b|faculdade|curso superior|col(?:ou|ar|a) grau|conclui|cursando alguma/i;

/** A fala pergunta ao lead sobre a graduação dele (o curso ou a conclusão)? "Pós-graduação" não conta. */
export function perguntaSobreAGraduacao(fala: string): boolean {
  return Boolean(perguntaDeGraduacaoNaFala(fala));
}

/** A pergunta sobre a graduação que a fala faz, como foi escrita (a última, se houver mais de uma). '' = não pergunta. */
export function perguntaDeGraduacaoNaFala(fala: string): string {
  const semPos = String(fala ?? '').replace(/p[oó]s[\s-]*gradua[cç][aã]o/gi, 'pós');
  const frase = ((semPos.match(/[^.!?\n]*\?/g) ?? []).filter((f) => RE_PERGUNTA_DE_FORMACAO.test(f)).at(-1) ?? '').trim();
  // Sozinho, "Está cursando alguma?" não diz alguma o quê: vai com a frase de antes.
  return /^est[áa] cursando alguma\?$/i.test(frase) ? perguntaSemAbertura(PERGUNTA_SEM_FORMACAO_DO_CADASTRO) : frase;
}

/**
 * A fala da volta em que a verificação pediu um dado ao lead: a da IA, se ela pergunta sobre a graduação;
 * senão a pergunta que a função devolveu, sozinha (o resto da fala era de outro momento: convite, horário).
 */
export function falaComAPerguntaDaFuncao(fala: string, pergunta: string | null | undefined): { fala: string; trocada: boolean } {
  const pendente = String(pergunta ?? '').trim();
  if (!pendente || perguntaSobreAGraduacao(fala)) return { fala, trocada: false };
  return { fala: pendente, trocada: true };
}
