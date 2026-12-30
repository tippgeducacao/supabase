// deno-lint-ignore-file no-explicit-any
import { chamarAnthropic } from './agente.ts';
import { consultarCattleClinic } from './cattleClinic.ts';
import { renderPrompt } from './contexto.ts';
import { consultarCursosLivresVenda } from './cursosLivresVenda.ts';
import { finalizarAvaliacao, iniciarAvaliacao } from './elegibilidadeAgendamento.ts';
import { decidirPrazoEstudante, instrucaoPerguntarConclusao, limiteFormaturaFormatado } from './elegibilidadeFormatura.ts';
import {
  FALTA_CONCLUSAO, FALTA_TER_GRADUACAO, PERGUNTA_TER_GRADUACAO, fichaDaMemoria, nomeDeGraduacao, oQueFalta, prepararAvaliacao, retornoFaltaDado,
} from './avaliacaoPelaFicha.ts';
import { aplicarColetaNaJornada, carregarFicha, registrarNaJornada, type FichaCarregada } from './fichaAtendimento.ts';
import { atualizarLead } from './historico.ts';
import {
  aceitaOutrasGraduacoes, type LinhaComCurso, type LinhaDaMatriz, aceitaQualquerFormacao, chaveFormacao, formacoesDaLista, linhaDoCurso, semPontuacao, semRegraCadastrada,
  soParaVeterinario,
} from './linhaDaMatriz.ts';
import { selecionarProvedorDoLead } from './pilotoOpenai.ts';
import { CANNABIS_MULTIPROFISSIONAL } from './posDoMesmoTema.ts';
import { MATRIZ_SYSTEM, MATRIZ_USER_TEMPLATE } from './prompts.ts';
import type { CtxConversa } from './tools.ts';

const MODELO_MATRIZ = Deno.env.get('AGENTE_SDR_MODEL_MATRIZ') ?? 'claude-sonnet-5';
// Matriz para lead na Luna (OpenAI), desde 26/10/2026: chamarModeloDaMatriz.
const MODELO_MATRIZ_OPENAI = Deno.env.get('AGENTE_SDR_MODEL_MATRIZ_OPENAI') || 'gpt-6.1-sol';

// ── verificar_compatibilidade_curso (LLM + validador) ───────────────────────
const CURSOS_EXCLUSIVOS = [
  'Sanidade Avícola', 'Reprodução, Nutrição e Gestão de Bovinos', 'Reprodução de Bovinos',
  'Clínica Médica e Cirúrgica de Bovinos', 'Clínica Médica de Bovinos',
];
const ALTERNATIVAS: Record<string, string> = {
  'Sanidade Avícola': 'Gestão e Produção Avicola',
  'Reprodução, Nutrição e Gestão de Bovinos': 'Produção, Nutrição e Gestão de Bovinos',
  'Reprodução de Bovinos': 'Produção, Nutrição e Gestão de Bovinos',
  'Clínica Médica e Cirúrgica de Bovinos': 'Produção, Nutrição e Gestão de Bovinos',
  'Clínica Médica de Bovinos': 'Produção, Nutrição e Gestão de Bovinos',
};

/** A formação que o lead informou é medicina veterinária (texto normalizado). */
const formacaoVeterinaria = (formacao: unknown) => /veterin|med ?vet/.test(semPontuacao(formacao));

// Port do code node "Saida Estruturada" (validação + correções de lógica).
function validarMatriz(resultado: any, formacaoInformada: unknown): any {
  const obrigatorios = [
    'formacao_identificada', 'e_medico_veterinario', 'curso_solicitado', 'pode_cursar',
    'curso_alternativo_recomendado', 'mensagem_para_lead', 'compativel', 'output',
  ];
  for (const campo of obrigatorios) {
    if (resultado[campo] === undefined) throw new Error(`Campo obrigatório ausente: ${campo}`);
  }
  for (const campo of ['e_medico_veterinario', 'pode_cursar', 'compativel', 'curso_alternativo_recomendado']) {
    if (typeof resultado[campo] !== 'boolean') throw new Error(`${campo} deve ser boolean`);
  }

  const ehExclusivo = CURSOS_EXCLUSIVOS.includes(resultado.curso_solicitado);
  if (ehExclusivo !== resultado.curso_exclusivo_veterinario) resultado.curso_exclusivo_veterinario = ehExclusivo;

  if (!resultado.e_medico_veterinario && ehExclusivo && resultado.pode_cursar === true) {
    resultado.pode_cursar = false;
    resultado.compativel = false;
    const alternativa = ALTERNATIVAS[resultado.curso_solicitado];
    if (alternativa) {
      resultado.curso_alternativo = alternativa;
      resultado.curso_alternativo_recomendado = true;
    }
  }
  // Só promove a aprovado quando a formação INFORMADA é veterinária: o "e_medico_veterinario"
  // da IA sozinho aprovava pós exclusiva para quem não é (25/11/2026).
  if (resultado.e_medico_veterinario && ehExclusivo && resultado.pode_cursar === false
    && formacaoVeterinaria(formacaoInformada)) {
    resultado.pode_cursar = true;
    resultado.compativel = true;
    resultado.curso_alternativo = null;
    resultado.curso_alternativo_recomendado = false;
  }
  if (resultado.compativel !== resultado.pode_cursar) resultado.compativel = resultado.pode_cursar;

  const deveSerTrue = resultado.pode_cursar === false && resultado.curso_alternativo != null;
  if (resultado.curso_alternativo_recomendado !== deveSerTrue) resultado.curso_alternativo_recomendado = deveSerTrue;

  if (resultado.pode_cursar && resultado.output !== 'APROVADO') resultado.output = 'APROVADO';

  if (resultado.curso_alternativo_recomendado === true) {
    if (resultado.curso_alternativo == null) throw new Error('Inconsistência: marcou alternativa mas não forneceu curso');
    if (resultado.pode_cursar === true) throw new Error('Inconsistência: marcou alternativa mas aprovou curso original');
  }
  return resultado;
}

