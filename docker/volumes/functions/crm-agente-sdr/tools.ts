// Executores das tools do agente SDR — port fiel dos subfluxos do n8n:
//   consulta_disponibilidade  → GET  sdr-api/disponibilidade (limite 6) + formatação Brasília
//   confirmar_agendamento     → POST sdr-api/agendamentos → evento GCal c/ Meet → PATCH link_reuniao
//   verificar_compatibilidade → LLM (matriz cursos_pos_graduacao) + validador de código
//   consulta_objecoes         → Voyage (query) → match_ppg_voyage top-1
//   envia_informacoes         → POST sdr-api/envia-informacoes + contrato de retorno
//   pausa_ia                  → RPC crm_set_pausa_ia + followup_ativado=false
//   temporizador_proxima_turma→ RPC crm_agente_timer_proxima_turma (timer de recontato
//                               com a data REAL da próxima turma) + pausa da IA
//   consulta_pos_disponiveis  → catálogo de pós ativas (cursos) + troca do curso de
//                               interesse do lead (fn_sdr_api_resolver_pos_graduacao)
// Todo output inclui o id do tool_use (mesmo formato que o n8n devolvia ao Claude).

// deno-lint-ignore-file no-explicit-any
import { resumoParaVendedor, type ResumoParaVendedor } from './resumoParaVendedor.ts';
import { obterTokenGoogleSdr as gcalToken } from '../_shared/googleSdrToken.ts';
import { carregarDiasSemAtendimento, extrairPrimeiroNome, isoMaisDias } from './contexto.ts';
import { atualizarLead, buscarLead } from './historico.ts';
import { assuntoDoCadastroLigado, notaDoAssunto } from './assuntoDaPos.ts';
import { VINCULOS_TRABALHO } from './carreiraPos.ts';
import type { Msg } from './historico.ts';
import { CHAVE_FORMACAO_DONO_UNICO, faltaPerguntarAGraduacao, objecaoSemArgumento, respondeAPerguntaDeGraduacao, situacaoDaFormacao } from './situacaoDaFormacao.ts';
import { PERGUNTA_TER_GRADUACAO } from './avaliacaoPelaFicha.ts';
import { moverCardParaSemInteresse } from './semInteresseNoSac.ts';
import { bloquearPausaSemVinculoPpg } from './evidenciaAlunoPpg.ts';
import { chamarModeloDaMatriz, verificarCompatibilidade } from './compatibilidadeCurso.ts';
import { INSTRUCAO_FALHA_COMPATIBILIDADE } from './falhaCompatibilidade.ts';
import { temDorFinanceira } from './objecaoFinanceira.ts';
import { INSTRUCAO_RESPOSTA_APROVADA, INSTRUCAO_RESPOSTA_APROVADA_V2, RESPOSTA_VIU_VALOR, falaDoValorVisto, respostaAprovada, respostaAprovadaV2, temRotinaDeEstudo } from './objecoesAprovadas.ts';
import { carregarObjecao, CHAVE_ADIAMENTO_POR_SITUACAO, CHAVE_OBJECAO_OUTRA_POS, CHAVE_OBJECOES_POR_TIPO, PERGUNTAS_COM_LINHA_PROPRIA, chaveDaObjecao, chaveDaOutraPos, ehAdiamentoPorSituacao, ehOutraPos, INSTRUCAO_PRAZO_CURTO, instrucaoDaObjecao, precisaDaAgenda, respostaDaObjecao } from './objecoesPorTipo.ts';
import { lerEtapa } from './etapa.ts';
import { FRASE_AGENDA_V1, FRASE_AGENDA_V2, INSTRUCAO_BASE_FORA_V2, INSTRUCAO_CONDICAO_V2, INSTRUCAO_TEMPO_V2 } from './regrasV2.ts';
import { chaveDeEnsaioLigada } from './respostaAutomatica.ts';
import { CHAVE_ESTUDANTE_PAUSA, retornoDaFormatura } from './estudanteForaDoPrazo.ts';
import { agendarRetornoDaOutraPos, CHAVE_OUTRA_POS_RETORNO, encerrarOutraPosFechada, INSTRUCAO_PERGUNTA_DO_FIM, passoDaOutraPos, PERGUNTA_FIM_DA_OUTRA_POS } from './outraPosEmAndamento.ts';
import { CHAVE_HORARIOS_DO_MESMO_DIA } from './followupToques.ts';
import { carregarFusoDoLead, fatoDoFusoNaAgenda, horaDeLaNaLinha, type FusoDoLead } from './fusoDoLead.ts';
import { conferirHorarioDaFerramenta } from './travasDeterministicas.ts';
import { cronogramaJaFoi, retornoDaEntrega } from './fluxoDaEscola.ts';
import { retornoComHorario, type HorarioDaAgenda, type SituacaoDoEnvio } from './horarioNoEnvio.ts';
import {
  decidirPedidoDeValor, fechoDaQuebra, horariosDaQuebra, slotsDe, type PedidoDaRodada, perguntaDeFormacaoQueFalta, registrarLiberacaoNaJornada, registrarQuebraNaJornada,
  responderComAQuebra, retornoLiberadoComFormacao, SAIDA_QUEBRA_DO_VALOR,
} from './pedidoDeValor.ts';
import { montarRetornoInformacoes } from './envioMateriais.ts';
import { consultarCatalogo } from './catalogoCursos.ts';
import { marcarSegmentoDaPosEscolhida, portfolioJaEnviado } from './indicacaoPortfolio.ts';
import { marcarPosNoCard } from './posNoCard.ts';
import { janelaDoPeriodo, periodoDe } from './periodosDaAgenda.ts';
import { agendaDaEquipe, janelaDeAgora, querAgora, textoDeAgora } from './ligacaoViraReuniao.ts';
import { CHAVE_CATALOGO_PELO_ASSUNTO, CHAVE_CATALOGO_POR_PALAVRAS } from './catalogoPorPalavras.ts';
import { consultarCattleClinic } from './cattleClinic.ts';
import { consultarCursosLivresVenda, ultimoCursoLivreDeclarado } from './cursosLivresVenda.ts';
import { falasDoLead } from './perguntasRecentes.ts';
import { filtrarCatalogoPelaFormacao, LEITURA_FORMACAO_SYSTEM, evidenciasDaFormacao, lerLeituraDaFormacao } from './catalogoPorFormacao.ts';
import { resultadoConfirmacao } from './confirmacaoAgendamento.ts';
import { fatoDaColeta, graduacaoConhecida, proximoPassoDaColeta } from './proximoPassoColeta.ts';
import { enviarPortfolio, passoAulaSemPos, pedidoDePortfolio } from './portfolio.ts';
import { CANNABIS_MULTIPROFISSIONAL, CANNABIS_VETERINARIA, formacaoConhecida, opcoesDeCannabis, trocarPelaMultiprofissional } from './posDoMesmoTema.ts';
import { desempatarPeloCadastro } from './posDoCadastro.ts';
import {
  type ContextoElegibilidade, consultarAprovacao,
  recusaElegibilidade, VERSAO_REGRA_ELEGIBILIDADE,
} from './elegibilidadeAgendamento.ts';
import {
  aplicarColetaNaJornada, bloqueioCronograma, carregarFicha, contarObjecaoNaJornada, INSTRUCAO_TEMPO_FICHA, ORIENTACAO_NAO_E_FALA,
  registrarBloqueioNaJornada, registrarEnvioNaJornada, registrarNaJornada,
} from './fichaAtendimento.ts';

export { alternativasPelaTabela, reprovacaoIndependeDaConclusao, vetoSoVeterinario } from './compatibilidadeCurso.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SDR_API_URL = (Deno.env.get('AGENTE_SDR_SDRAPI_URL') ?? `${SUPABASE_URL}/functions/v1/sdr-api`).replace(/\/$/, '');
const SDR_API_KEY = Deno.env.get('AGENTE_SDR_SDRAPI_KEY') ?? '';
const VOYAGE_KEY = Deno.env.get('AGENTE_SDR_VOYAGE_KEY') ?? Deno.env.get('VOYAGE_API_KEY') ?? '';

export type CtxConversa = ContextoElegibilidade & {
  remotejid: string;
  telefone: string;            // só dígitos, sem @s.whatsapp.net
  waAccountId: string | null;
  leadId: string | null;
  oportunidadeId: string | null;
  /** Nome do lead. Usado pra CRIAR o cadastro quando o agendamento não achar nenhum. */
  nome?: string | null;
  // Canal da conversa. Só o WhatsApp oferece a agenda do DONO do contato (decisão do
  // usuário 2026-08-07: "webchat pode agendar aleatório, foco no WhatsApp, que é o canal
  // maior"). Ausente = whatsapp (o crm-agente-sdr não precisa declarar).
  canal?: 'whatsapp' | 'webchat';
  /** Cache só desta rodada: um novo pedido do lead recebe um contexto novo. */
  enviosMateriais?: Map<string, Record<string, unknown>>;
  /** Histórico real da rodada; argumentos de ferramentas não são prova de formação. */
  historicoConversa?: Msg[];
  /** Ficha do atendimento (canário): presente ⇒ trava do cronograma, contagem de objeções e coleta na jornada. */
  ficha?: { inicioRodada: string } | null;
  /** Ensaio (modoTeste): o lead não existe no banco. A ficha é a do simulador, em memória, e nada é gravado. */
  fichaDeTeste?: { cadastro: string | null; jornada: import('./fichaAtendimento.ts').Jornada };
  /** Só dura a rodada atual: após falha da matriz, responder sem repetir a chamada. */
  compatibilidadeIndisponivel?: boolean;
  /** A tool pediu confirmação real do lead; esta rodada termina fazendo a pergunta. */
  perguntaFormacaoPendente?: string;
  /** Lead de indicação/captação sem pós no cadastro: o material é o portfólio, sem a trava da graduação (indicacaoPortfolio.ts). */
  semPosDefinida?: boolean;
  /** Sem pós porque a própria pessoa se cadastrou sem escolher uma ("Origem: …" no curso): a fala não cita indicação. */
  cadastroProprio?: boolean;
  /** Lead que se cadastrou na Escola de Especialização (cadastroNaEscola.ts): a abertura é o portfólio e a pergunta da pós. */
  leadDaEscola?: boolean;
  /** Lead da Escola que recebeu o modelo do link (fluxoDaEscola.ts): formação aprovada manda o cronograma com os horários. */
  fluxoDaEscola?: import('./fluxoDaEscola.ts').FluxoDaEscola;
  /** O nome com que a IA se apresenta neste número (nomeDoAgente.ts). Ausente = João, como sempre. */
  personaDoNumero?: { nome: string; feminino: boolean };
  /** O fuso que o DDD do lead sugere, com a chave `fuso_pelo_ddd` ligada para ele (fusoDoLead.ts). */
  fusoDoLead?: FusoDoLead | null;
  /** Quem indicou este lead, pelo cadastro da indicação (quemIndicou.ts). */
  quemIndicou?: string;
  /** Chave `cache_prefixo_fixo`: valores dos marcadores das instruções (prefixoFixo.ts); a saída troca o que escapar. */
  marcadores?: { nome: string; curso_com_artigo: string };
  /** Persona aula com aula SEM pós relacionada (aula MVP): o material é o portfólio (portfolio.ts). */
  aulaSemPos?: boolean;
  /**
   * IA de aula v2 (01/10/2026, Gustavo: "remove essas porras"): as ferramentas só INFORMAM o fato
   * (situação, dado, status) e não dão ordem de próximo passo ("pergunte…", "conecte à agenda",
   * "termine perguntando…", roteiro de preço). A sequência é do fluxo da persona. As travas que
   * barram inventar preço, horário ou reunião continuam. Produção (vendas) não liga isto.
   */
  soInformar?: boolean;
  /** Recontato no motor por etapa (recontatoPorEtapa.ts): ele já teve reunião marcada e faltou; o convite já foi feito. */
  reuniaoAnterior?: boolean;
  /** Antes do convite, com a chave (proximoPassoColeta.ts, 26/10/2026): a coleta devolve o fato, não "pergunte a data". */
  coletaAntesDoConvite?: boolean;
  /** IA de aula v2 na produção: a pós da aula, para a busca_carreira (aulaV2.ts). */
  cursoDaAula?: string | null;
  /** Leitura do lead pelo Jev nesta rodada (leituraJev.ts, canário): só soma às palavras-chave. */
  leituraJev?: { dorFinanceira?: boolean };
  /** Regras v2 (regrasV2.ts, chave regras_v2): os textos devolvidos pelas ferramentas seguem a v2. */
  regrasV2?: boolean;
  /** Horário no envio (horarioNoEnvio.ts): o envio do cronograma consulta a agenda e devolve um horário com a pergunta. */
  horarioNoEnvio?: boolean;
  /** O áudio de abertura sai nesta rodada, depois da resposta da IA (audioDeAbertura.ts): a ficha avisa a IA. */
  audioDeAberturaPrevisto?: boolean;
  /** A leitura da conversa disse que o convite não cabe nesta rodada (o lead recusou, adiou, faz outra pós, é estudante). */
  conviteNaoCabe?: boolean;
  /**
   * Pedido de valor (pedidoDeValor.ts, chave quebra_do_valor): presente = a regra vale nesta rodada.
   * `pedido` é o que a mensagem do lead trouxe; `semHoje` = ele disse que hoje não consegue;
   * `falaFixa` = a leva é só o pedido, e a fala sai pronta do retorno (com mais assunto, a IA escreve).
   */
  fluxoDoValor?: { pedido: PedidoDaRodada; semHoje: boolean; falaFixa: boolean };
};

