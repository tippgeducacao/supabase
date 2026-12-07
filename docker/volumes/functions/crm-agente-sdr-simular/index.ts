// crm-agente-sdr-simular — HARNESS DE TESTE do agente SDR. Roda o prompt REAL e as
// tools REAIS (os mesmos schemas que o modelo vê em produção) contra um roteiro de
// mensagens do lead, e devolve o transcript: o que o João diria e quais tools chamou.
//
// ⚠️ NADA É ENVIADO AO LEAD e NADA É GRAVADO no histórico de produção:
//   • os tool_results são MOCKADOS aqui (o cenário decide se a matriz aprova, etc.);
//   • não há POST no crm-whatsapp-send, não há insert em cliente_ppg_mensagens_sdr;
//   • o telefone é fictício.
// Serve pra validar COMPORTAMENTO do prompt (ordem da coleta, trava do cronograma,
// encerramentos) sem queimar número, sem custo de WhatsApp e sem esperar debounce.
//
// Uso (POST, header x-followup-key = crm_agente_sdr_config.followup_secret):
//   { "persona": "campanha_direta",
//     "mensagens": ["Quero saber mais sobre a PÓS EM ...", "Carlos, sou med vet"],
//     "mocks": { "compatibilidade": "aprovado" | "reprovado" | "alternativa" } }

// deno-lint-ignore-file no-explicit-any
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3';
import { blocosDoPrompt } from '../crm-agente-sdr/conjuntoPrompt.ts';
import { AGENTE_CAMPANHA_DIRETA } from '../crm-agente-sdr/prompts-campanha-direta.ts';
import { AGENTE_AULA, montarVarsAula } from '../crm-agente-sdr/prompts-aula.ts';
import { toolsDaVez } from '../crm-agente-sdr/toolsDaVez.ts';
import { carregarTools, chamarAgentePrincipal, chamarRouter, executarPedidoPrincipal, montarPedidoPrincipal, MODELO_AGENTE, provedorAnthropicModelo, provedorDeepseek, provedorOpenai } from '../crm-agente-sdr/agente.ts';
import { exigirAcesso } from '../_shared/acesso.ts';
import { semDadosPrivados, type RegistroModelo } from '../crm-agente-sdr/capturaModelo.ts';
import { executarEnsaio, validarPedidoLaboratorio } from './laboratorio.ts';
import { avaliarChamadaCongelada } from './avaliacao.ts';
import { chamarAnthropic } from '../crm-agente-sdr/agente.ts';
import type { DependenciasSimulacao } from './simulacao.ts';
import { type LeituraJev, rotearComJev } from '../crm-agente-sdr/routerJev.ts';
import { carregarDiasSemAtendimento, encontrarFormacao, extrairPrimeiroNome, montarContextoTemporal, montarPerguntaFormacao, notaDoCurso, notaDoNome, renderPrompt } from '../crm-agente-sdr/contexto.ts';
import { comBlocoDaEscola } from '../crm-agente-sdr/escolaGratuita.ts';
import {
  decidirPrazoEstudante,
  instrucaoPerguntarConclusao,
} from '../crm-agente-sdr/elegibilidadeFormatura.ts';
import { humanizarTexto } from '../crm-agente-sdr/saida.ts';
import { limparParaRouter } from '../crm-agente-sdr/historico.ts';
import { gerarFollowup } from '../crm-agente-sdr/followup.ts';
import { contextoAulaPiloto, INSTRUCAO_AULA_PILOTO } from '../crm-agente-sdr/contextoAulaPiloto.ts';
import { INSTRUCAO_RESPOSTA_APROVADA_V2, respostaAprovadaV2 } from '../crm-agente-sdr/objecoesAprovadas.ts';
import { temDorFinanceira } from '../crm-agente-sdr/objecaoFinanceira.ts';
import { contextoSemExigirAprovacao, contextoTemporalV2, FRASE_AGENDA_ETAPA, FRASE_AGENDA_V1, FRASE_AGENDA_V2, INSTRUCAO_TEMPO_V2 } from '../crm-agente-sdr/regrasV2.ts';
import { descricoesPorEtapa, voltaPorEtapa } from '../crm-agente-sdr/promptPorEtapa.ts';
import { chamarFatosDaEtapa, chamarRoteadorDeEtapa, etapaDoRoteador, leituraDoHibrido } from '../crm-agente-sdr/roteadorDeEtapa.ts';
import { modeloOpenaiPermitido } from '../crm-agente-sdr/modelosOpenai.ts';
import { blocoCarreira, carregarCarreiraPorNome } from '../crm-agente-sdr/carreiraPos.ts';
import { contextoEspecialidadeCannabis } from '../crm-agente-sdr/especialidadeCannabis.ts';
import { comAberturaNumero, NOTA_ABERTURA_CONTROLADA } from '../crm-agente-sdr/aberturaTrocaNumero.ts';
import { VERSAO_MEMORIA_HUMANA } from '../crm-agente-sdr/memoriaHumana.ts';
import { fatoDaColeta, proximoPassoDaColeta } from '../crm-agente-sdr/proximoPassoColeta.ts';
import { instrucaoResultadoMaterial } from '../_shared/resultadoEnvioMaterial.ts';
import { horarioDeSlot, retornoComHorario } from '../crm-agente-sdr/horarioNoEnvio.ts';
import { comNotaNoContexto, comNotaParaRouter, notaTrocaDeNumero, sinalInerte } from '../crm-agente-sdr/trocaDeNumero.ts';
import {
  aplicarColetaNaJornada, aplicarDeclaracaoNaJornada, aplicarPerguntasNaJornada, avaliarFicha, declaracaoDeConclusao, bloqueioCronograma, contarObjecaoNaJornada, detectarPedidoDeCronograma,
  INSTRUCAO_TEMPO_FICHA, montarBlocoFicha, ORIENTACAO_NAO_E_FALA, perguntasFeitas, registrarBloqueioNaJornada, registrarEnvioNaJornada, type Jornada,
} from '../crm-agente-sdr/fichaAtendimento.ts';
import { FALTA_CONCLUSAO, fichaDaMemoria, nomeDeGraduacao, oQueFalta, prepararAvaliacao, retornoFaltaDado } from '../crm-agente-sdr/avaliacaoPelaFicha.ts';
import { leadConfirmouConclusao } from '../crm-agente-sdr/confirmacaoPelaConversa.ts';
import { comGanchoDoLote, cursoDaConversa, TITULO_SECAO_GANCHO } from '../crm-agente-sdr/ganchoLote.ts';
import { aberturaDaRodada, aberturaMapaLigada } from '../crm-agente-sdr/aberturaMapa.ts';
import { MARCADOR_CURSO, MARCADOR_NOME, notaDosMarcadores, varsComMarcadores } from '../crm-agente-sdr/prefixoFixo.ts';
import { notaDasAnotacoes } from '../crm-agente-sdr/anotacoesVendedor.ts';
import { bloqueioProximaTurmaDeEstudante, comNomeDoLead, type CtxConversa, executarTool, objecaoPorTipo } from '../crm-agente-sdr/tools.ts';
import { consultarAprovacao, recusaElegibilidade } from '../crm-agente-sdr/elegibilidadeAgendamento.ts';
import { TOOLS_REAIS_NO_TESTE } from '../crm-webchat/modoTeste.ts';
import { blocoConviteAgenda } from '../crm-agente-sdr/contexto.ts';
import { resultadoConfirmacao } from '../crm-agente-sdr/confirmacaoAgendamento.ts';
import { blocoPerguntasRecentes, falasDoLead } from '../crm-agente-sdr/perguntasRecentes.ts';
import { alertaFatoSemFonte } from '../crm-agente-sdr/fatoSemFonte.ts';
import { conferirHorarioDaFerramenta, historicoDeConsultas, type OpcaoAgenda, slotsDoTextoDeAgenda } from '../crm-agente-sdr/travasDeterministicas.ts';
import { alertaSaudacao, garantirSaudacao } from '../crm-agente-sdr/saudacao.ts';
import { passoAulaSemPos, pedidoDePortfolio, resultadoPortfolio } from '../crm-agente-sdr/portfolio.ts';
import { agendaRealNoDia, diagnosticoDoProvedor, disponibilidadeSimulada, executarFollowupSimulado, executarSimulacao, extrairUso, MAX_CARACTERES_SIMULACAO, validarEntradaSimulacao, type AgenteRouter } from './simulacao.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);
// `ferramentas_reais`: número que não existe (DDD 00), então nenhuma leitura casa com lead de produção.
const TELEFONE_SINTETICO = '5500000000000';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-followup-key, x-ppg-sdr-segredo', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