// ── Outra pós que aceita a formação (12/10/2026, caso Eliel) ────────────────
// A matriz só sugeria alternativa para pós EXCLUSIVA de veterinário (mapa fixo acima). Formação não
// aceita numa pós aberta virava "reprovado, sem alternativa" e a IA encerrava com pausa, mesmo quando
// OUTRA pós aceitava a formação: engenheiro de alimentos formado, que tinha acabado de escolher o
// horário das 11h, foi reprovado em Gestão e Produção Avícola e dispensado, com Qualidade e Segurança
// de Alimentos de Origem Animal aceitando Engenharia de Alimentos na mesma tabela. (A lacuna dele foi
// fechada na tabela no mesmo dia: Gestão e Produção Avícola passou a aceitar Engenharia de Alimentos.
// Esta rede fica para as outras lacunas: 17 dos 115 reprovados sem alternativa em 14 dias.)
// A busca é em CÓDIGO, na própria tabela, e só casa nome idêntico (sem acento/caixa): oferecer uma pós
// que não aceita a formação é pior do que não oferecer. Só entra quando a matriz NÃO deu alternativa
// e quando a tabela não lista a formação na própria pós pedida. Os MBAs ("qualquer formação de nível superior")
// ficam de fora: aceitam todo mundo e não são alternativa de área.
// Os leitores da tabela (linhaDoCurso, soParaVeterinario...) moram em linhaDaMatriz.ts.

/**
 * A reprovação NÃO depende de ele ter concluído a graduação? Vale quando a pós é exclusiva de médico
 * veterinário (pela tabela) e a formação dele, dita na conversa e no cadastro, é outra. Aí perguntar
 * "já se formou em Agronomia?" só adia a resposta: formado ou não, ele não pode cursar.
 */
export function reprovacaoIndependeDaConclusao(
  cursos: LinhaDaMatriz[] | null | undefined, cursoInteresse: unknown, formacao: unknown, cadastro: unknown,
): boolean {
  const f = semPontuacao(formacao);
  if (f.length < 4 || /veterin/.test(f) || /veterin/.test(semPontuacao(cadastro))) return false;
  if (/^(formad[oa]?|graduad[oa]?|superior|outra|nao|sim)( |$)/.test(f)) return false;
  const linha = linhaDoCurso(cursos, cursoInteresse);
  return Boolean(linha && soParaVeterinario(linha));
}