function sdrApi(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${SDR_API_URL}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${SDR_API_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
}

// Brasília = UTC-3 fixo (sem horário de verão desde 2019).
const BR_OFFSET_MS = 3 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');

// Dia da semana computado em CÓDIGO e entregue pronto nas tools — o LLM erra conta de
// calendário (caso real: confirmou "Segunda, 07/07/2026" sendo terça). Nunca deixar o
// modelo derivar o dia da semana sozinho.
const DIA_SEMANA_BR = [
  'domingo', 'segunda-feira', 'terça-feira', 'quarta-feira',
  'quinta-feira', 'sexta-feira', 'sábado',
];

function toBrasilia(isoUtc: string) {
  const br = new Date(new Date(isoUtc).getTime() - BR_OFFSET_MS);
  const hh = pad(br.getUTCHours());
  const mm = pad(br.getUTCMinutes());
  return {
    data: `${br.getUTCFullYear()}-${pad(br.getUTCMonth() + 1)}-${pad(br.getUTCDate())}`,
    horario: `${hh}:${mm}`,
    display: mm === '00' ? `${hh}h` : `${hh}h${mm}`,
    diaSemana: DIA_SEMANA_BR[br.getUTCDay()],
  };
}

function toBrasiliaISO(isoUtc: string): string {
  const br = new Date(new Date(isoUtc).getTime() - BR_OFFSET_MS);
  return `${br.getUTCFullYear()}-${pad(br.getUTCMonth() + 1)}-${pad(br.getUTCDate())}` +
    `T${pad(br.getUTCHours())}:${pad(br.getUTCMinutes())}:${pad(br.getUTCSeconds())}-03:00`;
}

function formataBrasiliaDataHora(isoUtc: string): string {
  const br = new Date(new Date(isoUtc).getTime() - BR_OFFSET_MS);
  return `${DIA_SEMANA_BR[br.getUTCDay()]}, ${pad(br.getUTCDate())}/${pad(br.getUTCMonth() + 1)}/${br.getUTCFullYear()}` +
    ` às ${pad(br.getUTCHours())}:${pad(br.getUTCMinutes())}`;
}

// ── consulta_disponibilidade ────────────────────────────────────────────────
// HOJE em Brasília — pra guarda de data passada e pra ancorar o "hoje" nas respostas
// da tool (caso 2026-07-24: o modelo achou que era quarta 22/07, consultou 22 e 23,
// recebeu "Nenhum horário disponível" — indistinguível de dia cheio — e CONFIRMOU a
// data errada pro lead. A tool agora corrige a data in-band, igual ao horário inventado).
function hojeBrasilia() {
  const br = new Date(Date.now() - BR_OFFSET_MS);
  const iso = `${br.getUTCFullYear()}-${pad(br.getUTCMonth() + 1)}-${pad(br.getUTCDate())}`;
  return { iso, display: `${DIA_SEMANA_BR[br.getUTCDay()]}, ${pad(br.getUTCDate())}/${pad(br.getUTCMonth() + 1)}/${br.getUTCFullYear()}` };
}

// ⚠️ Recebe o ctx (telefone) porque a agenda oferecida é a de QUEM RECEBEU O LEAD:
// o telefone identifica a pessoa e a fn_sdr_api_disponibilidade resolve o dono do
// contato (leads.vendedor_atribuido → responsável do card aberto) por fn_canon_ddd8.
// Sem telefone a RPC cai no rodízio de sempre — então a chamada nunca fica sem oferta.
// ⚠️ SÓ NO WHATSAPP: no webchat o telefone NÃO é enviado de propósito (ctx.canal),
// então lá a agenda continua sendo o rodízio entre os vendedores da pós.
// 30/09/2026 — a consulta de agenda em DUAS partes: os DADOS (o que aconteceu: situação + horários) e o
// TEXTO que a Luna lê. A produção junta as duas aqui, sem mudança. O agente no n8n recebe os dados
// (executarTool com `comDados`) e monta o texto num nó dele, à vista e editável (05 Ferramentas).
export type SituacaoDisponibilidade = 'ok' | 'sem_horario' | 'data_passada' | 'erro_tecnico';
/**
 * O dia (ou o período) pedido não tinha vaga e a consulta avançou sozinha até o próximo horário
 * (10/10/2026, caso Beatriz: segunda era feriado, a ferramenta devolveu "nenhum horário" e a IA pediu
 * para a lead "me chamar na segunda pra conferir os horários de terça"). Os horários devolvidos já são
 * os do avanço; este campo diz o que mudou em relação ao pedido.
 */
export type AvancoDisponibilidade = {
  /** outro_periodo = mesmo dia, fora do período/horário pedido; outro_dia = primeiro dia seguinte com vaga. */
  tipo: 'outro_periodo' | 'outro_dia';
  /** Data pedida (YYYY-MM-DD) ou '' quando a consulta veio sem data. */
  data_pedida: string;
  dia_semana_pedido: string;
  /** Motivo do dia sem atendimento (feriado etc.), quando o dia pedido está fechado. */
  fechado_por: string | null;
};
export type DadosDisponibilidade = {
  situacao: SituacaoDisponibilidade;
  hoje: { iso: string; display: string };
  data_pedida: string;
  horarios: { data: string; dia_semana: string; horario: string; display: string; vendedor_id: unknown; vendedor_nome: unknown; fuso?: FusoDoLead }[];
  /** false = o lead ainda não tem a graduação registrada (a oferta é opção, não combinado). */
  formacao_checada: boolean;
  /** Os horários oferecidos de uma vez saem do mesmo dia (chave `horarios_do_mesmo_dia`). */
  horarios_do_mesmo_dia?: boolean;
  avanco?: AvancoDisponibilidade;
  /** O lead pediu para falar agora (ligacaoViraReuniao.ts): há vaga na próxima hora? */
  vaga_agora?: boolean;
  /** O avanço não pôde ser conferido (a consulta dos dias seguintes falhou): "sem horário" vale só para o pedido. */
  avanco_falhou?: boolean;
  /** A agenda respondeu que nenhum vendedor atende esta pós (fn_sdr_api_disponibilidade, escopo sem_vendedor). */
  sem_vendedor?: boolean;
  /** O nome da pós como a agenda a reconheceu. */
  curso_nome?: string;
  erro?: string;
};

/**
 * Falta de recurso para a conversa com o monitor (07/12/2026): a agenda foi conferida e não há o que oferecer.
 * sem_vendedor = ninguém atende a pós; agenda_cheia = o pedido e os dias seguintes não têm vaga.
 * null = há horário, ou a consulta não chegou ao fim (data passada, falha técnica, avanço que falhou).
 */
export type FaltaDeAgenda = 'sem_vendedor' | 'agenda_cheia';
export function faltaDeAgenda(d: DadosDisponibilidade): FaltaDeAgenda | null {
  if (d.situacao !== 'sem_horario' || d.avanco_falhou) return null;
  return d.sem_vendedor ? 'sem_vendedor' : 'agenda_cheia';
}

const ISO_DATA = /^\d{4}-\d{2}-\d{2}$/;
/** Quantos dias à frente a consulta avança quando o dia pedido não tem vaga. */
const DIAS_DE_AVANCO = 7;
const diaSemanaDoIso = (iso: string) => {
  const [a, m, d] = iso.split('-').map(Number);
  return DIA_SEMANA_BR[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
};

/** O recorte que o lead pediu, em minutos do dia (Brasília): horário de início ou período. null = dia inteiro. */
function janelaPedida(input: any): [number, number] | null {
  const hora = /^(\d{1,2}):(\d{2})/.exec(String(input?.horario_inicio_desejado ?? '').trim());
  if (hora) return [Number(hora[1]) * 60 + Number(hora[2]), 24 * 60];
  const periodo = periodoDe(input?.periodo_desejado);
  return periodo ? janelaDoPeriodo(periodo) : null;
}

/** Os `n` horários mais próximos do recorte pedido, devolvidos em ordem de hora (a agenda manda os mais cedo). */
function horariosMaisProximos(slots: any[], janela: [number, number], n = 6): any[] {
  const minutos = (s: any) => { const [h, m] = toBrasilia(s.inicio).horario.split(':').map(Number); return h * 60 + m; };
  const distancia = (t: number) => (t < janela[0] ? janela[0] - t : t >= janela[1] ? t - janela[1] + 1 : 0);
  return slots.map((s) => ({ s, t: minutos(s) }))
    .sort((a, b) => distancia(a.t) - distancia(b.t) || a.t - b.t)
    .slice(0, n)
    .sort((a, b) => a.t - b.t)
    .map((x) => x.s);
}

export async function dadosDisponibilidade(supabase: any, pedido: any, ctx: CtxConversa): Promise<DadosDisponibilidade> {
  const hoje = hojeBrasilia();
  const agora = querAgora(pedido);
  const input = agora ? { ...pedido, data_desejada: hoje.iso, periodo_desejado: undefined } : pedido;
  const base = { hoje: { iso: hoje.iso, display: hoje.display }, data_pedida: String(input.data_desejada ?? '').trim(), horarios: [], formacao_checada: true };

  // Data PASSADA nunca chega à agenda: devolve correção explícita com o HOJE real.
  if (ISO_DATA.test(base.data_pedida) && base.data_pedida < hoje.iso) return { ...base, situacao: 'data_passada' };

  // O telefone faz a agenda oferecer primeiro a do DONO do contato (só no WhatsApp).
  const temDono = Boolean(ctx.telefone) && ctx.canal !== 'webchat';
  const novaConsulta = (limite = '6', comTelefone = true) => {
    const q = new URLSearchParams({ pos: input.curso_escolhido ?? '', limite });
    if (comTelefone && temDono) q.set('telefone', ctx.telefone);
    return q;
  };

  // Consulta com 1 retry. A sdr-api às vezes falha/cold-start; SEM distinguir erro de
  // agenda vazia, a ferramenta retornava [] e o agente dizia "sem horário" (mentira)
  // ao lead, mesmo com a agenda cheia. Agora: erro técnico ≠ ausência de horário.
  const consultar = async (q: URLSearchParams, tentativas = 2): Promise<{ slots: any[]; erro: string | null; semVendedor?: boolean; curso?: string }> => {
    let erroTecnico: string | null = null;
    for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
      try {
        const res = await sdrApi(`disponibilidade?${q.toString()}`);
        const resultado: any = await res.json().catch(() => ({}));
        if (res.ok && resultado?.success !== false) {
          const nome = String(resultado.data?.curso?.nome ?? '').trim();
          return { slots: resultado.data?.slots || resultado.slots || [], erro: null,
            semVendedor: resultado.data?.escopo === 'sem_vendedor', ...(nome ? { curso: nome } : {}) };
        }
        erroTecnico = `HTTP ${res.status}${resultado?.error ? ` — ${resultado.error}` : ''}`;
      } catch (e) {
        erroTecnico = (e as Error).message;
      }
      if (tentativa < tentativas) await new Promise((r) => setTimeout(r, 600));
    }
    return { slots: [], erro: erroTecnico };
  };

  const qs = novaConsulta();
  if (input.data_desejada) qs.set('data', input.data_desejada);
  if (input.periodo_desejado) qs.set('periodo', input.periodo_desejado);
  if (input.horario_inicio_desejado) qs.set('horario_inicio', input.horario_inicio_desejado);
  // "Agora": primeiro a próxima hora (o dono do contato e, sem vaga dele, os colegas); sem vaga, o dia de hoje da equipe.
  let vagaAgora = false;
  let pedida: Awaited<ReturnType<typeof consultar>> | null = null;
  if (agora) {
    const q = novaConsulta('2');
    for (const [chave, valor] of Object.entries(janelaDeAgora(new Date()))) q.set(chave, valor);
    const r = await consultar(q);
    if (!r.erro && r.slots.length) { pedida = r; vagaAgora = true; }
    else if (temDono) {
      const daEquipe = novaConsulta('6', false);
      daEquipe.set('data', hoje.iso);
      pedida = agendaDaEquipe(...await Promise.all([consultar(qs), consultar(daEquipe)]));
    }
  }
  pedida ??= await consultar(qs);
  if (pedida.erro) return { ...base, situacao: 'erro_tecnico', erro: pedida.erro };
  const cursoNome = pedida.curso ? { curso_nome: pedida.curso } : {};
  // Nenhum vendedor atende a pós: não há dia seguinte a conferir.
  if (pedida.semVendedor) return { ...base, ...cursoNome, situacao: 'sem_horario', sem_vendedor: true };

  // Dia/período pedido sem vaga: a consulta AVANÇA sozinha (mesmo dia fora do recorte pedido; depois, o
  // primeiro dos próximos dias com horário). Sem isto, feriado virava "nenhum horário" e a IA mandava
  // o lead chamar de novo outro dia. Falha no avanço não vira erro técnico, mas fica marcada: sem ela
  // o texto afirmaria que os dias seguintes foram conferidos (erro técnico ≠ ausência de horário).
  let slots = pedida.slots;
  let avanco: AvancoDisponibilidade | undefined;
  let avancoFalhou = false;
  if (!slots.length) {
    const dataValida = ISO_DATA.test(base.data_pedida);
    const janela = janelaPedida(input);
    try {
      if (dataValida && janela) {
        // O dia inteiro (limite alto: a agenda devolve os mais cedo) e, dele, os mais próximos do pedido.
        const q = novaConsulta('40');
        q.set('data', base.data_pedida);
        const r = await consultar(q);
        if (r.erro) avancoFalhou = true;
        else if (r.slots.length) {
          slots = horariosMaisProximos(r.slots, janela);
          avanco = { tipo: 'outro_periodo', data_pedida: base.data_pedida, dia_semana_pedido: diaSemanaDoIso(base.data_pedida), fechado_por: null };
        }
      }
      if (!slots.length) {
        // Sem data, a agenda já olhou de agora até 3 dias à frente: o avanço começa depois disso.
        const inicio = dataValida ? isoMaisDias(base.data_pedida, 1) : isoMaisDias(hoje.iso, 3);
        // SEM o telefone: com ele a agenda só sai do dono para os outros vendedores quando o dono não
        // tem NENHUM horário na janela inteira, e numa janela de vários dias ele quase sempre tem algum.
        // O "primeiro dia" seria o primeiro dia DELE, pulando dias em que a equipe tem vaga.
        const q = novaConsulta('12', false);
        q.set('de', `${inicio}T00:00:00-03:00`);
        q.set('ate', `${isoMaisDias(inicio, DIAS_DE_AVANCO)}T23:59:59-03:00`);
        const r = await consultar(q);
        if (r.erro) avancoFalhou = true;
        else if (r.slots.length) {
          // Só o primeiro dia com vaga: oferecer dois dias de uma vez confunde a escolha.
          const primeiroDia = toBrasilia(r.slots[0].inicio).data;
          let doDia = r.slots.filter((s: any) => toBrasilia(s.inicio).data === primeiroDia).slice(0, 6);
          if (temDono) {
            // Nesse dia, a consulta normal: a preferência pelo dono do contato volta a valer por dia.
            const qd = novaConsulta();
            qd.set('data', primeiroDia);
            const rd = await consultar(qd);
            if (!rd.erro && rd.slots.length) doDia = rd.slots;
          }
          slots = doDia;
          avancoFalhou = false;
          const fechados = dataValida ? await carregarDiasSemAtendimento(supabase) : [];
          avanco = {
            tipo: 'outro_dia',
            data_pedida: dataValida ? base.data_pedida : '',
            dia_semana_pedido: dataValida ? diaSemanaDoIso(base.data_pedida) : '',
            fechado_por: fechados.find((f) => f.data === base.data_pedida)?.motivo ?? null,
          };
        }
      }
    } catch (e) {
      avancoFalhou = true;
      console.log(`[crm-agente-sdr] avanço da disponibilidade falhou (segue sem horário): ${(e as Error).message}`);
    }
  }

  // O fuso que o DDD sugere vai em cada horário: as falas de horário e o texto da agenda leem dele (fusoDoLead.ts).
  const fuso = ctx.canal === 'webchat' || !slots.length ? null : ctx.fusoDoLead ?? await carregarFusoDoLead(supabase, ctx.telefone);
  const horarios = slots.map((s) => {
    const brt = toBrasilia(s.inicio);
    return { data: brt.data, dia_semana: brt.diaSemana, horario: brt.horario, display: brt.display, vendedor_id: s.vendedor_id, vendedor_nome: s.vendedor_nome,
      ...(fuso ? { fuso } : {}) };
  });

  // Formação ainda NÃO verificada ⇒ o horário é uma OPÇÃO, não um combinado.
  // Caso Matheus (2026-08-08): ofereceu slots, o lead escolheu, o agente respondeu
  // "Show, 10h30 então." e SÓ ENTÃO perguntou a graduação — que reprovou. O lead
  // passou a noite achando que tinha reunião. Medido: 112 dos 442 reprovados por
  // prazo em 30 dias (25,3%) receberam oferta de horário ANTES da checagem.
  // ⚠️ AVISO, não bloqueio: a maioria dos leads é elegível e travar a consulta
  // quebraria o fluxo normal do qualificador. Fail-open em erro de leitura.
  let formacaoChecada = true;
  try {
    const lead = await buscarLead(supabase, ctx.remotejid);
    // 09/12/2026: quem já compareceu a uma reunião desta pós tem a formação conferida (ficha), mesmo sem o campo.
    if (lead && !String(lead.formacao_academica ?? '').trim()) {
      formacaoChecada = ctx.modoTeste ? false : (await carregarFicha(supabase, ctx))?.avaliacao.formacaoConferidaNaReuniao === true;
    }
  } catch (e) {
    console.log(`[crm-agente-sdr] aviso de formação na disponibilidade falhou (segue): ${(e as Error).message}`);
  }
  // Quem escolhe os horários a oferecer lê daqui se os dois saem do mesmo dia (escolherHorarios).
  const mesmoDia = await chaveDeEnsaioLigada(supabase, CHAVE_HORARIOS_DO_MESMO_DIA, ctx.telefone);
  return {
    ...base, ...cursoNome, situacao: horarios.length ? 'ok' : 'sem_horario', horarios, formacao_checada: formacaoChecada,
    ...(mesmoDia ? { horarios_do_mesmo_dia: true } : {}),
    ...(avanco && horarios.length ? { avanco } : {}),
    ...(agora && horarios.length ? { vaga_agora: vagaAgora } : {}),
    ...(avancoFalhou && !horarios.length ? { avanco_falhou: true } : {}),
  };
}

/** O fato do avanço, em uma frase: o que o lead pediu não tinha vaga e onde está o próximo horário. '' sem avanço. */
export function fatoDoAvanco(d: DadosDisponibilidade): string {
  const a = d.avanco;
  const primeiro = d.horarios[0];
  if (!a || !primeiro) return '';
  if (a.tipo === 'outro_periodo') {
    return `No período pedido de ${a.dia_semana_pedido}, dia ${a.data_pedida}, não há horário livre; os horários abaixo são os mais próximos do MESMO dia.`;
  }
  const pedido = a.data_pedida ? `Em ${a.dia_semana_pedido}, dia ${a.data_pedida},` : 'Nos próximos dias consultados';
  const motivo = a.fechado_por ? ` porque não temos atendimento nesse dia (${a.fechado_por})` : '';
  return `${pedido} não há horário para a conversa com o monitor${motivo}. O próximo dia com horário é ${primeiro.dia_semana}, dia ${primeiro.data}; os horários abaixo são desse dia.`;
}

/** O texto que a Luna/o João lê para cada situação da agenda (o mesmo de sempre). */
/** Agenda em fatos, sem condução (IA de aula v2, `ctx.soInformar`). As linhas de horário são as mesmas: a trava as lê. */
export function textoDisponibilidadeSoFatos(d: DadosDisponibilidade): string {
  const formacao = d.formacao_checada ? '' : '\nFormação do lead ainda não verificada.';
  if (d.situacao === 'data_passada') return `A data consultada (${d.data_pedida}) já passou. Hoje é ${d.hoje.display} (${d.hoje.iso}).`;
  if (d.situacao === 'erro_tecnico') return 'Falha técnica ao consultar a agenda: não é falta de horário.';
  if (d.situacao === 'sem_horario') {
    const alcance = d.avanco_falhou ? ' Os dias seguintes não foram conferidos (a consulta falhou).' : ` Também não há nos ${DIAS_DE_AVANCO + 1} dias seguintes.`;
    return `Nenhum horário livre para a conversa com o monitor no período pedido.${alcance} Hoje é ${d.hoje.display} (${d.hoje.iso}).${formacao}`;
  }
  const linhas = d.horarios.map((h) => `- ${h.display} de ${h.dia_semana}, dia ${h.data} (vendedor_id: ${h.vendedor_id}, nome: ${h.vendedor_nome})${horaDeLaNaLinha(h)}`);
  const avanco = fatoDoAvanco(d);
  return `${avanco ? `${avanco}\n` : ''}Horários livres para a conversa com o monitor (Brasília; o dia da semana já está calculado):\n${linhas.join('\n')}${formacao}`;
}

/** `v2` (regrasV2.ts): com horário livre, o retorno manda oferecer, sem pedir outro aceite nem exigir formação aprovada. */
export function textoDisponibilidade(d: DadosDisponibilidade, v2 = false): string {
  if (d.situacao === 'data_passada') {
    return `⚠️ A data consultada (${d.data_pedida}) JÁ PASSOU. HOJE é ${d.hoje.display} (${d.hoje.iso}). ` +
      `Refaça a consulta com a data de HOJE ou uma futura — e, se você afirmou outra data/dia da semana ao lead, ` +
      `corrija com naturalidade usando o HOJE informado aqui (nunca insista na data errada).`;
  }
  if (d.situacao === 'erro_tecnico') {
    return 'ERRO ao consultar a agenda (falha técnica, NÃO é falta de horário). ' +
      'NÃO diga ao lead que não há horários nem que a agenda fechou. Tente consultar de novo; ' +
      'se persistir, diga que vai confirmar com o time e já retorna.';
  }
  let conteudo: string;
  if (d.situacao === 'sem_horario') {
    // Âncora do HOJE junto: "sem horário" nunca pode reforçar uma data errada do modelo.
    conteudo = `Nenhum horário disponível para a conversa com o monitor no período solicitado. Isso não informa nem altera o horário de aula ou evento. (Referência: HOJE é ${d.hoje.display}, ${d.hoje.iso}.)\n` +
      (d.avanco_falhou
        // O avanço falhou: afirmar "sem horário nos dias seguintes" seria mentira (a agenda pode estar cheia).
        ? 'Os dias seguintes NÃO foram conferidos (a consulta deles falhou). Consulte agora o próximo dia com atendimento. Não peça ao lead para te chamar outro dia para conferir a agenda.'
        // Só o chat do site lê esta linha: no WhatsApp, agenda conferida e sem horário pausa a IA (consultaDisponibilidade).
        : `Os ${DIAS_DE_AVANCO + 1} dias seguintes também foram conferidos e não têm horário. Não peça ao lead para te chamar outro dia para conferir a agenda. Pergunte qual outro dia ou período fica bom para ele e consulte de novo agora.`);
  } else {
    const formatted = d.horarios.map((h) => `- ${h.display} de ${h.dia_semana}, dia ${h.data} (vendedor_id: ${h.vendedor_id}, nome: ${h.vendedor_nome})${horaDeLaNaLinha(h)}`);
    const avanco = fatoDoAvanco(d);
    conteudo = (avanco ? `${avanco}\n` : '') +
      `Horários disponíveis para a conversa com o monitor (Brasília):\n${formatted.join('\n')}\n` +
      `(O dia da semana informado acima é o correto — use-o exatamente, não recalcule.)\n` +
      `Ao apresentar as opções, diga que são para a conversa com o monitor. Não são horários de aula ou evento e não alteram a programação do convite. ${d.vaga_agora ? textoDeAgora(true) : v2 ? FRASE_AGENDA_V2 : FRASE_AGENDA_V1}`;
    if (d.vaga_agora === false) conteudo += textoDeAgora(false);
    if (avanco) {
      conteudo += d.avanco?.tipo === 'outro_dia'
        ? '\nOfereça estes horários AGORA, na mesma resposta: em uma frase curta diga que no dia pedido não tem horário' +
          (d.avanco.fechado_por ? ' (se o motivo for feriado, pode dizer que é feriado)' : '') +
          ' e já apresente as opções do dia acima. Este dia veio da agenda: pode oferecer mesmo que passe do limite de dias. Nunca peça ao lead para te chamar outro dia para conferir a agenda: ela já foi consultada.'
        // Outro período: o lead pode ter dito que SÓ pode no período pedido ("só depois das 20h").
        : '\nSe estes horários servem ao que o lead disse, ofereça agora, dizendo em uma frase curta que no período pedido não tem vaga. Se ele só pode no período pedido, consulte agora o próximo dia nesse mesmo período. Nunca peça ao lead para te chamar depois para conferir a agenda.';
    }
  }
  const fusoDaAgenda = d.horarios.find((h) => h.fuso)?.fuso;
  if (fusoDaAgenda) conteudo += fatoDoFusoNaAgenda(fusoDaAgenda);
  if (!d.formacao_checada) {
    conteudo += '\n⚠️ A graduação deste lead ainda NÃO foi verificada. Se ele já propôs ou escolheu '
      + 'um dia e horário que apareceu disponível, preserve essa preferência e pergunte somente a formação/conclusão que falta, sem pedir outra escolha. '
      + 'Se ainda não escolheu, apresente opções. NÃO responda como se estivesse fechado ("show, 10h30 então"): '
      + 'a elegibilidade precisa ser verificada ANTES de confirmar a reunião.';
  }
  return conteudo;
}

/** A saída da ferramenta (o texto + os horários em dados, que a trava de horário confere). */
export function saidaDisponibilidade(d: DadosDisponibilidade, toolUseId: string, soInformar = false, v2 = false): Record<string, unknown> {
  return {
    resultado: soInformar ? textoDisponibilidadeSoFatos(d) : textoDisponibilidade(d, v2),
    ...(d.erro ? { erro: d.erro } : {}),
    slots_raw: d.horarios.map((h) => ({ data: h.data, dia_semana: h.dia_semana, horario: h.horario, vendedor_id: h.vendedor_id, vendedor_nome: h.vendedor_nome })),
    id: toolUseId,
  };
}

/** O motivo da pausa, como a equipe lê no chat (crm_agente_sdr_pausa_eventos). */
export function motivoSemAgenda(falta: FaltaDeAgenda, curso: string): string {
  const pos = curso.trim() ? ` para ${curso.trim()}` : '';
  return falta === 'sem_vendedor'
    ? `Sem horário para oferecer${pos}: nenhum vendedor atende esta pós na agenda da IA`
    : `Sem horário para oferecer${pos}: agenda sem vaga no período consultado e nos ${DIAS_DE_AVANCO + 1} dias seguintes`;
}

async function consultaDisponibilidade(supabase: any, input: any, ctx: CtxConversa, toolUseId: string, comDados = false) {
  // Áudio de abertura (audioDeAbertura.ts): nesta rodada o convite e os horários são do áudio, que sai logo depois
  // da resposta com dois horários conferidos na agenda. A IA oferecer horário antes tirava a vez do áudio.
  if (ctx.audioDeAberturaPrevisto === true && !comDados) {
    return { id: toolUseId, status: 'bloqueado', horarios_no_audio: true,
      resultado: 'Nesta rodada o sistema envia, logo depois da sua resposta, o áudio de abertura e em seguida dois horários conferidos na agenda. '
        + 'Não ofereça horário nem faça o convite agora: responda só o que o lead disse.' };
  }
  // O lead recusou ou adiou nesta mensagem (10/12/2026): "combinado, sem pressa" seguido de "amanhã tenho 9h ou 11h"
  // saiu no teste com falas reais. Horário não se oferece nesta rodada; se ele pedir ou propuser horário, a leitura muda.
  if (ctx.conviteNaoCabe === true && !comDados) {
    return { id: toolUseId, status: 'bloqueado', convite_nao_cabe: true,
      resultado: 'Nesta mensagem o lead recusou, adiou ou disse que agora não é a hora: não ofereça horário nesta resposta. '
        + 'Responda o que ele disse; se ele pedir ou propuser um horário, a agenda volta a ser consultada.' };
  }
  const dados = await dadosDisponibilidade(supabase, input, ctx);
  // 07/12/2026: sem recurso para a conversa com o monitor, a IA não insiste em outro dia: ela para e o lead
  // fica com o time. A pausa é da ferramenta, e o retorno a declara: o motor manda a frase fixa
  // (encerramento.ts, sem_agenda) e encerra a rodada. Em 14 dias, 16 leads ouviram "agenda cheia" de pós sem
  // vendedor no cadastro e a equipe marcou 4 deles em 48 h. O chat do site não tem equipe na conversa: fica
  // com o texto de sempre.
  const falta = faltaDeAgenda(dados);
  if (falta && ctx.canal !== 'webchat') {
    const motivo = motivoSemAgenda(falta, dados.curso_nome ?? String(input?.curso_escolhido ?? ''));
    if (!ctx.modoTeste) await pausarComMotivo(supabase, ctx, motivo);
    return {
      resultado: `${motivo}. A IA foi pausada e o lead ficou com o time, que combina o horário com ele.`,
      slots_raw: [], id: toolUseId, status: 'pausado', sem_recurso: falta,
      ...(ctx.modoTeste ? { simulado: true } : {}),
      encerramento: { tool: 'pausa_ia', input: { tipo: 'sem_agenda', motivo } },
      ...(comDados ? { dados } : {}),
    };
  }
  const saida = saidaDisponibilidade(dados, toolUseId, ctx.soInformar === true, ctx.regrasV2 === true);
  return { ...saida, ...(comDados ? { dados } : {}) };
}

// ── confirmar_agendamento (POST → GCal+Meet → PATCH link) ───────────────────
async function criarEventoMeet(supabase: any, opts: {
  calendarId: string; startISO: string; endISO: string; summary: string; description: string;
}): Promise<{ hangoutLink: string | null; eventId: string }> {
  const token = await gcalToken(supabase);
  const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(opts.calendarId)}/events`);
  url.searchParams.set('conferenceDataVersion', '1');

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      summary: opts.summary,
      description: opts.description,
      start: { dateTime: opts.startISO, timeZone: 'America/Sao_Paulo' },
      end: { dateTime: opts.endISO, timeZone: 'America/Sao_Paulo' },
      conferenceData: {
        createRequest: {
          requestId: `meet-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          conferenceSolutionKey: { type: 'hangoutsMeet' },
        },
      },
    }),
  });
  const gJson = await res.json();
  if (!res.ok) throw new Error(`Google Calendar falhou: ${JSON.stringify(gJson)}`);
  return { hangoutLink: gJson.hangoutLink ?? gJson.conferenceData?.entryPoints?.[0]?.uri ?? null, eventId: gJson.id };
}