async function autorizado(req: Request): Promise<boolean> {
  // O painel usa o JWT da pessoa; segredos legados continuam só no servidor/n8n.
  if (req.headers.has('Authorization') && !req.headers.has('x-followup-key') && !req.headers.has('x-ppg-sdr-segredo')) {
    try { await exigirAcesso(req, { usuario: true, rpcPermissao: 'is_supervisor_diretor_admin_user' }); return true; }
    catch { return false; }
  }
  const { data } = await supabase.from('crm_agente_sdr_config').select('followup_secret').eq('id', 1).maybeSingle();
  const segredo = data?.followup_secret ?? '';
  if (segredo && req.headers.get('x-followup-key') === segredo) return true;
  // O ensaio do prompt no n8n (01/10/2026) usa a credencial que o n8n já tem: o segredo do desvio
  // (crm_sdr_n8n, cabeçalho x-ppg-sdr-segredo). O simulador não envia nem grava nada em lead.
  const doN8n = req.headers.get('x-ppg-sdr-segredo');
  if (!doN8n) return false;
  const { data: n8n } = await supabase.from('crm_sdr_n8n').select('segredo, ativo').limit(1).maybeSingle();
  return Boolean(n8n?.ativo && n8n?.segredo) && doN8n === n8n!.segredo;
}

// Catálogo + resolução de pós: espelha o executor real (tools.ts), usando as MESMAS
// fontes — a tabela cursos e a RPC fn_sdr_api_resolver_pos_graduacao. É isso que faz o
// teste valer pra "o lead pediu uma pós que não existe".
async function resolverPos(alvo: string): Promise<string> {
  const { data: cursos } = await supabase
    .from('cursos').select('nome').eq('ativo', true).eq('modalidade', 'Pós-Graduação').order('nome');
  const lista = ((cursos ?? []) as { nome: string }[]).map((c) => `- ${c.nome}`).join('\n');
  if (!alvo) {
    return `Pós-graduações ATIVAS da PPG:\n${lista}\nCite só as relevantes (máx. 3-4), sem os prefixos "PÓS |"/"MBA |".`;
  }
  const { data: resolved } = await supabase.rpc('fn_sdr_api_resolver_pos_graduacao', { p_valor: alvo });
  // ⚠️ O resolver ECOA o texto buscado no campo `nome` mesmo quando NÃO acha nada
  // ({"id": null, "nome": "equinos"}). Quem decide é o **id** — é assim que o executor
  // real (tools.ts) faz. Checar o nome dava "achou" pra qualquer coisa e fazia o agente
  // confirmar pós inexistente no teste (falso positivo do harness).
  const cursoId = (resolved as any)?.id ?? null;
  const nomeOficial = String((resolved as any)?.nome ?? '').trim();
  if (!cursoId) {
    return `Não achei uma pós correspondente a "${alvo}". Catálogo ativo:\n${lista}\n` +
      `Confirme com o lead qual dessas ele quer (cite as 2-3 mais próximas, sem os prefixos).`;
  }
  const nomeConversa = nomeOficial.replace(/^p[oó]s\s*\|\s*/i, '').replace(/^mba\s*\|\s*/i, 'MBA ').trim();
  return `Interesse do lead ATUALIZADO para: ${nomeConversa} (nome oficial: ${nomeOficial}). ` +
    `Daqui em diante use "${nomeConversa}" em TODAS as chamadas.`;
}

// Ficha do atendimento simulada: mesma régua pura da produção (fichaAtendimento.ts), estado em
// memória. `mocks.cadastro` = resposta do formulário da LP ("Sou formado em outra área", "Médico
// Veterinário (a)", "Na faculdade do 1º ao 8º período"…); `mocks.botao_cronograma: true` faz a
// 1ª mensagem do lead valer como clique no botão do template.
type FichaSimulada = { jornada: Jornada; cadastro: string | null; inicioRodada: string };