/**
 * Veto duro (25/11/2026): pós que a TABELA só aceita de médico veterinário e formação informada que
 * não é veterinária ⇒ reprovado, diga a IA da matriz o que disser. Roda depois do validarMatriz.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- saída livre da IA da matriz, como em alternativasPelaTabela
type SaidaMatriz = any;
export function vetoSoVeterinario(
  resultado: SaidaMatriz, cursos: LinhaDaMatriz[] | null | undefined, cursoInteresse: unknown, formacao: unknown,
): SaidaMatriz {
  const linha = linhaDoCurso(cursos, cursoInteresse);
  if (!linha || !soParaVeterinario(linha) || formacaoVeterinaria(formacao)) return resultado;
  if (resultado.pode_cursar !== true && resultado.e_medico_veterinario !== true) return resultado;
  const alternativa = ALTERNATIVAS[resultado.curso_solicitado] ?? null;
  const exclusiva = `A pós de ${resultado.curso_solicitado} é exclusiva para Médicos Veterinários.`;
  return {
    ...resultado, e_medico_veterinario: false, pode_cursar: false, compativel: false, curso_exclusivo_veterinario: true,
    curso_alternativo: alternativa, curso_alternativo_recomendado: alternativa != null,
    mensagem_para_lead: exclusiva, output: exclusiva, veto_so_veterinario: true,
  };
}

export function alternativasPelaTabela(resultado: any, cursos: LinhaDaMatriz[] | null | undefined, soInformar = false): any {
  if (resultado?.pode_cursar !== false) return resultado;
  // A alternativa do mapa fixo fica como a matriz deu. Conferi-la aqui por nome idêntico a derrubava
  // por grafia: a tabela escreve "Engenharia Ambiental ou Produção Animal" e a matriz devolve
  // "Engenharia Ambiental" (revisão de 12/10/2026). Se ela não aceitar a formação, a verificação
  // do curso novo reprova e esta função entra ali, já sem alternativa fixa.
  if (resultado.curso_alternativo != null) return resultado;
  const formacao = chaveFormacao(resultado.formacao_identificada);
  const pedida = chaveFormacao(resultado.curso_solicitado);
  if (!formacao || !pedida) return resultado;
  const aceitaInteira = (c: LinhaDaMatriz) => formacoesDaLista(c.pode_fazer).includes(formacao);
  // A tabela lista a formação na PRÓPRIA pós pedida: a reprovação contradiz a tabela (a matriz errou
  // o nome do curso ou da formação). 21/10/2026 (caso Gustavo): a matriz não ligou "Comportamento e
  // Bem-Estar de Animais de Companhia e Silvestres" (catálogo) a "Comportamento e Bem-Estar Animal"
  // (tabela) e reprovou médico veterinário formado; a busca era por nome idêntico e também não ligou,
  // e ainda ofereceu a própria pós como "alternativa". Agora a linha é achada pelo nome tolerante e,
  // se ela lista a formação por inteiro, quem decide é a tabela: aprovado.
  const linhaPedida = linhaDoCurso(cursos, resultado.curso_solicitado);
  if (linhaPedida && aceitaInteira(linhaPedida)) {
    return {
      ...resultado, pode_cursar: true, compativel: true, output: 'APROVADO', mensagem_para_lead: null,
      curso_alternativo: null, curso_alternativo_recomendado: false, aprovado_pela_tabela: true,
    };
  }
  if (linhaPedida && aceitaQualquerFormacao(linhaPedida)) return resultado;
  // 13/10/2026 (caso Leandro, agrônomo em Cannabis Medicinal): pós que a tabela só aceita de médico
  // veterinário e que não tem alternativa no mapa fixo. O retorno diz que ela é EXCLUSIVA (a despedida
  // fixa passa a dizer isso) e não lista outras pós: quem quer cannabis não está atrás de suínos.
  if (linhaPedida && soParaVeterinario(linhaPedida) && resultado.e_medico_veterinario !== true) {
    const exclusiva = `A pós de ${resultado.curso_solicitado} é exclusiva para Médicos Veterinários.`;
    // 30/12/2026: a Cannabis tem uma segunda pós, do mesmo tema, para as outras formações.
    const doTema = /cannabis/.test(pedida) ? linhaDoCurso(cursos, CANNABIS_MULTIPROFISSIONAL.nome) : undefined;
    const aceitaNoTema = doTema && doTema !== linhaPedida
      && (aceitaInteira(doTema) || aceitaOutrasGraduacoes(doTema, formacao));
    if (doTema && aceitaNoTema) {
      const mensagem = `Para quem é de ${resultado.formacao_identificada}, a pós é a de ${doTema.pos_graduacao}.`;
      return {
        ...resultado, curso_exclusivo_veterinario: true, curso_alternativo: doTema.pos_graduacao, curso_alternativo_recomendado: true,
        mensagem_para_lead: mensagem, output: mensagem,
        ...(soInformar ? {} : { instrucao: 'NÃO encerre nem pause: há outra pós do MESMO tema que aceita a formação dele. Apresente-a em uma '
          + `frase (${doTema.pos_graduacao}) e pergunte se quer conhecer. Se ele aceitar, troque o curso com consulta_pos_disponiveis `
          + '(trocar_para) e verifique a compatibilidade de novo. Só se ele recusar, siga o encerramento de formação incompatível.' }),
      };
    }
    return {
      ...resultado, curso_exclusivo_veterinario: true, mensagem_para_lead: exclusiva, output: exclusiva,
      ...(soInformar ? {} : { instrucao: 'Diga ao lead, em uma frase, que essa pós é exclusiva para médicos veterinários e encerre com '
        + 'pausa_ia tipo="pausa", motivo "Lead com formação incompatível". Não ofereça outra pós e não pergunte mais nada.' }),
    };
  }
  const outras = (cursos ?? []).filter((c) => {
    const nome = chaveFormacao(c.pos_graduacao);
    return nome && c !== linhaPedida && nome !== pedida && !pedida.includes(nome) && !nome.includes(pedida) && !aceitaQualquerFormacao(c);
  });
  // Aceita por inteiro vem antes de "parcialmente aceita"; só cai na parcial se não houver nenhuma inteira.
  const inteiras = outras.filter(aceitaInteira);
  const candidatas = inteiras.length ? inteiras : outras.filter((c) => formacoesDaLista(c.parcialmente_aceitas).includes(formacao));
  if (!candidatas.length) return resultado;
  const nomes = candidatas.map((c) => c.pos_graduacao).slice(0, 4);
  const pos = resultado.curso_solicitado;
  const grad = resultado.formacao_identificada;
  if (nomes.length === 1) {
    const fato = `A pós em ${pos} não aceita a formação em ${grad}, mas a pós em ${nomes[0]} aceita.`;
    const mensagem = soInformar ? fato : `${fato} Quer conhecer?`;
    return {
      ...resultado,
      curso_alternativo: nomes[0], curso_alternativo_recomendado: true, alternativa_por_formacao: true,
      mensagem_para_lead: mensagem, output: mensagem,
      ...(soInformar ? {} : {
        instrucao: 'NÃO encerre nem pause: a formação dele é aceita em OUTRA pós. Ela não é uma versão da pós pedida: não diga '
          + 'que cobre os mesmos assuntos. Diga em uma frase que a pós pedida não aceita a formação dele e pergunte se faz '
          + `sentido conhecer a pós em ${nomes[0]}. Se ele já escolheu um horário, guarde essa preferência. Se aceitar, troque o `
          + 'curso com consulta_pos_disponiveis (trocar_para) e verifique a compatibilidade de novo com o curso novo. Só se ele '
          + 'recusar, siga o encerramento de formação incompatível.',
      }),
    };
  }
  const texto = `A pós em ${pos} não aceita a formação em ${grad}. Pós que aceitam essa formação: ${nomes.join('; ')}.`;
  return {
    ...resultado,
    outras_pos_compativeis: nomes, alternativa_por_formacao: true, mensagem_para_lead: texto, output: texto,
    ...(soInformar ? {} : {
      instrucao: 'NÃO encerre nem pause: a formação dele é aceita em outras pós (outras_pos_compativeis). Diga em uma frase que a '
        + 'pós pedida não aceita a formação dele e pergunte qual destas faz mais sentido pra ele, citando os nomes. Se ele '
        + 'escolher uma, troque o curso com consulta_pos_disponiveis (trocar_para) e verifique a compatibilidade de novo. Só se '
        + 'nenhuma interessar, siga o encerramento de formação incompatível.',
    }),
  };
}

/** Lê a tabela e aplica `reprovacaoIndependeDaConclusao`. Falha de leitura = não dispensa nada. */
async function exclusivaParaOutraFormacao(supabase: any, input: any, cadastro: unknown): Promise<boolean> {
  try {
    const { data, error } = await supabase.from('cursos_pos_graduacao')
      .select('pos_graduacao, pode_fazer, parcialmente_aceitas, status').eq('status', 'ativo').order('pos_graduacao');
    return !error && reprovacaoIndependeDaConclusao(data, input?.curso_interesse, input?.formacao_academica, cadastro);
  } catch { return false; }
}