// Move um evento existente (mesmo Meet/link) para um novo horário — usado ao remarcar.
async function moverEventoMeet(
  supabase: any,
  calendarId: string,
  eventId: string,
  startISO: string,
  endISO: string,
): Promise<void> {
  const token = await gcalToken(supabase);
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const res = await fetch(url, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      start: { dateTime: startISO, timeZone: 'America/Sao_Paulo' },
      end: { dateTime: endISO, timeZone: 'America/Sao_Paulo' },
    }),
  });
  if (!res.ok) throw new Error(`Google Calendar (mover evento) falhou: ${await res.text()}`);
}

// Remove um evento do Google Calendar — usado ao remarcar quando NÃO dá pra mover
// (trocou de vendedor → o evento fica na agenda do vendedor anterior; sem isso vira
// fantasma). 404/410 = evento já não existe → idempotente, trata como sucesso.
async function deletarEventoMeet(supabase: any, calendarId: string, eventId: string): Promise<void> {
  const token = await gcalToken(supabase);
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`;
  const res = await fetch(url, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new Error(`Google Calendar (deletar evento) falhou: ${await res.text()}`);
  }
}

async function confirmarAgendamento(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  // Canário (29/09/2026, travasDeterministicas.ts): data, horário e vendedor têm de ser um slot que a
  // agenda devolveu nesta conversa, e no futuro. Antes o agendamento aceitava o que a IA mandasse.
  if (ctx.ficha) {
    const trava = conferirHorarioDaFerramenta(input, ctx.historicoConversa ?? [], { vendedorObrigatorio: true, fuso: ctx.fusoDoLead });
    if (!trava.ok) return { resultado: trava.mensagem, trava: trava.motivo, agendamento_id: null, id: toolUseId };
  }
  // 05/09/2026: a análise pode REPROVAR depois de salvar a formação. A autorização
  // agora vem da decisão persistida, e a RPC de criação confere de novo sob lock.
  let aprovacao: Awaited<ReturnType<typeof consultarAprovacao>>;
  try {
    aprovacao = await consultarAprovacao(supabase, ctx, input.curso_escolhido);
  } catch {
    return recusaElegibilidade(toolUseId, 'falha_ao_consultar_elegibilidade');
  }
  if (!aprovacao.aprovada) return recusaElegibilidade(toolUseId, aprovacao.motivo);
  if (ctx.modoTeste) {
    return {
      resultado: 'Agendamento simulado após aprovação de elegibilidade para este curso.',
      agendamento_id: null, simulado: true, id: toolUseId,
    };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- resposta JSON da sdr-api
  let ag: any;
  try {
    // ⚠️ MANDE O lead_id QUANDO EXISTIR. O sdr-api resolve o lead por busca (8 últimos
    // dígitos, e só entre os NÃO arquivados) e, se não achar, precisa de `nome` pra
    // criar — senão devolve 422 e o agendamento simplesmente não acontece. Foi o que
    // pegou em 20/08/2026: o lead do teste estava arquivado, o `nome` não ia no corpo,
    // e o modelo chamou confirmar_agendamento CINCO vezes até estourar o loop. O
    // visitante escolheu o horário e a reunião nunca nasceu. Com o lead_id em mãos a
    // busca nem roda; o `nome` fica como último recurso.
    // O que a IA já sabe do lead vai junto, para o vendedor não repetir as perguntas
    // (resumoParaVendedor.ts, 30/11/2026). Leitura falhou = agenda igual, sem o resumo.
    let resumo: ResumoParaVendedor = { principal_dor_objetivo: null, local_trabalho: null, observacoes: null };
    try {
      const { data: leadSdr } = await supabase.from('cliente_ppg_leads_sdr')
        .select('objetivos_profissionais, situacao_trabalho_atual, vinculo_trabalho, experiencia_area, formacao_academica, jornada')
        .eq('remotejid', ctx.remotejid).maybeSingle();
      resumo = resumoParaVendedor(leadSdr);
    } catch (e) {
      console.log(`[confirmar_agendamento] resumo para o vendedor falhou (segue sem): ${(e as Error).message}`);
    }
    const post = await sdrApi('agendamentos-agente', {
      method: 'POST',
      body: JSON.stringify({
        ...(resumo.principal_dor_objetivo ? { principal_dor_objetivo: resumo.principal_dor_objetivo } : {}),
        ...(resumo.local_trabalho ? { local_trabalho: resumo.local_trabalho } : {}),
        ...(resumo.observacoes ? { observacoes: resumo.observacoes } : {}),
        ...(ctx.leadId ? { lead_id: ctx.leadId } : {}),
        lead: { whatsapp: ctx.telefone, ...(ctx.nome ? { nome: ctx.nome } : {}) },
        pos_graduacao_interesse: input.curso_escolhido,
        telefone: ctx.telefone,
        elegibilidade_id: aprovacao.avaliacaoId,
        elegibilidade_versao: VERSAO_REGRA_ELEGIBILIDADE,
        vendedor_id: input.vendedor_id,
        data_agendamento: `${input.data_escolhida}T${input.horario_escolhido}:00-03:00`,
      }),
    });
    const resp = await post.json().catch(() => ({}));
    if (!post.ok || resp.error || !resp.data) {
      throw new Error(typeof resp.error === 'string' ? resp.error : `HTTP ${post.status} ao agendar`);
    }
    ag = resp.data;
  } catch (e) {
    return { resultado: `Erro ao agendar: ${(e as Error).message}`, agendamento_id: null, id: toolUseId };
  }

  // O agendamento JÁ existe daqui em diante: falha da agenda do Google não pode devolver
  // agendamento_id null (o modelo tentava de novo e a reunião ficava sem confirmação).
  const confirmar = (link: string) => {
    // `confirmacao` estruturada: é dela que o motor monta a mensagem que o lead recebe, em código
    // (confirmacaoAgendamento.ts). Monitor sem nome cadastrado fica em branco e a linha dele não sai.
    const confirmacao = { data: formataBrasiliaDataHora(ag.data_agendamento), monitor: String(ag.vendedor?.name ?? '').trim(), link };
    return {
      resultado: resultadoConfirmacao(ag.id, { ...confirmacao, monitor: confirmacao.monitor || 'monitor' }),
      agendamento_id: ag.id, confirmacao, id: toolUseId,
    };
  };
  try {
    const calendarId = ag.vendedor?.id_calendar;
    if (!calendarId) {
      // Vendedor sem agenda vinculada — falha visível em vez de evento na agenda errada.
      throw new Error(`Vendedor ${ag.vendedor?.name ?? ag.vendedor_id} sem id_calendar cadastrado`);
    }

    const startUtc = ag.data_agendamento;
    const endUtc = ag.data_fim_agendamento ?? new Date(new Date(startUtc).getTime() + 30 * 60 * 1000).toISOString();
    const evento = await criarEventoMeet(supabase, {
      calendarId,
      startISO: toBrasiliaISO(startUtc),
      endISO: toBrasiliaISO(endUtc),
      summary: `Reunião PPG — ${ag.lead?.nome ?? 'Lead'}`,
      description:
        `Agendamento: ${ag.id}\n` +
        `Curso: ${ag.pos_graduacao_interesse ?? '-'}\n` +
        `Lead: ${ag.lead?.nome ?? '-'} (${ag.lead?.whatsapp ?? '-'})\n` +
        `Vendedor: ${ag.vendedor?.name ?? '-'}\n` +
        `Link: ${ag.link_reuniao ?? '-'}`,
    });

    if (evento.hangoutLink) {
      await sdrApi(`agendamentos/${ag.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ link_reuniao: evento.hangoutLink }),
      });
    }
    // Guarda o id do evento do GCal pra poder MOVER (não recriar) ao remarcar.
    try {
      await supabase.from('agendamentos').update({ google_event_id: evento.eventId }).eq('id', ag.id);
    } catch (e) {
      console.log(`[crm-agente-sdr] salvar google_event_id falhou (segue): ${(e as Error).message}`);
    }

    return confirmar(String(evento.hangoutLink ?? ag.link_reuniao ?? ''));
  } catch (e) {
    console.error(`[crm-agente-sdr] agenda do Google falhou após criar o agendamento ${ag.id}: ${(e as Error).message}`);
    return confirmar(String(ag.link_reuniao ?? ''));
  }
}