// Retornos plausíveis das tools — texto no MESMO espírito dos executores reais
// (tools.ts), porque é o texto que guia a próxima decisão do modelo.
async function mockTool(nome: string, input: any, mocks: any, ficha: FichaSimulada | null = null, aulaSemPos = false, soInformar = false, regrasV2 = false, nomeLead: string | null = null): Promise<string> {
  // Regras v2 (P3): a resposta aprovada vem antes do replay e do mock genérico, como no executor real (tools.ts).
  if (regrasV2 && nome === 'consulta_objecoes') {
    const mensagem = String(input?.mensagem_lead ?? '');
    const aprovada = respostaAprovadaV2(mensagem, String(input?.tipo_objecao ?? ''), temDorFinanceira(mensagem));
    if (aprovada) {
      if (ficha) ficha.jornada = contarObjecaoNaJornada(ficha.jornada, String(input?.tipo_objecao ?? ''));
      return JSON.stringify({ resposta_objecao: comNomeDoLead(aprovada, nomeLead), instrucao: INSTRUCAO_RESPOSTA_APROVADA_V2 });
    }
  }
  // Replay de conversa real (24/09/2026): `mocks.respostas_reais[tool]` é o que a tool REAL
  // devolveu naquela rodada (agenda, matriz, cronograma…). Se o modelo chamar a mesma tool,
  // recebe o mesmo fato; tool que a rodada real não chamou cai no mock sintético abaixo.
  const real = mocks?.respostas_reais?.[nome];
  // A agenda real só vale para o DIA que a rodada real consultou: o replay roda dias depois e
  // "amanhã" já é outra data. Horário de outro dia contradiz o pedido e o modelo repetia a consulta
  // até esgotar as voltas (duelo de 25/09, silêncio). Dia diferente ⇒ agenda sintética abaixo.
  const agendaDeOutroDia = nome === 'consulta_disponibilidade' && typeof real === 'string'
    && Boolean(input?.data_desejada) && !real.includes(String(input.data_desejada));
  if (agendaDeOutroDia) {
    // Os horários REAIS daquele atendimento, no dia pedido (simulacao.ts, agendaRealNoDia).
    const noDia = agendaRealNoDia(real as string, input);
    if (noDia) return noDia;
  }
  if (typeof real === 'string' && real.trim() && !agendaDeOutroDia) {
    // Mesmo acréscimo do executor real no canário: o próximo passo da coleta (proximoPassoColeta.ts).
    // Aula MVP (sem pós): o executor real troca o passo pelo do portfólio, nos dois modelos.
    if (nome === 'atualizar_dados_lead' && (ficha || aulaSemPos)) {
      if (ficha) ficha.jornada = aplicarColetaNaJornada(ficha.jornada, input ?? {});
      const passo = aulaSemPos ? passoAulaSemPos(input ?? {}) : proximoPassoDaColeta(input ?? {});
      return passo ? `${real} ${passo}` : real;
    }
    // Mesmo acréscimo do executor real no canário: orientação da base não vira fala.
    if (nome === 'consulta_objecoes' && ficha) return `${real} ${ORIENTACAO_NAO_E_FALA}`;
    return real;
  }
  switch (nome) {
    case 'atualizar_dados_lead': {
      if (ficha) ficha.jornada = aplicarColetaNaJornada(ficha.jornada, input ?? {});
      const partes = ['nome', 'formacao', 'tempo_formacao', 'area_atuacao', 'atua_na_area', 'graduacao_concluida', 'possui_pos', 'qual_pos']
        .filter((k) => input?.[k]).map((k) => `${k}="${input[k]}"`);
      const passo = aulaSemPos ? passoAulaSemPos(input ?? {}) : soInformar ? fatoDaColeta(input ?? {}) : ficha ? proximoPassoDaColeta(input ?? {}) : '';
      if (soInformar) return partes.length ? `Registrado no cadastro: ${partes.join(', ')}.${passo ? ` ${passo}` : ''}` : 'Nada a atualizar.';
      return partes.length
        ? `Registrado no cadastro: ${partes.join(', ')}.${passo ? ` ${passo}` : ''} NUNCA comente com o lead que registrou os dados.`
        : 'Nada a atualizar.';
    }
    // ⚠️ Este mock NÃO pode confirmar qualquer curso: a 1ª versão devolvia
    // "Interesse ATUALIZADO para: <o que o modelo pediu>" e o agente, confiando na
    // ferramenta (comportamento CORRETO), dizia "temos sim a pós de equinos" — um
    // falso positivo do harness, não um erro do agente. Aqui usamos o RESOLVER REAL
    // (fn_sdr_api_resolver_pos_graduacao), o mesmo de produção.
    case 'consulta_pos_disponiveis':
      return await resolverPos(String(input?.trocar_para ?? '').trim());
    case 'envia_informacoes': {
      // Horário no envio (horarioNoEnvio.ts): a ficha como estava antes deste envio diz se é reenvio.
      const jaEnviado = Boolean(ficha?.jornada.cronograma?.enviado_em);
      // 10/10/2026: pedido de preço faz o mesmo caminho do cronograma (trava da graduação + PDF).
      // O valor integral vai dentro do cronograma e não volta mais da ferramenta.
      // Ficha: espelho da trava do executor real — sem o dado da coleta o cronograma não sai;
      // bloqueio em turno anterior + lead insistiu ⇒ libera.
      if (ficha) {
        const a = avaliarFicha({ cadastro: ficha.cadastro, jornada: ficha.jornada, inicioRodada: ficha.inicioRodada });
        if (!a.liberaCronograma) {
          if ((ficha.jornada.cronograma?.bloqueado_em ?? '') < ficha.inicioRodada) ficha.jornada = registrarBloqueioNaJornada(ficha.jornada);
          const { id: _id, ...recusa } = bloqueioCronograma('', a, pedidoDePortfolio(input) ? 'portfolio' : 'cronograma');
          return JSON.stringify(recusa);
        }
        // Espelho do executor: o portfólio não conta como "cronograma enviado" na ficha.
        if (!pedidoDePortfolio(input)) ficha.jornada = registrarEnvioNaJornada(ficha.jornada);
      }
      // Aula MVP (28/09/2026): o executor real envia o portfólio (portfolio.ts); o mock devolve
      // o MESMO retorno de envio aceito.
      if (pedidoDePortfolio(input)) {
        const { id: _id, ...retorno } = resultadoPortfolio('', { ok: true });
        return JSON.stringify(retorno);
      }
      // Mesma instrução do executor real depois do aceite ("te enviei o cronograma por aqui"…):
      // sem ela o modelo escrevia "solicitei o envio" só no harness.
      // Ensaio do horário no envio (`mocks.horario_no_envio`): o mesmo retorno do executor real, com o
      // primeiro horário da agenda simulada.
      if (mocks?.horario_no_envio === true && !soInformar) {
        const slot = slotsDoTextoDeAgenda(disponibilidadeSimulada({}, mocks))[0];
        return JSON.stringify(retornoComHorario({ cronograma_enviado: true, cronograma_status: 'aceito' }, {
          reuniaoMarcada: false, formacaoReprovada: false, reenvio: jaEnviado,
          horario: slot ? horarioDeSlot(slot) : null, hojeIso: new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10),
        }));
      }
      return `Cronograma enviado ao lead no WhatsApp (conteudo="${input?.conteudo ?? '?'}"). ${instrucaoResultadoMaterial('aceito', false, { soFatos: soInformar, condicao: ficha ? 'a condição promocional exclusiva' : 'a condição especial que a secretaria liberou hoje' })}`;
    }
    case 'verificar_compatibilidade_curso': {
      // Espelho do executor (tools.ts, 13/10/2026): com a ficha, a conclusão sem confirmação devolve
      // a pergunta em vez de avaliar. Sem isto o simulador aprovava e não reproduzia a pergunta repetida.
      // 07/12/2026 (avaliacaoPelaFicha.ts): a ferramenta grava o que o lead respondeu e decide pela ficha.
      if (ficha) {
        const concluida = ['sim', 'cursando', 'nao'].find((v) => v === String(input?.graduacao_concluida ?? '').trim().toLowerCase());
        ficha.jornada = aplicarColetaNaJornada(ficha.jornada, {
          formacao: concluida === 'nao' ? '' : nomeDeGraduacao(input?.formacao_academica),
          graduacao_concluida: concluida, tempo_formacao: input?.conclusao_graduacao_bruta,
        });
        const dados = prepararAvaliacao(fichaDaMemoria(ficha, ficha.inicioRodada), null, String(input?.curso_interesse ?? ''));
        const falta = oQueFalta(dados, ficha.jornada.coleta?.graduacao);
        if (falta || !dados.input) return JSON.stringify(retornoFaltaDado(falta?.falta ?? FALTA_CONCLUSAO, falta?.pergunta ?? '', soInformar));
        const pergunta = dados.ficha.avaliacao.perguntaConfirmacaoFormacao;
        if (pergunta) return JSON.stringify(retornoFaltaDado(FALTA_CONCLUSAO, pergunta, soInformar));
        if (dados.input.contexto_qualificacao === 'sem_graduacao') {
          return JSON.stringify({ output: 'SEM_GRADUACAO', compativel: false, pode_cursar: false,
            mensagem_para_lead: 'A pós exige graduação concluída. Informe esse requisito ao lead com cordialidade.',
            ...(soInformar ? {} : { mensagem: 'Atendimento em Pausa', status: 'pausado',
              encerramento: { tool: 'pausa_ia', input: { tipo: ficha.jornada.coleta?.atua_na_area === 'sim' ? 'sem_graduacao_na_area' : 'sem_graduacao' } } }) });
        }
        const dataLida = String(input?.conclusao_graduacao ?? '').trim();
        input = { ...dados.input, ...(dados.input.contexto_qualificacao === 'estudante' && dataLida ? { conclusao_graduacao: dataLida } : {}) };
      }
      const m = mocks?.compatibilidade ?? 'aprovado';
      // ⚠️ REPROVA POR PRAZO SEM DEPENDER DO MOCK — espelho do executor real (tools.ts),
      // onde `estudante_fora_do_prazo` é reprovado DETERMINISTICAMENTE pelo input, antes de
      // a matriz rodar. Enquanto isso dependia de `mocks.compatibilidade: 'prazo'`, o
      // default ('aprovado') devolvia "APROVADO" para quem o modelo tinha acabado de
      // classificar como fora do prazo — e o agente, confiando na ferramenta (comportamento
      // CORRETO), oferecia horário. O teste reprovava o agente por culpa do mock: é a
      // 3ª ocorrência dessa armadilha (consulta_pos_disponiveis, e o próprio prazo em
      // 2026-07-16). Régua: o que o executor decide em CÓDIGO, o mock decide igual.
      // ⚠️ Mesmo motivo, 2º ato (2026-08-13, caso Edinara): o executor real agora RELÊ a
      // resposta do lead e devolve PRECISA_DATA_CONCLUSAO quando ela é ambígua ("2 semestre"),
      // mesmo com o modelo mandando "estudante_apto". Sem espelhar isso aqui, o harness
      // aprovaria o cenário ambíguo e o teste diria que está tudo bem.
      const decisao = decidirPrazoEstudante(input ?? {});
      if (decisao.acao === 'pergunta_data') {
        return `PRECISA_DATA_CONCLUSAO. ${instrucaoPerguntarConclusao(decisao.porque)}`;
      }
      if (decisao.acao === 'reprova') {
        return 'REPROVADO_PRAZO. O lead ainda está cursando e conclui DEPOIS da data-limite de ' +
          'elegibilidade. NÃO agende reunião, NÃO diga que a formação atende e NÃO empurre a ' +
          'decisão pro monitor. Este lead NÃO está desinteressado: vai poder cursar quando ' +
          'terminar a graduação. Na MESMA resposta, chame agendar_retorno com tipo="formatura" ' +
          'e meses = quantos meses faltam pra ele concluir (o sistema limita ao teto). NÃO ' +
          'chame pausa_ia. A MENSAGEM AO LEAD É OBRIGATÓRIA e precisa deixar DUAS coisas claras, ' +
          'com as suas palavras: (1) a pós é lato sensu e a matrícula exige a GRADUAÇÃO CONCLUÍDA, ' +
          'então agora ainda não dá; (2) vc vai procurá-lo quando ele estiver terminando o curso. ' +
          'Se vc ofereceu ou combinou algum HORÁRIO de reunião nesta conversa, DESFAÇA de forma ' +
          'explícita ("não vou marcar aquele horário que falei") — senão ele fica esperando a ' +
          'reunião. Nunca mencione a data-limite, "prazo" ou "elegibilidade".';
      }
      if (m === 'reprovado') {
        return 'REPROVADO. A formação do lead não é compatível com esta pós e NÃO há curso alternativo. Encerre com respeito e chame pausa_ia.';
      }
      if (m === 'alternativa') {
        return 'REPROVADO para esta pós (exclusiva de médico veterinário). curso_alternativo: "Gestão de Pessoas e Extensão Rural". Ofereça a alternativa.';
      }
      // `mocks.compatibilidade: 'prazo'` continua aceito por compatibilidade com cenários
      // antigos: reprova pelo prazo sem depender do que a ficha diz.
      if (m === 'prazo') {
        return mockTool('verificar_compatibilidade_curso',
          { ...input, contexto_qualificacao: 'estudante_fora_do_prazo' }, mocks);
      }
      return 'APROVADO. A formação do lead é compatível com a pós de interesse.';
    }
    // ⚠️ Datas FUTURAS calculadas na hora. O mock era fixo em "dia 30/07" e, depois que
    // essa data passou, o agente recebia slots VENCIDOS, reconsultava em loop e nunca
    // agendava — falso negativo do harness (4ª vez que mock estático reprova o agente;
    // antes: consulta_pos_disponiveis e o prazo de formatura). Formato = espelho do
    // executor real (tools.ts): "- 15h de quinta, dia YYYY-MM-DD (vendedor_id:…, nome:…)".
    // ⚠️ UM vendedor só por padrão: desde 2026-08-07 a agenda oferecida é a do DONO do
    // contato (fn_sdr_api_dono_do_contato). mocks.disponibilidade='pool' devolve vários
    // vendedores — é o fallback (dono sem slot na janela) e o webchat, que segue no rodízio.
    // ⚠️ 5ª armadilha (24/09/2026): o mock ignorava data/período e devolvia a tarde para
    // "amanhã de manhã"; a Luna reconsultava com o mesmo input diante da contradição, que a
    // API real não cria. Hoje a janela segue a sdr-api — ver disponibilidadeSimulada.
    case 'consulta_disponibilidade': {
      // Regras v2 (02/12/2026): o mesmo fim de retorno do executor real (tools.ts, textoDisponibilidade).
      const agenda = disponibilidadeSimulada(input, mocks);
      return regrasV2 ? agenda.replace(FRASE_AGENDA_V1, FRASE_AGENDA_V2) : agenda;
    }
    case 'consulta_objecoes': {
      if (ficha) ficha.jornada = contarObjecaoNaJornada(ficha.jornada, String(input?.tipo_objecao ?? ''));
      // Com a ficha, a quebra de TEMPO é a mesma instrução do executor real (com gatilho, sem material).
      if (regrasV2 && input?.tipo_objecao === 'objecao_tempo') return `resposta_objecao: ${JSON.stringify(INSTRUCAO_TEMPO_V2)}`;
      if (ficha && input?.tipo_objecao === 'objecao_tempo') return `resposta_objecao: ${JSON.stringify(INSTRUCAO_TEMPO_FICHA)}`;
      if (ficha) return 'resposta_objecao: "a conversa com o monitor é rápida, uns 10 minutos, e é onde vc vê a condição do primeiro lote promocional". Adapte ao contexto e reconduza pro agendamento. ' + ORIENTACAO_NAO_E_FALA;
      return 'resposta_objecao: "a conversa com o monitor é rápida, uns 15 minutos, e é onde vc vê a condição especial". Adapte ao contexto e reconduza pro agendamento.';
    }
    case 'pausa_ia':
      // Espelha o executor real: tipo="nao_perturbe" arquiva o lead (opt-out).
      return input?.tipo === 'nao_perturbe'
        ? `Atendimento em Pausa e lead ARQUIVADO (opt-out, motivo: ${input?.motivo ?? '-'}). Ele sai de todos os disparos.`
        : `Atendimento em Pausa (motivo: ${input?.motivo ?? '-'}).`;
    case 'temporizador_proxima_turma':
      return 'Recontato agendado para a próxima turma. IA pausada.';
    case 'agendar_retorno': {
      // Formatura: espelho do banco (meses 1..12 × 30 dias). O mock devolvia "3 dias" e o João
      // dizia "te procuro no dia 24/09" a um estudante de 2027 (harness do caso Paulo Renato).
      if (String(input?.tipo ?? '').toLowerCase() === 'formatura') {
        const meses = Math.min(Math.max(Number(input?.meses) || 6, 1), 12);
        const quando = new Date(Date.now() + meses * 30 * 86_400_000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        return `Retorno agendado para ${quando} (${meses} meses), perto de ele concluir a graduação. O lead fica fora dos disparos até lá e o time o retoma. Encerre com cordialidade dizendo que vai chamá-lo quando ele estiver concluindo.`;
      }
      // Espelha o clamp DURO do banco (crm_agente_timer_retorno): 1..7.
      const pedidos = Number(input?.dias ?? 3);
      const aplicados = Math.min(Math.max(Number.isFinite(pedidos) ? pedidos : 3, 1), 7);
      const d = new Date();
      d.setDate(d.getDate() + aplicados);
      const br = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      return `Retorno agendado para ${br} (${aplicados} dia(s))`
        + (aplicados !== pedidos ? ` — o pedido de ${pedidos} dias foi limitado ao teto de 7.` : '')
        + `. O lead fica fora dos disparos até lá e o time o retoma no dia. `
        + `Confirme a data com ele e despeça-se. NÃO chame pausa_ia.`;
    }
    // Espelho do retorno do executor real (tools.ts, confirmarAgendamento). O genérico
    // "Tool executada." deixava o modelo sem data/monitor/link: nos dois braços do A/B de
    // 24/09/2026 a confirmação saiu com "não recebi um link de meet válido" ou em silêncio.
    case 'confirmar_agendamento': {
      const [ano, mes, dia] = String(input?.data_escolhida ?? '').split('-');
      const hora = String(input?.horario_escolhido ?? '').slice(0, 5);
      if (!ano || !mes || !dia || !/^\d{2}:\d{2}$/.test(hora)) return 'Erro ao agendar: data_escolhida (AAAA-MM-DD) e horario_escolhido (HH:MM) são obrigatórios.';
      const semana = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long' }).format(new Date(`${ano}-${mes}-${dia}T12:00:00Z`));
      const monitor = ({ v1: 'Ana', v2: 'Bruno', v3: 'Carla' } as Record<string, string>)[String(input?.vendedor_id ?? '')] ?? 'monitor';
      // Mesmo objeto do executor: `confirmacao` alimenta a confirmação em código do ensaio.
      const confirmacao = { data: `${semana}, ${dia}/${mes}/${ano} às ${hora}`, monitor, link: 'https://meet.google.com/ppg-harness-sim' };
      return JSON.stringify({ resultado: resultadoConfirmacao('harness-agendamento', confirmacao), agendamento_id: 'harness-agendamento', confirmacao });
    }
    default:
      return `Tool ${nome} executada.`;
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  if (!(await autorizado(req))) return json({ error: 'unauthorized' }, 401);

  let entrada;
  let laboratorio: { acao: 'preparar' | 'executar' | 'avaliar_chamada'; pedido?: ReturnType<typeof validarPedidoLaboratorio> } | null = null;
  try {
    const bruto = await req.text();
    if (bruto.length > MAX_CARACTERES_SIMULACAO) return json({ error: 'limite de 200000 caracteres excedido' }, 400);
    const corpo = JSON.parse(bruto);
    // Ensaio do roteador de etapa (roteadorDeEtapa.ts, 03/12/2026): recebe um histórico em texto e devolve o que o
    // roteador de hoje e o roteador de etapa respondem, pelo mesmo caminho da produção. Não grava nem envia nada.
    if (corpo.roteador_etapa) {
      const brutas = Array.isArray(corpo.roteador_etapa.historico) ? corpo.roteador_etapa.historico : [];
      const historico = limparParaRouter(brutas
        .filter((m: any) => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
        .map((m: any) => ({ role: m.role, content: m.content })));
      if (!historico.length) return json({ error: 'roteador_etapa.historico vazio' }, 400);
      let provedorRoteador = provedorOpenai();
      if (!provedorRoteador) return json({ error: 'chave do provedor openai ausente no ambiente' }, 400);
      // O roteador de produção roda no modelo configurado para o lead; o ensaio pode pedir o mesmo modelo.
      if (corpo.roteador_etapa.modelo !== undefined) {
        if (!modeloOpenaiPermitido(corpo.roteador_etapa.modelo)) return json({ error: 'roteador_etapa.modelo não permitido' }, 400);
        provedorRoteador = { ...provedorRoteador, modelo: corpo.roteador_etapa.modelo };
      }
      try {
        // Três leituras do mesmo histórico: o roteador de hoje (intocado), os fatos numa chamada à parte, e a
        // versão que pede tudo na mesma chamada (só para comparar; ela mexe no campo agent).
        const [atual, fatos, junto] = await Promise.all([
          chamarRouter(historico, undefined, provedorRoteador),
          chamarFatosDaEtapa(historico, undefined, provedorRoteador),
          corpo.roteador_etapa.junto === true ? chamarRoteadorDeEtapa(historico, undefined, provedorRoteador) : Promise.resolve(null),
        ]);
        const reuniaoMarcada = typeof corpo.roteador_etapa.reuniao_marcada === 'boolean' ? corpo.roteador_etapa.reuniao_marcada : null;
        const hibrido = leituraDoHibrido(atual, fatos);
        return json({ ok: true, modelo: provedorRoteador.modelo, roteador_atual: atual, fatos, hibrido,
          etapa: etapaDoRoteador(hibrido, { reuniaoMarcada }), ...(junto ? { roteador_de_etapa: junto } : {}) });
      } catch (e) {
        return json({ error: `falha no roteador: ${String((e as Error)?.message ?? e).slice(0, 160)}` }, 502);
      }
    }
    if (corpo.laboratorio) {
      if (!['preparar', 'executar', 'avaliar_chamada'].includes(corpo.laboratorio.acao)) throw new Error('Ação de laboratório inválida.');
      laboratorio = { acao: corpo.laboratorio.acao,
        ...(corpo.laboratorio.acao !== 'preparar' ? { pedido: validarPedidoLaboratorio(corpo.laboratorio.pedido) } : {}) };
      // O rascunho escolhe a persona explicitamente; preparar não faz chamada paga de router.
      corpo.usar_router = false;
    }
    entrada = validarEntradaSimulacao(corpo);
  } catch (e) {
    return json({ error: e instanceof SyntaxError ? 'payload inválido' : (e as Error).message }, 400);
  }

  // Provedor desta simulação: vai como ARGUMENTO de cada chamada (nada de estado global, então
  // duas simulações com provedores diferentes podem rodar ao mesmo tempo sem se misturar).
  let provedorAlternativo = entrada.provedor === 'deepseek' ? provedorDeepseek()
    : entrada.provedor === 'openai' ? provedorOpenai()
    : entrada.modelo_anthropic ? provedorAnthropicModelo(entrada.modelo_anthropic, entrada.esforco) : null;
  if (provedorAlternativo?.formato === 'openai' && entrada.esforco) provedorAlternativo = { ...provedorAlternativo, esforco: entrada.esforco };
  if (provedorAlternativo?.formato === 'openai' && entrada.modelo_openai) provedorAlternativo = { ...provedorAlternativo, modelo: entrada.modelo_openai };
  if (provedorAlternativo?.formato === 'openai' && entrada.raciocinio_encadeado) provedorAlternativo = { ...provedorAlternativo, raciocinio: true, memoriaRaciocinio: new Map() };
  if (entrada.provedor !== 'anthropic' && !provedorAlternativo) {
    return json({ error: `chave do provedor ${entrada.provedor} ausente no ambiente` }, 400);
  }

  if (laboratorio?.acao === 'avaliar_chamada') {
    // Uma decisão sobre o pedido histórico. Não executa tools, não reconstrói contexto
    // com dados atuais e não chama o loop que simula sucessos de ações comerciais.
    try {
      return json(await avaliarChamadaCongelada(laboratorio.pedido!, (pedido) =>
        chamarAnthropic({ ...pedido, model: MODELO_AGENTE, max_tokens: 8192, thinking: { type: 'adaptive' } },
          {}, provedorAlternativo, 90_000)));
    } catch {
      return json({ error: 'Falha na avaliação da chamada; nenhuma ferramenta foi executada.' }, 502);
    }
  }
  if (entrada.modo === 'followup') {
    try {
      // Não passar supabase real: a geração recebe um banco bloqueado e telemetria
      // em memória. Nenhuma função da esteira, elegibilidade, lock ou envio é chamada.
      const provedorFollowup = entrada.cache_followup_developer && provedorAlternativo?.formato === 'openai'
        ? { ...provedorAlternativo, cacheDeveloper: true } : provedorAlternativo;
      const resultado = await executarFollowupSimulado(entrada, { gerar: gerarFollowup, humanizar: humanizarTexto, provedor: provedorFollowup });
      return json({ ...resultado, modelo: resultado.eventos.at(-1)?.modelo ?? provedorAlternativo?.modelo ?? MODELO_AGENTE,
        provedor: resultado.provedorResposta ?? entrada.provedor,
        esforco: provedorAlternativo?.formato === 'openai' ? 'none' : null, memoria_versao: VERSAO_MEMORIA_HUMANA });
    } catch {
      return json({ error: 'falha na simulação de followup; nenhuma ação comercial foi executada' }, 502);
    }
  }

  // Todo estado é local à chamada: NÃO usar atualizarLead/ratchet de banco neste harness.
  const estado = { nome: entrada.nome_lead, formacao: entrada.formacao_academica };
  const fichaSim: FichaSimulada | null = entrada.ficha ? {
    jornada: {},
    cadastro: String(entrada.mocks?.cadastro ?? entrada.formacao_academica ?? '').trim() || null,
    inicioRodada: new Date().toISOString(),
  } : null;
  const aulaPiloto = Boolean(fichaSim && entrada.persona === 'aula' && provedorAlternativo?.nome === 'openai');
  // Slots de cada consulta de agenda simulada deste ensaio (a trava de confirmar/remarcar lê daqui).
  const consultasDoEnsaio: OpcaoAgenda[][] = [];
  let historicoDaVolta: readonly unknown[] = [];
  // Ferramentas reais (29/09/2026): as de CONSULTA (TOOLS_REAIS_NO_TESTE, a mesma lista do modo teste
  // do webchat) vão ao executor real em modoTeste — agenda, catálogo, objeções e matriz de verdade,
  // sem gravar nada (elegibilidade fica só em memória, troca de curso não é salva). O telefone é
  // sintético: nunca casa com lead de produção. Agendar, remarcar, pausar, enviar material e salvar
  // dados continuam simulados; o agendar simulado só passa com a aprovação REAL da matriz.
  const ctxReal: CtxConversa | null = entrada.ferramentas_reais ? {
    telefone: TELEFONE_SINTETICO, remotejid: `${TELEFONE_SINTETICO}@s.whatsapp.net`,
    waAccountId: null, leadId: null, oportunidadeId: null, modoTeste: true, nome: entrada.nome_lead || null,
    // A verificação de compatibilidade lê e grava a ficha deste ensaio (mesmo objeto), nunca o banco.
    ...(fichaSim ? { ficha: { inicioRodada: fichaSim.inicioRodada }, fichaDeTeste: fichaSim } : {}),
    // IA de aula v2: ferramentas só informam (tools.ts, CtxConversa.soInformar).
    ...(entrada.v2 ? { soInformar: true } : {}),
    ...(entrada.prompt === 'luna-v2' ? { regrasV2: true } : {}),
  } : null;
  let chamadaReal = 0;
  const ferramentaReal = async (nome: string, dados: Record<string, unknown>): Promise<string> => {
    try {
      ctxReal!.historicoConversa = historicoDaVolta as CtxConversa['historicoConversa'];
      const { id: _id, ...saida } = await executarTool(supabase, { id: `ensaio-${++chamadaReal}`, name: nome, input: dados }, ctxReal!) as Record<string, unknown>;
      return JSON.stringify({ ...saida, ferramenta_real: true });
    } catch (e) {
      return JSON.stringify({ resultado: `Erro ao executar ${nome}: ${(e as Error).message}`, ferramenta_real: true });
    }
  };
  const aberturaControlada = provedorAlternativo?.nome === 'openai';
  let aberturaPendente = aberturaControlada && Boolean(entrada.troca_de_numero);
  // Espelho do index.ts (canário): o cumprimento da fala do lead é retribuído, uma vez por turno.
  let falaDoTurno: string | undefined;
  let saudouNoTurno = false;
  const blocoDaFicha = () => {
    if (!fichaSim) return undefined;
    const entradaFicha = { cadastro: fichaSim.cadastro, jornada: fichaSim.jornada, inicioRodada: fichaSim.inicioRodada };
    // Espelho da produção (index.ts): na aula do piloto, a ficha vai como FATOS, sem o
    // roteiro comercial ("se aceitar, confirme diretamente…"). Antes de 01/10/2026 o simulador mandava a
    // ficha comercial também na aula, e o ensaio media uma ordem que a produção não dá.
    if (aulaPiloto) return `DADOS COLETADOS (não são um roteiro): ${JSON.stringify(entradaFicha)}`;
    return montarBlocoFicha(entradaFicha, avaliarFicha(entradaFicha));
  };
  let agenteAtual: AgenteRouter = entrada.agente_atual ?? 'agente_validacao';
  const routers: Record<string, unknown>[] = [];
  // Ensaio do prompt por etapa: só o SDR Pós nas regras v2.
  const porEtapaSim = entrada.prompt_por_etapa && entrada.prompt === 'luna-v2' && entrada.persona !== 'aula' && entrada.persona !== 'campanha_direta';
  const etapasDaSimulacao: string[] = [];
  let reprovadoPorPrazo = false;
  const cacheTools = new Map<string, any[]>();
  const toolsDe = async (agente: string) => {
    // As ferramentas do mesmo conjunto do texto: 'luna' = tools-luna.ts para qualquer modelo, como a produção.
    if (!cacheTools.has(agente)) cacheTools.set(agente, await carregarTools(supabase, agente, provedorAlternativo, entrada.prompt));
    return cacheTools.get(agente)!;
  };

  try {
    const dependencias: DependenciasSimulacao = {
      prepararRodada: async (messages, turno) => {
        falaDoTurno = falasDoLead(messages).at(-1);
        saudouNoTurno = false;
        // Cada fala do lead equivale a uma invocação de produção. Só as voltas de
        // ferramentas desse turno compartilham memória, inclusive a correção do canal.
        if (provedorAlternativo?.formato === 'openai' && provedorAlternativo.raciocinio === true) {
          provedorAlternativo = { ...provedorAlternativo, memoriaRaciocinio: new Map() };
        }
        // 16/09/2026: 'aula' abre com o prompt próprio e fecha com o qualificador (igual à
        // campanha direta); o router é consultado como na validação.
        let agente = entrada.persona === 'campanha_direta' ? 'agente_campanha_direta'
          : entrada.persona === 'aula' ? 'agente_aula'
          : entrada.persona === 'qualificador' ? 'agente_qualificador' : 'agente_validacao';
        // TROCA DE NÚMERO (14/09/2026): mesma nota e mesma exceção do ratchet da produção
        // (crm-agente-sdr/index.ts), só na 1ª rodada — depois o João já falou por este número.
        const troca = turno === 1 ? entrada.troca_de_numero : null;
        // Ficha: novo turno = nova rodada (o bloqueio do turno anterior passa a contar como
        // "já perguntou"); o pedido de cronograma do lead fica anotado antes de o modelo falar.
        if (fichaSim) {
          // +5 ms: a marca da pergunta do turno anterior nasce no MESMO milissegundo em que este
          // turno começa (não há espera entre eles no harness) e deixaria de contar como "anterior".
          fichaSim.inicioRodada = new Date(Date.now() + 5).toISOString();
          const ultima = messages[messages.length - 1];
          const textoLead = typeof ultima?.content === 'string' ? ultima.content : '';
          const pedido = detectarPedidoDeCronograma([{ tipo: entrada.mocks?.botao_cronograma === true && turno === 1 ? 'button' : 'text', mensagem: textoLead }]);
          if (pedido) {
            fichaSim.jornada = { ...fichaSim.jornada, cronograma: { ...(fichaSim.jornada.cronograma ?? {}), pedido_em: new Date().toISOString(), pedido_por: pedido } };
          }
          // As perguntas feitas são marcadas DEPOIS da fala do João (deps.aoResponder), como na produção.
        }
        const notaTroca = troca ? notaTrocaDeNumero(
          { ...sinalInerte('conta-atual-simulada', 1, 'trocou'), trocou: true, contaAnterior: 'conta-anterior-simulada',
            gapMin: troca.gap_min ?? 90,
            templateAtual: troca.template ? { nome: null, conteudo: troca.template, em: new Date().toISOString() } : null },
          { atual: troca.conta_atual ? { id: 'conta-atual-simulada', persona: 'qualificador', nome: troca.conta_atual, numero_display: null } : null,
            anterior: troca.conta_anterior ? { id: 'conta-anterior-simulada', persona: 'qualificador', nome: troca.conta_anterior, numero_display: null } : null },
          { agendado: troca.agendado, aberturaControlada },
        ) : null;
        const ratchetIgnorado = Boolean(notaTroca) && !troca?.agendado;
        if (entrada.usar_router) {
          const anterior = agenteAtual;
          const campanha = entrada.persona === 'campanha_direta';
          // Espelha a promoção da campanha: sem nome+formação, permanece na coleta.
          const consultar = !campanha || (anterior !== 'agente_qualificador' && Boolean(estado.nome.trim() && estado.formacao.trim()));
          let decidiu = anterior;
          let fallback = false;
          let usoRouter: Record<string, number> = {};
          let modeloRouter = MODELO_AGENTE;
          const jev: { leitura?: LeituraJev } = {};
          if (consultar) {
            try {
              // Mesmo caminho da produção (routerJev.ts); sem `router_jev` é o chamarRouter puro.
              const historicoRouter = limparParaRouter(comNotaParaRouter(messages, notaTroca));
              decidiu = await rotearComJev(historicoRouter, entrada.router_jev, () => chamarRouter(historicoRouter, (resposta) => {
                usoRouter = extrairUso(resposta.usage);
                modeloRouter = resposta.model ?? MODELO_AGENTE;
              }, provedorAlternativo), { nota: notaTroca, aoLerJev: (l) => { jev.leitura = l; } });
            } catch {
              fallback = true;
            }
          }
          agenteAtual = anterior === 'agente_qualificador' && !ratchetIgnorado ? anterior : decidiu;
          agente = campanha && agenteAtual === 'agente_validacao' ? 'agente_campanha_direta'
            : entrada.persona === 'aula' && agenteAtual === 'agente_validacao' ? 'agente_aula' : agenteAtual;
          routers.push({ turno, anterior, decidiu, efetivo: agenteAtual, consultado: consultar, fallback,
            ...(notaTroca ? { troca_numero: true, ratchet_ignorado: ratchetIgnorado } : {}),
            ...(consultar ? { modelo: jev.leitura?.decidiu_sozinho ? 'jev' : modeloRouter, usage: usoRouter } : {}),
            ...(jev.leitura ? { jev: jev.leitura } : {}) });
        }
        // Regras v2: campanha e aula da v2 vêm do conjunto (blocosDoPrompt('luna-v2')); ausentes = as de sempre.
        const textos = blocosDoPrompt(entrada.prompt);
        const promptBase = agente === 'agente_campanha_direta' ? textos.campanha ?? AGENTE_CAMPANHA_DIRETA
          : agente === 'agente_aula' ? (entrada.v2?.persona ?? textos.aula ?? AGENTE_AULA)
          : agente === 'agente_qualificador' ? blocosDoPrompt(entrada.prompt).qualificador : blocosDoPrompt(entrada.prompt).validacao;
        // Persona aula: as vars da aula (quando ocorre, link, pós vinculada) vêm do objeto
        // `aula` da entrada; o curso do lead é a pós vinculada, vazia quando a aula não tem pós.
        const varsAula = entrada.aula ? montarVarsAula(entrada.aula) : {};
        const cursoDoLead = entrada.aula ? (varsAula.curso_interesse_original ?? '') : entrada.curso;
        const vars = {
          ...varsAula,
          nome: extrairPrimeiroNome(estado.nome),
          curso_interesse_original: cursoDoLead,
          // Espelho do index.ts: o curso como se fala, para a abertura da Luna.
          curso_com_artigo: cursoDaConversa(cursoDoLead),
          pergunta_formacao: montarPerguntaFormacao(encontrarFormacao(estado.formacao)),
        };
        // Ensaio da chave cache_prefixo_fixo: o mesmo caminho do index.ts da produção.
        const marcadores = entrada.cache_prefixo_fixo ? { nome: vars.nome, curso_com_artigo: vars.curso_com_artigo } : null;
        let promptAgente = renderPrompt(promptBase, marcadores ? varsComMarcadores(vars) : vars);
        // Mesma escolha da produção (index.ts → comBlocoDaEscola): quem já está na Escola
        // recebe o aviso, não o convite. Sem isto o caso Leandro (2026-09-11) não é testável.
        if (entrada.esta_na_escola) promptAgente = comBlocoDaEscola(promptAgente, true);
        // 13/11/2026: o laboratório também respeita PRESENTE_ESCOLA_ATIVO. Anexar o bloco
        // cru reativava a promoção nos ensaios, apesar de ela estar desligada na produção.
        else if (!entrada.sem_presente_escola) promptAgente = comBlocoDaEscola(promptAgente, false);
        if (entrada.prompt_extra) promptAgente += `\n\n${entrada.prompt_extra}`;
        // agente_aula ainda não tem linha própria em lista_tools_claude: usa as tools da
        // validação (que já incluem atualizar_dados_lead), como o PRD prevê.
        // Prompt por etapa: as mesmas ferramentas em toda etapa (as do fechamento, que incluem criar e remarcar).
        const agenteTools = porEtapaSim ? 'agente_qualificador' : entrada.agente_override || (agente === 'agente_aula' ? 'agente_validacao' : agente);
        // Fechamento do número de anúncio: a MESMA regra da produção (toolsDaVez.ts), sem
        // repetir a atualizar_dados_lead quando o qualificador já a tem.
        const fechamentoCampanha = !!entrada.usar_router && !entrada.agente_override
          && entrada.persona === 'campanha_direta' && agente === 'agente_qualificador';
        const tools = agente === 'agente_aula' && entrada.v2?.ferramentas
          ? entrada.v2.ferramentas.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters, ...(t.strict ? { strict: true } : {}) }))
          : await toolsDaVez(toolsDe, agenteTools, fechamentoCampanha);
        // Canário: gancho do primeiro lote + CONVITE DE AGENDA, como em crm-agente-sdr/index.ts.
        const promptFinal = fichaSim && !aulaPiloto ? comGanchoDoLote(promptAgente, marcadores ? { nome: MARCADOR_NOME, curso: MARCADOR_CURSO } : { nome: vars.nome, curso: vars.curso_interesse_original }).prompt : promptAgente;
        // Mapa da pós: a MESMA função e a mesma condição da produção (index.ts, "Conhecer a pessoa antes do convite").
        // Sem telefone no ensaio, vale a chave geral `abertura_mapa`.
        let promptDaRodada = promptFinal;
        let blocoDoMapa = '';
        if (agente === 'agente_validacao' && fichaSim && !aulaPiloto && !entrada.v2 && promptFinal.includes(TITULO_SECAO_GANCHO)
          && await aberturaMapaLigada(supabase, null)) {
          const abertura = await aberturaDaRodada(supabase, { prompt: promptFinal, curso: vars.curso_interesse_original,
            lead: { jornada: fichaSim.jornada }, historico: () => messages });
          promptDaRodada = abertura.prompt;
          blocoDoMapa = abertura.bloco;
        }
        // Dias fechados só com as ferramentas REAIS: a agenda simulada (simulacao.ts) não os conhece e
        // ofereceria horário num dia que o contexto diz estar sem atendimento.
        const diasFechados = ctxReal ? await carregarDiasSemAtendimento(supabase) : [];
        const temporal = montarContextoTemporal(diasFechados);
        const contextoBase = comNotaNoContexto((entrada.prompt === 'luna-v2' ? contextoTemporalV2(temporal) : temporal) + notaDoNome(vars.nome) + notaDoCurso(vars.curso_interesse_original)
          + (provedorAlternativo?.nome === 'openai' ? contextoEspecialidadeCannabis(vars.curso_interesse_original) : '')
          + (aberturaControlada ? '\n\n' + NOTA_ABERTURA_CONTROLADA : '')
          + (marcadores ? notaDosMarcadores(marcadores) : '')
          + (entrada.anotacoes_vendedor ? notaDasAnotacoes({ data_agendamento: entrada.anotacoes_vendedor.data || null,
            resumo_reuniao: entrada.anotacoes_vendedor.resumo, objecoes_apresentadas: entrada.anotacoes_vendedor.objecoes }, 'Amanda') : ''), notaTroca);
        // Agentes V2: o conhecimento da pós chega como dado (bloco CARREIRA, tabela sdr_carreira_pos).
        const carreira = entrada.v2 && entrada.aula?.curso_nome
          ? blocoCarreira(await carregarCarreiraPorNome(supabase, entrada.aula.curso_nome), entrada.aula.curso_nome) : '';
        const contextoFinal = aulaPiloto ? contextoBase + contextoAulaPiloto(entrada.aula, new Date(), { semFichaAntiga: Boolean(entrada.v2) }) + carreira
          : fichaSim ? `${contextoBase}\n\n${blocoConviteAgenda(undefined, diasFechados, entrada.prompt === 'luna-v2')}${blocoDoMapa}` : contextoBase;
        return { agente: agenteTools, promptAgente: promptDaRodada, contextoTemporal: contextoFinal, tools, comFicha: Boolean(fichaSim),
          ...(aulaPiloto ? { instrucaoFicha: textos.instrucaoAula ?? INSTRUCAO_AULA_PILOTO } : {}) };
      },
      chamarPrincipal: (opts: Parameters<typeof chamarAgentePrincipal>[0]) => {
        // Prompt por etapa: o mesmo caminho da produção (index.ts), relido a cada volta.
        if (porEtapaSim && opts.tools.length) {
          // A agenda simulada devolve a frase da v2; no prompt por etapa o horário não exige formação aprovada.
          const messages = JSON.parse(JSON.stringify(opts.messages).split(JSON.stringify(FRASE_AGENDA_V2).slice(1, -1)).join(JSON.stringify(FRASE_AGENDA_ETAPA).slice(1, -1)));
          const volta = voltaPorEtapa(messages, {
            reuniaoMarcada: JSON.stringify(messages).includes('agendamento_id'), cursoComArtigo: cursoDaConversa(entrada.curso) });
          etapasDaSimulacao.push(volta.leitura.etapa);
          opts = { ...opts, messages, promptAgente: volta.promptAgente, porEtapa: { bloco: volta.bloco }, tools: descricoesPorEtapa(opts.tools),
            contextoTemporal: contextoSemExigirAprovacao(opts.contextoTemporal),
            contextoFicha: [volta.checkpoint, opts.contextoFicha?.includes('[PERGUNTAS') ? opts.contextoFicha.slice(opts.contextoFicha.indexOf('[PERGUNTAS')) : ''].filter(Boolean).join('\n\n') };
        }
        return chamarAgentePrincipal({ ...opts, provedor: provedorAlternativo, conjunto: entrada.prompt,
        ...(entrada.v2 && entrada.persona === 'aula' ? { regrasSubstitutas: entrada.v2.regras } : {}) });
      },
      humanizar: humanizarTexto,
      prepararFala: texto => {
        if (aberturaPendente) {
          aberturaPendente = false;
          return comAberturaNumero(texto, 0);
        }
        if (!fichaSim || saudouNoTurno) return texto;
        saudouNoTurno = true;
        return garantirSaudacao(texto, falaDoTurno).texto;
      },
      // Mesma composição da produção: ficha + perguntas já feitas, derivadas do histórico da volta.
      fichaDaVolta: (messages) => {
        historicoDaVolta = messages; // a conversa até esta volta, para as objeções por tipo
        // Espelho da produção (index.ts): declaração explícita de conclusão no histórico vale como coleta.
        // 13/10/2026: o "sim" à pergunta de conclusão também vale, quando o ensaio liga a regra.
        if (fichaSim && !fichaSim.jornada.coleta?.graduacao_concluida && (declaracaoDeConclusao(falasDoLead(messages))
          || (entrada.formacao_sim_pela_conversa && leadConfirmouConclusao(messages)))) {
          fichaSim.jornada = aplicarDeclaracaoNaJornada(fichaSim.jornada);
        }
        const base = blocoDaFicha();
        return base
          ? [base, blocoPerguntasRecentes(messages), alertaFatoSemFonte(falasDoLead(messages).at(-1)), alertaSaudacao(falaDoTurno)]
            .filter(Boolean).join('\n\n')
          : undefined;
      },
      aoResponder: (texto) => {
        if (!fichaSim) return;
        const entradaFicha = { cadastro: fichaSim.cadastro, jornada: fichaSim.jornada, inicioRodada: fichaSim.inicioRodada };
        const marcas = perguntasFeitas(entradaFicha, avaliarFicha(entradaFicha), texto);
        if (marcas.length) fichaSim.jornada = aplicarPerguntasNaJornada(fichaSim.jornada, marcas);
      },
      mockTool: async (nome, input) => {
        const dados = input as Record<string, unknown>;
        // Ensaio das objeções por tipo (`mocks.objecoes_por_tipo`): a mesma função do executor real, lendo a tabela
        // sdr_objecoes de verdade (só leitura) com a conversa deste ensaio. Sem linha para a objeção, segue o mock.
        if (entrada.mocks?.objecoes_por_tipo === true && nome === 'consulta_objecoes' && entrada.prompt === 'luna-v2' && !entrada.v2) {
          const porTipo = await objecaoPorTipo(supabase, dados, String(dados?.tipo_objecao ?? ''), {
            telefone: '5500000000000', remotejid: '5500000000000@s.whatsapp.net', waAccountId: null, leadId: null, oportunidadeId: null,
            nome: estado.nome || null, regrasV2: true, // As consultas de agenda deste ensaio entram como no histórico real (slots_raw): é delas que sai o horário oferecido.
            historicoConversa: [...historicoDaVolta, ...historicoDeConsultas(consultasDoEnsaio.slice(-3))] as any,
          } as CtxConversa);
          if (porTipo) {
            if (fichaSim) fichaSim.jornada = contarObjecaoNaJornada(fichaSim.jornada, String(dados?.tipo_objecao ?? ''));
            return JSON.stringify(porTipo);
          }
        }
        // Canário (29/09/2026): a mesma trava da produção (travasDeterministicas.ts) — agenda/remarca
        // só com um slot que as consultas simuladas deste ensaio ofereceram.
        if (fichaSim && (nome === 'confirmar_agendamento' || nome === 'remarcar_agendamento')) {
          const trava = conferirHorarioDaFerramenta(dados, historicoDeConsultas(consultasDoEnsaio.slice(-3)),
            { vendedorObrigatorio: nome === 'confirmar_agendamento' });
          if (!trava.ok) return JSON.stringify({ resultado: trava.mensagem, trava: trava.motivo, agendamento_id: null });
        }
        // Espelho do executor real: reprovado por PRAZO não entra em "próxima turma".
        if (nome === 'temporizador_proxima_turma' && reprovadoPorPrazo) {
          const { id: _id, ...recusa } = bloqueioProximaTurmaDeEstudante('', Boolean(entrada.v2));
          return JSON.stringify(recusa);
        }
        // Com a matriz real, o agendar simulado exige a aprovação que ela deu neste ensaio (como a produção).
        if (ctxReal && nome === 'confirmar_agendamento') {
          const aprovacao = await consultarAprovacao(supabase, ctxReal, dados.curso_escolhido);
          if (!aprovacao.aprovada) {
            const { id: _id, ...recusa } = recusaElegibilidade('ensaio', aprovacao.motivo) as Record<string, unknown>;
            return JSON.stringify(recusa);
          }
        }
        const real = Boolean(ctxReal && TOOLS_REAIS_NO_TESTE.has(nome));
        const resposta = real
          ? await ferramentaReal(nome, dados)
          : await mockTool(nome, dados, entrada.mocks, fichaSim, entrada.persona === 'aula' && !entrada.aula?.curso_nome, Boolean(entrada.v2), entrada.prompt === 'luna-v2', estado.nome || null);
        // A ficha simulada conta a objeção como o mock contava (o executor real grava no lead, que aqui não existe).
        if (real && nome === 'consulta_objecoes' && fichaSim) fichaSim.jornada = contarObjecaoNaJornada(fichaSim.jornada, String(dados?.tipo_objecao ?? ''));
        if (nome === 'consulta_disponibilidade') consultasDoEnsaio.push(slotsDoTextoDeAgenda(resposta));
        // O horário que o envio do cronograma ofereceu também vale para criar a reunião (horarioNoEnvio.ts).
        if (nome === 'envia_informacoes' && resposta.includes('"slots_raw"')) consultasDoEnsaio.push(slotsDoTextoDeAgenda(resposta));
        if (nome === 'verificar_compatibilidade_curso') reprovadoPorPrazo = resposta.startsWith('REPROVADO_PRAZO') || resposta.includes('"output":"REPROVADO_PRAZO"');
        if (nome === 'atualizar_dados_lead') {
          if (typeof dados?.nome === 'string') estado.nome = dados.nome;
          if (typeof dados?.formacao === 'string') estado.formacao = dados.formacao;
        }
        return resposta;
      },
    };
    if (laboratorio) {
      if (laboratorio.acao === 'preparar') {
        const messages = [...entrada.historico_inicial, { role: 'user' as const, content: entrada.mensagens[0] }];
        const rodada = await dependencias.prepararRodada(messages, 1);
        const { pedido, origens } = montarPedidoPrincipal({ ...rodada, tools: rodada.tools as any[], messages, contextoFicha: dependencias.fichaDaVolta?.(messages), conjunto: entrada.prompt });
        return json({ ok: true, pedido: semDadosPrivados(pedido), origens, agente: rodada.agente, provedor: entrada.provedor });
      }
      const capturas: RegistroModelo[] = [];
      const resultado = await executarEnsaio(laboratorio.pedido!, entrada, dependencias,
        (p) => executarPedidoPrincipal({ ...p, model: MODELO_AGENTE, max_tokens: 8192, thinking: { type: 'adaptive' } }, {
          provedor: provedorAlternativo, observarModelo: (r) => { capturas.push(r); },
        }));
      return json({ ...resultado, capturas, provedor: entrada.provedor, ferramentas_reais: entrada.ferramentas_reais ? [...TOOLS_REAIS_NO_TESTE] : [] });
    }
    const resultado = await executarSimulacao(entrada, dependencias);
    return json({
      ...resultado, modelo: resultado.chamadas.at(-1)?.modelo ?? provedorAlternativo?.modelo ?? MODELO_AGENTE, provedor: entrada.provedor, esforco: provedorAlternativo?.esforco ?? null,
      raciocinio_encadeado: provedorAlternativo?.formato === 'openai' && provedorAlternativo.raciocinio === true,
      usar_router: entrada.usar_router, routers, memoria_versao: VERSAO_MEMORIA_HUMANA,
      ...(porEtapaSim ? { prompt_por_etapa: true, etapas: etapasDaSimulacao } : {}),
      ferramentas_reais: entrada.ferramentas_reais ? [...TOOLS_REAIS_NO_TESTE] : [],
      ...(fichaSim ? { ficha: { cadastro: fichaSim.cadastro, jornada: fichaSim.jornada } } : {}),
    });
  } catch (e) {
    // Não devolver body cru de falha da API nem histórico/credenciais em logs.
    const diagnostico = diagnosticoDoProvedor(e);
    return json({ error: 'falha na simulação; nenhuma ação comercial foi executada', ...(diagnostico ? { diagnostico_provedor: diagnostico } : {}) }, 502);
  }
});