/**
 * Retorno da verificação para quem já compareceu a uma reunião desta pós. Não cria avaliação nova: a trava do
 * confirmar_agendamento lê o registro que já está no banco (ctx.ultimaElegibilidade fica como estava).
 */
function aprovadoPorComparecimento(ctx: CtxConversa, input: any, toolUseId: string): Record<string, unknown> {
  ctx.perguntaFormacaoPendente = '';
  return {
    id: toolUseId, output: 'APROVADO', compativel: true, pode_cursar: true,
    curso_solicitado: input?.curso_interesse ?? null,
    elegibilidade_status: 'aprovado', elegibilidade_registrada: true, origem: 'comparecimento',
    resultado: 'Formação já conferida: este lead já participou de uma reunião desta pós. Não pergunte a graduação de novo.',
  };
}

export async function verificarCompatibilidade(
  supabase: any, input: any, ctx: CtxConversa, toolUseId: string,
  opcoes: {
    ficha?: FichaCarregada; conferirDados?: () => Promise<void>; prazoModeloMs?: number;
    /** O histórico traz a declaração do próprio lead de que não tem graduação? (tools.ts) */
    semGraduacaoComprovada?: () => Promise<boolean>;
    /** A saída de quem não tem graduação: pausa ou arquivo, em código (tools.ts, pausaIa). */
    encerrarSemGraduacao?: () => Promise<Record<string, unknown>>;
  } = {},
): Promise<Record<string, unknown>> {
  const ofertaLivre = consultarCursosLivresVenda(input?.curso_interesse);
  if (ofertaLivre) return { ...ofertaLivre, id: toolUseId,
    ...('curso' in ofertaLivre ? { pode_cursar: true, resultado: 'Curso livre: aceita pessoas com ou sem graduação. Não aprova elegibilidade de pós nem agenda reunião.' } : {}) };
  const cursoLivre = consultarCattleClinic(input?.curso_interesse);
  if (cursoLivre) return { ...cursoLivre, id: toolUseId, pode_cursar: true,
    resultado: 'Curso livre aberto a pessoas sem graduação. Não é aprovação de elegibilidade para uma pós-graduação.' };
  // Falta um dado do lead: a checagem não roda e o retorno diz o que perguntar. Na resposta dele a IA
  // chama de novo com o dado, e é esta função que o grava na ficha.
  const confirmar = (falta: string | readonly string[], pergunta: string) => {
    ctx.perguntaFormacaoPendente = pergunta;
    return { id: toolUseId, ...retornoFaltaDado(falta, pergunta, ctx.soInformar === true) };
  };
  // Preenchida = a conclusão não foi confirmada e a matriz só rodou porque a pós é exclusiva de
  // veterinário. Se a matriz NÃO reprovar, nada é aprovado: volta a pedir a conclusão, como antes.
  let perguntaSeNaoReprovar = '';
  if (ctx.ficha) {
    // AGENTE DO WHATSAPP (07/12/2026, avaliacaoPelaFicha.ts): a ferramenta grava o que o lead respondeu e
    // decide pelo que está na ficha. Não existe "formado" por omissão: sem a conclusão respondida, devolve
    // o que falta. A API REST já chega com a ficha preparada pela mesma função (opcoes.ficha).
    if (!opcoes.ficha) {
      // "Não tem graduação" só vale com a declaração do próprio lead no histórico (evidenciaFormacao.ts).
      let comprovada: boolean | undefined;
      const semGraduacaoNaoComprovada = async () => {
        comprovada ??= opcoes.semGraduacaoComprovada ? await opcoes.semGraduacaoComprovada() : true;
        return !comprovada;
      };
      const concluida = ['sim', 'cursando', 'nao'].find((v) => v === String(input?.graduacao_concluida ?? '').trim().toLowerCase());
      if (concluida === 'nao' && await semGraduacaoNaoComprovada()) return confirmar(FALTA_TER_GRADUACAO, PERGUNTA_TER_GRADUACAO);
      const respondido = {
        formacao: concluida === 'nao' ? '' : nomeDeGraduacao(input?.formacao_academica),
        graduacao_concluida: concluida, tempo_formacao: input?.conclusao_graduacao_bruta,
        ...(concluida === 'cursando' ? { conclusao_prevista: input?.conclusao_graduacao } : {}),
      };
      // Ensaio (modoTeste): o lead não existe no banco. A ficha é a do simulador, em memória, e nada é gravado.
      const memoria = ctx.modoTeste ? ctx.fichaDeTeste : undefined;
      if (Object.values(respondido).some((v) => String(v ?? '').trim())) {
        if (memoria) memoria.jornada = aplicarColetaNaJornada(memoria.jornada, respondido);
        else await registrarNaJornada(supabase, ctx.telefone, (j) => aplicarColetaNaJornada(j, respondido));
      }
      const lida = memoria ? fichaDaMemoria(memoria, ctx.ficha?.inicioRodada) : await carregarFicha(supabase, ctx);
      if (!lida) throw new Error('ficha do atendimento indisponível');
      // 09/12/2026: ele já compareceu a uma reunião desta pós. A formação foi conferida ali e o registro já
      // existe (crm_agente_elegibilidade, COMPARECEU_REUNIAO): nada a perguntar e nada a reavaliar. Se ele
      // acabou de dizer "não tenho graduação" ou "estou cursando", a ficha desliga o atalho e segue o normal.
      if (!memoria && lida.avaliacao.formacaoConferidaNaReuniao) return aprovadoPorComparecimento(ctx, input, toolUseId);
      const dados =prepararAvaliacao(lida, null, String(input?.curso_interesse ?? ''));
      const falta = oQueFalta(dados, lida.entrada.jornada.coleta?.graduacao || lida.entrada.graduacaoSalva);
      if (falta || !dados.input) return confirmar(falta?.falta ?? FALTA_CONCLUSAO, falta?.pergunta ?? '');
      // "Sem graduação" que já estava na ficha passa pela mesma conferência do histórico.
      if (dados.input.contexto_qualificacao === 'sem_graduacao' && await semGraduacaoNaoComprovada()) {
        return confirmar(FALTA_TER_GRADUACAO, PERGUNTA_TER_GRADUACAO);
      }
      // A data que a IA leu da frase dele (MM/AAAA) acompanha a frase: o código confere as duas.
      // Área e objetivo são dados comerciais que seguem para o resumo do vendedor; não entram na decisão.
      const dataLida = String(input?.conclusao_graduacao ?? '').trim();
      input = {
        ...dados.input,
        ...(dados.input.contexto_qualificacao === 'estudante' && dataLida ? { conclusao_graduacao: dataLida } : {}),
        ...(input?.area_trabalho ? { area_trabalho: input.area_trabalho } : {}),
        ...(input?.objetivos_profissionais ? { objetivos_profissionais: input.objetivos_profissionais } : {}),
      };
      opcoes = { ...opcoes, ficha: dados.ficha };
    }
    const ficha = opcoes.ficha ?? await carregarFicha(supabase, ctx);
    const pergunta = ficha?.avaliacao.perguntaConfirmacaoFormacao;
    // 13/10/2026 (caso Leandro): engenheiro agrônomo em pós exclusiva de veterinário. A conferência
    // parava em "já se formou em Agronomia?" e a matriz nunca rodou; o lead ficou em follow-up e com
    // vendedor atrás. Quando a reprovação não depende da conclusão, a matriz roda direto.
    if (pergunta && await exclusivaParaOutraFormacao(supabase, input, ficha?.entrada.cadastro)) {
      perguntaSeNaoReprovar = pergunta;
    } else if (pergunta) {
      return confirmar(FALTA_CONCLUSAO, pergunta);
    }
  }
  let avaliacao: Awaited<ReturnType<typeof iniciarAvaliacao>>;
  try {
    avaliacao = await iniciarAvaliacao(supabase, ctx, input);
  } catch (e) {
    // Nome de curso que o catálogo não reconhece ("Comportamento e Bem-estar de Cães e
    // Gatos") NÃO é falha técnica: virava FALHA_TECNICA, a rodada perdia as ferramentas e o
    // João dizia "não consegui concluir a verificação" a uma veterinária pronta pra agendar
    // (07/10/2026; 52 vezes no mesmo curso em 20 dias). O modelo corrige o nome e checa de
    // novo na mesma rodada. A aprovação antiga já foi revogada pela RPC.
    if (/curso n[ãa]o encontrado/i.test(String((e as Error)?.message ?? ''))) {
      return {
        id: toolUseId, output: 'CURSO_NAO_IDENTIFICADO', compativel: null, pode_cursar: null,
        curso_solicitado: input.curso_interesse ?? null,
        resultado: 'O nome enviado em curso_interesse não corresponde a nenhuma pós do catálogo, então a checagem não rodou. Nada foi aprovado ou recusado.',
        instrucao: 'Chame consulta_pos_disponiveis com o curso que o lead quer e, em seguida, chame verificar_compatibilidade_curso de novo usando exatamente o nome devolvido em curso.nome. Não diga ao lead que houve falha nem que a formação foi recusada.',
      };
    }
    throw e;
  }
  let final: Record<string, unknown>;
  try {
    const resultado = await avaliarCompatibilidade(supabase, input, ctx, toolUseId, opcoes);
    await opcoes.conferirDados?.();
    const pedeConclusao = perguntaSeNaoReprovar && (resultado as any)?.pode_cursar !== false;
    final = await finalizarAvaliacao(supabase, ctx, avaliacao,
      pedeConclusao ? confirmar(FALTA_CONCLUSAO, perguntaSeNaoReprovar) : resultado);
  } catch (e) {
    // Revogação ocorre no início. Se matriz ou escrita final falhar, nenhuma licença
    // antiga sobrevive nesta rodada. Anotar a falha nunca pode recuperar aprovação.
    if (ctx.ultimaElegibilidade) {
      ctx.ultimaElegibilidade.decisao = 'pendente';
      ctx.ultimaElegibilidade.motivo = 'FALHA_TECNICA';
    }
    try {
      await finalizarAvaliacao(supabase, ctx, avaliacao, {
        output: 'FALHA_TECNICA', pode_cursar: null, compativel: null,
      });
    } catch {
      // A avaliação já está pendente; a próxima confirmação ainda confere o banco.
    }
    throw e;
  }
  // Sem graduação: a saída do atendimento é desta ferramenta, em código (pausa para quem trabalha na
  // área, arquivo para os demais: tools.ts, pausaIa). A IA não escolhe a saída nem redige a despedida.
  // Na IA de aula (soInformar) a ferramenta só informa: aula gratuita não exige graduação.
  if (final.output === 'SEM_GRADUACAO' && opcoes.encerrarSemGraduacao && !ctx.soInformar) {
    const saida = await opcoes.encerrarSemGraduacao();
    // A pausa pode ser recusada (ex.: ele escolheu um curso livre): aí nada foi encerrado.
    if (saida.encerramento) return { ...final, ...saida, id: toolUseId };
  }
  return final;
}

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente do banco sem tipo neste arquivo
async function idDoCurso(supabase: any, nome: unknown): Promise<string | null> {
  try {
    const { data } = await supabase.rpc('fn_sdr_api_resolver_pos_graduacao', { p_valor: String(nome ?? '') });
    const id = String((data as { id?: unknown } | null)?.id ?? '');
    return RE_UUID.test(id) ? id : null;
  } catch { return null; }
}