// ── remarcar_agendamento (atualiza o agendamento EXISTENTE do lead → novo horário vale) ──
// Acha o agendamento ativo do lead, faz PATCH (fn_sdr_api_reagendar) com a nova data e
// MOVE o evento do Google Calendar pro novo horário (mesmo link). NÃO cria agendamento novo.
async function remarcarAgendamento(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  // Canário (29/09/2026): o novo horário também tem de ter saído da agenda (sem vendedor = mantém o atual).
  if (ctx.ficha) {
    const trava = conferirHorarioDaFerramenta(input, ctx.historicoConversa ?? [], { vendedorObrigatorio: false, fuso: ctx.fusoDoLead });
    if (!trava.ok) return { resultado: trava.mensagem, trava: trava.motivo, id: toolUseId };
  }
  try {
    // 1) acha o agendamento ATIVO do lead — MESMA régua do guard de duplicata do
    //    fn_sdr_api_agendar_reuniao (status <> cancelado + SEM resultado). ⚠️ NÃO
    //    filtrar por status=agendado (caso Marília 2026-07-23): reunião que passa do
    //    horário vira status 'atrasado' e sumia daqui, enquanto o guard do confirmar
    //    ainda a via como ativa → DEADLOCK (remarcar "não achei" × confirmar "já
    //    existe") e o lead ficava sem remarcação. Os dois lados têm que enxergar o
    //    MESMO conjunto. O trigger trg_reset_overdue_on_reschedule devolve a
    //    'atrasado' pra 'agendado' quando a data nova é futura.
    const get = await sdrApi(`agendamentos?telefone=${encodeURIComponent(ctx.telefone)}&limit=50`);
    const getResp = await get.json().catch(() => ({}));
    const lista: any[] = Array.isArray(getResp.data) ? getResp.data : [];
    const agora = Date.now();
    const elegiveis = lista.filter((a) =>
      a.data_agendamento && a.status !== 'cancelado' && a.resultado_reuniao == null,
    );
    // Preferência: a mais próxima na janela do guard (>= now-2h, espelha o INTERVAL
    // '2 hours'); fallback = a mais RECENTE ainda sem resultado (remarcar reativa a
    // linha existente em vez de "não achei").
    const alvo = elegiveis
      .filter((a) => new Date(a.data_agendamento).getTime() > agora - 7_200_000)
      .sort((a, b) => new Date(a.data_agendamento).getTime() - new Date(b.data_agendamento).getTime())[0]
      ?? elegiveis.sort((a, b) => new Date(b.data_agendamento).getTime() - new Date(a.data_agendamento).getTime())[0];
    if (!alvo) {
      return { resultado: 'Nenhum agendamento ativo encontrado para este lead. Se ele quer marcar do zero, use consulta_disponibilidade + confirmar_agendamento.', id: toolUseId };
    }

    const vendedorNovo = input.vendedor_id ?? alvo.vendedor_id;
    const startBR = `${input.data_escolhida}T${input.horario_escolhido}:00-03:00`;
    const startMs = new Date(startBR).getTime();
    if (!Number.isFinite(startMs)) {
      return { resultado: 'data/horário inválido pra remarcar (use data_escolhida YYYY-MM-DD e horario_escolhido HH:mm).', id: toolUseId };
    }
    // 2) PATCH no MESMO agendamento (reagenda) — novo horário passa a valer na base.
    const patch = await sdrApi(`agendamentos/${alvo.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data_agendamento: startBR,
        vendedor_id: input.vendedor_id ?? undefined,
        observacoes: 'Remarcado pela IA a pedido do lead.',
      }),
    });
    const patchResp = await patch.json().catch(() => ({}));
    if (!patch.ok || patchResp.success === false || patchResp.error) {
      const err = patchResp.error || `HTTP ${patch.status}`;
      return { resultado: `Não consegui remarcar (${err}). Rode consulta_disponibilidade pro novo horário e ofereça um slot livre antes de remarcar.`, id: toolUseId };
    }
    // 15/09/2026: sdr-api embrulha a linha em `data`. Ler só `agendamento`
    // descartava google_event_id e fazia recriar o Meet a cada remarcação.
    // Mantém o envelope legado por compatibilidade, sem aceitar retorno vazio.
    const agNovo = patchResp.data ?? patchResp.agendamento;
    const inicioConfirmadoMs = typeof agNovo?.data_agendamento === 'string'
      ? Date.parse(agNovo.data_agendamento) : NaN;
    const fimConfirmadoMs = agNovo?.data_fim_agendamento == null
      ? inicioConfirmadoMs + 30 * 60 * 1000 : Date.parse(agNovo.data_fim_agendamento);
    if (!agNovo || typeof agNovo !== 'object' || Array.isArray(agNovo)
      || agNovo.id !== alvo.id || agNovo.vendedor_id !== vendedorNovo
      || !Number.isFinite(inicioConfirmadoMs) || inicioConfirmadoMs !== startMs
      || !Number.isFinite(fimConfirmadoMs) || fimConfirmadoMs <= inicioConfirmadoMs) {
      return {
        status: 'erro', agendamento_id: alvo.id, id: toolUseId,
        resultado: 'A resposta do sistema não confirmou a data, o horário e o monitor solicitados. '
          + 'Não anuncie a remarcação como concluída; os dados do agendamento precisam ser conferidos.',
      };
    }
    let link = agNovo.link_reuniao ?? alvo.link_reuniao ?? '';

    // 3) move (ou cria) o evento no Google Calendar pro novo horário.
    try {
      const mesmoVendedor = String(vendedorNovo) === String(alvo.vendedor_id);
      let calendarId = mesmoVendedor ? alvo.vendedor?.id_calendar : null;
      if (!calendarId) {
        const { data: prof } = await supabase.from('profiles').select('id_calendar').eq('id', vendedorNovo).maybeSingle();
        calendarId = prof?.id_calendar ?? null;
      }
      if (!calendarId) throw new Error('Agenda Google do monitor não encontrada');
      // Usa o instante confirmado pelo banco nas duas agendas e na fala final.
      const startISO = toBrasiliaISO(agNovo.data_agendamento);
      const endISO = toBrasiliaISO(new Date(fimConfirmadoMs).toISOString());
      const eventId = agNovo.google_event_id ?? alvo.google_event_id ?? null;
      if (eventId && mesmoVendedor && calendarId) {
        await moverEventoMeet(supabase, calendarId, eventId, startISO, endISO);
      } else if (calendarId) {
        const oldEventId = alvo.google_event_id ?? eventId;
        const oldCalendarId = alvo.vendedor?.id_calendar;
        if (oldEventId && !oldCalendarId) {
          throw new Error('Agenda Google anterior não identificada para remover o evento antigo');
        }
        // sem event_id (agendamento antigo) ou trocou de vendedor → cria evento novo
        const evento = await criarEventoMeet(supabase, {
          calendarId, startISO, endISO,
          summary: `Reunião PPG — remarcada`,
          description: `Agendamento: ${alvo.id} (remarcado pela IA)\nLink: ${link || '-'}`,
        });
        if (!evento.eventId || !evento.hangoutLink) {
          throw new Error('Novo evento Google ou link do Meet ainda não confirmado');
        }
        link = evento.hangoutLink;
        // Só remove o anterior depois de confirmar que o novo vínculo foi salvo.
        // Supabase pode devolver error sem lançar exceção (ou atualizar zero linhas).
        const { data: vinculoSalvo, error: erroVinculo } = await supabase.from('agendamentos')
          .update({ link_reuniao: link, google_event_id: evento.eventId }).eq('id', alvo.id)
          .select('id, google_event_id, link_reuniao').maybeSingle();
        if (erroVinculo || vinculoSalvo?.id !== alvo.id
          || vinculoSalvo.google_event_id !== evento.eventId || vinculoSalvo.link_reuniao !== link) {
          throw new Error('Vínculo com o novo evento Google não confirmado no agendamento');
        }
        // Apaga o evento ANTIGO da agenda do vendedor anterior (senão fica fantasma no
        // horário velho). Só quando há id antigo e ele não é o evento que acabamos de criar.
        if (oldEventId && oldCalendarId && oldEventId !== evento.eventId) {
          await deletarEventoMeet(supabase, oldCalendarId, oldEventId);
        }
      }
    } catch (e) {
      console.error(`[crm-agente-sdr] remarcar: sincronização GCal incompleta: ${(e as Error).message}`);
      return {
        status: 'erro', agendamento_id: alvo.id, id: toolUseId,
        resultado: `O horário foi atualizado no sistema para ${formataBrasiliaDataHora(agNovo.data_agendamento)}, `
          + 'mas a sincronização com a agenda Google não foi concluída. Não anuncie a remarcação como concluída '
          + 'nem repita a operação automaticamente; encaminhe para conferência humana da agenda e do link.',
      };
    }

    // Nome do monitor computado aqui — sem ele no retorno, o modelo reaproveita o nome
    // antigo (caso real: slot da Letícia Tamara confirmado como "Leticia Carolina").
    let vendedorNome = '';
    try {
      const { data: prof } = await supabase.from('profiles').select('name').eq('id', vendedorNovo).maybeSingle();
      vendedorNome = prof?.name ?? '';
    } catch { /* segue sem o nome */ }
    return {
      resultado: `Reunião remarcada. Novo horário: ${formataBrasiliaDataHora(agNovo.data_agendamento)}. ` +
        `Monitor: ${vendedorNome || vendedorNovo}. Link: ${link || '(o mesmo de antes)'}. ` +
        `Confirme o novo horário, o monitor e o link pro lead (use exatamente estes dados).`,
      agendamento_id: alvo.id,
      // No WhatsApp a confirmação sai daqui, em código (confirmacaoAgendamento.ts); a frase acima vale para o chat do site.
      confirmacao: { data: formataBrasiliaDataHora(agNovo.data_agendamento), monitor: String(vendedorNome ?? '').trim(), link: String(link ?? '') },
      id: toolUseId,
    };
  } catch (e) {
    return { resultado: `Erro ao remarcar: ${(e as Error).message}`, id: toolUseId };
  }
}

/**
 * A listagem do catálogo (sem pós pedida, ou alternativas a uma pós que não existe) só com as pós
 * que aceitam a formação do lead (catalogoPorFormacao.ts). Formação ainda desconhecida ou falha da IA
 * = lista sem filtro, dizendo isso, para a IA perguntar a graduação antes de sugerir.
 */
async function catalogoDaFormacao<T extends { nome_oficial: string; nome: string }>(
  supabase: any, ctx: CtxConversa, cursos: T[],
): Promise<{ cursos: T[]; filtro_formacao: Record<string, unknown>; nota: string }> {
  const semFiltro = (situacao: string, nota: string) => ({ cursos, filtro_formacao: { situacao }, nota });
  const naoConferida = ctx.soInformar
    ? 'A formação do lead não foi conferida: a lista não está filtrada pela formação.'
    : 'A formação do lead ainda não foi conferida, então esta lista NÃO está filtrada pela formação. Antes de sugerir uma pós específica, pergunte a graduação dele.';
  try {
    const lead = await buscarLead(supabase, ctx.remotejid).catch(() => null);
    const evidencias = evidenciasDaFormacao(ctx.historicoConversa, lead);
    if (!evidencias) return semFiltro('formacao_desconhecida', naoConferida);
    const { data: tabela, error } = await supabase.from('cursos_pos_graduacao')
      .select('pos_graduacao, pode_fazer, parcialmente_aceitas, status').eq('status', 'ativo').order('pos_graduacao');
    if (error || !tabela?.length) throw new Error(`cursos_pos_graduacao: ${error?.message ?? 'vazia'}`);
    const catalogo = cursos.map((c) => c.nome_oficial);
    const system = `${LEITURA_FORMACAO_SYSTEM}\n\n---\n\n## TABELA cursos_pos_graduacao (status = 'ativo')\n\n${JSON.stringify(tabela, null, 1)}`
      + `\n\n## CATÁLOGO (pós ativas)\n\n${JSON.stringify(catalogo, null, 1)}`;
    const { texto, modelo } = await chamarModeloDaMatriz(supabase, ctx, system, evidencias, 2048);
    const leitura = lerLeituraDaFormacao(texto);
    if (!leitura.formacao_identificada) return semFiltro('formacao_desconhecida', naoConferida);
    const filtrados = filtrarCatalogoPelaFormacao(cursos, tabela, leitura);
    const formacao = leitura.formacao_identificada;
    const filtro_formacao = { situacao: 'filtrada', formacao, modelo, fora_da_lista: cursos.length - filtrados.length };
    if (!filtrados.length) {
      return { cursos: [], filtro_formacao, nota: ctx.soInformar
        ? `Nenhuma pós do catálogo aceita a formação em ${formacao}.`
        : `Nenhuma pós do catálogo aceita a formação em ${formacao}. Não ofereça pós como se servisse para ele.` };
    }
    return { cursos: filtrados, filtro_formacao, nota: `Lista já filtrada pela formação do lead (${formacao}): só estas pós aceitam essa formação; `
      + 'as demais do catálogo não aceitam ou não têm regra cadastrada' + (ctx.soInformar ? '.' : ', não as cite como opção para ele.')
      + ' aceite "parcial" = aceita com ressalva (condicao), não é encaixe pleno. A verificação de compatibilidade da pós escolhida continua valendo.' };
  } catch (e) {
    console.error('[crm-agente-sdr] catálogo pela formação falhou (segue sem filtro):', (e as Error)?.message ?? e);
    return semFiltro('falha_ao_conferir', ctx.soInformar
      ? 'Não foi possível conferir a formação do lead: a lista não está filtrada pela formação.'
      : 'Não foi possível conferir a formação do lead, então esta lista NÃO está filtrada pela formação. Não afirme que uma pós serve para a formação dele; pergunte a área de interesse e confira com verificar_compatibilidade_curso antes.');
  }
}

// ── consulta_objecoes (Voyage + match_ppg_voyage top-1) ─────────────────────
// ⚠️ FALHA NUNCA vira licença pra improvisar (caso Ana 2026-07-21): o Voyage sem billing
// fica no free tier (3 RPM) e devolve 429 em rajada; o catch genérico ("conduza normalmente")
// deixava o modelo INVENTAR a quebra — ele afirmou que "a reunião é por chat, sem ligação".
// Aqui: retry curto no 429/5xx + fallback GUIADO que proíbe inventar característica/quebra.
// Categorias que EXISTEM em rag_ppg_voyage.metadata.tipo_objecao (75 linhas, 12
// clusters de 6). O modelo às vezes inventa rótulo fora dessa lista — rótulo
// desconhecido não autoriza buscar globalmente: vizinhança não prova pertinência.
const TIPOS_OBJECAO = new Set([
  'objecao_adiamento', 'objecao_canal', 'objecao_desconfianca', 'objecao_duvida',
  'objecao_tempo', 'objecao_terceiro', 'pergunta_condicao', 'pergunta_conteudo',
  'pergunta_duracao', 'pergunta_instituicao', 'pergunta_modalidade', 'pergunta_preco',
]);

// ── DOR DE DINHEIRO NÃO É PERGUNTA DE PREÇO (2026-08-12, caso Carolina) ──────
// "é uma parcela que não consigo assumir" / "tô entre empregos" é a objeção mais
// comum do funil e a base NÃO TEM cluster pra ela: os 12 clusters cobrem preço
// (quanto custa), condição (tem desconto), tempo, canal, adiamento, terceiro,
// desconfiança e 5 perguntas de produto. Sem entrada própria, o top-1 global caiu
// no cluster de MODALIDADE e devolveu "os MBAs são online com aulas ao vivo…" pra
// quem tinha acabado de dizer que não consegue pagar.
// Até a base ganhar um cluster `objecao_financeira` (precisa de embedding Voyage,
// fora do alcance do deploy por git push), a dor de dinheiro é roteada por LÉXICO
// para `pergunta_condicao` — que é a resposta comercialmente correta: existe uma
// condição especial, e ela só é apresentada na reunião.
// ⚠️ `pergunta_preco` é o cluster de "quanto custa?" e devolve INSTRUÇÃO INTERNA
// pra chamar envia_informacoes com o valor integral — mandar o valor cheio pra
// quem já disse que não cabe no bolso é o oposto do que a conversa pede.
// A negação ligada à expressão é tratada em objecaoFinanceira.ts; não suprimir
// a regra inteira só porque existe um "não" em outro assunto da mensagem.

// Rótulo que o modelo pode emitir mas que não tem cluster próprio na base.
const APELIDO_TIPO: Record<string, string> = { objecao_financeira: 'pergunta_condicao' };

function filtroDaObjecao(input: any, ctx?: CtxConversa): Record<string, string> {
  const mensagem = String(input?.mensagem_lead ?? '');
  // Canário (29/09/2026): a leitura do Jev SOMA à palavra-chave — pega a dor dita de outro jeito,
  // nunca desliga a que o léxico já reconhece.
  if (ctx?.leituraJev?.dorFinanceira === true || temDorFinanceira(mensagem)) return { tipo_objecao: 'pergunta_condicao' };
  const bruto = String(input?.tipo_objecao ?? '');
  const tipo = APELIDO_TIPO[bruto] ?? bruto;
  return TIPOS_OBJECAO.has(tipo) ? { tipo_objecao: tipo } : {};
}

// A base de objeções (rag_ppg_voyage) escreve o nome do lead como {{nome}} — 63 das 75 respostas em
// 30/09/2026 — e ninguém trocava: o marcador chegava cru ao modelo. Troca pelo primeiro nome; sem nome,
// tira o marcador e a vírgula que o segue ("{{nome}}, somos…" → "somos…").
export function comNomeDoLead(texto: string, nome: string | null | undefined): string {
  const primeiro = extrairPrimeiroNome(nome);
  const RE = /\{\{\s*(?:\$json\.)?nome\s*\}\}/g;
  if (primeiro) return texto.replace(RE, primeiro);
  return texto.replace(/\{\{\s*(?:\$json\.)?nome\s*\}\}\s*,?\s*/g, '').replace(/^\s+/, '');
}

/**
 * Objeções por tipo (objecoesPorTipo.ts, chave objecoes_por_tipo): a resposta vem da linha da objeção em
 * `sdr_objecoes` e fecha sempre com um CTA. null = sem linha para a chave, ou falha na leitura: a consulta
 * segue pelo caminho antigo (falha aqui não deixa o lead sem resposta).
 */
export async function objecaoPorTipo(supabase: any, input: any, tipo: string, ctx: CtxConversa, chaveFixa?: string): Promise<Record<string, unknown> | null> {
  try {
    const mensagem = String(input?.mensagem_lead ?? '');
    const ficha = await carregarFicha(supabase, ctx);
    const chave = chaveFixa ?? chaveDaObjecao(tipo, {
      dorFinanceira: ctx.leituraJev?.dorFinanceira === true || temDorFinanceira(mensagem),
      falaDeValor: falaDoValorVisto(mensagem),
      // O valor integral chega pelo cronograma. Sem ficha não dá para saber: vale a leitura antiga, pela fala.
      cronogramaEnviado: ficha ? Boolean(ficha.entrada.jornada.cronograma?.enviado_em) : true,
      rotinaDeEstudo: temRotinaDeEstudo(mensagem),
    });
    if (!chave) return null;
    const linha = await carregarObjecao(supabase, chave);
    if (!linha) return null;
    const historico = ctx.historicoConversa ?? [];
    const reuniaoMarcada = ficha?.entrada.agendado === true;
    const agora = Date.now();
    // Fecho 'horarios': a resposta já leva os horários da agenda. Agenda fora do ar não segura a resposta: vale o CTA da linha.
    let daAgenda: HorarioDaAgenda[] = [];
    const hojeIso = hojeBrasilia().iso;
    if (precisaDaAgenda(linha, { reuniaoMarcada, historico, agora, audioPrevisto: ctx.audioDeAberturaPrevisto === true })) {
      try {
        // A agenda é da pós do lead. A consulta de objeção não traz a pós: vale a do cadastro, como no áudio de abertura.
        const curso = String(input?.curso_escolhido || (await buscarLead(supabase, ctx.remotejid))?.curso_interesse_original || '');
        const agenda = await dadosDisponibilidade(supabase, { curso_escolhido: curso }, ctx);
        if (agenda?.situacao === 'ok') daAgenda = horariosDaQuebra(agenda.horarios, agora, hojeIso, ctx.fluxoDoValor?.semHoje === true, agenda.horarios_do_mesmo_dia === true);
      } catch (e) { console.error('[crm-agente-sdr] objeções por tipo (agenda):', (e as Error)?.message ?? e); }
    }
    const r = respostaDaObjecao(linha, { conviteFeito: lerEtapa(historico, { reuniaoMarcada, reuniaoAnterior: ctx.reuniaoAnterior === true }).convite, reuniaoMarcada, historico, agora,
      fechoDaAgenda: daAgenda.length ? fechoDaQuebra(daAgenda, hojeIso) : '', audioPrevisto: ctx.audioDeAberturaPrevisto === true });
    return { resposta_objecao: comNomeDoLead(r.texto, ctx.nome), instrucao: instrucaoDaObjecao(r.origem_cta),
      objecao: chave, origem_cta: r.origem_cta, explicou_reuniao: r.explicou_reuniao,
      // A pergunta que fecha o texto: sai quando a mesma rodada traz horários da agenda (perguntaUnicaDaRodada.ts).
      ...(r.cta.includes('?') ? { pergunta_final: comNomeDoLead(r.cta, ctx.nome) } : {}),
      // Os horários oferecidos vão no campo de onde a trava de horário e a criação da reunião leem.
      ...(r.origem_cta === 'horario_da_agenda' ? { slots_raw: slotsDe(daAgenda) } : {}) };
  } catch (e) {
    console.error('[crm-agente-sdr] objeções por tipo:', (e as Error)?.message ?? e);
    return null;
  }
}

/**
 * Outra pós em andamento (outraPosEmAndamento.ts, chave outra_pos_retorno): pergunta quando termina, agenda o retorno ou encerra.
 * null = segue pela linha de antes: chave desligada, chat do site, teste, reunião marcada, a vez do argumento ou falha ao gravar.
 */
async function passoComRetorno(supabase: any, input: any, tipo: string, vezes: number, ctx: CtxConversa): Promise<Record<string, unknown> | null> {
  if (ctx.canal === 'webchat' || ctx.modoTeste || !await chaveDeEnsaioLigada(supabase, CHAVE_OUTRA_POS_RETORNO, ctx.telefone)) return null;
  try {
    const p = passoDaOutraPos({ tipo, vezesCursando: vezes, termino: input?.termino_outra_pos, historico: ctx.historicoConversa ?? [] });
    if (!p || p.passo === 'argumento' || (await carregarFicha(supabase, ctx))?.entrada.agendado === true) return null;
    if (p.passo === 'pergunta') return { resposta_objecao: comNomeDoLead(PERGUNTA_FIM_DA_OUTRA_POS, ctx.nome), instrucao: INSTRUCAO_PERGUNTA_DO_FIM };
    if (p.passo === 'retorno') return await agendarRetornoDaOutraPos(supabase, { telefone: ctx.telefone, dias: p.dias, semData: p.semData });
    const linha = await objecaoPorTipo(supabase, input, tipo, ctx, tipo);
    const fala = String(linha?.resposta_objecao ?? '').trim();
    if (!fala) return null;
    const fim = await encerrarOutraPosFechada(supabase, { telefone: ctx.telefone, fala,
      desligarFollowup: () => atualizarLead(supabase, ctx.remotejid, { followup_ativado: false, followup_desligado_motivo: 'fechou_em_outra_pos' }) });
    return { ...linha, ...fim };
  } catch (e) {
    console.error('[crm-agente-sdr] outra pós em andamento:', (e as Error)?.message ?? e);
    return null;
  }
}

async function consultaObjecoes(supabase: any, input: any, toolUseId: string, ctx?: CtxConversa) {
  try {
    // "Outra pós" (09/12/2026, objecoesPorTipo.ts): a situação vem lida pela IA e escolhe a linha. Quem cursa outra
    // pós ouve o argumento da rotina uma vez; na segunda, a despedida. A contagem fica na jornada do lead.
    const tipoLido = String(input?.tipo_objecao ?? '');
    // Situação da formação (situacaoDaFormacao.ts, 15/12/2026): quem não tem graduação, ainda estuda ou tem graduação
    // não aceita nesta pós não recebe argumento de oferta. Falha ao ler a ficha não derruba a consulta.
    if (ctx?.ficha && !ctx.soInformar && !ctx.modoTeste && await donoUnicoDaFormacao(supabase, ctx)) {
      let coleta: Record<string, unknown> | null | undefined;
      try { coleta = (await carregarFicha(supabase, ctx))?.entrada.jornada.coleta as Record<string, unknown> | undefined; }
      catch (e) { console.error('[crm-agente-sdr] ficha (objeção):', (e as Error)?.message ?? e); }
      const semArgumento = objecaoSemArgumento(situacaoDaFormacao({ historico: ctx.historicoConversa ?? [], coleta }), tipoLido);
      if (semArgumento) return { ...semArgumento, id: toolUseId };
    }
    if (ehOutraPos(tipoLido)) {
      if (ctx && !ctx.soInformar && ctx.regrasV2 && await chaveDeEnsaioLigada(supabase, CHAVE_OBJECOES_POR_TIPO, ctx.telefone)
        && await chaveDeEnsaioLigada(supabase, CHAVE_OBJECAO_OUTRA_POS, ctx.telefone)) {
        let vezes = 1;
        try {
          await registrarNaJornada(supabase, ctx.telefone, (j) => {
            const nova = contarObjecaoNaJornada(j, tipoLido);
            vezes = Number(nova.objecoes?.[tipoLido] ?? 1);
            return nova;
          });
        } catch (e) { console.error('[crm-agente-sdr] jornada (outra pós):', (e as Error)?.message ?? e); }
        const passo = await passoComRetorno(supabase, input, tipoLido, vezes, ctx);
        if (passo) return { ...passo, situacao: tipoLido, id: toolUseId };
        const outraPos = await objecaoPorTipo(supabase, input, tipoLido, ctx, chaveDaOutraPos(tipoLido, vezes));
        if (outraPos) return { ...outraPos, situacao: tipoLido, id: toolUseId };
      }
      // Chave desligada (ou linha ausente): o caminho de antes, em que "outra pós" entrava como dúvida.
      input = { ...input, tipo_objecao: 'objecao_duvida' };
    }
    // Adiamento pela situação (09/12/2026, objecoesPorTipo.ts): quem já disse o prazo não ouve "até quando?", e quem
    // adiou por motivo pessoal não ouve "não garanto que essa condição dure".
    if (ehAdiamentoPorSituacao(tipoLido)) {
      if (ctx && !ctx.soInformar && ctx.regrasV2 && await chaveDeEnsaioLigada(supabase, CHAVE_OBJECOES_POR_TIPO, ctx.telefone)
        && await chaveDeEnsaioLigada(supabase, CHAVE_ADIAMENTO_POR_SITUACAO, ctx.telefone)) {
        const adiamento = await objecaoPorTipo(supabase, input, tipoLido, ctx, tipoLido);
        if (adiamento) {
          const instrucao = tipoLido === 'adiamento_com_prazo' ? INSTRUCAO_PRAZO_CURTO + ' ' + String(adiamento.instrucao) : adiamento.instrucao;
          return { ...adiamento, instrucao, situacao: tipoLido, id: toolUseId };
        }
      }
      // Chave desligada (ou linha ausente): o caminho de antes, a linha única do adiamento.
      input = { ...input, tipo_objecao: 'objecao_adiamento' };
    }
    // Pergunta do reajuste (10/12/2026, texto do Gustavo): quem pergunta se o preço vai subir ouvia a resposta de
    // "tem desconto?", que não fala do reajuste. Linha própria em sdr_objecoes; sem ela, o caminho de antes.
    // A pergunta da matrícula na reunião segue o mesmo caminho (linha `pergunta_matricula_na_reuniao`).
    if (tipoLido in PERGUNTAS_COM_LINHA_PROPRIA) {
      if (ctx && !ctx.soInformar && ctx.regrasV2 && await chaveDeEnsaioLigada(supabase, CHAVE_OBJECOES_POR_TIPO, ctx.telefone)) {
        const propria = await objecaoPorTipo(supabase, input, tipoLido, ctx, tipoLido);
        if (propria) return { ...propria, id: toolUseId };
      }
      input = { ...input, tipo_objecao: PERGUNTAS_COM_LINHA_PROPRIA[tipoLido] };
    }
    const filtro = filtroDaObjecao(input, ctx);
    // Ficha (canário): a objeção tratada fica contada na jornada — a ficha mostra "tempo 1x",
    // e o modelo não repete a mesma quebra. Falha aqui não derruba a consulta.
    if (ctx?.ficha && filtro.tipo_objecao) {
      try { await registrarNaJornada(supabase, ctx.telefone, (j) => contarObjecaoNaJornada(j, filtro.tipo_objecao)); }
      catch (e) { console.error('[crm-agente-sdr] jornada (objeção):', (e as Error)?.message ?? e); }
    }
    // Objeções por tipo (04/12/2026): uma linha por objeção, sem Voyage, sempre com CTA no fim. Só nas regras v2.
    if (ctx && !ctx.soInformar && ctx.regrasV2 && await chaveDeEnsaioLigada(supabase, CHAVE_OBJECOES_POR_TIPO, ctx.telefone)) {
      const bruto = String(input?.tipo_objecao ?? '');
      const porTipo = await objecaoPorTipo(supabase, input, bruto === 'objecao_financeira' ? bruto : (filtro.tipo_objecao || bruto), ctx);
      if (porTipo) return { ...porTipo, id: toolUseId };
    }
    // Respostas aprovadas em 01/12/2026 para o que a base não cobre (objecoesAprovadas.ts, chave
    // objecoes_novas): dor de dinheiro e "já faço outra pós / medo de não dar conta". Sem a chave, nada muda.
    // A chave só é lida quando há resposta aprovada para o caso: nos demais, nem uma consulta a mais.
    // Regras v2 (P3): as três respostas valem sem chave, e a de "achou caro" chama para a reunião (objecoesAprovadas.ts).
    if (!ctx?.soInformar && ctx?.regrasV2) {
      const mensagem = String(input?.mensagem_lead ?? '');
      const dor = ctx?.leituraJev?.dorFinanceira === true || temDorFinanceira(mensagem);
      const aprovada = respostaAprovadaV2(mensagem, String(input?.tipo_objecao ?? ''), dor);
      if (aprovada) return { resposta_objecao: comNomeDoLead(aprovada, ctx?.nome), instrucao: INSTRUCAO_RESPOSTA_APROVADA_V2, id: toolUseId };
    } else if (!ctx?.soInformar) {
      const mensagem = String(input?.mensagem_lead ?? '');
      const dor = ctx?.leituraJev?.dorFinanceira === true || temDorFinanceira(mensagem);
      const aprovada = respostaAprovada(mensagem, String(input?.tipo_objecao ?? ''), dor);
      // "Achou caro" (RESPOSTA_VIU_VALOR) é a que passou no ensaio de 01/12: chave objecoes_novas. As outras
      // ("sem dinheiro", "já faço outra pós") ficam na objecoes_novas_ensaio até a revisão das regras da IA.
      const chave = aprovada === RESPOSTA_VIU_VALOR ? 'objecoes_novas' : 'objecoes_novas_ensaio';
      if (aprovada && await chaveDeEnsaioLigada(supabase, chave, ctx?.telefone)) {
        return { resposta_objecao: comNomeDoLead(aprovada, ctx?.nome), instrucao: INSTRUCAO_RESPOSTA_APROVADA, id: toolUseId };
      }
    }
    // Modalidade e existência são fatos por curso. A base legada dizia que a
    // maioria das pós tem semi, contrariando a regra comercial de 10/09/2026.
    if (filtro.tipo_objecao === 'pergunta_modalidade') {
      // "a de poa é online?": a mesma busca por palavras e siglas de consulta_pos_disponiveis (21/12/2026).
      const porPalavras = await chaveDeEnsaioLigada(supabase, CHAVE_CATALOGO_POR_PALAVRAS, ctx?.telefone);
      const portfolioEnviado = portfolioJaEnviado(ctx?.historicoConversa ?? []);
      return { ...await consultarCatalogo(supabase, String(input.curso_consulta ?? input.curso_escolhido ?? ''), { porPalavras, portfolioEnviado }), id: toolUseId };
    }
    if (ctx?.soInformar && ['pergunta_preco', 'pergunta_conteudo', 'pergunta_duracao'].includes(filtro.tipo_objecao)) {
      return { resposta_objecao: 'CONSULTAR_MATERIAL', id: toolUseId,
        resultado: 'A base de objeções não responde preço, conteúdo ou duração: esses dados estão no cronograma, enviado por envia_informacoes. O valor integral vai dentro dele e não é escrito na conversa.' };
    }
    if (ctx?.soInformar && !filtro.tipo_objecao) {
      return { resposta_objecao: 'CONFIANCA_BAIXA', id: toolUseId, resultado: 'Categoria de objeção desconhecida: nenhum argumento confirmado.' };
    }
    if (['pergunta_preco', 'pergunta_conteudo', 'pergunta_duracao'].includes(filtro.tipo_objecao)) {
      return { resposta_objecao: 'CONSULTAR_MATERIAL', id: toolUseId,
        instrucao: 'Valide a pós em consulta_pos_disponiveis se ainda não foi validada. Atenda à dúvida com envia_informacoes: o cronograma responde grade, conteúdo, duração e também o preço (o valor integral vai dentro dele; não escreva valor na conversa). Use somente os dados e status retornados; enviar um PDF não comprova entrega e não autoriza inventar o conteúdo dele. Se o dado solicitado não vier no retorno, diga que precisa confirmar, sem estimar.' };
    }
    if (!filtro.tipo_objecao) return { resposta_objecao: 'CONFIANCA_BAIXA', id: toolUseId,
      instrucao: 'Categoria de objeção desconhecida. Não invente argumento nem dados do curso. Esclareça a dúvida ou consulte a ferramenta factual apropriada.' };
    let vRes: Response | null = null;
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      vRes = await fetch('https://api.voyageai.com/v1/embeddings', {
        method: 'POST',
        headers: { Authorization: `Bearer ${VOYAGE_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: [input.mensagem_lead],
          model: 'voyage-4-large',
          input_type: 'query',
          output_dimension: 1024,
        }),
      });
      if (vRes.ok) break;
      if (tentativa < 3 && (vRes.status === 429 || vRes.status >= 500)) {
        await new Promise((r) => setTimeout(r, tentativa * 1500));
        continue;
      }
      break;
    }
    if (!vRes || !vRes.ok) throw new Error(`Voyage HTTP ${vRes?.status}: ${await vRes?.text()}`);
    const vJson = await vRes.json();
    const embedding = vJson.data?.[0]?.embedding;
    if (!embedding) throw new Error('Voyage não retornou embedding');

    const { data, error } = await supabase.rpc('match_ppg_voyage', {
      query_embedding: `[${embedding.join(',')}]`,
      match_count: 1,
      filter: filtro,
    });
    if (error) throw new Error(`match_ppg_voyage: ${error.message}`);
    // Sem resposta da categoria não buscar top-1 global: devolver modalidade
    // para dificuldade financeira já causou respostas completamente fora do assunto.
    const metadata = data?.[0]?.metadata;
    const resposta = metadata?.tipo_objecao === filtro.tipo_objecao ? metadata?.resposta : null;
    // Referências antigas destes dois clusters misturavam argumento com carga
    // horária universal, julgamento de dedicação e urgência de lote. Mesmo a
    // recuperação correta reproduzia esses erros. A revisão só é usada DEPOIS
    // de recuperar a categoria certa; indisponibilidade continua sendo falha.
    // Regras v2: rebate + horários no lugar de "acolha e pergunte" (P3/P5); v1 intacta abaixo.
    const referenciasRevisadas: Record<string, string> = ctx?.regrasV2 ? {
      objecao_tempo: INSTRUCAO_TEMPO_V2,
      pergunta_condicao: INSTRUCAO_CONDICAO_V2,
    } : {
      // Canário da ficha: a mesma quebra, com o gatilho de ação e sem oferecer material (fichaAtendimento.ts).
      objecao_tempo: ctx?.ficha ? INSTRUCAO_TEMPO_FICHA : 'Reconheça a rotina e a falta de tempo informadas, sem minimizar. A referência desta base para a conversa com o monitor é cerca de 10 minutos; não transforme isso em 15, 20 ou outra duração. Pergunte se existe um período viável para conversar; não prometa atendimento fora dos horários disponíveis, não julgue dedicação, não compare reunião com estudar e não invente carga horária da pós. Se ele realmente não puder agora, combine um retorno conforme o prazo que ele escolher.',
      pergunta_condicao: 'As condições comerciais são apresentadas na conversa com o monitor. Se o lead relatou dificuldade financeira, acolha isso antes do convite. Não prometa que a condição cabe no orçamento, que foi criada para quem está sem dinheiro, ou que há bolsa/desconto específico. Não invente prazo de lote ou urgência. Pergunte se ele quer conhecer as condições; só depois do aceite consulte disponibilidade.',
    };
    // 30/09/2026 (pedido do Gustavo): com resposta na base, volta SÓ a resposta. Os limites e a instrução
    // que iam juntos contradiziam a própria base (proibiam os fatos que ela trazia) e a resposta saía
    // pela metade. O que a resposta pode dizer é o que o comercial escreveu na base.
    // Só fatos: a resposta da base como o comercial escreveu (sem as referências revisadas, que conduzem).
    if (resposta && ctx?.soInformar) return { resposta_objecao: comNomeDoLead(resposta, ctx?.nome), id: toolUseId };
    if (resposta) return { resposta_objecao: comNomeDoLead(referenciasRevisadas[filtro.tipo_objecao] ?? resposta, ctx?.nome), id: toolUseId };
    if (ctx?.soInformar) return { resposta_objecao: 'CONFIANCA_BAIXA', id: toolUseId, resultado: 'Não há argumento confirmado para esta objeção na base.' };
    return { resposta_objecao: 'CONFIANCA_BAIXA', id: toolUseId,
      instrucao: 'Não há argumento confirmado para esta objeção. Acolha sem fabricar uma quebra nem usar resposta de outro assunto. Consulte catálogo/material se houver uma dúvida factual.'
        + (ctx?.ficha ? ` ${ORIENTACAO_NAO_E_FALA}` : '') };
  } catch (e) {
    // Fallback próprio (NÃO deixar cair no catch genérico "conduza normalmente"):
    // sem a base, o modelo NÃO pode fabricar argumento de venda.
    console.error('[crm-agente-sdr] consulta_objecoes falhou:', e);
    if (ctx?.soInformar) return { resposta_objecao: 'INDISPONIVEL', id: toolUseId, resultado: 'A base de objeções está fora do ar agora: nenhum argumento confirmado.' };
    if (ctx?.regrasV2) return { resposta_objecao: 'INDISPONIVEL', instrucao: INSTRUCAO_BASE_FORA_V2, id: toolUseId };
    return {
      resposta_objecao: 'INDISPONIVEL',
      instrucao: 'A base de quebras está indisponível agora (falha técnica — não cite isso ao lead). É PROIBIDO inventar uma quebra por conta própria: NÃO afirme características da reunião, do curso, de valores ou condições que não estejam confirmadas no histórico desta conversa. Responda CURTO e neutro: reconheça a colocação do lead e reforce que a conversa com o monitor é rápida e é onde a condição especial é apresentada. Se a objeção for "prefiro por mensagem/não consigo call", diga que consegue mandar o cronograma e o valor integral por aqui, mas que a condição especial é apresentada na reunião — sem prometer nada além disso.',
      id: toolUseId,
    };
  }
}

// ── envia_informacoes (sdr-api + contrato de retorno) ───────────────────────
// Curso da OPORTUNIDADE do lead — fallback quando a tool não passa `curso_escolhido`
// OU a sdr-api não acha a pós (pos_nao_encontrada). Limpa prefixo de landing e símbolos.
async function cursoDaOportunidade(supabase: any, ctx: CtxConversa): Promise<string> {
  try {
    let titulo: string | null = null;
    if (ctx.oportunidadeId) {
      const { data } = await supabase.from('crm_oportunidades').select('titulo').eq('id', ctx.oportunidadeId).maybeSingle();
      titulo = (data as any)?.titulo ?? null;
    }
    if (!titulo && ctx.leadId) {
      const { data } = await supabase.from('crm_oportunidades').select('titulo')
        .eq('lead_id', ctx.leadId).order('criada_em', { ascending: false }).limit(1).maybeSingle();
      titulo = (data as any)?.titulo ?? null;
    }
    if (!titulo) return '';
    return String(titulo).replace(/^lead great pages\s+/i, '').replace(/^[^\p{L}\p{N}]+/u, '').trim();
  } catch { return ''; }
}

/** O nome da condição no convite: o mesmo do prompt da conversa (gancho da oferta no canário, ganchoLote.ts). */
const condicaoDoConvite = (ctx: CtxConversa) =>
  ctx.ficha ? 'a condição promocional exclusiva' : 'a condição especial que a secretaria liberou hoje';

async function enviaInformacoes(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  // Sempre o cronograma: a sdr-api só devolve valor/matrícula/link nos outros modos, e eles não
  // podem mais chegar à conversa (10/10/2026). O PDF já traz o valor integral.
  const conteudo = 'cronograma';
  const opcoesRetorno = { soFatos: ctx.soInformar === true, condicao: condicaoDoConvite(ctx) };

  const cursoOp = await cursoDaOportunidade(supabase, ctx);
  const pos = String(input.curso_escolhido ?? '').trim() || cursoOp;
  if (!pos) {
    return montarRetornoInformacoes(false, { error: 'Curso não informado nem encontrado na oportunidade.', code: 'pos_obrigatoria' }, toolUseId, opcoesRetorno);
  }

  const chamar = async (p: string) => {
    const r = await sdrApi('envia-informacoes', {
      method: 'POST',
      // wa_account_id = conta da CONVERSA (ctx): sem ela o crm-whatsapp-send cai na
      // primeira conta ativa (João) e o cronograma de lead atendido em OUTRO número
      // sai fora da janela de 24h → falha assíncrona 131047 (a IA acha que enviou).
      body: JSON.stringify({
        whatsapp: ctx.telefone, pos: p, conteudo,
        material: 'ementa', // a ementa com valor, refeita sozinha; sem ela, o PDF comercial (os dois trazem o preço)
        wa_account_id: ctx.waAccountId,
        lead_id: ctx.leadId,
        oportunidade_id: ctx.oportunidadeId,
        reagendar_em_falha: ctx.canal !== 'webchat',
      }),
    });
    let b: any;
    try { b = await r.json(); } catch { b = { raw: await r.text().catch(() => '') }; }
    return { res: r, body: b, d: b?.data ?? b ?? {} };
  };

  let { res, body, d } = await chamar(pos);
  // Fallback: pós não encontrada → tenta com o curso da oportunidade (se for diferente).
  if ((res.status < 200 || res.status >= 300) && (d.code === 'pos_nao_encontrada' || body?.code === 'pos_nao_encontrada')
      && cursoOp && cursoOp.toLowerCase() !== pos.toLowerCase()) {
    ({ res, body, d } = await chamar(cursoOp));
  }

  return montarRetornoInformacoes(res.ok, body, toolUseId, opcoesRetorno);
}

// ── pausa_ia ────────────────────────────────────────────────────────────────
// ⚠️ `tipo` NÃO é decorativo: 'nao_perturbe' = o lead pediu pra parar de receber.
// Pausar só (pausa_ia + followup off) NÃO tira ninguém de disparo — a régua é
// crm_bloqueio_disparo, que lê arquivado / nao_perturbe / timer. O tipo ficou
// sendo ignorado aqui desde sempre: o modelo mandava 'nao_perturbe' em 99,7% das
// pausas por desinteresse e o lead seguia recebendo template (1.244 pessoas
// cutucadas depois de pedir pra parar, em 90 dias).
const donoUnicoDaFormacao = (supabase: any, ctx: CtxConversa) => chaveDeEnsaioLigada(supabase, CHAVE_FORMACAO_DONO_UNICO, ctx.telefone);

/** O lead disse que não tem graduação respondendo a uma pergunta nossa de graduação (situacaoDaFormacao.ts)? */
async function semGraduacaoComprovada(supabase: any, ctx: CtxConversa): Promise<boolean> {
  // 15/12/2026 (ligado para todos): a lista de frases saiu daqui. Vale a resposta dele a uma pergunta nossa de
  // graduação. Quem já tinha dito na conversa que é formado ou que cursa só muda para "sem graduação"
  // respondendo à pergunta direta ("vc chegou a cursar alguma graduação?").
  const jaDisse = ctx.ficha && !ctx.modoTeste ? (await carregarFicha(supabase, ctx))?.entrada.jornada.coleta?.graduacao_concluida : undefined;
  return respondeAPerguntaDeGraduacao(ctx.historicoConversa ?? [], { soTerGraduacao: jaDisse === 'sim' || jaDisse === 'cursando' });
}

// Sem graduação e trabalha na área da pós (decisão de 07/12/2026): não é arquivado. A IA para e o lead
// fica com quem atende, com este motivo na pausa. Quem não trabalha na área segue arquivado.
export const MOTIVO_SEM_GRADUACAO_NA_AREA = 'Sem graduação e trabalha na área: aguardando quem atende';
async function semGraduacaoAtuaNaArea(supabase: any, ctx: CtxConversa): Promise<boolean> {
  if (!ctx.ficha) return false;
  return (await carregarFicha(supabase, ctx))?.entrada.jornada.coleta?.atua_na_area === 'sim';
}

/** Pausa a IA para este lead, com o motivo que a equipe lê no chat, e desliga o follow-up automático. */
async function pausarComMotivo(supabase: any, ctx: CtxConversa, motivo: string | null): Promise<void> {
  const { error } = await supabase.rpc('crm_set_pausa_ia', {
    p_telefone: ctx.telefone,
    p_pausa: true,
    p_motivo: motivo,
  });
  if (error) throw new Error(`crm_set_pausa_ia: ${error.message}`);
  // n8n também desligava o follow-up automático ao pausar.
  try { await atualizarLead(supabase, ctx.remotejid, { followup_ativado: false, followup_desligado_motivo: 'pausa_ia' }); } catch { /* não bloqueia */ }
}

async function pausaIa(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  // 16/11/2026: não excluir quem explicitamente escolheu curso aberto sem graduação.
  // A decisão se apoia na fala recente do lead, nunca no motivo inventado pela IA.
  if (input.tipo === 'sem_graduacao') {
    if (ultimoCursoLivreDeclarado(falasDoLead(ctx.historicoConversa ?? []))) return { id: toolUseId, status: 'pausa_bloqueada_curso_livre',
      resultado: 'Nada foi pausado ou arquivado. O curso livre aceita pessoas sem graduação. Continue o atendimento; respeite pedidos explícitos de parar mensagens ou falar com humano.' };
  }
  const semVinculoPpg = bloquearPausaSemVinculoPpg(input, ctx.historicoConversa, toolUseId);
  if (semVinculoPpg) return semVinculoPpg;
  // Antes de QUALQUER escrita: o enum escolhido pelo modelo não comprova o fato.
  // Contextos legados sem histórico também ficam fechados para sem_graduacao.
  if (input.tipo === 'sem_graduacao' && !(await semGraduacaoComprovada(supabase, ctx))) {
    return faltaPerguntarAGraduacao(toolUseId);
  }
  // O encerramento anota "sem graduação" na ficha (situacaoDaFormacao.ts): quem lê a situação da formação não
  // depende de o modelo ter anotado antes. Falha ao anotar não desfaz o encerramento.
  if (input.tipo === 'sem_graduacao' && ctx.ficha && !ctx.modoTeste && await donoUnicoDaFormacao(supabase, ctx)) {
    try { await registrarNaJornada(supabase, ctx.telefone, (j) => aplicarColetaNaJornada(j, { graduacao_concluida: 'nao' })); }
    catch (e) { console.error(`[crm-agente-sdr] jornada (sem graduação): ${(e as Error)?.message ?? e}`); }
  }
  const naArea = input.tipo === 'sem_graduacao' && await semGraduacaoAtuaNaArea(supabase, ctx);
  const motivo = naArea ? MOTIVO_SEM_GRADUACAO_NA_AREA : input.motivo ?? null;
  // A saída que a ferramenta executou vai declarada no retorno: o motor a lê para a despedida fixa, também
  // quando quem chegou aqui foi a verificação de compatibilidade (encerramento.ts, encerramentoDeclarado).
  const fim = input.tipo === 'sem_graduacao'
    ? { encerramento: { tool: 'pausa_ia', input: { tipo: naArea ? 'sem_graduacao_na_area' : 'sem_graduacao', motivo } } } : {};
  await pausarComMotivo(supabase, ctx, motivo);

  // Opt-out de verdade: arquiva (resolve as conversas do SAC junto) + marca
  // nao_perturbe. Best-effort — falha aqui nunca desfaz a pausa que já valeu.
  //
  // 'sem_graduacao' entra no MESMO caminho: lead que não tem graduação nenhuma e
  // não está cursando uma NUNCA vai poder se matricular numa pós lato sensu, então
  // não é "pausa" (que deixa o lead no fluxo e SEGUE mandando disparo) — é saída
  // definitiva, com o card resolvido. Medido antes do fix: 342 desqualificados por
  // graduação seguiam elegíveis e 254 deles levaram 1.009 disparos DEPOIS.
  // ⚠️ O discriminador é o ENUM, nunca o texto de `motivo`: "Lead não possui
  // graduação completa" (o motivo mais comum, 187 casos) é ambíguo entre quem só
  // tem ensino médio e quem ainda está CURSANDO — e o segundo não pode ser
  // arquivado (volta a ser elegível ao se formar; o caminho dele é agendar_retorno
  // com tipo="formatura").
  if (naArea) return { ...fim, mensagem: 'Atendimento em Pausa', status: 'pausado', motivo_saida: 'sem_graduacao_na_area', arquivado: false, id: toolUseId };
  if (input.tipo === 'nao_perturbe' || input.tipo === 'sem_graduacao') {
    try {
      const { data, error: eArq } = await supabase.rpc('crm_agente_arquivar_desinteresse', {
        p_telefone: ctx.telefone,
        p_motivo: input.motivo ?? null,
      });
      if (eArq) throw new Error(eArq.message);
      const d = (data ?? {}) as Record<string, any>;
      const cardSemInteresse = input.tipo === 'nao_perturbe' ? await moverCardParaSemInteresse(supabase, ctx.telefone) : 0;
      return {
        ...fim,
        card_sem_interesse: cardSemInteresse > 0,
        mensagem: 'Atendimento em Pausa',
        status: 'pausado',
        motivo_saida: input.tipo === 'sem_graduacao' ? 'sem_graduacao' : 'opt_out',
        opt_out: input.tipo === 'nao_perturbe',
        arquivado: (d.arquivados ?? 0) > 0 || (d.nao_perturbe_marcados ?? 0) > 0,
        atendimento_resolvido: (d.arquivados ?? 0) > 0,
        id: toolUseId,
      };
    } catch (e) {
      console.error(`[crm-agente-sdr] arquivamento (${input.tipo}) falhou: ${(e as Error).message}`);
    }
  }
  return { ...fim, mensagem: 'Atendimento em Pausa', status: 'pausado', id: toolUseId };
}

// ── agendar_retorno ─────────────────────────────────────────────────────────
// Lead pediu tempo pra analisar o material e combinou uma data. Agenda o retorno
// (teto DURO de 7 dias, aplicado no BANCO — o modelo não é fonte de verdade de
// regra) e tira o lead dos disparos até lá.
// ⚠️ NÃO pausa a IA de propósito: se ele voltar antes do prazo, o João atende.
async function agendarRetorno(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  const sair = (texto: string) => ({ resultado: texto, id: toolUseId });
  const tipo = String(input?.tipo ?? 'analise').toLowerCase() === 'formatura' ? 'formatura' : 'analise';
  const dias = Number(input?.dias);
  const meses = Number(input?.meses);

  let d: Record<string, any>;
  if (tipo === 'formatura') {
    // Estudante longe de se formar: a IA pausa até o dia do retorno (estudanteForaDoPrazo.ts). O chat do site não pausa.
    const pausar = ctx.canal !== 'webchat' && !ctx.modoTeste && await chaveDeEnsaioLigada(supabase, CHAVE_ESTUDANTE_PAUSA, ctx.telefone);
    d = await retornoDaFormatura(supabase, { telefone: ctx.telefone, meses: Number.isFinite(meses) ? Math.trunc(meses) : 6, motivo: input?.motivo ?? null, pausar });
  } else {
    const { data, error } = await supabase.rpc('crm_agente_timer_retorno', {
      p_telefone: ctx.telefone, p_dias: Number.isFinite(dias) ? Math.trunc(dias) : 3, p_motivo: input?.motivo ?? null, p_tipo: tipo, p_meses: null,
    });
    if (error) throw new Error(`crm_agente_timer_retorno: ${error.message}`);
    d = (data ?? {}) as Record<string, any>;
  }
  if (d.ok === false) {
    return sair(`Não consegui agendar o retorno (${d.erro ?? 'erro desconhecido'}). ` +
      `Encerre com cordialidade dizendo que vai chamá-lo mais pra frente. NÃO chame pausa_ia.`);
  }

  if (tipo === 'formatura') {
    const limitado = d.meses_aplicados !== d.meses_pedidos;
    return { ...(d.ia_pausada === true ? { ia_pausada: true } : {}), ...sair(
      `Retorno agendado para ${d.retorno_em} (${d.meses_aplicados} meses), perto de ele concluir a graduação.` +
      (limitado ? ` O prazo pedido foi limitado ao teto de 12 meses — NÃO prometa data exata ao lead, fale de forma aproximada ("quando vc estiver terminando a graduação").` : '') +
      ` O lead fica fora dos disparos até lá e o time o retoma. ` +
      `Encerre com cordialidade dizendo que vai chamá-lo quando ele estiver concluindo o curso. ` +
      `NUNCA cite a data-limite, "prazo" ou "elegibilidade". NÃO chame pausa_ia.`,
    ) };
  }

  const limitado = d.dias_aplicados !== d.dias_pedidos;
  return sair(
    `Retorno agendado para ${d.retorno_em} (${d.dias_aplicados} dia(s)).` +
    (limitado ? ` O pedido de ${d.dias_pedidos} dias foi limitado ao teto de 7 — combine essa data com o lead, não prometa a maior.` : '') +
    ` O lead fica fora dos disparos até lá e o time o retoma no dia. ` +
    (ctx?.regrasV2 ? `Confirme a data com ele e pare por aí. ` : `Confirme a data com ele, diga que fica à disposição se surgir dúvida antes, e pare por aí. `) +
    `NÃO chame pausa_ia: ele pode voltar antes e você segue atendendo.`,
  );
}

// ── temporizador_proxima_turma ──────────────────────────────────────────────
// Lead pediu pra ser chamado quando abrir a PRÓXIMA TURMA: agenda o Temporizador de
// Recontato com a data real da próxima turma (ped_turmas, via RPC worker
// crm_agente_timer_proxima_turma — service-role-only, timer POR TELEFONE) e pausa a IA.
// Anti-SPAM: lead com timer ativo fica fora de todo disparo em massa até o timer vencer.
async function temporizadorProximaTurma(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  const sair = (texto: string) => ({ resultado: texto, id: toolUseId });

  // Curso: o que a IA passou > o que o agente aprendeu do lead > título da oportunidade.
  let curso = String(input.curso ?? '').trim();
  if (!curso) {
    try {
      const lead = await buscarLead(supabase, ctx.remotejid);
      curso = String(lead?.curso_interesse_original ?? '').trim();
    } catch { /* segue pros fallbacks */ }
  }
  if (!curso) curso = await cursoDaOportunidade(supabase, ctx);

  const { data, error } = await supabase.rpc('crm_agente_timer_proxima_turma', {
    p_telefone: ctx.telefone,
    p_curso: curso || null,
    p_motivo: input.motivo ?? null,
  });
  if (error) throw new Error(`crm_agente_timer_proxima_turma: ${error.message}`);

  // Pausa a IA (mesmo efeito do pausa_ia) — o ciclo do timer devolve o lead ao time.
  const { error: ePausa } = await supabase.rpc('crm_set_pausa_ia', {
    p_telefone: ctx.telefone,
    p_pausa: true,
    p_motivo: input.motivo ?? 'Lead pediu recontato na próxima turma',
  });
  if (ePausa) console.error(`[crm-agente-sdr] pausa pós-timer falhou: ${ePausa.message}`);
  try { await atualizarLead(supabase, ctx.remotejid, { followup_ativado: false, followup_desligado_motivo: 'timer_proxima_turma' }); } catch { /* não bloqueia */ }

  const d = (data ?? {}) as Record<string, any>;
  if (d.ok === false) {
    return sair(`Não consegui agendar o temporizador (${d.erro ?? 'erro desconhecido'}), mas a IA foi pausada. Despeça-se com cordialidade dizendo que vai chamá-lo quando abrir a próxima turma.`);
  }
  if (d.turma_inicio) {
    return sair(`Recontato agendado no temporizador: a próxima turma de ${d.curso_casado} está prevista pra começar em ${d.turma_inicio}, e o time vai chamar o lead por volta de ${d.recontato_em}. Confirme pro lead que vai chamá-lo quando abrir a próxima turma — pode citar o MÊS de forma aproximada, sem prometer dia exato — e despeça-se. A IA já foi pausada; não chame pausa_ia.`);
  }
  return sair(`Recontato agendado no temporizador (este curso ainda não tem turma futura cadastrada; o time vai retomar o lead em ${d.recontato_em}). Confirme pro lead que vai chamá-lo quando abrir a próxima turma, sem citar data, e despeça-se. A IA já foi pausada; não chame pausa_ia.`);
}

// ── consulta_pos_disponiveis ─────────────────────────────────────────────────
// Catálogo de pós ativas (tabela cursos) + troca do curso de interesse do lead.
// `trocar_para` resolve o nome oficial via fn_sdr_api_resolver_pos_graduacao (o
// MESMO resolver do envia_informacoes/disponibilidade → o nome devolvido funciona
// nas outras tools) e MATERIALIZA em cliente_ppg_leads_sdr.curso_interesse_original
// (prompts e esteiras de follow-up passam a usar o curso novo sozinhos).
async function consultaPosDisponiveis(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  const consulta = String(input?.curso_consulta ?? '').trim();
  const troca = String(input?.trocar_para ?? '').trim();
  if (consulta && troca) return { status: 'entrada_ambigua', id: toolUseId,
    instrucao: 'Use curso_consulta para uma dúvida OU trocar_para para escolha explícita; nunca ambos.' };
  // Nome curto do lead ("medicina integrativa") casa pelas palavras dentro do nome da pós (catalogoPorPalavras.ts).
  const porPalavras = await chaveDeEnsaioLigada(supabase, CHAVE_CATALOGO_POR_PALAVRAS, ctx.telefone);
  // Sem achar pelo nome, procura no assunto de cada pós (catalogoPorPalavras.ts, buscarPeloAssunto). Só na consulta:
  // troca de interesse exige o nome da pós.
  const peloAssunto = !troca && await chaveDeEnsaioLigada(supabase, CHAVE_CATALOGO_PELO_ASSUNTO, ctx.telefone);
  const portfolioEnviado = portfolioJaEnviado(ctx.historicoConversa ?? []);
  const doPortfolio = Boolean(troca) && portfolioEnviado;
  let resultado: any = await consultarCatalogo(supabase, consulta || troca, { porPalavras, peloAssunto, doPortfolio, portfolioEnviado });
  // Cannabis tem duas pós: a formação que ele já disse define qual (posDoMesmoTema.ts).
  if (resultado.status === 'produto_ambiguo' || (resultado.status === 'curso_confirmado' && resultado.curso?.id === CANNABIS_VETERINARIA.id)) {
    const formacao = formacaoConhecida(ctx.modoTeste && ctx.fichaDeTeste ? ctx.fichaDeTeste : await buscarLead(supabase, ctx.remotejid).catch(() => null));
    if (resultado.status === 'produto_ambiguo') resultado = { ...resultado, ...opcoesDeCannabis(formacao) };
    else if (trocarPelaMultiprofissional(resultado.curso.id, consulta || troca, formacao)) {
      const multi: any = await consultarCatalogo(supabase, CANNABIS_MULTIPROFISSIONAL.id, { porPalavras });
      if (multi.status === 'curso_confirmado') resultado = multi;
    }
  }
  if (troca) {
    resultado = await desempatarPeloCadastro(resultado, {
      pedido: troca, historico: ctx.historicoConversa ?? [],
      lerCadastro: async () => (await buscarLead(supabase, ctx.remotejid))?.curso_interesse_original,
      consultar: (nome) => consultarCatalogo(supabase, nome, { porPalavras, doPortfolio, portfolioEnviado }),
    });
  }
  // Toda lista que a IA pode oferecer como opção sai filtrada pela formação (26/10/2026, caso Jemima).
  if (resultado.status === 'catalogo_disponivel' || Array.isArray(resultado.alternativas_disponiveis)) {
    const campo = resultado.status === 'catalogo_disponivel' ? 'cursos' : 'alternativas_disponiveis';
    const filtro = await catalogoDaFormacao(supabase, ctx, resultado[campo]);
    resultado = { ...resultado, [campo]: filtro.cursos, filtro_formacao: filtro.filtro_formacao,
      instrucao: `${resultado.instrucao ?? ''} ${filtro.nota}`.trim() };
  }
  // Assunto ≠ nome de pós (assuntoDaPos.ts, 16/10/2026): sem achar, lembra a pós do cadastro antes do "não temos".
  if (!troca && consulta && (resultado.status === 'curso_nao_encontrado' || resultado.status === 'curso_nao_confirmado')
    && await assuntoDoCadastroLigado(supabase, ctx.telefone)) {
    try {
      const cadastro = String((await buscarLead(supabase, ctx.remotejid))?.curso_interesse_original ?? '').trim();
      const doCadastro = cadastro ? await consultarCatalogo(supabase, cadastro, { porPalavras }) : null;
      if (doCadastro?.status === 'curso_confirmado' && 'curso' in doCadastro && doCadastro.curso) {
        return { ...resultado, pos_do_cadastro: doCadastro.curso, id: toolUseId,
          instrucao: `${notaDoAssunto(consulta, doCadastro.curso.nome)} ${'instrucao' in resultado ? resultado.instrucao : ''}`.trim() };
      }
    } catch (e) {
      console.error('[crm-agente-sdr] pós do cadastro (assunto):', (e as Error)?.message ?? e);
    }
  }
  if (!troca || !['curso_confirmado', 'curso_livre_confirmado'].includes(resultado.status) || !('curso' in resultado) || !resultado.curso) {
    return { ...resultado, id: toolUseId };
  }
  try {
    if (!ctx.modoTeste) await atualizarLead(supabase, ctx.remotejid, { curso_interesse_original: resultado.curso.nome });
  } catch {
    return { ...resultado, status: 'erro_atualizar_interesse', id: toolUseId,
      instrucao: 'O curso existe, mas não foi possível registrar a troca. Não diga que atualizou o cadastro; tente novamente antes de seguir usando o novo interesse.' };
  }
  // Cadastro próprio sem pós (Linktree, 21/12/2026): a escolha vira o segmento do contato, e a automação da etapa
  // "Sem pós definida" leva o card ao 1.1. Falha aqui não desfaz a troca: o time marca o segmento à mão.
  if (!ctx.modoTeste && ctx.cadastroProprio && ctx.leadId) {
    try {
      await marcarSegmentoDaPosEscolhida(supabase, ctx.leadId, String(resultado.curso.id));
    } catch (e) {
      console.error('[crm-agente-sdr] segmento da pós escolhida:', (e as Error)?.message ?? e);
    }
  }
  return { ...resultado, status: 'interesse_atualizado', simulado: !!ctx.modoTeste, id: toolUseId,
    instrucao: resultado.instrucao + ` Interesse ${ctx.modoTeste ? 'simulado' : 'registrado'}: ${resultado.curso.nome}. `
      + (resultado.curso.tipo === 'curso_livre' ? 'Atenda ao pedido sobre o curso livre; sem exigir graduação, matriz de pós ou Meet.'
        : 'Use este nome nas ferramentas do curso e siga a qualificação/agendamento; envie informações se solicitado.') };
}

// ── atualizar_dados_lead (persona campanha_direta) ──────────────────────────
// Materializa NOME e GRADUAÇÃO ditos pelo lead. Existe porque no número de ANÚNCIO
// o cadastro chega VAZIO: não houve LP nem formulário. Sem isto o nome se perde no
// histórico e o time acaba chamando o lead pelo apelido do WhatsApp ("Morro😎😎",
// "Tio Júlio") — e a formação some. A régua de ONDE gravar vive na RPC
// crm_agente_atualizar_dados_lead (agente + card do SAC + CRM), não aqui.
async function atualizarDadosLead(supabase: any, input: any, ctx: CtxConversa, toolUseId: string) {
  const sair = (texto: string) => ({ resultado: texto, id: toolUseId });
  const nome = String(input?.nome ?? '').trim();
  const formacao = String(input?.formacao ?? '').trim();
  // ⚠️ 2026-08-19: o input_schema da tool (no banco) SEMPRE teve tempo_formacao, mas aqui
  // o campo era descartado — a resposta de "já é formado? quando conclui?" se perdia.
  // A RPC guarda esse dado desde sempre; era só o handler que não repassava.
  const tempoFormacao = String(input?.tempo_formacao ?? '').trim();
  // Ficha (canário, 19/09/2026): área de atuação, "atua na área da pós" e "graduação concluída"
  // vivem na jornada — é o que a ficha mostra e o que libera o cronograma. Só a tabela da
  // OpenAI oferece esses campos; o Claude segue mandando os três de sempre.
  const areaAtuacao = String(input?.area_atuacao ?? '').trim();
  // Vínculo de trabalho (06/10/2026): CLT, autônomo, consultor, dono do negócio, servidor ou sem trabalho.
  // Vai direto no lead (cliente_ppg_leads_sdr.vinculo_trabalho), em todas as pós, para a avaliação e o follow-up.
  const vinculoBruto = String(input?.vinculo ?? '').trim().toLowerCase();
  const vinculo = VINCULOS_TRABALHO[vinculoBruto] ? vinculoBruto : '';
  const temCampoDaFicha = Boolean(areaAtuacao || vinculo || input?.atua_na_area || input?.graduacao_concluida || input?.possui_pos || input?.qual_pos);
  if (!nome && !formacao && !tempoFormacao && !temCampoDaFicha) {
    return sair('Nada a atualizar: chame esta função só quando o lead informar o nome, a graduação, quando conclui a graduação, a área em que atua ou o vínculo de trabalho.');
  }
  let registroFicha = '';
  // "Não tem graduação" só entra na ficha como resposta a uma pergunta nossa de graduação (situacaoDaFormacao.ts).
  // Fora disso o dado não é anotado e a IA recebe a pergunta a fazer; o resto do registro segue.
  if (String(input?.graduacao_concluida ?? '').trim().toLowerCase() === 'nao' && ctx.ficha
    && await donoUnicoDaFormacao(supabase, ctx) && !(await semGraduacaoComprovada(supabase, ctx))) {
    input = { ...input, graduacao_concluida: undefined };
    registroFicha = ` "Sem graduação" NÃO foi anotado: ele ainda não respondeu a uma pergunta nossa sobre a graduação. Pergunte agora: "${PERGUNTA_TER_GRADUACAO}" e, com a resposta, registre de novo.`;
  }
  if (vinculo) {
    try {
      if (!ctx.modoTeste) await atualizarLead(supabase, ctx.remotejid, { vinculo_trabalho: vinculo });
      registroFicha = ` Vínculo "${VINCULOS_TRABALHO[vinculo]}" anotado.`;
    } catch (e) {
      console.error(`[crm-agente-sdr] vínculo de trabalho: ${(e as Error)?.message ?? e}`);
    }
  }
  if (ctx.ficha && (formacao || tempoFormacao || temCampoDaFicha)) {
    try {
      await registrarNaJornada(supabase, ctx.telefone, (j) => aplicarColetaNaJornada(j, input ?? {}));
      if (areaAtuacao && !ctx.modoTeste) await atualizarLead(supabase, ctx.remotejid, { situacao_trabalho_atual: areaAtuacao });
      if (areaAtuacao) registroFicha += ` Área de atuação "${areaAtuacao}" anotada.`;
      const possuiPos = String(input?.possui_pos ?? '').trim().toLowerCase();
      if (possuiPos === 'sim' || possuiPos === 'nao') {
        registroFicha += ` Pós-graduação: ${possuiPos}${String(input?.qual_pos ?? '').trim() ? ` (${String(input.qual_pos).trim()})` : ''}.`;
      }
    } catch (e) {
      console.error(`[crm-agente-sdr] jornada (coleta): ${(e as Error)?.message ?? e}`);
    }
  }
  // Canário (25/09/2026): o próximo passo exato, com o prazo já lido pelo código (proximoPassoColeta.ts).
  // Aula MVP (sem pós): depois da formação vem o portfólio, para os dois modelos (portfolio.ts).
  const faltaOCurso = Boolean(ctx.ficha) && !ctx.modoTeste && !formacao && input?.graduacao_concluida === 'cursando'
    && !graduacaoConhecida(await carregarFicha(supabase, ctx));
  const passoDaColeta = ctx.aulaSemPos ? passoAulaSemPos(input ?? {})
    : ctx.soInformar ? fatoDaColeta(input ?? {}) : ctx.ficha ? proximoPassoDaColeta(input ?? {}, new Date(), ctx.coletaAntesDoConvite === true, faltaOCurso) : '';
  const proximoPasso = passoDaColeta;
  if (!nome && !formacao && !tempoFormacao) {
    if (ctx.soInformar) return sair(`Registrado.${registroFicha}${proximoPasso ? ` ${proximoPasso}` : ''}`);
    return sair(`Registrado.${registroFicha} ${proximoPasso ? `${proximoPasso} ` : ''}NUNCA comente com o lead que registrou ou salvou os dados dele.`);
  }

  const { data, error } = await supabase.rpc('crm_agente_atualizar_dados_lead', {
    p_remotejid: ctx.remotejid,
    p_nome: nome || null,
    p_formacao: formacao || null,
    p_tempo_formacao: tempoFormacao || null,
  });
  if (error) {
    console.error(`[crm-agente-sdr] atualizar_dados_lead: ${error.message}`);
    return sair('Não consegui registrar agora. Siga a conversa normalmente, sem citar isso ao lead.');
  }

  // A RPC recusa valor que não parece nome/graduação e devolve a instrução do que fazer.
  if (data && (data as any).ok === false) {
    return sair(String((data as any).instrucao ?? 'Valor inválido. Pergunte de novo, de forma leve.'));
  }

  // tempo_formacao entra na lista: só ele vinha e a resposta saía "Registrado no cadastro: ." (18/09/2026).
  const partes = [
    nome ? `nome "${nome}"` : null, formacao ? `graduação "${formacao}"` : null,
    tempoFormacao ? `conclusão "${tempoFormacao}"` : null,
  ].filter(Boolean);
  if (ctx.soInformar) return sair(`Registrado no cadastro: ${partes.join(' e ')}.${registroFicha}${proximoPasso ? ` ${proximoPasso}` : ''}`);
  return sair(
    `Registrado no cadastro: ${partes.join(' e ')}.${registroFicha} ` +
    (nome ? `Use "${nome.split(' ')[0]}" ao falar com o lead (no máximo duas vezes na conversa). ` : '') +
    (proximoPasso ? `${proximoPasso} ` : formacao ? 'Isto NÃO checa elegibilidade: rode verificar_compatibilidade_curso para isso. ' : '') +
    'NUNCA comente com o lead que registrou ou salvou os dados dele.',
  );
}

/** Estudante reprovado por prazo não entra no timer de próxima turma: o caminho dele é agendar_retorno formatura. */
export function bloqueioProximaTurmaDeEstudante(id: string, soInformar = false) {
  if (soInformar) {
    return { id, status: 'bloqueado', output: 'USE_AGENDAR_RETORNO_FORMATURA',
      resultado: 'Não registrado: estudante reprovado por prazo não entra no recontato de próxima turma; o caminho dele é o retorno por formatura.' };
  }
  return {
    id, status: 'bloqueado', output: 'USE_AGENDAR_RETORNO_FORMATURA',
    resultado: 'RECUSADO: este lead ainda está CURSANDO a graduação e foi reprovado por prazo. Ele não entra no recontato de próxima turma.',
    instrucao: 'Chame agendar_retorno com tipo="formatura" e meses = quantos meses faltam pra ele concluir. '
      + 'A despedida precisa dizer que a pós é lato sensu e exige graduação concluída, e que vc o procura perto da formatura.',
  };
}

// ── dispatcher ──────────────────────────────────────────────────────────────
export async function executarTool(
  supabase: any,
  toolUse: { id: string; name: string; input: any },
  ctx: CtxConversa,
  opcoes: { comDados?: boolean } = {},
): Promise<Record<string, unknown>> {
  const saida = await executarToolSemMarca(supabase, toolUse, ctx, opcoes);
  await marcarPosNoCard(supabase, ctx, toolUse.name, toolUse.input, saida); // posNoCard.ts: a cadência lê a pós do card
  return saida;
}

async function executarToolSemMarca(
  supabase: any,
  toolUse: { id: string; name: string; input: any },
  ctx: CtxConversa,
  // comDados: o agente no n8n recebe também os DADOS da ferramenta (não só o texto), para montar o
  // texto num nó dele. Só a consulta de agenda por enquanto (piloto de 30/09/2026).
  opcoes: { comDados?: boolean } = {},
): Promise<Record<string, unknown>> {
  const { id, name, input } = toolUse;
  if (name === 'verificar_compatibilidade_curso' && ctx.ficha && ctx.compatibilidadeIndisponivel
    && !consultarCursosLivresVenda(input?.curso_interesse)) {
    return { id, output: 'FALHA_TECNICA', compativel: null, pode_cursar: null,
      reutilizado_nesta_rodada: true,
      resultado: 'A checagem já falhou nesta rodada. Nenhuma nova tentativa foi feita.',
      checagem_em_andamento: false, nova_tentativa_agendada: false,
      ...(ctx.soInformar ? {} : { instrucao: INSTRUCAO_FALHA_COMPATIBILIDADE }) };
  }
  try {
    switch (name) {
      case 'consulta_disponibilidade': return await consultaDisponibilidade(supabase, input, ctx, id, opcoes.comDados === true);
      case 'confirmar_agendamento': return await confirmarAgendamento(supabase, input, ctx, id);
      case 'remarcar_agendamento': return await remarcarAgendamento(supabase, input, ctx, id);
      case 'verificar_compatibilidade_curso': return await verificarCompatibilidade(supabase, input, ctx, id, {
        semGraduacaoComprovada: () => semGraduacaoComprovada(supabase, ctx),
        // Ensaio: nada é pausado nem arquivado; o retorno declara a saída que a produção executaria.
        encerrarSemGraduacao: async () => ctx.modoTeste
          ? { status: 'pausado', simulado: true, encerramento: { tool: 'pausa_ia', input: {
            tipo: ctx.fichaDeTeste?.jornada.coleta?.atua_na_area === 'sim' ? 'sem_graduacao_na_area' : 'sem_graduacao' } } }
          : pausaIa(supabase, { tipo: 'sem_graduacao', motivo: 'Lead não possui graduação nenhuma' }, ctx, id),
      });
      case 'consulta_objecoes': return await consultaObjecoes(supabase, input, id, ctx);
      case 'envia_informacoes': {
        const ofertaLivre = consultarCursosLivresVenda(input?.curso_escolhido);
        if (ofertaLivre?.status === 'produto_ambiguo') return { ...ofertaLivre, id, material_enviado: false };
        if (ofertaLivre) return { ...ofertaLivre, id, material_enviado: false,
          resultado: 'Referência do curso livre, sem envio de arquivo. Responda com os dados confirmados e compartilhe o cronograma_url, se houver. Não diga que enviou PDF, não colete graduação e não use material ou matrícula da pós.' };
        // 10/10/2026 (Gustavo e Wellinton): o valor NÃO sai mais em texto. Pedido de preço
        // (conteudo 'valor' ou 'cronograma_e_valor') faz o MESMO caminho do cronograma: passa pela
        // trava da graduação e envia o PDF, que já traz professores, módulos e o valor integral.
        // Antes o 'valor' saía por fora da trava e devolvia o preço seco com link de matrícula.
        // Aula MVP (28/09/2026): o portf\u00f3lio sai pelo WhatsApp (portfolio.ts), n\u00e3o pela sdr-api.
        const ehPortfolio = pedidoDePortfolio(input);
        const chave = ehPortfolio ? 'portfolio'
          : String(input?.curso_escolhido ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
        ctx.enviosMateriais ??= new Map();
        const anterior = ctx.enviosMateriais.get(chave);
        if (anterior?.output === SAIDA_QUEBRA_DO_VALOR) return { ...anterior, id, reutilizado_nesta_rodada: true };
        if (anterior) return {
          ...anterior, id, reutilizado_nesta_rodada: true,
          resultado: `${anterior.resultado} Esta tentativa já ocorreu nesta rodada. Não houve novo envio. O valor integral está dentro do cronograma.`,
        };
        // Ficha (canário, 19/09/2026): sem o dado da coleta o cronograma NÃO sai — a recusa diz o
        // que perguntar. Bloqueio em rodada ANTERIOR + lead insistiu ⇒ libera (decisão do usuário:
        // pergunta uma vez, não segura o material). Ficha indisponível ⇒ envia como sempre.
        // A ficha como estava ANTES deste envio: o horário no envio lê dela reunião, formação e envio anterior.
        let fichaAntes: Awaited<ReturnType<typeof carregarFicha>> = null;
        // Pedido de valor (pedidoDeValor.ts): a ficha decide. 1º pedido = a quebra, sem envio; 2º = o cronograma sai,
        // e a formação por confirmar não o segura (a pergunta dela vai na mesma mensagem).
        let valorLiberado = false;
        // Lead da Escola com a formação aprovada nesta rodada (fluxoDaEscola.ts): é a entrega do cronograma, uma vez.
        let entregaDaEscola = false;
        // O áudio da Escola promete o portfólio: para o lead dela, ele sai sem a trava da graduação (Gustavo, 23/12/2026).
        if (ctx.ficha && !(ehPortfolio && (ctx.semPosDefinida || ctx.leadDaEscola))) {
          const ficha = fichaAntes = await carregarFicha(supabase, ctx);
          entregaDaEscola = Boolean(ctx.fluxoDaEscola?.aprovadaPara) && !ehPortfolio && !ctx.soInformar && ficha?.entrada.agendado !== true
            && !cronogramaJaFoi(ctx.fluxoDaEscola!, ficha?.entrada.jornada.cronograma?.enviado_em);
          if (ficha && ctx.fluxoDoValor && !ehPortfolio && !ctx.soInformar && !entregaDaEscola) {
            const decisao = decidirPedidoDeValor(ficha.entrada, { pedido: ctx.fluxoDoValor.pedido, conteudo: input?.conteudo, pedidoPendente: ficha.avaliacao.pedidoPendente });
            if (decisao.estado === 'quebra') {
              const quebra = await responderComAQuebra({
                id, hojeIso: hojeBrasilia().iso, semHoje: ctx.fluxoDoValor.semHoje, pedidosAntes: ficha.entrada.jornada.valor?.pedidos ?? 0,
                // A fala fixa só sai quando a leva é só o pedido. Com mais assunto (outra pergunta, mensagem longa
                // que só a IA leu), ela escreve, com o texto aprovado do retorno.
                leituraDaIa: !ctx.fluxoDoValor.falaFixa,
                comAudio: ctx.audioDeAberturaPrevisto === true,
                consultarAgenda: () => dadosDisponibilidade(supabase, { curso_escolhido: input?.curso_escolhido ?? '' }, ctx),
                marcar: () => registrarNaJornada(supabase, ctx.telefone, (j) => registrarQuebraNaJornada(j)),
              });
              ctx.enviosMateriais.set(chave, quebra);
              return { ...quebra, pedido_de_valor: { ...(quebra.pedido_de_valor as Record<string, unknown>), motivo: decisao.motivo } };
            }
            valorLiberado = decisao.estado === 'liberado';
          }
          if (ficha && !ficha.avaliacao.liberaCronograma && !valorLiberado && !entregaDaEscola) {
            const jaBloqueouNestaRodada = (ficha.entrada.jornada.cronograma?.bloqueado_em ?? '') >= ctx.ficha.inicioRodada;
            if (!jaBloqueouNestaRodada) {
              try { await registrarNaJornada(supabase, ctx.telefone, (j) => registrarBloqueioNaJornada(j)); }
              catch (e) { console.error('[crm-agente-sdr] jornada (bloqueio):', (e as Error)?.message ?? e); }
            }
            return bloqueioCronograma(id, ficha.avaliacao, ehPortfolio ? 'portfolio' : 'cronograma');
          }
        }
        let retorno: Record<string, unknown>;
        if (ehPortfolio) retorno = await enviarPortfolio(supabase, ctx, id);
        else {
          try { retorno = await enviaInformacoes(supabase, input ?? {}, ctx, id); }
          catch {
            retorno = montarRetornoInformacoes(true, { data: {
              cronograma_status: 'desconhecido', cronograma_enviado: false,
              cronograma_erro: 'Sem resposta da integração de envio.', cronograma_codigo: 'envio_sem_confirmacao',
            } }, id, { soFatos: ctx.soInformar === true, condicao: condicaoDoConvite(ctx) });
          }
        }
        // Horário no envio (horarioNoEnvio.ts): o passo depois do envio é decidido aqui, com a agenda consultada em
        // código. Falha na agenda não derruba o envio: o retorno fecha com a pergunta sem horário.
        // 2º pedido de valor com a formação por confirmar: a resposta fecha com a pergunta dela, sem horário.
        let fechaComAFormacao = false;
        if (valorLiberado && fichaAntes) {
          try { await registrarNaJornada(supabase, ctx.telefone, (j) => registrarLiberacaoNaJornada(j)); }
          catch (e) { console.error('[crm-agente-sdr] jornada (valor liberado):', (e as Error)?.message ?? e); }
          const pedidos = (fichaAntes.entrada.jornada.valor?.pedidos ?? 0) + 1;
          const pergunta = retorno?.cronograma_enviado === true
            ? perguntaDeFormacaoQueFalta(fichaAntes, String(input?.curso_escolhido || retorno.curso || '')) : null;
          fechaComAFormacao = Boolean(pergunta);
          retorno = pergunta ? retornoLiberadoComFormacao(retorno, pergunta, pedidos, !ctx.fluxoDoValor?.falaFixa)
            : { ...retorno, pedido_de_valor: { estado: 'liberado', pedidos, falta_formacao: false } };
        }
        // Entrega da Escola: o envio, o convite e DOIS horários, prontos. Agenda fora do ar = o convite sem horário.
        if (entregaDaEscola && retorno?.cronograma_enviado === true) {
          let horarios: Awaited<ReturnType<typeof dadosDisponibilidade>>['horarios'] = [];
          const hojeIso = hojeBrasilia().iso;
          try {
            const agenda = await dadosDisponibilidade(supabase, { curso_escolhido: input?.curso_escolhido || retorno.curso || '' }, ctx);
            if (agenda.situacao === 'ok') horarios = horariosDaQuebra(agenda.horarios, Date.now(), hojeIso, false, agenda.horarios_do_mesmo_dia === true);
          } catch (e) { console.error('[crm-agente-sdr] entrega da Escola (agenda):', (e as Error)?.message ?? e); }
          retorno = retornoDaEntrega(retorno, horarios, hojeIso, ctx.fluxoDaEscola?.comPergunta === true);
        } else if (ctx.horarioNoEnvio && !ehPortfolio && !ctx.soInformar && retorno?.cronograma_enviado === true && !retorno.fala_pronta && !fechaComAFormacao) {
          const entrada = fichaAntes?.entrada;
          const situacao: SituacaoDoEnvio = {
            reuniaoMarcada: entrada?.agendado === true,
            formacaoReprovada: ctx.ultimaElegibilidade?.decisao === 'reprovado' || entrada?.elegibilidade?.decisao === 'reprovado',
            reenvio: Boolean(entrada?.jornada.cronograma?.enviado_em),
            horario: null, hojeIso: hojeBrasilia().iso,
          };
          if (!situacao.reuniaoMarcada && !situacao.formacaoReprovada && !situacao.reenvio) {
            try {
              const agenda = await dadosDisponibilidade(supabase, { curso_escolhido: input?.curso_escolhido || retorno.curso || '' }, ctx);
              if (agenda.situacao === 'ok') situacao.horario = agenda.horarios[0] ?? null;
            } catch (e) { console.error('[crm-agente-sdr] horário no envio (agenda):', (e as Error)?.message ?? e); }
          }
          retorno = retornoComHorario(retorno, situacao);
        }
        ctx.enviosMateriais.set(chave, retorno);
        // O portfólio não conta como "cronograma enviado" na ficha: a próxima pergunta dele é a da
        // área (FALA_DEPOIS_DO_PORTFOLIO), não a da pós-graduação que vem depois do cronograma.
        if (ctx.ficha && !ehPortfolio && retorno?.cronograma_enviado === true) {
          try { await registrarNaJornada(supabase, ctx.telefone, (j) => registrarEnvioNaJornada(j)); }
          catch (e) { console.error('[crm-agente-sdr] jornada (envio):', (e as Error)?.message ?? e); }
        }
        return retorno;
      }
      case 'pausa_ia': return await pausaIa(supabase, input, ctx, id);
      case 'agendar_retorno': return await agendarRetorno(supabase, input, ctx, id);
      case 'temporizador_proxima_turma': {
        // 21/09/2026 (harness do caso Paulo Renato): reprovado por PRAZO, o modelo às vezes chama
        // "próxima turma" em vez do retorno por formatura — e aí a despedida sai sem dizer que a pós
        // é lato sensu, e o lead some do radar como desinteressado. Estudante volta pela FORMATURA.
        if (ctx.ultimaElegibilidade?.motivo === 'REPROVADO_PRAZO') return bloqueioProximaTurmaDeEstudante(id, ctx.soInformar === true);
        return await temporizadorProximaTurma(supabase, input, ctx, id);
      }
      case 'consulta_pos_disponiveis': return await consultaPosDisponiveis(supabase, input, ctx, id);
      case 'atualizar_dados_lead': return await atualizarDadosLead(supabase, input, ctx, id);
      // IA de aula v2 na produção (09/10/2026): a mesma busca do v9 (aulaV2.ts). Import dinâmico: aulaV2
      // puxa pilotoOpenai → agente.ts, e o import estático fecharia um ciclo com este arquivo.
      case 'busca_carreira': {
        const { buscaCarreiraDaAula } = await import('./aulaV2.ts');
        const { buscarLead } = await import('./historico.ts');
        const lead = await buscarLead(supabase, ctx.remotejid);
        return { id, ...(await buscaCarreiraDaAula(supabase, ctx.remotejid, String(input?.perfil ?? ''), ctx.cursoDaAula ?? '', lead)) };
      }
      default: return { resultado: `Tool desconhecida: ${name}`, id };
    }
  } catch (e) {
    // Erro vira tool_result legível — o agente contorna na conversa em vez de travar.
    console.error(`[crm-agente-sdr] tool ${name} falhou:`, e);
    if (name === 'envia_informacoes') {
      return {
        id, cronograma_enviado: false, cronograma_entregue: false, cronograma_status: 'pendente',
        resultado: 'Não foi possível confirmar o envio do material nesta tentativa. Não diga que enviou ou entregou e não prometa envio futuro: esta falha não agendou nova tentativa. Se o lead pedir de novo, o histórico anterior não impede atender o novo pedido.',
      };
    }
    /*
      ⚠️ "Conduza normalmente" é FAIL-OPEN, e para a checagem de elegibilidade isso é o pior
      default possível: a matriz cai (ela usa MODELO_MATRIZ, um modelo PRÓPRIO, que já ficou
      apontando pra um id morto uma vez) e o modelo segue como se o lead fosse apto —
      oferecendo horário e marcando reunião para quem talvez nem possa cursar. É o mesmo
      buraco que `decidirPrazoEstudante` fecha quando falta a data; falha técnica não pode
      reabri-lo por outra porta.
      Aqui a falha é FECHADA: sem checagem, é proibido tratar como apto.
    */
    if (name === 'verificar_compatibilidade_curso') {
      if (ctx.ficha) ctx.compatibilidadeIndisponivel = true;
      return {
        id,
        output: 'FALHA_TECNICA',
        compativel: null,
        pode_cursar: null,
        mensagem_para_lead: null,
        ...(ctx.ficha ? { checagem_em_andamento: false, nova_tentativa_agendada: false } : {}),
        resultado: ctx.ficha ? 'A tentativa de checagem terminou sem resultado por falha técnica. Nenhuma aprovação foi obtida.'
          : `A checagem de compatibilidade NÃO rodou (falha técnica: ${(e as Error).message}).`,
        instrucao: ctx.soInformar ? undefined : ctx.ficha ? INSTRUCAO_FALHA_COMPATIBILIDADE
          : 'É PROIBIDO tratar o lead como apto, dizer que a formação dele atende ou '
          + 'oferecer horário agora. Sem citar erro técnico, diga que vai confirmar a '
          + 'compatibilidade e siga a conversa; tente esta função de novo na próxima rodada.',
      };
    }
    return { resultado: `Erro ao executar ${name}: ${(e as Error).message}. Conduza a conversa normalmente sem citar o erro.`, id };
  }
}

// tool_results no formato que o Claude espera (content = JSON do output, idem n8n).
export function montarToolResults(outputs: Record<string, unknown>[]): any[] {
  return outputs.map((output) => ({
    type: 'tool_result',
    tool_use_id: output.id,
    content: JSON.stringify(output),
  }));
}