async function avaliarCompatibilidade(
  supabase: any, input: any, ctx: CtxConversa, toolUseId: string,
  opcoes: { ficha?: FichaCarregada; prazoModeloMs?: number },
) {
  if (opcoes.ficha?.avaliacao.semGraduacao) {
    return {
      id: toolUseId, output: 'SEM_GRADUACAO', compativel: false, pode_cursar: false,
      mensagem_para_lead: 'A pós exige graduação concluída. Informe esse requisito ao lead com cordialidade.',
    };
  }
  // Formação é salva atomicamente pela RPC de início, junto da revogação da
  // aprovação anterior. Objetivo/área permanecem dados comerciais não bloqueantes.
  const patch: Record<string, unknown> = {};
  if (input.objetivos_profissionais) patch.objetivos_profissionais = input.objetivos_profissionais;
  if (input.area_trabalho) patch.situacao_trabalho_atual = input.area_trabalho;
  if (!ctx.modoTeste && Object.keys(patch).length) {
    try { await atualizarLead(supabase, ctx.remotejid, patch); } catch (e) {
      console.log(`[crm-agente-sdr] update lead na matriz falhou (segue): ${(e as Error).message}`);
    }
  }

  // Guarda determinística de PRAZO (2026-07-16, caso Jaqueline): estudante que só
  // conclui a graduação FORA da janela de elegibilidade não pode ser
  // agendado. A matriz avalia só a ÁREA — com contexto 'normal' ela aprovava o
  // estudante fora do prazo e o veredito "APROVADO" atropelava a regra do prompt.
  // O enum novo dá ao modelo um jeito de expressar o caso, e a reprovação sai
  // daqui (código), não da obediência ao prompt. A matriz nem roda.
  //
  // ⚠️ 2026-08-13, caso Edinara: o enum sozinho não bastava. Ele só expressa a CONCLUSÃO
  // do modelo, e o modelo errou a leitura ("2 semestre" → "estudante_apto"), agendando uma
  // aluna do 1º ano. Agora o código relê a resposta do lead (`avaliarConclusao`) e tem a
  // palavra final, nas duas direções:
  //   • disse "apto" mas a data cai fora da janela → REPROVADO_PRAZO assim mesmo;
  //   • disse "apto" sem data legível (ou com resposta ambígua tipo "2 semestre")
  //     → PRECISA_DATA_CONCLUSAO: a matriz NÃO roda e o João pergunta o mês/ano.
  // O caminho REPROVAR nunca exige a data: `estudante_fora_do_prazo` sem data legível segue
  // reprovando como antes — exigir prova pra recusar só criaria um buraco novo.
  const decisao = decidirPrazoEstudante(input);
  if (input.contexto_qualificacao?.startsWith?.('estudante')) {
    console.log(`[crm-agente-sdr] prazo do estudante: enum=${input.contexto_qualificacao} `
      + `bruto="${input.conclusao_graduacao_bruta ?? ''}" normalizado="${input.conclusao_graduacao ?? ''}" `
      + `→ ${decisao.acao}${decisao.acao === 'pergunta_data' ? `/${decisao.porque}` : ''}`);
  }

  if (decisao.acao === 'pergunta_data') {
    return {
      id: toolUseId,
      output: 'PRECISA_DATA_CONCLUSAO',
      compativel: null,
      pode_cursar: null,
      curso_solicitado: input.curso_interesse ?? null,
      formacao_identificada: input.formacao_academica ?? null,
      motivo_alteracao: decisao.porque === 'posicao_no_curso'
        ? 'O lead informou a POSIÇÃO no curso, não a data de conclusão.'
        : 'O lead não informou quando conclui a graduação (ou a resposta não é uma data).',
      mensagem_para_lead: null,
      ...(ctx.soInformar ? {} : { instrucao: instrucaoPerguntarConclusao(decisao.porque) }),
    };
  }

  if (decisao.acao === 'reprova') {
    return {
      id: toolUseId,
      output: 'REPROVADO_PRAZO',
      compativel: false,
      pode_cursar: false,
      curso_solicitado: input.curso_interesse ?? null,
      curso_alternativo: null,
      curso_alternativo_recomendado: false,
      formacao_identificada: input.formacao_academica ?? null,
      motivo_alteracao: `Lead ainda cursando a graduação, com conclusão prevista depois da data-limite de elegibilidade (${limiteFormaturaFormatado()}).`,
      mensagem_para_lead: null,
      ...(ctx.soInformar ? { situacao: 'Não está desinteressado: poderá cursar quando concluir a graduação.' } : {
      // ⚠️ NÃO é desinteresse — é um lead que fica elegível DEPOIS. Pausar aqui o
      // descartava pra sempre (609 casos antes desta mudança). Agora agenda o
      // retorno pra perto da formatura (teto de 12 meses, aplicado no banco).
      instrucao: 'NÃO agende reunião, NÃO diga que a formação atende e NÃO empurre a decisão pro monitor. ' +
        'Este lead NÃO está desinteressado: ele vai poder cursar quando terminar a graduação. ' +
        'Na MESMA resposta, chame agendar_retorno com tipo="formatura" e meses = quantos meses faltam ' +
        'pra ele concluir (ex.: conclui em 2 anos → 24; o sistema limita ao teto). ' +
        'NÃO chame pausa_ia. ' +
        // ⚠️ Caso Matheus (2026-08-08): a mensagem dizia só "no momento não dá pra seguir" e o
        // lead — que já tinha ouvido "Show, 10h30 então" — passou a noite achando que a reunião
        // estava marcada. Dizer o REQUISITO e DESFAZER o horário não é detalhe de redação: é o
        // que impede o lead de esperar uma reunião que não vai acontecer.
        'A MENSAGEM AO LEAD É OBRIGATÓRIA e precisa deixar DUAS coisas claras, com as suas palavras: ' +
        '(1) a pós é lato sensu e a matrícula exige a GRADUAÇÃO CONCLUÍDA, então agora ainda não dá; ' +
        '(2) vc vai procurá-lo quando ele estiver terminando o curso. ' +
        'Se vc ofereceu ou combinou algum HORÁRIO de reunião nesta conversa, DESFAÇA de forma ' +
        'explícita ("não vou marcar aquele horário que falei") — senão ele fica esperando a reunião. ' +
        'Nunca mencione a data-limite, "prazo" ou "elegibilidade".',
      }),
    };
  }

  // ORDER BY estável: a tabela entra no system cacheado — ordem variável = cache miss.
  const { data: linhas, error } = await supabase
    .from('cursos_pos_graduacao')
    .select('pos_graduacao, pode_fazer, parcialmente_aceitas, status, curso_id')
    .eq('status', 'ativo')
    .order('pos_graduacao');
  if (error) throw new Error(`cursos_pos_graduacao: ${error.message}`);
  // O id do curso serve só à conferência abaixo: a tabela vai para a IA da matriz como sempre foi.
  const cursos = (linhas ?? []).map((l: LinhaComCurso) => ({
    pos_graduacao: l.pos_graduacao, pode_fazer: l.pode_fazer, parcialmente_aceitas: l.parcialmente_aceitas, status: l.status,
  }));
  if ((linhas ?? []).some((l: LinhaComCurso) => l.curso_id) && semRegraCadastrada(linhas, await idDoCurso(supabase, input.curso_interesse))) {
    console.error(`[crm-agente-sdr] pós sem regra de formação cadastrada: ${String(input.curso_interesse ?? '')}`);
    return {
      id: toolUseId, output: 'APROVADO', compativel: true, pode_cursar: true, sem_regra_cadastrada: true,
      curso_solicitado: input.curso_interesse ?? null, formacao_identificada: input.formacao_academica ?? null,
      curso_alternativo: null, curso_alternativo_recomendado: false, mensagem_para_lead: null,
      resultado: 'Esta pós ainda não tem regra de formação cadastrada no sistema, então nada foi reprovado: o monitor confere a formação na reunião. Siga o atendimento.',
    };
  }

  // No n8n a tabela chegava ao agente via tool getAll; aqui vai injetada no system.
  const system = `${MATRIZ_SYSTEM}\n\n---\n\n## TABELA cursos_pos_graduacao (status = 'ativo') — FONTE DA VERDADE\n\n${JSON.stringify(cursos, null, 1)}`;
  const user = renderPrompt(MATRIZ_USER_TEMPLATE, {
    formacao_academica: input.formacao_academica ?? '',
    curso_interesse: input.curso_interesse ?? '',
  });

  const { texto, modelo } = await chamarModeloDaMatriz(supabase, ctx, system, user, 1024, opcoes.prazoModeloMs);
  const semMarkdown = texto.includes('```') ? texto.replace(/```json\n?/g, '').replace(/```\n?/g, '') : texto;

  let parsed: any;
  try { parsed = JSON.parse(semMarkdown.trim()); } catch (e) {
    throw new Error(`IA da matriz não retornou JSON válido: ${(e as Error).message}`);
  }
  const validado = vetoSoVeterinario(validarMatriz(parsed, input.formacao_academica), cursos, input.curso_interesse, input.formacao_academica);
  return { ...alternativasPelaTabela(validado, cursos, ctx.soInformar === true), modelo_matriz: modelo, id: toolUseId };
}

/**
 * A IA da matriz: confere formação × pós contra a tabela (verificar_compatibilidade_curso) e filtra o
 * catálogo pela formação (consulta_pos_disponiveis). `system` idêntico em toda chamada (prompt + tabela
 * ordenada) → cacheado e compartilhado entre todos os leads.
 * - Lead no Claude: MODELO_MATRIZ, thinking disabled EXPLÍCITO (no Sonnet 5, omitir liga o adaptativo;
 *   é classificação que devolve JSON cru, thinking truncaria).
 * - Lead na Luna (OpenAI): MODELO_MATRIZ_OPENAI, esforço 'high'. Até 26/10/2026 ia na própria Luna do
 *   lead (07/10: crédito da Anthropic zerado travava TODO agendamento, porque a falha é fechada; sem
 *   raciocínio ela não ligava "Comportamento e Bem-Estar de Animais de Companhia e Silvestres" do
 *   catálogo a "Comportamento e Bem-Estar Animal" da tabela e reprovou médico veterinário). Desde
 *   26/10/2026 vai no Sol 6.1 high (pedido do Gustavo: barato e melhor em casar nomes). Sem o raciocínio
 *   encadeado: a memória é da rodada do agente, não desta classificação. O raciocínio conta no limite
 *   de saída, por isso o teto sobe. Se falhar, tenta o Claude antes de cair na falha fechada.
 */
export async function chamarModeloDaMatriz(
  supabase: any, ctx: CtxConversa, system: string, user: string, maxTokensClaude: number, prazoModeloMs?: number,
): Promise<{ texto: string; modelo: string }> {
  const pedido = {
    model: MODELO_MATRIZ,
    max_tokens: maxTokensClaude,
    thinking: { type: 'disabled' },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: user }],
  };
  const doLead = await selecionarProvedorDoLead(supabase, ctx.telefone ?? '');
  const provedor = doLead?.formato === 'openai'
    ? { ...doLead, modelo: MODELO_MATRIZ_OPENAI, esforco: 'high', raciocinio: false, memoriaRaciocinio: undefined } : null;
  const pedidoOpenai = { ...pedido, max_tokens: 16000, thinking: undefined };
  let resp: any;
  let modelo = provedor ? MODELO_MATRIZ_OPENAI : MODELO_MATRIZ;
  try {
    resp = await chamarAnthropic(provedor ? pedidoOpenai : pedido, {}, provedor, prazoModeloMs);
  } catch (e) {
    if (!provedor) throw e;
    console.error(`[crm-agente-sdr] matriz no ${MODELO_MATRIZ_OPENAI} falhou, tentando o Claude:`, (e as Error)?.message ?? e);
    resp = await chamarAnthropic(pedido, {}, undefined, prazoModeloMs);
    modelo = MODELO_MATRIZ;
  }
  const texto = (resp.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
  return { texto, modelo };
}
