// crm-agente-sdr — agente SDR "João" portado do n8n ("SDR v9.0 multi-agent Claude").
// Recebe o relay do crm-whatsapp-webhook (mesmo payload do CRM_N8N_INBOUND_URL),
// acumula mensagens em buffer Postgres, roteia validação×qualificador (ratchet),
// roda o loop agêntico (Sonnet + thinking + tools) e responde humanizado em chunks.
//
// Pipeline (espelho do fluxo principal do n8n):
//   guards (inbound, /excluirdados, iniciar_atendimento, pausa_ia)
//   → mídia (transcrição/análise Gemini) → buffer + lock por remotejid
//   → drain: persiste user msg → router (ratchet) → loop Claude/tools → chunks.
// Responde 200 imediatamente (o relay do gateway tem timeout de 10s) e processa
// em background via EdgeRuntime.waitUntil.

// ─────────────────────────────────────────────────────────────────────────────
// 🧭 MAPA DE LEITURA (29/09/2026) — para quem vem do n8n
// O arquivo está na ordem "ferramentas primeiro, fluxo depois". Para seguir o caminho de
// UMA mensagem do lead, leia de BAIXO para CIMA — procure os cabeçalhos "═══ NÓ".
//
//   NÓ 1  TRIGGER ......... Deno.serve (fim do arquivo)            n8n: Webhook
//   NÓ 3  GATES ........... Deno.serve, "Guards de entrada"        n8n: IFs antes de tudo
//   NÓ 2  BUFFER / ESPERA . processarInbound                       n8n: Wait + Redis
//   NÓ 4  CONTEXTO ........ rodadaAgente, começo                   n8n: Set / Postgres
//   NÓ 6  ROUTER .......... rodadaAgente, "persona"                n8n: Switch (validação × qualificador)
//   NÓ 7  PERSONA ......... rodadaAgente, renderPrompt             n8n: qual AI Agent
//   NÓ 8  LOOP DA IA ...... rodadaAgente, "for (let rodada"        n8n: AI Agent
//   NÓ 4b FICHA ........... dentro do loop, 1ª volta               estado do que o lead já disse
//   NÓ 5  HISTÓRICO ....... carregarHistorico (historico.ts)       n8n: memória do agente
//   NÓ 9  TOOLS ........... executarTool (tools.ts)                n8n: sub-workflows
//   NÓ 10 SAÍDA ........... enviarResposta (saida.ts)              n8n: humanizar + enviar
//   NÓ 11 TELEMETRIA ...... tel.registrar(...) em todo lugar       n8n: aba Executions
//
// Os números são os mesmos de docs/Agente SDR — Mapa de execução.md (a ordem de execução é a
// da tabela acima). Símbolos de TypeScript (await, ?., ??, =>, `${}`) estão explicados em
// docs/aprender-typescript-com-o-agente.md.
// ─────────────────────────────────────────────────────────────────────────────
// deno-lint-ignore-file no-explicit-any
import { cortar } from './textoSeguro.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3';
import { exigirAcesso, iguaisEmTempoConstante, respostaAcessoNegado } from '../_shared/acesso.ts';
import { pausaVigente } from './pausa.ts';
import { blocosDoPrompt, type ConjuntoPrompt } from './conjuntoPrompt.ts';
import { conjuntoDaRodada, contextoTemporalV2, entradaSemParcela, semReguaDeFormatura, textoDaMensagem } from './regrasV2.ts';
import { blocosCortados, CHAVE_PROMPT_ENXUTO, situacoesDaConversa } from './corteDoPrompt.ts';
import { CHAVE_HORARIO_NO_ENVIO } from './horarioNoEnvio.ts';
import { CHAVE_LIGACAO_VIRA_REUNIAO } from './ligacaoViraReuniao.ts';
import { executarAudioDeAbertura, MOTIVO_CONVITE_NAO_CABE, prepararAudioDeAbertura } from './audioDeAbertura.ts';
import { executarAudioDaEscola } from './audioDaEscola.ts';
import { CHAVE_QUEBRA_DO_VALOR, classificarPedidoDaRodada, decidirPedidoDeValor, falaProntaDoRetorno, leadDescartouHoje, levaTemMaisQueOPedido, type PedidoDaRodada, perguntaDeFormacaoQueFalta } from './pedidoDeValor.ts';
import { agenteDaEtapa, CHAVE_ETAPA_SEM_ROTEADOR, CHAVE_PERGUNTA_DE_FORMACAO, CHAVE_PROMPT_POR_ETAPA, descricoesPorEtapa, perguntaProntaDaFicha, voltaPorEtapa } from './promptPorEtapa.ts';
import { AGENTE_RECONTATO, montarDossieRecontato } from './prompts-recontato.ts';
import { CHAVE_FALTA_PELO_FUNIL, dossieDaFalta, reuniaoQueFaltou, type DossieDaFalta } from './quemFaltou.ts';
import { CHAVE_RECONTATO_POR_ETAPA, contextoDoRecontato, etapaDeQuemTeveReuniao } from './recontatoPorEtapa.ts';
import { AGENTE_CAMPANHA_DIRETA } from './prompts-campanha-direta.ts';
import { AGENTE_AULA, type AulaParaPrompt, montarVarsAula, semCertificadoAntesDoFim } from './prompts-aula.ts';
import { AULA_V2_ABERTURA, AULA_V2_REGRAS, varsAulaV2 } from './prompts-aula-v2.ts';
import { aulaV2Ligada, contextoAulaV2, toolsDaAulaV2 } from './aulaV2.ts';
import { comBlocoDaEscola, comLinkPedido, comPresenteNaDespedida, jaTemOPresente, LINK_ESCOLA_GRATUITA } from './escolaGratuita.ts';
import { CHAVE_DESPEDIDA_COM_PLATAFORMAS, comPlataformasNaDespedida } from './despedidaComPlataformas.ts';
import { CHAVE_FORA_DO_ASSUNTO, comForaDoAssunto } from './foraDoAssunto.ts';
import { criarPerguntaUnica } from './perguntaUnicaDaRodada.ts';
import { motivoSemIa, pausarEmbaixador, SKIP_EMBAIXADOR } from '../_shared/embaixadorSemIa.ts';
import { encerramentoDeclarado, incompativelSemFato, INSTRUCAO_POS_PASSAGEM, motivoDoEncerramento, posExclusivaDaConversa, posReprovadaDaConversa, respostaDoEncerramento, toolConcluida, type Encerramento } from './encerramento.ts';
import {
  AVISO_CONFIRMACAO_ENTREGUE, confirmacaoDaReuniao, repeteConfirmacao, textoConfirmacaoAgendamento, textoHorarioTravado, type ConfirmacaoAgendamento,
} from './confirmacaoAgendamento.ts';
import { blocoPerguntasRecentes, falasDoLead } from './perguntasRecentes.ts';
import { AVISO_CONSULTA_REPETIDA, MemoriaDeConsultas } from './consultaRepetida.ts';
import { alertaFatoSemFonte } from './fatoSemFonte.ts';
import { alertaSaudacao, garantirSaudacao } from './saudacao.ts';
import { comContinuidadeWebchat } from './continuidadeWebchat.ts';
import { carregarDiasSemAtendimento, extrairPrimeiroNome, montarContextoTemporal, montarPerguntaFormacao, notaDoCurso, notaDoNome, renderPrompt } from './contexto.ts';
import { encontrarFormacao } from './formacaoReconhecida.ts';
import { atualizarAgenteComRatchet, atualizarLead, avaliarFimDoHistorico, comEntradaAposAtendente, buscarLead, carregarHistorico, comEntradaPendente, criarLead, excluirDadosLead, gravarMensagem, limparParaRouter, sanitizarHistorico } from './historico.ts';
import { carregarTools, chamarAgentePrincipal, chamarRouter, provedorOpenai, type MetadadosRespostaRouter, type ProvedorIA } from './agente.ts';
import { type CtxConversa, executarTool, montarToolResults } from './tools.ts';
import { carregarStatusMateriais } from './envioMateriais.ts';
import {
  aplicarDeclaracaoNaJornada, carregarFicha, declaracaoDeConclusao, detectarPedidoDeCronograma, marcarPerguntasDaFicha, registrarNaJornada,
} from './fichaAtendimento.ts';
import { comGanchoDoLote, cursoDaConversa, TITULO_SECAO_GANCHO } from './ganchoLote.ts';
import { MARCADOR_CURSO, MARCADOR_NOME, notaDosMarcadores, varsComMarcadores } from './prefixoFixo.ts';
import { notaDasAnotacoes, reuniaoComAnotacao } from './anotacoesVendedor.ts';
import { CHAVE_CONVERSA_NO_SITE, falasNoSite, notaDaConversaNoSite } from './conversaNoSite.ts';
import { fichaDoLeadNaRodada } from './fichaDoLead.ts';
import { aberturaDaRodada, aberturaMapaLigada } from './aberturaMapa.ts';
import { coletaFatoAntesDoConviteLigada } from './proximoPassoColeta.ts';
import { escolheuHorarioOfertado } from './agendaEscolhida.ts';
import { CHAVE_HORARIO_ESCOLHIDO, decidirFalaDoHorarioEscolhido } from './horarioEscolhido.ts';
import { cursoDaAbertura, semAberturaSobrando } from './travaAbertura.ts';
import { conferirFala, type CotaDaTrava, type VereditoDaFala } from './travasDaFala.ts';
import { conferirVezDaEquipe, equipeEmConversa, equipeFalouDesdeEm, MOTIVO_VEZ_DA_EQUIPE, ultimasMensagens, vendedorRespondeuOLead } from './vendedorNaConversa.ts';
import { carregarPersonaDoNumero, CHAVE_NOME_DO_AGENTE, comNomeDoAgente, ehPersonaPadrao, leadSeChamaJoao, notaDoNomeDoAgente } from './nomeDoAgente.ts';
import { carregarQuemIndicou, CHAVE_QUEM_INDICOU, notaQuemIndicou } from './quemIndicou.ts';
import { cadastroProprioSemPos, cursoDoCadastroParaFala, fichaSemPos, NOTA_PORTFOLIO_ENVIADO, NOTA_SEM_POS, NOTA_SEM_POS_CADASTRO, portfolioJaEnviado, posDoCadastroDefinida, recusaDaIndicacao } from './indicacaoPortfolio.ts';
import { enviarPortfolio, falaDepoisDoPortfolioSemPos } from './portfolio.ts';
import { carregarFusoDoLead, notaDoFuso } from './fusoDoLead.ts';
import { apoioDe } from './provedorDeApoio.ts';
import { chamarHorariosOferecidos, CHAVE_TRAVA_HORARIO_LIDA, ofertaNoLugarDoSilencio } from './horarioOferecido.ts';
import { atendenteFalouHaPouco, chaveDeEnsaioLigada, FALA_PARA_ROBO, jaAguardandoRobo, loteSoDeRespostaAutomatica } from './respostaAutomatica.ts';
import { ehComandoLimpar, ehTelefoneDeTeste, limparConversaDeTeste, limpoEm } from './limparTeste.ts';
import { carregarDesvioN8n, type DesvioN8n, vaiParaN8n } from '../_shared/desvioN8n.ts';
import {
  autorizarN8n, ctxDeJson, ctxParaJson, ehAcaoN8n, executarFerramentaPeloN8n, itensDoLoteN8n,
  mesmoTelefone, payloadDaMensagem, provedorPeloN8n, segredoDoPedido, tratarMidiaN8n,
} from './rotasN8n.ts';
import { respostaJev } from './jev.ts';
import { blocoConviteAgenda } from './contexto.ts';
import { prepararMensagem } from './midia.ts';
import { persistirEntradasDoLote, registrarEntrada } from './historicoEntradaPausa.ts';
import { aguardarAudiosDoHistorico, contarAudiosPendentes } from './sincronizacaoAudio.ts';
import { conversaTexto, enviarResposta, humanizarTexto, removerRaciocinioVazado } from './saida.ts';
import { enviarFala } from './enviarFala.ts';
import { selecionarProvedorDoLead } from './pilotoOpenai.ts';
import { cursoDoCardSeFaltar } from './cursoDoCard.ts';
import { cliqueDoPayload, notaCliqueLigada, notaConviteLigada, notaDosCliques, type Clique } from './cliqueDeBotao.ts';
import { leadConfirmouConclusao, simPelaConversaLigado, TRECHO_SIM_A_PERGUNTA } from './confirmacaoPelaConversa.ts';
import { aplicarInscricaoPendente, notaDaInscricao } from './inscricaoNova.ts';
import { aberturaDaEscolaJaFeita, cabeAberturaDaEscola, NOTA_SEM_POS_ESCOLA, notaDoCadastroNaEscola, pediuParaParar, temPosDoCatalogo } from './cadastroNaEscola.ts';
import { linkDaEscolaNaEntrada } from './escolaNaEntrada.ts';
import { escolaDaRodada, fecharRodadaDaEscola, garantirOLink, perguntaPeloCadastro, rodadaDaEscola, type RodadaDaEscola } from './escolaNaRodada.ts';
import { anotarAprovacao, cadastroRespondeFormacao, CHAVE_FORMACAO_DO_CADASTRO, CHAVE_PERGUNTA_DO_CADASTRO, ehFalaAgoraNao, entregaDepoisDaAprovacao, LINK_DA_ESCOLA, MOTIVO_AGORA_NAO } from './fluxoDaEscola.ts';
import { corrigirLinksConhecidos } from './linksConhecidos.ts';
import { contextoAulaPiloto, INSTRUCAO_AULA_PILOTO } from './contextoAulaPiloto.ts';
import { ehAcaoV9, rotaV9 } from './rotasV9.ts';
import { contaDoLead, dadosDaConta, PERSONAS_DE_OUTRO_AGENTE, personaDaConta } from './conta.ts';
import { toolsDaVez } from './toolsDaVez.ts';
import { rodarEsteiraFollowup } from './followup.ts';
import { contextoEspecialidadeCannabis } from './especialidadeCannabis.ts';
import { rodarEsteiraFollowupTemplate } from './followup-template.ts';
import { criarTelemetria, resumir, type Telemetria } from './eventos.ts';
import { etapaDoContato, formacaoNaConversa, lerEtapa } from './etapa.ts';
import { CHAVE_CONTATO_NOVO, comAvisoDeContatoNovo, contatoNovo, conversaDoContato } from './contatoNovo.ts';
import { falaComAPerguntaDaFuncao } from './avaliacaoPelaFicha.ts';
import { chamarFatosDaEtapa, CHAVE_ROTEADOR_DE_ETAPA, etapaDoRoteador, leituraDoHibrido, type FatosDaEtapa } from './roteadorDeEtapa.ts';
import type { Msg } from './historico.ts';
import { capturarEntradaAgente } from '../_shared/capturaEntradaSdr.ts';
import { capturarEtapa, observadorDaRodada, observarSemInterromper, type ObservadorModelo } from './capturaModelo.ts';
import { type AgenteRouter, carregarConfigRouterJev, type LeituraJev, leituraDoRouter, pedidoJevRouter, rotearComJev } from './routerJev.ts';
import { blocoDaLeitura, carregarConfigLeituraJev, efeitosDaLeitura, leituraDasRespostas, lerLeadComJev, type LeituraLead, pedidoJevLeitura } from './leituraJev.ts';
import { carregarModoTrocaNumero, carregarSinalTrocaDeNumero, comNotaNoContexto, comNotaParaRouter, notaTrocaDeNumero, resumoDoSinal, sinalInerte, type SinalTrocaDeNumero } from './trocaDeNumero.ts';
import { NOTA_ABERTURA_CONTROLADA } from './aberturaTrocaNumero.ts';
import { horarioDaAula } from './travasDeterministicas.ts';
import { faladoEmOutroDia, notaDoDiaDaFala, silencioDaIa } from './mensagemDaNoite.ts';
import {
  carregarReunioesDoLead, notaDasReunioes, reuniaoMarcadaNaAgenda, reunioesAgora, trocarNotaDasReunioes,
} from './reunioesDoLead.ts';
import {
  CORRECAO_SILENCIO, CORRECAO_VAZIO, ehLevaSoReacao, instrucaoPosPausa, INSTRUCAO_POS_RETORNO, INSTRUCAO_REACAO, RE_RETENCAO,
  semRaciocinioNoTexto, TOOLS_QUE_ENCERRAM, TOOLS_QUE_PAUSAM,
} from './regrasDaRodada.ts';

declare const EdgeRuntime: { waitUntil?: (p: Promise<unknown>) => void } | undefined;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// Opcional: se setado, o relay precisa apontar pra ...?token=<valor>.
const TOKEN = Deno.env.get('AGENTE_SDR_TOKEN') ?? '';
const LOCK_TTL_SEGUNDOS = 240; // mesmo TTL do lock Redis do n8n
const MAX_RODADAS_TOOLS = 8;   // trava de segurança (o n8n não limitava)

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

// ═══ FERRAMENTAS DO NÓ 2 — buffer, trava e espera ════════════════════════════
// As funções daqui até rodadaAgente são peças usadas pelo processarInbound (lá embaixo).
// Buffer = fila de mensagens do lead que ainda não foram respondidas (tabela crm_agente_sdr_buffer).
// Trava (lock) = garante que só UMA execução responde o mesmo lead por vez.
// No n8n isso era o Redis; aqui é o Postgres.
// ── buffer/lock (Postgres no lugar do Redis) ────────────────────────────────

async function bufferInserir(remotejid: string, item: Record<string, unknown>): Promise<void> {
  const { error } = await supabase.from('crm_agente_sdr_buffer').insert({ remotejid, payload: item });
  if (error) throw new Error(`buffer insert: ${error.message}`);
}

// Silêncio desde a última mensagem do buffer, em segundos (relógio do BANCO,
// imune a skew entre VPS e edge runtime). null = buffer vazio.
async function bufferSilencioSegundos(remotejid: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('crm_agente_sdr_buffer')
    .select('criado_em')
    .eq('remotejid', remotejid)
    .order('id', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`buffer silencio: ${error.message}`);
  if (!data) return null;
  return (Date.now() - new Date(data.criado_em).getTime()) / 1000;
}

// Debounce configurável (crm_pipeline_settings.agente_sdr_delay_segundos):
// espera o lead ficar N segundos em silêncio antes de processar — mensagens
// que chegarem no meio entram no acúmulo e reiniciam a contagem.
async function carregarDelaySegundos(): Promise<number> {
  const { data } = await supabase
    .from('crm_pipeline_settings')
    .select('agente_sdr_delay_segundos')
    .eq('id', 1)
    .maybeSingle();
  const v = Number(data?.agente_sdr_delay_segundos);
  return Number.isFinite(v) && v >= 0 ? v : 45;
}

const ESPERA_MAXIMA_MS = 180_000; // lead "digitando" sem parar não segura a rodada pra sempre

async function aguardarSilencio(remotejid: string, delaySegundos: number, renovar: () => Promise<void>): Promise<number> {
  if (delaySegundos <= 0) return 0;
  const inicio = Date.now();
  while (true) {
    const silencio = await bufferSilencioSegundos(remotejid);
    if (silencio === null) return Date.now() - inicio;          // buffer esvaziou
    const faltaMs = (delaySegundos - silencio) * 1000;
    if (faltaMs <= 0) return Date.now() - inicio;               // silêncio atingido
    if (Date.now() - inicio > ESPERA_MAXIMA_MS) return Date.now() - inicio;
    await renovar();                                            // espera não pode perder o lock
    await new Promise((r) => setTimeout(r, Math.min(faltaMs, 5000)));
  }
}

async function bufferDrenar(remotejid: string): Promise<any[]> {
  const { data, error } = await supabase
    .from('crm_agente_sdr_buffer')
    .select('id, payload')
    .eq('remotejid', remotejid)
    .order('id', { ascending: true });
  if (error) throw new Error(`buffer select: ${error.message}`);
  if (!data?.length) return [];
  await supabase.from('crm_agente_sdr_buffer').delete().in('id', data.map((r: any) => r.id));
  return data.map((r: any) => r.payload);
}

async function lockClaim(remotejid: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('crm_agente_sdr_lock_claim', {
    p_remotejid: remotejid,
    p_ttl_segundos: LOCK_TTL_SEGUNDOS,
  });
  if (error) throw new Error(`lock claim: ${error.message}`);
  return data === true;
}

const lockRenovar = (remotejid: string) => async () => {
  await supabase.rpc('crm_agente_sdr_lock_renovar', { p_remotejid: remotejid, p_ttl_segundos: LOCK_TTL_SEGUNDOS });
};

async function lockSoltar(remotejid: string): Promise<void> {
  await supabase.from('crm_agente_sdr_lock').delete().eq('remotejid', remotejid);
}

// Rechecagem FRESCA da pausa da IA. O guard de entrada (Deno.serve) só lê pausa_ia
// UMA vez, na chegada do inbound; mas entre a chegada e o envio passam o debounce
// (agente_sdr_delay_segundos, hoje 45s) + a geração do LLM + o dribble de chunks —
// uma janela de até ~2min em que o atendente pode pausar a IA. Sem este recheck, a
// mensagem "em voo" saía mesmo depois da pausa (era a queixa dos SDRs). Lê o flag e o
// prazo (pausa_ia_ate): pausa de 10 min vencida conta como IA ligada sem esperar o cron.
async function iaPausada(remotejid: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('cliente_ppg_leads_sdr')
    .select('pausa_ia, pausa_ia_ate')
    .eq('remotejid', remotejid)
    .maybeSingle();
  if (error) {
    console.error(`[crm-agente-sdr] iaPausada ${remotejid}: ${error.message}`);
    return false; // em erro de leitura, não bloqueia (mantém o comportamento atual)
  }
  return pausaVigente(data);
}

// ALUNO MATRICULADO ⇒ a IA NÃO ATENDE, pausa e devolve pro humano.
// A IA comercial trata todo mundo como lead novo: com aluno ela qualifica, oferece horário e
// agenda reunião de VENDA — e, pressionada, inventa um motivo pra conversa (caso Hariadne,
// 2026-07-21: "essa conversa no meet é justamente com o monitor do seu curso, pra checar sua
// experiência" — isso não existe). A régua é a MESMA dos disparos (crm_e_aluno: segmento
// marcado como público-aluno OU matrícula real, por telefone canônico), então quem já não
// recebe disparo também não é atendido pela IA. Fail-OPEN: erro de leitura não bloqueia o
// atendimento (a régua é uma proteção, não pode virar apagão).
async function ehAlunoMatriculado(telefone: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('crm_e_aluno_telefone', { p_telefone: telefone });
  if (error) {
    console.error(`[crm-agente-sdr] crm_e_aluno_telefone ${telefone}: ${error.message}`);
    return false;
  }
  return data === true;
}

// ── persona CAMPANHA DIRETA (número de anúncio Click-to-WhatsApp) ───────────

// Allowlist de teste (crm_agente_sdr_config.teste_telefones, 8 últimos dígitos).
// Enquanto a conversação está sendo validada, a IA deste número responde APENAS a
// esses telefones — a campanha está NO AR e recebendo lead real o tempo todo, então
// ligar pra todo mundo antes de validar seria irreversível. Array vazio = sem trava.
// Fail-CLOSED de propósito: se a leitura falhar, não atende (o silêncio é reversível,
// uma resposta ruim a lead real não é).
async function permitidoNoTeste(telefone: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('crm_agente_sdr_config')
    .select('teste_telefones')
    .eq('id', 1)
    .maybeSingle();
  if (error) {
    console.error(`[crm-agente-sdr] allowlist de teste: ${error.message}`);
    return false;
  }
  const lista: string[] = data?.teste_telefones ?? [];
  if (!lista.length) return true; // sem trava = produção
  const sub8 = String(telefone).replace(/\D/g, '').slice(-8);
  return lista.some((t) => String(t).replace(/\D/g, '').slice(-8) === sub8);
}

// ── Qual modelo atende ESTE lead ─────────────────────────────────────────────
// Canário da GPT-5.6 Luna (18/09/2026): só os telefones listados em
// `crm_agente_sdr_config.luna_telefones` saem pela OpenAI; todo o resto segue na Anthropic.
// Falha fechada para o lado SEGURO: sem chave, com erro de leitura ou coluna ausente, o lead
// fica no Claude — trocar de modelo nunca pode ser o motivo de alguém ficar sem resposta.
// Escopo do canário: router + loop principal + correção do canal. Matriz de elegibilidade
// (verificar_compatibilidade_curso) continua na Anthropic; follow-up usa a mesma seleção.
async function provedorDoLead(telefone: string): Promise<ProvedorIA | null> {
  return selecionarProvedorDoLead(supabase, telefone);
}

// Debounce do canário da Luna (pedido do usuário, 18/09/2026): quem está em `luna_telefones`
// espera `luna_delay_segundos` (5 s por padrão) em vez dos 45 s da produção — rápido para
// testar no próprio WhatsApp, mas sem o zero dos telefones de teste, que faz cada mensagem
// virar uma rodada e a 2ª atropelar a geração da 1ª. `null` = não é do canário (ou erro de
// leitura): vale a regra de sempre.
// O piloto do Claude por telefone (`claude_telefones`, 14/10/2026) usa o mesmo debounce.
async function delayDoCanarioLuna(telefone: string): Promise<number | null> {
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config').select('*').eq('id', 1).maybeSingle();
    if (error) return null;
    const lista: string[] = [...(data?.luna_telefones ?? []), ...(data?.claude_telefones ?? [])];
    const sub8 = String(telefone).replace(/\D/g, '').slice(-8);
    if (!sub8 || !lista.some((t) => String(t).replace(/\D/g, '').slice(-8) === sub8)) return null;
    // `Number(null)` é 0: valor ausente não pode virar "sem debounce" por acidente.
    const bruto = data?.luna_delay_segundos;
    const v = bruto == null ? NaN : Number(bruto);
    return Number.isFinite(v) && v >= 0 && v <= 120 ? v : 5;
  } catch {
    return null;
  }
}

// As ferramentas de um agente: as de tools-luna.ts para QUALQUER modelo (14/10/2026), como o texto
// (conjuntoPrompt.ts). A tabela lista_tools_claude ficou só para o webchat.
// Regras v2 (01/12/2026): o mesmo catálogo com as descrições v2 quando o conjunto é 'luna-v2'.
function toolsDoAgente(agente: string, provedor: ProvedorIA | null, conjunto: ConjuntoPrompt = 'luna'): Promise<any[]> {
  return carregarTools(supabase, agente, provedor, conjunto === 'luna-v2' ? 'luna-v2' : 'luna');
}


// ═══ NÓS 4 → 11 — UMA RODADA DO JOÃO ═════════════════════════════════════════
// Recebe o lote de mensagens do lead (já agrupadas pela espera do nó 2) e faz, em ordem:
//   1. grava as mensagens no histórico e escolhe qual IA responde (Luna no canário, senão Claude);
//   2. NÓ 4  carrega o lead e monta as variáveis do prompt (nome, curso, relógio);
//   3. NÓ 7  escolhe a persona (recontato, campanha, aula ou a padrão);
//   4. NÓ 6  o router decide validação (abertura) × qualificador (fechamento);
//   5. NÓ 8  loop da IA: ela lê tudo, pede ferramentas (NÓ 9) ou escreve a resposta;
//   6. NÓ 10 checa a resposta e envia no WhatsApp.
// `tel.registrar(...)` (NÓ 11) aparece em todo o caminho: é o que vira a tela de Debug.
// ── uma rodada do agente sobre um lote de mensagens drenadas ────────────────

// ═══ PREPARO DA RODADA (29/09/2026) ══════════════════════════════════════════
// Tudo o que acontece UMA vez por lote, antes do loop da IA: grava o lote, escolhe a IA, monta o ctx,
// o contexto, a persona, roda o router e fecha o prompt e as ferramentas. Extraído de rodadaAgente SEM
// mudar uma linha, para o agente no n8n usar o MESMO preparo (endpoint de início da rodada).
// null = o lote não tinha entrada ativa (tudo chegou em pausa).
/** O clique de botão do lote vira fato no contexto (cliqueDeBotao.ts), com a chave ligada. */
async function notaDoCliqueDaRodada(telefone: string, itens: any[], agora: Date, tel: Telemetria): Promise<string> {
  const cliques = itens.map((i: any) => i?.clique).filter(Boolean) as Clique[];
  if (!cliques.length || !(await notaCliqueLigada(supabase, telefone))) return '';
  const nota = await notaDosCliques(supabase, telefone, cliques, agora, { convite: await notaConviteLigada(supabase, telefone) });
  if (nota) tel.registrar('clique_de_botao', { botoes: cliques.map((c) => c.botao), com_mensagem: true });
  return nota;
}

async function prepararAntesDoRouter(remotejid: string, itensDoLote: any[], tel: Telemetria) {
  let itens = itensDoLote;
  const inicioRodada = Date.now();
  // 08/09/2026: a pausa pode ter capturado parte do lote antes da drenagem.
  // Essas falas já são contexto; despausar não autoriza respondê-las por replay.
  // ▸ Passo 1 — grava no histórico as mensagens deste lote (as que chegaram em pausa não contam).
  itens = await persistirEntradasDoLote(supabase, remotejid, itens);
  if (!itens.length) {
    tel.registrar('envio_abortado_pausa', { onde: 'historico_entrada', motivo: 'lote sem entrada ativa' });
    return null;
  }
  const conteudo = itens.map((item: any) => item.mensagem).filter(Boolean).join('\n');
  tel.registrar('rodada_inicio', {
    mensagens: itens.map((i: any) => resumir(i.mensagem, 300)),
    arquivos: itens.filter((i: any) => i.arquivo).length,
    wa_account_id: [...itens].reverse().find((i: any) => i?.wa_account_id != null)?.wa_account_id ?? null,
  });
  // Contexto da CONVERSA: conta/lead/oportunidade vêm do último item do buffer QUE
  // TEM o campo — o POST de drenagem do reconciliador (drenar_orfao) chegava SEM
  // wa_account_id e, sendo o último do lote, zerava o ctx: a resposta caía na 1ª
  // conta ativa (get_crm_wa_account(NULL) = João) e a Meta rejeitava com 131047,
  // janela fechada NAQUELE número (caso Ananda, 2026-07-09). Fallback final da
  // conta: último INBOUND do lead — é onde a janela de 24h está aberta
  // (incluirRecontato: se o lead escreveu no número de recontato, sai por lá).
  const doUltimoCom = (campo: string): any =>
    [...itens].reverse().find((i: any) => i?.[campo] != null)?.[campo] ?? null;
  const telefone = String(remotejid).split('@')[0];
  // Na abertura controlada (troca de número) a fala final só vira memória depois de um envio aceito.
  // O envio por áudio (ElevenLabs) foi removido em 03/12/2026: a IA responde só por texto.
  // `let`: se o provedor alternativo falhar no meio da rodada, o resto dela volta para o Claude.
  // ▸ Qual IA responde este lead: o Claude do piloto (`claude_telefones`), a Luna (OpenAI) na lista ou
  //   na fatia; senão, `null` = Claude de reserva (Sonnet).
  let provedor = await provedorDoLead(telefone);
  let registrarFalaAposEnvio = false;
  // ▸ Qual TEXTO a IA lê: o da Luna (prompts-luna.ts + tools-luna.ts) para QUALQUER modelo desde
  //   14/10/2026. Até ali o Claude lia o texto antigo, 1,8x maior e sem os ajustes do canário, e o
  //   duelo de 09/10 comparou modelos com textos diferentes. O conjunto 'producao' ficou só no webchat.
  // ▸ Regras v2 (01/12/2026, regrasV2.ts): 'luna-v2' só com a chave regras_v2 (ou o telefone na lista).
  //   Desligada ou erro de leitura = 'luna', como sempre.
  const conjuntoPrompt: ConjuntoPrompt = await conjuntoDaRodada(supabase, telefone);
  if (conjuntoPrompt === 'luna-v2') tel.registrar('regras_v2', { conjunto: conjuntoPrompt });
  if (provedor) {
    tel.registrar('provedor_ia', {
      provedor: provedor.nome, modelo: provedor.modelo ?? null,
      ...(provedor.formato !== 'openai' && provedor.nota ? { nota: provedor.nota } : {}),
      motivo: provedor.formato !== 'openai' ? (provedor.origem === 'ab' ? 'ab_sonnet' : provedor.origem === 'nota' ? 'claude_por_nota' : 'piloto_claude_telefones')
        : provedor.origem === 'ab' ? 'ab_openai' : provedor.origem === 'percentual' ? 'canario_luna_percentual' : 'canario_luna_telefones',
      ...(provedor.formato === 'anthropic' && provedor.apoio ? { apoio: apoioDe(provedor)?.modelo ?? null } : {}),
    });
  }
  // ▸ ctx = a "maleta" da conversa: telefone, conta do WhatsApp, lead, oportunidade.
  //   Ela é passada para as ferramentas (tools.ts), que precisam saber de quem se trata.
  const ctx: CtxConversa = {
    remotejid,
    telefone,
    waAccountId: doUltimoCom('wa_account_id') ??
      (await contaDoLead(supabase, telefone, { direcao: 'inbound', incluirRecontato: true })),
    leadId: doUltimoCom('lead_id'),
    oportunidadeId: doUltimoCom('oportunidade_id'),
    // Ficha do atendimento (19/09/2026): a ficha, a instrução e a trava do cronograma
    // (fichaAtendimento.ts). Nasceu no canário da Luna; desde 14/10/2026 vale para qualquer modelo,
    // junto com o texto (o Claude de reserva também a recebe).
    ficha: { inicioRodada: new Date(inicioRodada).toISOString() },
    ...(conjuntoPrompt === 'luna-v2' ? { regrasV2: true } : {}),
  };

  // ═══ NÓ 4 · CONTEXTO — o que a IA recebe além da conversa ═══════════════════
  // Busca o cadastro do lead (cliente_ppg_leads_sdr) e prepara tudo o que vai junto no pedido:
  // nome, curso de interesse, relógio (data/hora de agora), campanha, troca de número.
  let lead = await buscarLead(supabase, remotejid);
  // O nome vai no ctx pra servir de último recurso no agendamento (ver o payload em
  // tools.ts): sem lead ativo e sem nome, o sdr-api devolve 422 e a reunião não nasce.
  ctx.nome = (lead?.nome as string | null) ?? null;
  if (!lead) {
    await criarLead(supabase, remotejid);
    lead = await buscarLead(supabase, remotejid);
  }
  // ▸ Cadastro sem curso: usa o curso do título do card aberto (cursoDoCard.ts, 07/10/2026) e
  //   grava no cadastro, para as ferramentas também o enxergarem.
  const cursoDoCard = await cursoDoCardSeFaltar(supabase, telefone, lead);
  if (cursoDoCard && lead) {
    lead = { ...lead, curso_interesse_original: cursoDoCard };
    tel.registrar('curso_do_card', { curso: cursoDoCard });
    try {
      await atualizarLead(supabase, remotejid, { curso_interesse_original: cursoDoCard });
    } catch (e) {
      tel.registrar('erro', { onde: 'curso_do_card' }, undefined, String((e as Error)?.message ?? e));
    }
  }
  // ▸ Inscrição em outra pós que esperava a reunião passar (inscricaoNova.ts, 13/10/2026).
  const inscricaoAplicada = await aplicarInscricaoPendente(supabase, lead);
  if (inscricaoAplicada) {
    tel.registrar('curso_da_inscricao', inscricaoAplicada);
    lead = (await buscarLead(supabase, remotejid)) ?? lead;
  }
  // Ficha (canário): o clique em "Receber Cronograma" (936 em 30 dias) ou o pedido em texto fica
  // anotado na jornada ANTES de o modelo falar — é o que a ficha usa para cobrar a coleta.
  // ▸ Ficha (só canário): se o lead clicou "Receber Cronograma" ou pediu em texto, anota o pedido.
  let pedidoPorPalavraChave: 'botao' | 'texto' | null = null;
  // Pedido de valor (pedidoDeValor.ts, chave quebra_do_valor): preço sozinho ("qual o valor?", "me manda os
  // valores por aqui") não conta como pedido de cronograma. É um pedido de valor, e a ficha dele é `jornada.valor`.
  let quebraDoValor = false;
  let pedidoDaRodada: PedidoDaRodada = null;
  if (ctx.ficha) {
    const material = detectarPedidoDeCronograma(itens);
    quebraDoValor = await chaveDeEnsaioLigada(supabase, CHAVE_QUEBRA_DO_VALOR, telefone);
    if (quebraDoValor) pedidoDaRodada = classificarPedidoDaRodada(itens, material);
    const pedido = pedidoPorPalavraChave = pedidoDaRodada === 'valor' ? null : material;
    if (pedido) {
      try {
        await registrarNaJornada(supabase, telefone, (j) => ({
          ...j, cronograma: { ...(j.cronograma ?? {}), pedido_em: new Date().toISOString(), pedido_por: pedido },
        }));
        tel.registrar('cronograma_pedido', { por: pedido });
      } catch (e) {
        tel.registrar('erro', { onde: 'jornada_cronograma_pedido' }, undefined, String((e as Error)?.message ?? e));
      }
    }
  }
  // ▸ O lead respondeu: zera a contagem do follow-up (se ele esfriar de novo, a régua recomeça).
  // Reabriu a conversa: atualiza o relógio âncora e ZERA o estágio de follow-up
  // (se o lead esfriar de novo, a cadência recomeça do 1º toque — igual ao n8n,
  // onde o reset do timestamp_mensagem + dedup por estágio reiniciava a régua).
  // Zera também os flags da esteira de TEMPLATE (janela fechada): o lead respondeu,
  // a janela reabriu, então a cadência de template recomeça do zero se esfriar de novo.
  await atualizarLead(supabase, remotejid, {
    timestamp_mensagem: new Date().toISOString(),
    follow_up: null,
    template_1_dia: false, template_2_dia: false, template_3_dia: false, template_4_dia: false,
    template_5_dia: false, template_6_dia: false, template_7_dia: false,
    template_followup_em: null,
  });

  // ▸ Troca de número: o lead escreveu por um número da PPGVET diferente do da conversa anterior?
  // 14/09/2026 — TROCA DE NÚMERO: o lead pode estar escrevendo por OUTRO número da PPGVET
  // (respondeu a um template de disparo/cadência de um número que nunca conversou com ele)
  // enquanto a memória, que é uma só por telefone, traz a conversa do número anterior — e o
  // modelo cobrava aqui o horário "combinado" lá. O sinal é determinístico (crm_whatsapp_messages
  // sabe a conta de cada mensagem); o que fazer com ele depende do modo na config. Regra, casos
  // de borda e a nota em trocaDeNumero.ts.
  const modoTroca = await carregarModoTrocaNumero(supabase, telefone);
  // Abertura escrita pelo código: o agente novo (Luna ou o Claude do piloto), não o Claude de reserva.
  const aberturaControlada = modoTroca === 'ativo' && provedor !== null && ctx.canal !== 'webchat';
  registrarFalaAposEnvio ||= aberturaControlada;
  const contasNoLote = new Set(itens.map((i: any) => i?.wa_account_id).filter(Boolean)).size;
  // Teste recomeçado com /limpar (limparTeste.ts): o chat do SAC de antes não conta mais.
  const desdeLimpeza = limpoEm(lead);
  const sinalTroca: SinalTrocaDeNumero = modoTroca === 'off'
    ? sinalInerte(ctx.waAccountId ?? null, contasNoLote, 'desligado')
    : await carregarSinalTrocaDeNumero(supabase, { telefone, contaAtual: ctx.waAccountId, itens, contasNoLote,
      somenteSaidas: aberturaControlada, desde: desdeLimpeza });

  // ▸ Variáveis do prompt (n8n: nó Set): viram os {{nome}}, {{curso}}… dentro do texto do prompt.
  // Contexto do lead + temporal (mesma montagem do node "normalizador").
  const formacaoNormalizada = encontrarFormacao(lead?.formacao_academica ?? '');
  const vars: Record<string, string> = {
    nome: extrairPrimeiroNome(lead?.nome),
    curso_interesse_original: lead?.curso_interesse_original ?? '',
    // O curso como se fala ("da pós em x", "do MBA em y"): a abertura da Luna usa (ganchoLote.ts).
    curso_com_artigo: cursoDaConversa(lead?.curso_interesse_original),
    pergunta_formacao: montarPerguntaFormacao(formacaoNormalizada),
  };
  // Indicação/captação sem pós no cadastro (indicacaoPortfolio.ts, 16/10/2026): o campo do curso traz a
  // origem ("Cadastrado por:Adones"). O curso sai do prompt e o material é o portfólio.
  // Lead da Escola de Especialização (cadastroNaEscola.ts, 21/12/2026): sem pós do catálogo no cadastro, segue o
  // mesmo trilho, com a fala e a nota dele. Não depende da chave: quem o marca é o produto do webhook.
  // Quem recebeu o modelo do link segue o fluxo dele (fluxoDaEscola.ts); quem escreve em outro número nosso continua a conversa de lá.
  const escola = await escolaDaRodada(supabase, lead, { telefone, waAccountId: ctx.waAccountId, canal: ctx.canal });
  if (escola.daEscola) ctx.leadDaEscola = true;
  ctx.fluxoDaEscola = escola.fluxo;
  const escolaSemPos = escola.daEscola && !await temPosDoCatalogo(supabase, lead?.curso_interesse_original);
  if (escolaSemPos || (await chaveDeEnsaioLigada(supabase, 'indicacao_portfolio', telefone)
    && !(await posDoCadastroDefinida(supabase, lead?.curso_interesse_original)))) {
    ctx.semPosDefinida = true;
    ctx.cadastroProprio = !escolaSemPos && cadastroProprioSemPos(lead?.curso_interesse_original);
    vars.curso_interesse_original = '';
    vars.curso_com_artigo = 'da pós';
    tel.registrar('lead_sem_pos_definida', { cadastro: cortar(String(lead?.curso_interesse_original ?? ''), 80) });
  }
  // Instruções iguais para todos os leads (prefixoFixo.ts, 30/11/2026): com a chave, nome e curso
  // viram marcador nas instruções e o valor vai no bloco do fim, para o cache valer entre leads.
  if (await chaveDeEnsaioLigada(supabase, 'cache_prefixo_fixo', telefone)) {
    ctx.marcadores = { nome: vars.nome, curso_com_artigo: vars.curso_com_artigo };
  }
  // PERSONA AULA (16/09/2026, PRD — Persona por disparo): o disparo grava `contexto_campanha`
  // no lead do SDR. Com persona 'aula' e aula cadastrada em crm_aulas, a ABERTURA usa o
  // prompt da aula com os dados dela (quando ocorre, link, pós vinculada); o fechamento
  // segue com o qualificador, pelo mesmo router e ratchet. Lead sem contexto = tudo como antes.
  // Falha ao carregar a aula NÃO cala o agente: cai na persona padrão e registra o motivo.
  const campanha = (lead?.contexto_campanha ?? null) as { persona?: string; aula_id?: string; origem?: string } | null;
  const aulaPiloto = Boolean(ctx.ficha && campanha?.persona === 'aula' && !lead?.modo_recontato && doUltimoCom('agente_ia_persona') !== 'recontato');
  let aulaDaCampanha: AulaParaPrompt | null = null;
  if (campanha?.persona === 'aula' && campanha.aula_id) {
    try {
      const { data, error } = await supabase
        .from('crm_aulas')
        .select('titulo, tema, inicio_em, link, certificado_link, certificado_instrucoes, monitor_nome, cursos(nome)')
        .eq('id', campanha.aula_id)
        .eq('ativo', true)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (data) {
        aulaDaCampanha = {
          titulo: data.titulo, tema: data.tema ?? null, inicio_em: data.inicio_em, link: data.link ?? null,
          certificado_instrucoes: data.certificado_instrucoes ?? null, monitor_nome: data.monitor_nome ?? null,
          certificado_link: data.certificado_link ?? null,
          curso_nome: data.cursos?.nome ?? null,
        };
      } else {
        tel.registrar('persona_aula_sem_aula', { aula_id: campanha.aula_id });
      }
    } catch (e) {
      console.error('[crm-agente-sdr] aula da campanha não carregou; persona padrão:', e);
      tel.registrar('persona_aula_sem_aula', { aula_id: campanha.aula_id, erro: String((e as Error)?.message ?? e) });
    }
  }
  // Na aula, a pós do lead é a pós VINCULADA à aula (vazia quando a aula não tem pós).
  if (aulaDaCampanha) Object.assign(vars, montarVarsAula(aulaDaCampanha));
  // IA de aula v2 (09/10/2026, aulaV2.ts): o prompt, as ferramentas e o contexto testados no v9 do n8n.
  // Só com a chave ligada para o telefone (aula_v2_telefones / aula_v2_percentual) e aula com pós.
  const chaveAulaV2 = aulaDaCampanha?.curso_nome && !lead?.modo_recontato ? await aulaV2Ligada(supabase, telefone) : { ligada: false };
  const aulaV2 = chaveAulaV2.ligada;
  if (aulaV2) tel.registrar('aula_v2', { origem: chaveAulaV2.origem, pos: aulaDaCampanha?.curso_nome ?? null });
  // Aula MVP (sem pós relacionada): o material é o portfólio, e o próximo passo depois da
  // formação é o envio dele, não a checagem de compatibilidade (portfolio.ts).
  ctx.aulaSemPos = Boolean(aulaDaCampanha && !aulaDaCampanha.curso_nome);
  // O nome volta AQUI, a cada turno, e não só no cabeçalho do prompt (ver notaDoNome).
  // Reuniões do lead pela AGENDA (30/09/2026, reunioesDoLead.ts): cancelada, remarcada, compareceu…
  // A conversa guarda só a confirmação; sem isto a IA reafirmava reunião cancelada pela equipe.
  const agoraDaRodada = new Date();
  const reunioesDoLead = await carregarReunioesDoLead(supabase, telefone, ctx.leadId);
  const marcadaNaAgendaAgora = reuniaoMarcadaNaAgenda(reunioesDoLead, agoraDaRodada);
  const notaReunioes = notaDasReunioes(reunioesDoLead, agoraDaRodada);
  // O que o vendedor anotou na última reunião em que o lead compareceu sem comprar (anotacoesVendedor.ts,
  // 01/12/2026, chave anotacoes_vendedor). Leitura falhou = sem nota; nunca derruba a rodada.
  let notaAnotacoes = '';
  const comAnotacao = reuniaoComAnotacao(reunioesDoLead, agoraDaRodada);
  if (comAnotacao && await chaveDeEnsaioLigada(supabase, 'anotacoes_vendedor', telefone)) {
    try {
      const { data, error } = await supabase.from('agendamentos')
        .select('data_agendamento, resumo_reuniao, objecoes_apresentadas').eq('id', comAnotacao.id).maybeSingle();
      if (error) throw new Error(error.message);
      notaAnotacoes = notaDasAnotacoes(data, comAnotacao.monitor);
      if (notaAnotacoes) tel.registrar('anotacoes_vendedor', { agendamento_id: comAnotacao.id });
    } catch (e) {
      tel.registrar('erro', { onde: 'anotacoes_vendedor' }, undefined, String((e as Error)?.message ?? e));
    }
  }
  // O que disseram no chat do site com este número (conversaNoSite.ts, 29/12/2026, chave nota_conversa_no_site).
  let notaSite = '';
  if (await chaveDeEnsaioLigada(supabase, CHAVE_CONVERSA_NO_SITE, telefone)) {
    try {
      const falas = await falasNoSite(supabase, telefone, agoraDaRodada);
      notaSite = notaDaConversaNoSite(falas);
      if (notaSite) tel.registrar('conversa_no_site', { falas: falas.length });
    } catch (e) {
      tel.registrar('erro', { onde: 'conversa_no_site' }, undefined, String((e as Error)?.message ?? e));
    }
  }
  // A mesma ficha que o vendedor vê (fichaDoLead.ts, 29/12/2026, chave ficha_do_lead).
  const notaFicha = await fichaDoLeadNaRodada(supabase, { telefone, leadId: ctx.leadId, canal: ctx.canal, agora: agoraDaRodada }, tel);
  const temporalDaRodada = montarContextoTemporal(await carregarDiasSemAtendimento(supabase));
  const contextoTemporal = (ctx.regrasV2 ? contextoTemporalV2(temporalDaRodada) : temporalDaRodada) + notaDoNome(vars.nome) + notaDoCurso(vars.curso_interesse_original)
    + notaDaInscricao(lead?.jornada, vars.curso_interesse_original, agoraDaRodada)
    + (ctx.leadDaEscola || ctx.canal === 'webchat' ? notaDoCadastroNaEscola(lead?.contexto_campanha) : '')
    + contextoEspecialidadeCannabis(vars.curso_interesse_original)
    + notaReunioes
    + notaAnotacoes
    + notaSite
    + notaFicha
    + await notaDoCliqueDaRodada(telefone, itens, agoraDaRodada, tel)
    + notaDoDiaDaFala(itens, agoraDaRodada)
    + (ctx.marcadores ? notaDosMarcadores(ctx.marcadores) : '');

  // Persona: LEAD em modo_recontato manda (independe do número — espelha o gate de
  // entrada); senão vale a persona do número (relay/buffer). 'recontato' = no-show:
  // missão fixa (reabrir + remarcar), então NÃO passa pelo router validação×qualificador.
  // 'campanha_direta' = número de ANÚNCIO: mesma dupla validação×qualificador (mesmo
  // router, mesmo ratchet), só que a ABERTURA usa o prompt próprio, que COLETA nome →
  // curso → formação antes de checar elegibilidade (o lead vem sem cadastro nenhum).
  // ⚠️ A persona sai de `doUltimoCom`, NUNCA do último item cru: o POST de drenagem do
  // reconciliador (drenar_orfao) chega SEM agente_ia_persona e, sendo o último do lote,
  // zerava a persona pra 'qualificador' — o número de anúncio rodava o prompt de validação
  // padrão, sem pedir nome/formação (visto em 2026-07-25). É a MESMA armadilha que já
  // tinha derrubado a conta/lead/oportunidade do ctx (caso Ananda).
  // 'aula' (16/09/2026) = lead com contexto_campanha de aula e aula carregada acima: mesma
  // dupla validação×qualificador da validação, só que a abertura usa o prompt da aula.
  // O no-show (recontato) continua vencendo: é um processo em andamento, com dossiê.
  // ═══ NÓ 7 · PERSONA — qual "agente" atende ══════════════════════════════════
  // Ordem de prioridade: no-show (recontato) > aula (campanha de aula) > número de anúncio
  // (campanha direta) > padrão (qualificador). Cada persona tem o SEU prompt em prompts-*.ts.
  const personaDoNumero = doUltimoCom('agente_ia_persona');
  // Recontato no motor por etapa (recontatoPorEtapa.ts, chave recontato_por_etapa): o lead que faltou à reunião é
  // atendido pelo mesmo motor do SDR Pós, com o dossiê e a nota de retomada no contexto. Só quando o prompt por
  // etapa vale para ele; senão segue pelo prompt próprio do recontato, como antes.
  // Quem faltou é lido da agenda e do card no 1.7 (quemFaltou.ts, chave falta_pelo_funil): a cadência de 5 dias
  // não grava `modo_recontato`, e a IA atendia quem faltou como primeiro contato.
  let falta: DossieDaFalta | null = null;
  const reuniaoPerdida = reuniaoQueFaltou(reunioesDoLead, agoraDaRodada, lead?.contexto_campanha?.disparado_em);
  if (reuniaoPerdida && await chaveDeEnsaioLigada(supabase, CHAVE_FALTA_PELO_FUNIL, telefone)) {
    try { falta = await dossieDaFalta(supabase, reuniaoPerdida); }
    catch (e) { tel.registrar('erro', { onde: 'falta_pelo_funil' }, undefined, String((e as Error)?.message ?? e)); }
  }
  let recontatoPorEtapa = false;
  if ((lead?.modo_recontato === true || falta) && conjuntoPrompt === 'luna-v2' && ctx.ficha && !ctx.semPosDefinida && !aulaDaCampanha) {
    recontatoPorEtapa = true;
    for (const chave of [CHAVE_RECONTATO_POR_ETAPA, CHAVE_PROMPT_ENXUTO, CHAVE_PROMPT_POR_ETAPA]) {
      if (!(await chaveDeEnsaioLigada(supabase, chave, telefone))) { recontatoPorEtapa = false; break; }
    }
  }
  if (recontatoPorEtapa) ctx.reuniaoAnterior = true;
  const persona = recontatoPorEtapa ? 'qualificador'
    : lead?.modo_recontato === true || personaDoNumero === 'recontato'
    ? 'recontato'
    : aulaDaCampanha || aulaPiloto ? 'aula'
    : personaDoNumero === 'campanha_direta' ? 'campanha_direta' : 'qualificador';
  const ehCampanha = persona === 'campanha_direta';
  // Só o modo 'ativo' muda comportamento; 'sombra' registra o que faria. Recontato tem missão
  // fixa e dossiê próprio. No piloto também recebe a abertura, mas conserva o ratchet.
  const aplicarTroca = modoTroca === 'ativo' && sinalTroca.trocou && (persona !== 'recontato' || aberturaControlada);
  // Ratchet do agente_atual ignorado SÓ nesta rodada e SÓ sem reunião confirmada: o router
  // decide de novo vendo a fronteira; reunião marcada é fato e mantém o fechamento.
  const agenteAnterior: string | null = aplicarTroca && persona !== 'recontato' && lead?.agendado !== true ? null : (lead?.agente_atual ?? null);
  let notaTroca: string | null = null;
  if (aplicarTroca) {
    const [contaAtual, contaAnterior] = await Promise.all([
      dadosDaConta(supabase, sinalTroca.contaAtual),
      dadosDaConta(supabase, sinalTroca.contaAnterior),
    ]);
    notaTroca = notaTrocaDeNumero(sinalTroca, { atual: contaAtual, anterior: contaAnterior }, { agendado: lead?.agendado === true });
  }
  if (modoTroca !== 'off' && (sinalTroca.trocou || sinalTroca.contasNoLote > 1)) {
    tel.registrar('troca_de_numero', {
      ...resumoDoSinal(sinalTroca),
      modo: modoTroca,
      aplicado: aplicarTroca,
      ratchet_ignorado: agenteAnterior !== (lead?.agente_atual ?? null),
      agente_atual_antes: lead?.agente_atual ?? null,
      agendado: lead?.agendado === true,
      persona,
    });
  }
  // ═══ NÓ 6 · ROUTER — validação (abertura) × qualificador (fechamento) ═══════
  // Pergunta única: o lead já escolheu um horário concreto? Sim → qualificador; não → validação.
  // "Ratchet": quem virou qualificador nunca volta. No canário, o Jev pode responder no lugar
  // (routerJev.ts) e também lê a mensagem para a ficha (leituraJev.ts).
  // Router pelo Jev (28/09/2026, routerJev.ts): só para os TELEFONES da lista do canário da Luna
  // (não para a fatia `luna_percentual`) e só com `router_jev_modo` ligado. Abrir para a fatia =
  // mandar conversa de lead real para a TypeSafe: decisão do Gustavo (DPA/LGPD), não do código.
  // A leitura do Jev vai junto do router_decisao; o Jev não entra no llm_chamada (a soma do
  // "Uso de IA" cobraria os tokens dele a preço de Sonnet).
  // Lista = telefones de teste, da Luna ou do piloto do Claude (a fatia percentual nunca vai ao Jev).
  const naListaDoCanario = provedor?.origem === 'lista';
  const [configJev, configLeitura] = naListaDoCanario
    ? await Promise.all([carregarConfigRouterJev(supabase), ctx.ficha ? carregarConfigLeituraJev(supabase) : Promise.resolve(null)])
    : [null, null];
  // O router é consultado? Recontato tem missão fixa (nunca). Campanha direta só para PROMOVER ao
  // fechamento, e só depois da coleta (nome + formação) — ver definirAgente. O resto, sempre.
  const coletaFeita = Boolean(String(lead?.nome ?? '').trim() && String(lead?.formacao_academica ?? '').trim());
  const precisaRouter = persona === 'recontato' ? false
    : ehCampanha ? agenteAnterior !== 'agente_qualificador' && coletaFeita
    : true;
  return {
    provedor,
    // JSON puro (nada de função/promessa): o agente no n8n guarda isto entre os passos.
    pre: {
      remotejid, telefone, inicioRodada, conteudo, itens, registrarFalaAposEnvio, conjuntoPrompt, ctx, lead,
      pedidoPorPalavraChave, quebraDoValor, pedidoDaRodada, modoTroca, aberturaControlada, desdeLimpeza, sinalTroca, vars, campanha, aulaPiloto, aulaV2,
      aulaDaCampanha, contextoTemporal, persona, recontatoPorEtapa, falta, ehCampanha, aplicarTroca, agenteAnterior, notaTroca, naListaDoCanario,
      configJev, configLeitura, coletaFeita, precisaRouter, reuniaoMarcadaNaAgenda: marcadaNaAgendaAgora, notaReunioes,
    },
  };
}

type PreRouter = NonNullable<Awaited<ReturnType<typeof prepararAntesDoRouter>>>['pre'];
/** O que o router decidiu (null = não respondeu: mantém o agente atual). `fonte` só no agente pelo n8n. */
type DecisaoRouter = { agente: AgenteRouter | null; ms: number; jev?: LeituraJev; fonte?: string };

// Router do sistema (produção): Jev na frente quando ligado, Luna/Claude de reserva. Erro = agente: null.
async function rotearNoSistema(pre: PreRouter, provedor: ProvedorIA | null, registrarUsoRouter: (m: MetadadosRespostaRouter) => void, observarModelo?: ObservadorModelo): Promise<DecisaoRouter> {
  const inicio = Date.now();
  const jev: { leitura?: LeituraJev } = {};
  try {
    const historicoRouter = limparParaRouter(comNotaParaRouter(await carregarHistorico(supabase, pre.remotejid), pre.notaTroca));
    const agente = await rotearComJev(historicoRouter, pre.configJev, () => chamarRouter(historicoRouter, registrarUsoRouter, apoioDe(provedor), observarModelo),
      { nota: pre.notaTroca, aoLerJev: (l) => { jev.leitura = l; } });
    return { agente, ms: Date.now() - inicio, ...(jev.leitura ? { jev: jev.leitura } : {}) };
  } catch (e) {
    console.error(pre.ehCampanha
      ? '[crm-agente-sdr] router (campanha direta) falhou, mantendo a abertura:'
      : '[crm-agente-sdr] router falhou, mantendo agente atual:', e);
    return { agente: null, ms: Date.now() - inicio, ...(jev.leitura ? { jev: jev.leitura } : {}) };
  }
}

// ═══ DEPOIS DO ROUTER — persona, prompt e ferramentas ═══════════════════════════
// Recebe a decisão pronta (do sistema ou do n8n) e aplica o ratchet, o prompt da persona e os acabamentos.
async function definirAgente(pre: PreRouter, provedor: ProvedorIA | null, tel: Telemetria, decisao: DecisaoRouter | null, permitirAulaV2 = false) {
  const { remotejid, ctx, lead, vars, campanha, aulaPiloto, aulaDaCampanha, contextoTemporal, persona, ehCampanha,
    agenteAnterior, notaTroca, aberturaControlada, sinalTroca } = pre;
  const textosDoPrompt = blocosDoPrompt(pre.conjuntoPrompt);
  // Com a chave cache_prefixo_fixo, nome e curso vão como marcador (prefixoFixo.ts).
  const varsPrompt = ctx.marcadores ? varsComMarcadores(vars) : vars;
  const extrasDaDecisao = { ...(decisao?.jev ? { jev: decisao.jev } : {}), ...(decisao?.fonte ? { fonte: decisao.fonte } : {}) };
  let promptAgente: string;
  let tools: any[];
  // Regras no lugar dos blocos fixos (memória humana, fatos, disponibilidade, eventos, ficha, voz, canal):
  // só a abertura da aula v2, como no v9 (prompt + regras). undefined = montagem de sempre.
  let regrasSubstitutas: string | undefined;
  const usarAulaV2 = permitirAulaV2 && pre.aulaV2 === true;
  // A nota vai no bloco de contexto temporal: relido a cada volta, fora do prefixo cacheado.
  let contextoEfetivo = comNotaNoContexto(contextoTemporal, notaTroca);
  if (aberturaControlada) contextoEfetivo += '\n\n' + NOTA_ABERTURA_CONTROLADA;
  // Canário (19/09/2026): o fecho do convite ("ainda hoje" × "amanhã cedo") vem do relógio, não do
  // modelo — vai junto do contexto temporal, fora do cache, relido a cada volta.
  if (ctx.ficha && !aulaPiloto) contextoEfetivo = `${contextoEfetivo}\n\n${blocoConviteAgenda(undefined, await carregarDiasSemAtendimento(supabase), ctx.regrasV2 === true)}`;
  // Na v2 a missão da aula vem do contextoAulaV2 (sem a ficha antiga da pós), montado mais abaixo.
  if (aulaPiloto && !usarAulaV2) contextoEfetivo += contextoAulaPiloto(aulaDaCampanha);
  if (persona === 'aula' && campanha?.origem === 'convite_base') {
    // Na v2 a ordem das perguntas é do prompt (atuação, depois formação): fica só o aviso da inscrição.
    // Regras v2 (P8): a pergunta de conexão é a do roteiro da aula, num lugar só.
    contextoEfetivo += usarAulaV2 || ctx.regrasV2
      ? '\n\nORIGEM DA CAMPANHA: convite enviado à base. Receber esse convite não comprova inscrição. Não diga que ele se inscreveu nem pergunte por que se cadastrou sem ele confirmar.'
      : '\n\nORIGEM DA CAMPANHA: convite enviado à base. Receber esse convite não comprova inscrição. Não diga que ele se inscreveu nem pergunte por que se cadastrou sem ele confirmar. A pergunta de conexão é: "e me conta, com o que vc trabalha hoje e qual a sua formação?"';
  }
  let agenteEfetivo: string;

  // ▸ Caminho A — recontato (no-show): missão fixa, NÃO passa pelo router.
  if (persona === 'recontato') {
    agenteEfetivo = 'agente_recontato';
    promptAgente = renderPrompt(textosDoPrompt.recontato ?? AGENTE_RECONTATO, varsPrompt);
    tools = await toolsDoAgente('agente_recontato', provedor, pre.conjuntoPrompt);
    const dossie = montarDossieRecontato(lead?.contexto_recontato);
    // Regras v2 (M6): o dossiê soma ao contexto montado (CONVITE DE AGENDA, nota de troca); a v1 segue trocando.
    if (dossie) contextoEfetivo = ctx.regrasV2 ? `${contextoEfetivo}\n\n${dossie}` : `${contextoTemporal}\n\n${dossie}`;
    tel.registrar('router_decisao', {
      decidiu: 'agente_recontato',
      efetivo: 'agente_recontato',
      anterior: lead?.agente_atual ?? null,
      persona: 'recontato',
      dossie: dossie ? true : false,
    }, 0);
    // ▸ Caminho B — número de anúncio: a abertura coleta nome → curso → formação; o router só promove depois.
  } else if (ehCampanha) {
    // ⚠️ NA CAMPANHA DIRETA O ROUTER NÃO DECIDE A ABERTURA (decisão do usuário
    // 2026-07-25). O lead de anúncio SEMPRE entra na COLETA (nome → curso → formação):
    // deixar o router escolher abre a porta pra ele mandar direto pro qualificador —
    // que assume horário já escolhido — e a coleta nunca acontecer, que é justamente o
    // motivo desta persona existir. O router segue consultado só pra PROMOVER ao
    // fechamento, e a promoção só vale DEPOIS que nome E formação já foram coletados.
    // O ratchet continua valendo: promovido a qualificador, não volta pra abertura.
    const coletaFeita = pre.coletaFeita;
    let agenteAtual = agenteAnterior === 'agente_qualificador' ? 'agente_qualificador' : 'agente_validacao';
    let decidiu: string = agenteAtual;
    const consultarRouter = pre.precisaRouter;
    if (consultarRouter && decisao?.agente) {
      decidiu = decisao.agente;
      if (decidiu === 'agente_qualificador') agenteAtual = 'agente_qualificador';
    }
    await atualizarLead(supabase, remotejid, { agente_atual: agenteAtual });
    agenteEfetivo = agenteAtual;
    tel.registrar('router_decisao', {
      decidiu,
      efetivo: agenteAtual,
      anterior: lead?.agente_atual ?? null,
      persona,
      coleta_feita: coletaFeita,
      router_consultado: consultarRouter,
      troca_numero: sinalTroca.trocou,
      ratchet_ignorado: agenteAnterior !== (lead?.agente_atual ?? null),
      ...extrasDaDecisao,
    }, decisao?.ms ?? 0);
    promptAgente = renderPrompt(
      agenteAtual === 'agente_qualificador' ? textosDoPrompt.qualificador : textosDoPrompt.campanha ?? AGENTE_CAMPANHA_DIRETA,
      varsPrompt,
    );
    tools = await toolsDaVez((a) => toolsDoAgente(a, provedor, pre.conjuntoPrompt), agenteAtual, true);
  } else {
    // ▸ Caminho C — padrão (e aula): o router decide e o ratchet grava em agente_atual.
    // Router (em erro, mantém o agente atual — não derruba a conversa).
    // Sem decisão (o router falhou): mantém o agente atual — não derruba a conversa.
    const routerFallback = !decisao?.agente;
    let proximo: AgenteRouter = decisao?.agente
      ?? (agenteAnterior === 'agente_qualificador' ? 'agente_qualificador' : 'agente_validacao');
    // Escolheu um horário oferecido (agendaEscolhida.ts, 17/10/2026, caso Manu): vai para o agente que agenda,
    // mesmo que o router tenha mantido a abertura (que não tem a ferramenta). Desde 08/12/2026 não exige formação
    // aprovada: o horário vem primeiro e é o agente que agenda quem pergunta a formação antes de criar a reunião.
    if (proximo === 'agente_validacao' && persona !== 'aula' && await chaveDeEnsaioLigada(supabase, 'agenda_escolha_fechamento', pre.telefone)) {
      const historicoAgenda = await carregarHistorico(supabase, remotejid);
      if (escolheuHorarioOfertado(historicoAgenda, pre.conteudo, Date.now(), await carregarFusoDoLead(supabase, pre.telefone))) {
        proximo = 'agente_qualificador';
        tel.registrar('router_corrigido', { motivo: 'escolheu_horario_ofertado', router: decisao?.agente ?? null });
      }
    }
    const agenteAtual = await atualizarAgenteComRatchet(supabase, remotejid, agenteAnterior, proximo);
    agenteEfetivo = agenteAtual;
    tel.registrar('router_decisao', {
      decidiu: proximo,
      efetivo: agenteAtual,
      anterior: lead?.agente_atual ?? null,
      fallback: routerFallback,
      troca_numero: sinalTroca.trocou,
      ratchet_ignorado: agenteAnterior !== (lead?.agente_atual ?? null),
      persona,
      ...extrasDaDecisao,
    }, decisao?.ms ?? 0);
    // (campanha_direta não cai aqui — tem branch próprio, sem router na abertura)
    // Persona aula: a abertura é o prompt da aula com as tools de `agente_aula` (as mesmas
    // 9 da validação); o fechamento é o qualificador de sempre.
    const abrirComAula = persona === 'aula' && agenteAtual !== 'agente_qualificador';
    if (abrirComAula && usarAulaV2) {
      // IA de aula v2: o mesmo prompt, as mesmas regras, as mesmas ferramentas e o mesmo contexto do v9.
      const varsV2 = { ...vars, ...varsAulaV2(aulaDaCampanha?.curso_nome) };
      promptAgente = renderPrompt(AULA_V2_ABERTURA, varsV2);
      regrasSubstitutas = renderPrompt(AULA_V2_REGRAS, varsV2);
      tools = await toolsDaAulaV2(supabase, await toolsDoAgente('agente_aula', provedor, pre.conjuntoPrompt), aulaDaCampanha?.curso_nome);
      ctx.soInformar = true;
      ctx.cursoDaAula = aulaDaCampanha?.curso_nome ?? null;
      contextoEfetivo += await contextoAulaV2(supabase, lead, aulaDaCampanha, new Date());
    } else {
      promptAgente = renderPrompt(
        agenteAtual === 'agente_qualificador' ? textosDoPrompt.qualificador : abrirComAula ? textosDoPrompt.aula ?? AGENTE_AULA : textosDoPrompt.validacao,
        varsPrompt,
      );
      tools = await toolsDoAgente(abrirComAula ? 'agente_aula' : agenteAtual, provedor, pre.conjuntoPrompt);
    }
    if (pre.recontatoPorEtapa) {
      const dossie = montarDossieRecontato(pre.falta ?? lead?.contexto_recontato);
      contextoEfetivo += contextoDoRecontato(dossie);
      tel.registrar('recontato_por_etapa', { dossie: Boolean(dossie), agente: agenteAtual, pelo_funil: Boolean(pre.falta) });
    }
  }
  // ▸ Acabamentos do prompt (valem para todas as personas): presente da Escola gratuita, aviso de
  //   que a conversa veio do chat do site e, no canário, o gancho do "primeiro lote".
  // PRESENTE DA ESCOLA (2026-08-05): conversa que acaba sem reunião leva o convite da
  // biblioteca gratuita junto da despedida. Apensado AQUI, no ponto único onde o prompt
  // já foi renderizado, para valer nas QUATRO personas sem editar o prompts.ts (gerado
  // pela extração do n8n). Régua e link em escolaGratuita.ts.
  // ...MENOS pra quem já está dentro da Escola: aí o bloco vira o aviso de que ela já tem
  // acesso. A RPC casa por telefone canônico (o 9º dígito diverge à vontade entre
  // `leads.whatsapp` e o remotejid) e custa ~6ms, varrendo as linhas DA TAG e não `leads`.
  // Falha de rede aqui NÃO pode calar o agente: no erro, assume "não está na Escola" e o
  // convite volta ao comportamento antigo, que é o lado seguro dessa moeda.
  let estaNaEscola = false;
  try {
    const { data, error } = await supabase.rpc('crm_esta_na_escola', { p_remotejid: remotejid });
    if (error) throw new Error(error.message);
    estaNaEscola = data === true;
  } catch (e) {
    tel.registrar('erro', { onde: 'crm_esta_na_escola' }, undefined, String((e as Error)?.message ?? e));
  }
  if (!regrasSubstitutas) promptAgente = comBlocoDaEscola(promptAgente, estaNaEscola, undefined, ctx.fluxoDaEscola?.continuo ? LINK_DA_ESCOLA : undefined);
  // Conversa que veio do CHAT DO SITE: o agente precisa saber que o canal mudou, senão
  // fala como se ainda estivesse lá ("já te mandei pelo whats", dito NO whats).
  promptAgente = comContinuidadeWebchat(promptAgente, lead?.veio_do_webchat_em);
  // Canário (19/09/2026): gancho do "primeiro lote promocional" no lugar da "secretaria", a 2ª
  // abordagem com o nome e o CONVITE DE AGENDA (ganchoLote.ts). Produção segue com o texto antigo.
  if (ctx.ficha && !aulaPiloto && !regrasSubstitutas) {
    const gancho = comGanchoDoLote(promptAgente, ctx.marcadores
      ? { nome: MARCADOR_NOME, curso: MARCADOR_CURSO } : { nome: vars.nome, curso: vars.curso_interesse_original });
    promptAgente = gancho.prompt;
    tel.registrar('gancho_lote', gancho.trocas);
  }
  // O nome da IA é do número (nomeDoAgente.ts, 11/12/2026): Amanda no número da Amanda, Ana nos femininos sem nome.
  if (!aulaPiloto && ctx.canal !== 'webchat' && await chaveDeEnsaioLigada(supabase, CHAVE_NOME_DO_AGENTE, ctx.telefone)) {
    const persona = await carregarPersonaDoNumero(supabase, ctx.waAccountId);
    if (!ehPersonaPadrao(persona)) {
      ctx.personaDoNumero = persona;
      contextoEfetivo += notaDoNomeDoAgente(persona);
      tel.registrar('nome_do_agente', { nome: persona.nome, feminino: persona.feminino });
    }
  }
  // O fuso que o DDD sugere (fusoDoLead.ts, 11/12/2026): a agenda é de Brasília e o horário de lá vai como condição.
  if (!aulaPiloto && ctx.canal !== 'webchat') {
    ctx.fusoDoLead = await carregarFusoDoLead(supabase, ctx.telefone);
    if (ctx.fusoDoLead) {
      contextoEfetivo += notaDoFuso(ctx.fusoDoLead);
      tel.registrar('fuso_do_lead', { sigla: ctx.fusoDoLead.sigla, diferenca: ctx.fusoDoLead.diferenca });
    }
  }
  // Quem indicou (quemIndicou.ts, 11/12/2026): o nome do cadastro da indicação entra como fato do lead, com ou
  // sem pós definida. Sem ele a IA respondia "o nome do colega eu não tenho aqui".
  if (!aulaPiloto && await chaveDeEnsaioLigada(supabase, CHAVE_QUEM_INDICOU, ctx.telefone)) {
    const quem = await carregarQuemIndicou(supabase, ctx.telefone);
    if (quem) {
      ctx.quemIndicou = quem;
      contextoEfetivo += notaQuemIndicou(quem);
      tel.registrar('quem_indicou', { no_contexto: true, sem_pos_definida: ctx.semPosDefinida === true });
    }
  }
  if (ctx.semPosDefinida) {
    contextoEfetivo += ctx.leadDaEscola ? NOTA_SEM_POS_ESCOLA : ctx.cadastroProprio ? NOTA_SEM_POS_CADASTRO : NOTA_SEM_POS;
    if (portfolioJaEnviado(await carregarHistorico(supabase, remotejid))) contextoEfetivo += NOTA_PORTFOLIO_ENVIADO;
  }
  // Conhecer a pessoa antes do convite, pelo mapa do Wellinton (aberturaMapa.ts, 16/10/2026): só na
  // abertura de vendas da Luna, com a chave. Até duas perguntas do mapa; depois, a abertura da oferta.
  if (agenteEfetivo === 'agente_validacao' && persona === 'qualificador' && !pre.recontatoPorEtapa && !ehCampanha && !aulaPiloto && !regrasSubstitutas
    && promptAgente.includes(TITULO_SECAO_GANCHO) && await aberturaMapaLigada(supabase, String(remotejid).split('@')[0])) {
    try {
      const abertura = await aberturaDaRodada(supabase, { prompt: promptAgente, curso: lead?.curso_interesse_original, lead,
        historico: () => carregarHistorico(supabase, remotejid) });
      const fase = abertura.fase;
      if (abertura.aplicado) {
        promptAgente = abertura.prompt;
        contextoEfetivo += abertura.bloco;
        // Antes do convite, a coleta devolve o fato, não "pergunte a data" (proximoPassoColeta.ts, 26/10/2026).
        // O lead da Escola é qualificado antes do convite: para ele a data se pergunta na hora.
        if (!ctx.leadDaEscola && await coletaFatoAntesDoConviteLigada(supabase, String(remotejid).split('@')[0])) ctx.coletaAntesDoConvite = true;
      }
      tel.registrar('abertura_mapa', { grupo: abertura.grupo, fase: fase?.fase ?? null, feitas: fase?.feitas ?? null,
        perfil: fase?.perfil?.ramo ?? null, estudante: fase?.estudante ?? null, coleta_fato: ctx.coletaAntesDoConvite === true,
        aplicado: abertura.aplicado });
    } catch (e) {
      tel.registrar('erro', { onde: 'abertura_mapa' }, undefined, String((e as Error)?.message ?? e));
    }
  }
  return { promptAgente, tools, contextoEfetivo, agenteEfetivo, estaNaEscola, regrasSubstitutas };
}

// Preparo completo da PRODUÇÃO: as duas metades com o router do sistema no meio (o agente no n8n
// chama as metades separadas, com o router dele no meio). Mesma ordem de antes do corte.
/** O roteador sai de cena? Só no SDR Pós (sem aula, anúncio, recontato ou lead sem pós) com o prompt por etapa ligado. */
async function semRoteador(pre: PreRouter): Promise<boolean> {
  if (pre.conjuntoPrompt !== 'luna-v2' || pre.persona === 'aula' || pre.persona === 'recontato' || pre.ehCampanha || pre.aulaPiloto) return false;
  if ((pre.lead?.modo_recontato === true && !pre.recontatoPorEtapa) || pre.ctx.semPosDefinida) return false;
  for (const chave of [CHAVE_PROMPT_ENXUTO, CHAVE_PROMPT_POR_ETAPA, CHAVE_ETAPA_SEM_ROTEADOR]) {
    if (!(await chaveDeEnsaioLigada(supabase, chave, pre.telefone))) return false;
  }
  return true;
}

/**
 * O híbrido vale só para o SDR Pós (sem aula, anúncio, recontato ou lead sem pós) e com a chave ligada. No fluxo do link
 * da Escola vale também sem pós: é a leitura que diz se "agora não" recebe a resposta da IA ou o áudio (escolaNaRodada.ts).
 */
async function comRoteadorDeEtapa(pre: PreRouter): Promise<boolean> {
  if (pre.persona === 'aula' || pre.persona === 'recontato' || pre.ehCampanha || pre.aulaPiloto) return false;
  if ((pre.lead?.modo_recontato === true && !pre.recontatoPorEtapa) || (pre.ctx.semPosDefinida && !pre.ctx.fluxoDaEscola?.continuo)) return false;
  return await chaveDeEnsaioLigada(supabase, CHAVE_ROTEADOR_DE_ETAPA, pre.telefone);
}

/** A chamada dos fatos, com o mesmo histórico em texto que o roteador recebe. Nunca derruba a rodada. */
async function lerFatosDaEtapa(pre: PreRouter, provedor: ProvedorIA | null, tel: Telemetria): Promise<FatosDaEtapa | null> {
  const inicio = Date.now();
  try {
    const historico = limparParaRouter(comNotaParaRouter(await carregarHistorico(supabase, pre.remotejid), pre.notaTroca));
    const fatos = await chamarFatosDaEtapa(historico, (m) => tel.registrar('llm_chamada', {
      volta: 0, agente: 'fatos_da_etapa', provedor: provedor?.nome ?? 'anthropic', modelo: m.model ?? null,
      tokens_entrada: m.usage?.input_tokens ?? null, tokens_saida: m.usage?.output_tokens ?? null,
      cache_lido: m.usage?.cache_read_input_tokens ?? null, cache_escrito: m.usage?.cache_creation_input_tokens ?? null,
    }, Date.now() - inicio), provedor);
    return fatos;
  } catch (e) {
    tel.registrar('erro', { onde: 'fatos_da_etapa' }, Date.now() - inicio, String((e as Error)?.message ?? e));
    return null;
  }
}

async function prepararRodada(remotejid: string, itensDoLote: any[], tel: Telemetria) {
  const inicio = await prepararAntesDoRouter(remotejid, itensDoLote, tel);
  if (!inicio) return null;
  const { pre, provedor } = inicio;
  // O router é uma chamada paga como as outras (1 por rodada, histórico inteiro): sem
  // este registro o painel "Uso de IA" ficava ~US$ 40 abaixo da fatura num dia de pico
  // (15/09/2026). `volta: 0` + `agente: 'router'` separam do loop principal.
  const registrarUsoRouter = (m: MetadadosRespostaRouter) => tel.registrar('llm_chamada', {
    volta: 0,
    agente: 'router',
    provedor: apoioDe(provedor)?.nome ?? 'anthropic',
    modelo: m.model ?? null,
    raciocinio_encadeado: m.raciocinio_encadeado === true,
    raciocinios_reenviados: m.raciocinios_reenviados ?? 0,
    tokens_entrada: m.usage?.input_tokens ?? null,
    tokens_saida: m.usage?.output_tokens ?? null,
    cache_lido: m.usage?.cache_read_input_tokens ?? null,
    cache_escrito: m.usage?.cache_creation_input_tokens ?? null,
  });
  // Leitura do lead pelo Jev para a ficha (29/09/2026, leituraJev.ts), mesmo recorte do router.
  // Sai JÁ, em paralelo com o router e as tools; só a 1ª volta do loop espera por ela.
  const leituraPromessa: Promise<LeituraLead | null> = pre.configLeitura
    ? carregarHistorico(supabase, remotejid)
      .then((h) => lerLeadComJev(limparParaRouter(h), pre.itens.map((i: any) => String(i?.mensagem ?? '')).filter(Boolean)))
      .catch(() => null)
    : Promise.resolve(null);
  const observarRouter = await observadorDaRodada(supabase, remotejid, tel.rodadaId, 'router', pre.itens.map((i: any) => i.msg_id).filter(Boolean));
  if (observarRouter) {
    tel.capturarEtapa = (etapa, entrada, saida) => capturarEtapa(observarRouter, etapa, entrada, saida);
    await tel.capturarEtapa('contexto_lead', {
      nome: pre.lead?.nome ?? null, curso: pre.lead?.curso_interesse_original ?? null,
      formacao: pre.lead?.formacao_academica ?? null,
      origem: 'cliente_ppg_leads_sdr + ajustes registrados nesta rodada',
    }, { variaveis_do_prompt: pre.vars, contexto_temporal: pre.contextoTemporal, persona: pre.persona });
  }
  // Fase 2 (03/12/2026, chave etapa_sem_roteador): no SDR Pós com o prompt por etapa, o que a IA lê e as
  // ferramentas dela já não dependem do roteador. A etapa, calculada pelos fatos, passa a indicar o agente,
  // e a chamada de modelo do roteador deixa de existir. Se a leitura falhar, o roteador roda como sempre.
  let decisao: DecisaoRouter | null = null;
  if (pre.precisaRouter && await semRoteador(pre)) {
    const inicioEtapa = Date.now();
    try {
      const leitura = lerEtapa(sanitizarHistorico(await carregarHistorico(supabase, remotejid)), { reuniaoMarcada: pre.reuniaoMarcadaNaAgenda, reuniaoAnterior: pre.recontatoPorEtapa });
      decisao = { agente: agenteDaEtapa(leitura.etapa), ms: Date.now() - inicioEtapa, fonte: `etapa:${leitura.etapa}` };
    } catch (e) {
      tel.registrar('erro', { onde: 'etapa_sem_roteador' }, undefined, String((e as Error)?.message ?? e));
    }
  }
  // Híbrido (roteadorDeEtapa.ts, chave roteador_de_etapa): os fatos da etapa saem numa chamada À PARTE, ao mesmo
  // tempo que o roteador, que fica intocado. Medido em 135 rodadas conferidas: etapa certa em 95,45%, contra 68,18%
  // da leitura por texto. Falhou a chamada = sem fatos, e a etapa segue pela leitura por texto, como hoje.
  const fatosPromessa: Promise<FatosDaEtapa | null> = pre.precisaRouter && await comRoteadorDeEtapa(pre)
    ? lerFatosDaEtapa(pre, apoioDe(provedor), tel) : Promise.resolve(null);
  if (!decisao && pre.precisaRouter) decisao = await rotearNoSistema(pre, provedor, registrarUsoRouter, observarRouter);
  const fatosDaEtapa = await fatosPromessa;
  const depois = await definirAgente(pre, provedor, tel, decisao, true);
  const doUltimoCom = (campo: string): any =>
    [...pre.itens].reverse().find((i: any) => i?.[campo] != null)?.[campo] ?? null;
  return { ...pre, doUltimoCom, provedor, leituraPromessa, fatosDaEtapa, ...depois };
}



// As duas pontas que o agente no n8n assume (rotasN8n.ts): a chamada da Luna e a execução das
// ferramentas. Sem `pontas` = produção, tudo aqui dentro, como sempre foi.
type PontasDaRodada = {
  provedor?: (p: ProvedorIA) => ProvedorIA;
  executarFerramenta?: (chamada: { id: string; name: string; input: any }, ctx: CtxConversa) => Promise<Record<string, unknown>>;
};

async function rodadaAgente(remotejid: string, itensDoLote: any[], tel: Telemetria, pontas?: PontasDaRodada): Promise<void> {
  const preparo = await prepararRodada(remotejid, itensDoLote, tel);
  if (!preparo) return;
  // `let`: o loop reatribui parte delas (provedor no fallback, lead, contexto…), como antes.
  let { inicioRodada, conteudo, doUltimoCom, telefone, provedor, registrarFalaAposEnvio, conjuntoPrompt, ctx, lead, pedidoPorPalavraChave, aberturaControlada, desdeLimpeza, sinalTroca, aulaPiloto, aulaDaCampanha, aplicarTroca, configLeitura, leituraPromessa, promptAgente, tools, contextoEfetivo, agenteEfetivo, estaNaEscola, reuniaoMarcadaNaAgenda: marcadaNaAgenda, notaReunioes, regrasSubstitutas } = preparo;
  const observarModelo = await observadorDaRodada(supabase, remotejid, tel.rodadaId, agenteEfetivo, itensDoLote.map(i => i.msg_id).filter(Boolean));
  // Reunião criada ou remarcada NESTA rodada: a agenda lida no preparo ainda não a conhece.
  let agendouNestaRodada = false;
  // Etapa do atendimento (etapa.ts): vai em todo `rodada_fim` desta rodada, por eventos.ts. Só observa.
  // Rodada que se cala antes de ler o histórico sai sem etapa (o `motivo` dela já diz por quê).
  let historicoDaEtapa: readonly Msg[] | null = null;
  // Lead da Escola que voltou depois de dias sem falar: a etapa sai só do contato de agora (contatoNovo.ts).
  let contatoDaEtapa: readonly Msg[] | null = null;
  // A etapa também vai para o lead (cliente_ppg_leads_sdr.etapa_atendimento), para aparecer no card do CRM.
  // É a foto da última resposta: a fonte continua sendo o cálculo. Só grava quando muda, e nunca derruba a rodada.
  let etapaNoLead: string | null = lead?.etapa_atendimento ?? null;
  tel.aoFecharRodada = (falasDaRodada) => {
    if (!historicoDaEtapa) return {};
    const porTexto = etapaDoContato(historicoDaEtapa, contatoDaEtapa, { reuniaoMarcada: agendouNestaRodada ? true : marcadaNaAgenda, falasDaRodada, reuniaoAnterior: preparo.recontatoPorEtapa });
    // Com o híbrido ligado, a etapa que vale (telemetria e card) é a dele; a leitura por texto fica ao lado, para comparar.
    const hibrido = preparo.fatosDaEtapa ? leituraDoHibrido(agenteEfetivo === 'agente_qualificador' ? 'agente_qualificador' : 'agente_validacao', preparo.fatosDaEtapa) : null;
    const lida = hibrido ? { ...porTexto, etapa: etapaDoRoteador(hibrido, { reuniaoMarcada: agendouNestaRodada ? true : marcadaNaAgenda }),
      convite: hibrido.convite_feito, lead_quer_horario: hibrido.lead_quer_horario, escolheu_horario: hibrido.escolheu_horario,
      fonte_da_etapa: 'hibrido', etapa_por_texto: porTexto.etapa } : { ...porTexto, fonte_da_etapa: 'texto' };
    const leitura = preparo.recontatoPorEtapa ? { ...etapaDeQuemTeveReuniao(lida), recontato: true } : lida;
    if (leitura.etapa !== etapaNoLead) {
      etapaNoLead = leitura.etapa;
      atualizarLead(supabase, remotejid, { etapa_atendimento: leitura.etapa, etapa_atendimento_em: new Date().toISOString() })
        .catch((e) => console.error('[crm-agente-sdr] etapa no lead (segue sem gravar):', (e as Error)?.message ?? e));
    }
    return { ...leitura, agente: agenteEfetivo };
  };
  // Quem volta depois de dias sem falar começa um contato novo: recusa antiga não vale como resposta (contatoNovo.ts).
  const lerContatoNovo = !aulaPiloto && await chaveDeEnsaioLigada(supabase, CHAVE_CONTATO_NOVO, telefone);
  // Corte do prompt (corteDoPrompt.ts, chave prompt_enxuto): só o SDR Pós (abertura e fechamento) nas regras v2.
  // Quatro blocos que iam para todo lead passam a entrar só quando a conversa tem o assunto.
  const promptEnxuto = conjuntoPrompt === 'luna-v2' && !regrasSubstitutas && !aulaPiloto
    && (agenteEfetivo === 'agente_validacao' || agenteEfetivo === 'agente_qualificador')
    && await chaveDeEnsaioLigada(supabase, CHAVE_PROMPT_ENXUTO, telefone);
  // Prompt por etapa (promptPorEtapa.ts, chave prompt_por_etapa): um prompt só para o SDR Pós. O roteador ainda
  // roda (a fase 2 o tira), mas o que a IA lê e as ferramentas que ela tem deixam de depender dele.
  const foraPorRecontato = lead?.modo_recontato === true && !preparo.recontatoPorEtapa;
  const porEtapa = promptEnxuto && !foraPorRecontato && !ctx.semPosDefinida
    && await chaveDeEnsaioLigada(supabase, CHAVE_PROMPT_POR_ETAPA, telefone);
  // Cadastro com a graduação: a pergunta de conclusão pronta entra na SITUAÇÃO (promptPorEtapa.ts).
  const daEscolaPeloCadastro = porEtapa && ctx.leadDaEscola === true && await chaveDeEnsaioLigada(supabase, CHAVE_PERGUNTA_DO_CADASTRO, telefone);
  const perguntaDeFormacaoPronta = porEtapa && await chaveDeEnsaioLigada(supabase, CHAVE_PERGUNTA_DE_FORMACAO, telefone);
  // Pedido de valor (pedidoDeValor.ts, chave quebra_do_valor): só no SDR Pós. O 1º pedido de valor recebe a fala
  // da condição com o valor de 2026 com horários (a quebra); o 2º, o cronograma. Quem decide é a ferramenta, pela ficha do lead.
  // Com a regra valendo, o prompt por etapa vai sem o desvio de preço e a descrição da ferramenta diz que o pedido
  // de valor é dela: a IA não tem outra resposta de preço à mão (mensagem longa, que o motor não lê).
  const valorNaFerramenta = Boolean(preparo.quebraDoValor && ctx.ficha && !aulaPiloto && !aulaDaCampanha && !regrasSubstitutas
    && !ctx.semPosDefinida && !foraPorRecontato && (agenteEfetivo === 'agente_validacao' || agenteEfetivo === 'agente_qualificador'));
  const toolsPorEtapa = porEtapa
    ? descricoesPorEtapa(await toolsDoAgente('agente_qualificador', provedor, conjuntoPrompt), { valorNaFerramenta,
      ligacaoViraReuniao: await chaveDeEnsaioLigada(supabase, CHAVE_LIGACAO_VIRA_REUNIAO, telefone) }) : null;
  // Horário no envio (horarioNoEnvio.ts, chave horario_no_envio): só no SDR Pós. Depois de mandar o cronograma,
  // a ferramenta consulta a agenda e devolve um horário com a pergunta pronta, no lugar da explicação da condição.
  if (promptEnxuto && !foraPorRecontato && !ctx.semPosDefinida && !aulaDaCampanha
    && await chaveDeEnsaioLigada(supabase, CHAVE_HORARIO_NO_ENVIO, telefone)) {
    ctx.horarioNoEnvio = true;
    tel.registrar('horario_no_envio', { ligado: true });
  }
  // Áudio de abertura (audioDeAbertura.ts, chave audio_de_abertura): lead novo de pós ou MBA. Depois da resposta
  // da IA sai o áudio gravado e, em seguida, dois horários da agenda. A ficha desta rodada já avisa a IA.
  // O lead da Escola tem o áudio dele (audioDaEscola.ts): depois que ele escolhe a pós, a IA qualifica e só então
  // oferece o horário (21/12/2026). O áudio de abertura levaria os horários antes da formação.
  const sdrPosParaAudio = Boolean(ctx.ficha && !aulaPiloto && !aulaDaCampanha && !regrasSubstitutas && !ctx.semPosDefinida && !ctx.leadDaEscola
    && !foraPorRecontato && !preparo.recontatoPorEtapa && lead?.modo_recontato !== true
    && (agenteEfetivo === 'agente_validacao' || agenteEfetivo === 'agente_qualificador'));
  // O convite cabe agora? (fato da leitura da conversa, roteadorDeEtapa.ts). Quem quer horário está no convite.
  const conviteNaoCabe = preparo.fatosDaEtapa?.cabe_convite_agora === false && preparo.fatosDaEtapa.lead_quer_horario !== true;
  if (conviteNaoCabe) ctx.conviteNaoCabe = true;
  const audioDeAbertura = await prepararAudioDeAbertura(supabase, {
    telefone, remotejid, waAccountId: ctx.waAccountId, canal: ctx.canal, foraDoPublico: !sdrPosParaAudio, lead,
    cabeConvite: conviteNaoCabe ? false : preparo.fatosDaEtapa?.cabe_convite_agora ?? null });
  if (audioDeAbertura.previsto) {
    ctx.audioDeAberturaPrevisto = true;
    tel.registrar('audio_de_abertura', { previsto: true, ...audioDeAbertura.previsto });
  } else if (audioDeAbertura.motivo === MOTIVO_CONVITE_NAO_CABE) {
    // O áudio espera a vez (o lead recusou, adiou, faz outra pós ou é estudante): fica registrado para medir.
    tel.registrar('audio_de_abertura', { previsto: false, motivo: audioDeAbertura.motivo });
  }
  // A fala fixa só sai quando a leva é só o pedido: com outra pergunta junto, a IA escreve (levaTemMaisQueOPedido).
  if (valorNaFerramenta) {
    ctx.fluxoDoValor = { pedido: preparo.pedidoDaRodada ?? null, semHoje: leadDescartouHoje(preparo.itens ?? []) && faladoEmOutroDia(preparo.itens ?? [], Date.now()) === null,
      falaFixa: Boolean(preparo.pedidoDaRodada) && !levaTemMaisQueOPedido(preparo.itens ?? []) };
  }
  // A fala que uma ferramenta devolveu pronta (`fala_pronta`): a volta seguinte a entrega sem chamar o modelo.
  let falaEmCodigo: string | null = null;
  let motivoDaFalaEmCodigo = 'pedido_de_valor';
  // Trava de horário lida (horarioOferecido.ts): o leitor separa horário oferecido de citado, e a resposta
  // descartada vira a oferta do código.
  const travaHorarioLida = await chaveDeEnsaioLigada(supabase, CHAVE_TRAVA_HORARIO_LIDA, telefone);
  let ofertaNoLugarDada = false;
  let etapaDaVolta: string | null = null;
  // Agente no n8n: a Luna é chamada pelo webhook do n8n (o router, feito no preparo, não).
  if (pontas?.provedor && provedor) provedor = pontas.provedor(provedor);
  // O histórico entra no cache da OpenAI (provedorOpenai.ts, cacheConversa, 30/12/2026). Só na conversa: as chamadas de apoio são curtas.
  const provedorDaConversa = provedor?.formato === 'openai' && await chaveDeEnsaioLigada(supabase, 'cache_conversa', telefone)
    ? { ...provedor, cacheConversa: true } : provedor;
  const executarFerramenta = pontas?.executarFerramenta ?? ((chamada, c) => executarTool(supabase, chamada, c));
  const renovar = lockRenovar(remotejid);
  // Ferramenta chamada pelo CÓDIGO: fica no histórico e na telemetria como qualquer outra.
  const chamarEmCodigo = async (chamada: { id: string; name: string; input: Record<string, unknown> }): Promise<Record<string, unknown>> => {
    const inicioTool = Date.now();
    const saida = await executarFerramenta(chamada, ctx);
    tel.registrar('tool_exec', { tool: chamada.name, input: chamada.input, output: resumir(saida, 8000), em_codigo: true }, Date.now() - inicioTool);
    await gravarMensagem(supabase, remotejid, { role: 'assistant', content: [{ type: 'tool_use', ...chamada }] });
    await gravarMensagem(supabase, remotejid, { role: 'user', content: montarToolResults([{ ...saida, id: chamada.id }]) });
    return saida;
  };

  // ▸ Regras de encerramento e instruções pós-pausa/retorno: regrasDaRodada.ts.
  let pausouPorTool = false;
  let encerrouPorTool = false;
  let retornoPorFormatura = false;
  // Guardado como OBJETO (tool + input), não como boolean: quem decide o presente da Escola
  // precisa saber o MOTIVO — "pediu ligação" e "desistiu" encerram a rodada do mesmo jeito
  // e merecem tratamento oposto. Ver mereceOPresente() em escolaGratuita.ts.
  let encerramento: Encerramento | null = null;

  const INSTRUCAO_POS_PAUSA = instrucaoPosPausa(estaNaEscola, ctx.regrasV2 === true);
  // Despedida com a Central de Talentos e a Academy (despedidaComPlataformas.ts), pela chave de ensaio.
  const despedidaComPlataformas = await chaveDeEnsaioLigada(supabase, CHAVE_DESPEDIDA_COM_PLATAFORMAS, telefone);
  // Assunto de fora da PPG (foraDoAssunto.ts): bloco no fim do prompt, pela chave de ensaio. Webchat tem prompt próprio.
  const foraDoAssunto = ctx.canal !== 'webchat' && await chaveDeEnsaioLigada(supabase, CHAVE_FORA_DO_ASSUNTO, telefone);
  // ▸ Casos especiais preparados antes do loop: lead que só reagiu com emoji, IA que ficou calada,
  //   oferta de "te chamo na próxima turma" (desliga o follow-up). Cada um com o incidente que o criou.
  // Reação sem texto (caso Peterson) e a instrução dela: regrasDaRodada.ts.
  const levaSoReacao = ehLevaSoReacao(conteudo);
  if (levaSoReacao) tel.registrar('leva_so_reacao', { conteudo: cortar(conteudo, 40) });
  const corrigiuTrava = new Set<CotaDaTrava>(); // travas da fala já corrigidas nesta rodada (travasDaFala.ts)
  let corrigiuVazio = false;   // resposta 100% bastidor: pede de novo 1x antes de calar
  let corrigiuSilencio = false; // silêncio explícito com pergunta do lead no ar: pede a fala 1x
  // CONFIRMAÇÃO DA REUNIÃO (07/12/2026, confirmacaoAgendamento.ts): nasce da ferramenta. Reunião criada ou
  // remarcada → data, monitor e link saem daqui, em código, assim que a ferramenta devolve. O modelo não
  // escreve a confirmação. Sem conferir pausa de atendente nem fala da equipe: a reunião já está na agenda
  // do monitor. Devolve o texto que o lead recebeu, ou null se o envio falhou.
  // Depois dela: no cenário de pausa a rodada acaba; na conversa normal o modelo tem a vez dele para o resto.
  const confirmacoesEntregues: ConfirmacaoAgendamento[] = []; // desta rodada, para medir repetição pelo modelo
  // Entregues ao lead e ainda fora do histórico: entram depois do retorno da ferramenta e antes da fala
  // seguinte do modelo (o pedido ao modelo tem de terminar no retorno da ferramenta, não numa fala da IA).
  let confirmacoesPorGravar: string[] = [];
  const gravarConfirmacoesEntregues = async () => {
    const pendentes = confirmacoesPorGravar;
    confirmacoesPorGravar = [];
    for (const entregue of pendentes) await gravarMensagem(supabase, remotejid, { role: 'assistant', content: entregue });
  };
  const entregarConfirmacaoDaReuniao = async (confirmacao: ConfirmacaoAgendamento, ferramenta: string): Promise<string | null> => {
    const textoConfirmacao = textoConfirmacaoAgendamento(confirmacao);
    const motivo = ferramenta === 'remarcar_agendamento' ? 'reuniao_remarcada' : 'reuniao_criada';
    try {
      const enviada = await enviarFala(humanizarTexto(textoConfirmacao),
        (fala) => enviarResposta(ctx, fala, renovar, tel, undefined));
      const entregue = enviada.envio.aceitos > 0;
      tel.registrar('confirmacao_agendamento_em_codigo', { motivo, com_link: Boolean(confirmacao.link), entregue });
      if (entregue) {
        const confirmacaoEntregue = aberturaControlada ? enviada.texto : textoConfirmacao;
        // Mensagem seguinte, separada (17/12/2026): o horário está travado para o lead. Falha aqui não desfaz a confirmação.
        const travado = textoHorarioTravado(extrairPrimeiroNome(lead?.nome));
        try {
          const segunda = await enviarFala(humanizarTexto(travado), (fala) => enviarResposta(ctx, fala, renovar, tel, undefined));
          if (segunda.envio.aceitos > 0) return `${confirmacaoEntregue}\n\n${aberturaControlada ? segunda.texto : travado}`;
          tel.registrar('erro', { onde: 'horario_travado', motivo, estado: segunda.envio.estado }, undefined, 'mensagem do horário travado não foi aceita no envio');
        } catch (e) {
          tel.registrar('erro', { onde: 'horario_travado', motivo }, undefined, (e as Error)?.message ?? String(e));
        }
        return confirmacaoEntregue;
      }
      tel.registrar('erro', { onde: 'confirmacao_da_reuniao', motivo, estado: enviada.envio.estado }, undefined,
        'reunião na agenda e a confirmação não foi aceita no envio');
    } catch (e) {
      tel.registrar('confirmacao_agendamento_em_codigo', { motivo, com_link: Boolean(confirmacao.link), entregue: false });
      tel.registrar('erro', { onde: 'confirmacao_da_reuniao', motivo }, undefined, (e as Error)?.message ?? String(e));
    }
    return null;
  };
  // Correções de silêncio (CORRECAO_SILENCIO) e de fala só de bastidor (CORRECAO_VAZIO): regrasDaRodada.ts.

  // ▸ A vez da equipe (vendedorNaConversa.ts, 04/12/2026): com a chave vez_da_equipe, uma regra só no lugar das
  //   três abaixo. A equipe respondeu o lead há 10 min ou menos → a IA não fala e a conversa mostra a marca
  //   "IA aguardando a equipe". Vencido o prazo sem a equipe continuar, o banco reapresenta a mensagem pendente
  //   (crm_agente_sdr_retomar_vez) e a rodada segue por aqui, marcando "IA retomou".
  const vezDaEquipeNaRodada = await conferirVezDaEquipe(supabase, telefone);
  if (vezDaEquipeNaRodada.regra === 'nova') {
    if (vezDaEquipeNaRodada.erro) tel.registrar('erro', { onde: 'marcador_vez_da_equipe' }, undefined, vezDaEquipeNaRodada.erro);
    if (vezDaEquipeNaRodada.vez) {
      tel.registrar(MOTIVO_VEZ_DA_EQUIPE, { onde: 'inicio_rodada', minutos: vezDaEquipeNaRodada.vez.minutos,
        ate: new Date(vezDaEquipeNaRodada.vez.ate).toISOString(), marcou: vezDaEquipeNaRodada.marcou });
      tel.registrar('rodada_fim', { voltas_llm: 0, respondeu: false, motivo: MOTIVO_VEZ_DA_EQUIPE }, Date.now() - inicioRodada);
      return;
    }
    if (vezDaEquipeNaRodada.retomou) tel.registrar('vez_da_equipe_retomada', {});
  }
  // ▸ Atendente falando com o lead nos últimos 30 min (respostaAutomatica.ts, 16/10/2026, caso Antônio): a vez
  //   é dele, mesmo com a pausa por prazo vencida.
  if (vezDaEquipeNaRodada.regra === 'antiga' && await chaveDeEnsaioLigada(supabase, 'agente_respeita_atendente', telefone)
    && atendenteFalouHaPouco(await carregarHistorico(supabase, remotejid), Date.now())) {
    tel.registrar('atendente_em_conversa', { minutos: 30 });
    tel.registrar('rodada_fim', { voltas_llm: 0, respondeu: false, motivo: 'atendente_em_conversa' }, Date.now() - inicioRodada);
    return;
  }
  // ▸ Duas vozes (vendedorNaConversa.ts, 01/12/2026): a equipe já respondeu a última mensagem do lead (pelo horário).
  const mensagensDaEquipe = vezDaEquipeNaRodada.regra === 'antiga' ? await ultimasMensagens(supabase, telefone) : [];
  const vezDaEquipe = vendedorRespondeuOLead(mensagensDaEquipe) ? 'respondeu_o_lead'
    : equipeEmConversa(mensagensDaEquipe, Date.now()) ? 'em_conversa' : null;
  if (vezDaEquipe) {
    tel.registrar('vendedor_respondeu_o_lead', { onde: 'inicio_rodada', caso: vezDaEquipe });
    tel.registrar('rodada_fim', { voltas_llm: 0, respondeu: false, motivo: 'vendedor_respondeu_o_lead' }, Date.now() - inicioRodada);
    return;
  }

  // ▸ Mensagem pronta do WhatsApp do lead (respostaAutomatica.ts, 16/10/2026, pedido do Gustavo): a resposta
  //   é "fico no aguardo", em código e uma vez só até o lead escrever de verdade. O modelo respondia ao robô
  //   com "qual o melhor horário pra eu te chamar de novo?", que deixava o follow-up esperando para sempre.
  if (loteSoDeRespostaAutomatica(itensDoLote) && await chaveDeEnsaioLigada(supabase, 'agente_robo_fico_no_aguardo', telefone)) {
    const jaAguardando = jaAguardandoRobo(await carregarHistorico(supabase, remotejid));
    tel.registrar('resposta_automatica_do_lead', { respondeu: !jaAguardando });
    if (!jaAguardando) {
      if (!aberturaControlada) await gravarMensagem(supabase, remotejid, { role: 'assistant', content: FALA_PARA_ROBO });
      const enviada = await enviarFala(FALA_PARA_ROBO,
        (fala) => enviarResposta(ctx, fala, renovar, tel, () => iaPausada(remotejid)));
      if (aberturaControlada && enviada.envio.aceitos) await gravarMensagem(supabase, remotejid, { role: 'assistant', content: enviada.texto });
    }
    tel.registrar('rodada_fim', { voltas_llm: 0, respondeu: !jaAguardando, motivo: 'resposta_automatica' }, Date.now() - inicioRodada);
    return;
  }

  // ▸ Indicação sem pós (indicacaoPortfolio.ts, 16/10/2026): a 1ª resposta do lead que não é recusa recebe o
  //   portfólio e a apresentação pelo código. Falha no envio: segue o modelo, com a nota do portfólio.
  // ▸ Lead da Escola (cadastroNaEscola.ts): áudio, portfólio e pergunta para qualquer resposta dele, também para quem
  //   já tinha uma pós no cadastro. Só não sai com reunião marcada ou com pedido para parar de receber mensagem.
  const recusouAbertura = recusaDaIndicacao(conteudo);
  const historicoDaAbertura = (ctx.semPosDefinida || ctx.leadDaEscola) ? await carregarHistorico(supabase, remotejid) : null;
  const portfolioJaFoi = historicoDaAbertura ? portfolioJaEnviado(historicoDaAbertura) : true;
  // ▸ Fluxo do link da Escola (fluxoDaEscola.ts): o áudio e a pergunta saem pelo código; a resposta dele, escrita, quem lê é a IA.
  const audioDaEscola = () => executarAudioDaEscola(supabase, { ctx, remotejid, historico: historicoDaAbertura ?? [], tel });
  const aberturaAntiga = aberturaDaEscolaJaFeita(historicoDaAbertura ?? []);
  const escolaDoLead = { fluxo: ctx.fluxoDaEscola, conversa: ctx, remotejid, nome: lead?.nome, tel };
  const passoDaEscola: RodadaDaEscola = ctx.fluxoDaEscola && ctx.ficha && !pediuParaParar(conteudo) ? await rodadaDaEscola(supabase, {
    ...escolaDoLead, fluxo: ctx.fluxoDaEscola, itens: preparo.itens ?? [], semPos: ctx.semPosDefinida === true,
    reuniaoMarcada: lead?.agendado === true || marcadaNaAgenda === true, recusou: recusouAbertura, adiou: conviteNaoCabe, portfolioJaFoi,
    aberturaAntiga, pausada: () => iaPausada(remotejid), audio: audioDaEscola,
    formacaoNoCadastro: async () => await chaveDeEnsaioLigada(supabase, CHAVE_FORMACAO_DO_CADASTRO, telefone)
      && cadastroRespondeFormacao((await carregarFicha(supabase, ctx))?.entrada.cadastro),
    perguntaDoCadastro: () => perguntaPeloCadastro(supabase, ctx) }) : {};
  if (passoDaEscola.fim) {
    tel.registrar('rodada_fim', { voltas_llm: 0, ...passoDaEscola.fim }, Date.now() - inicioRodada);
    return;
  }
  let notaDoLink = passoDaEscola.nota;
  const aberturaDaEscola = (!ctx.fluxoDaEscola || passoDaEscola.portfolio === true) && cabeAberturaDaEscola({ leadDaEscola: ctx.leadDaEscola === true, agendado: lead?.agendado === true, pediuParaParar: pediuParaParar(conteudo), jaFeita: aberturaAntiga });
  if (aberturaDaEscola || (ctx.semPosDefinida && !ctx.leadDaEscola && !recusouAbertura && !portfolioJaFoi)) {
    // O áudio da Escola vai antes do portfólio (audioDaEscola.ts); sem áudio, o portfólio sai do mesmo jeito.
    if (aberturaDaEscola) await audioDaEscola();
    const envio = await enviarPortfolio(supabase, ctx, aberturaDaEscola ? 'portfolio-escola' : 'portfolio-indicacao');
    tel.registrar(aberturaDaEscola ? 'abertura_da_escola' : 'portfolio_indicacao', { enviado: envio.portfolio_enviado === true });
    if (envio.portfolio_enviado !== true) notaDoLink = undefined;
    else if (!notaDoLink) {
      const falaDaIndicacao = falaDepoisDoPortfolioSemPos(ctx);
      if (!aberturaControlada) await gravarMensagem(supabase, remotejid, { role: 'assistant', content: falaDaIndicacao });
      const enviada = await enviarFala(falaDaIndicacao,
        (fala) => enviarResposta(ctx, fala, renovar, tel, () => iaPausada(remotejid)));
      if (aberturaControlada && enviada.envio.aceitos) await gravarMensagem(supabase, remotejid, { role: 'assistant', content: enviada.texto });
      if (ctx.fluxoDaEscola?.continuo && enviada.envio.aceitos) await fecharRodadaDaEscola(supabase, escolaDoLead, enviada.texto);
      tel.registrar('rodada_fim', { voltas_llm: 0, respondeu: true, motivo: aberturaDaEscola ? 'abertura_da_escola' : 'portfolio_indicacao' }, Date.now() - inicioRodada);
      return;
    }
  }

  // A nota do lead sem pós manda oferecer o portfólio: ela sai quando ele acabou de ir pelo código.
  if (notaDoLink) contextoEfetivo = (passoDaEscola.portfolio ? contextoEfetivo.replace(NOTA_SEM_POS_ESCOLA, () => '') : contextoEfetivo) + notaDoLink;

  // ── RETENÇÃO PENDENTE ⇒ DESLIGA AS ESTEIRAS (2026-07-14) ──────────────────
  // Quando o lead demonstra desinteresse, o prompt manda fazer UMA pergunta de
  // retenção (a oferta da PRÓXIMA TURMA) antes de pausar — e o agente fica
  // esperando a resposta, sem pausar. Só que, sem resposta, o lead continuava
  // elegível às esteiras: o follow-up de janela aberta cutucava em 15 min (caso
  // Lucas, 2026-07-14: o lead mandou áudio dizendo que não é o momento — "tô com
  // a neném pequena" — e 16 min depois recebeu "a neném foi crescendo um pouco e
  // vc conseguiu respirar mais?"). Enquanto a retenção estiver pendente, NINGUÉM
  // cutuca: `followup_ativado=false` desliga a esteira de janela aberta E a de
  // template (as duas gateiam por esse flag). A conversa segue normal se o lead
  // responder — o inbound não é bloqueado (isso é esteira, não pausa).
  // Espelho da guarda determinística em followup.ts (`retencaoPendente`).
  // ⚠️ Casa a OFERTA de retenção ("te chame quando abrir a próxima turma"), NUNCA
  // "próxima turma" solta — o template de abertura do disparo fala em "vagas da
  // próxima turma" e um regex frouxo desligaria a esteira de lead normal.
  const suspenderEsteirasSeRetencao = async (texto: string) => {
    // O "agora não" do lead da Escola é o mesmo caso, com a despedida aprovada (fluxoDaEscola.ts).
    const motivo = RE_RETENCAO.test(texto) ? 'retencao_pendente' : ctx.fluxoDaEscola && ehFalaAgoraNao(texto) ? MOTIVO_AGORA_NAO : null;
    if (!motivo) return;
    await atualizarLead(supabase, remotejid, { followup_ativado: false, followup_desligado_motivo: motivo });
    tel.registrar('esteiras_suspensas', { motivo });
  };

  const consultasDaRodada = ctx.ficha ? new MemoriaDeConsultas() : null;
  // Objeção e agenda na mesma rodada: uma pergunta só, a do horário (perguntaUnicaDaRodada.ts).
  const comPerguntaUnica = criarPerguntaUnica();
  // Avisos da leitura do Jev: valem para todas as voltas desta rodada (a Luna pode chamar tools antes de falar).
  let avisosDaLeitura: string[] = [];
  // ═══ NÓ 8 · LOOP DA IA (n8n: AI Agent) ═══════════════════════════════════════
  // Cada volta: relê histórico + ficha → monta o pedido → chama a IA. A IA devolve UMA de duas coisas:
  //   • pedido de ferramenta (tool_use) → NÓ 9 executa, grava o resultado no histórico e dá outra volta;
  //   • texto → checagens (horário inventado, vazio, pausa) → NÓ 10 envia e a rodada termina.
  // No máximo MAX_RODADAS_TOOLS (8) voltas; passou disso, é erro.
  // Loop agêntico: igual ao n8n, o histórico é relido do banco a cada volta.
  for (let rodada = 0; rodada < MAX_RODADAS_TOOLS; rodada++) {
    // Cada volta chama a IA (e às vezes ferramentas lentas): sem renovar, 8 voltas passam do
    // TTL do lock (240 s) e outra execução assume a mesma conversa no meio.
    await renovar();
    const [historico, contextoEntregaMateriais, fichaLida] = await Promise.all([
      carregarHistorico(supabase, remotejid),
      carregarStatusMateriais(supabase, ctx, desdeLimpeza),
      // Relida a cada volta: a tool da volta anterior pode ter preenchido a coleta.
      ctx.ficha ? carregarFicha(supabase, ctx) : Promise.resolve(null),
    ]);
    let ficha = fichaLida;
    // ═══ NÓ 4b · FICHA DO ATENDIMENTO (só canário) ══════════════════════════════
    // Na 1ª volta, a ficha (o que já se sabe do lead) é completada com o que ele disse:
    // primeiro por palavra-chave, depois pela leitura do Jev. Ela vai no fim do pedido para a IA.
    // Canário (25/09/2026): "me formei", "sou pós-graduado"... numa fala do lead valem como coleta
    // quando a ficha ainda não sabe da conclusão (conversa anterior à ficha). Sem isso a ficha
    // mandava perguntar o que ele já tinha dito (fichaAtendimento.ts, declaracaoDeConclusao).
    if (ctx.ficha && rodada === 0 && ficha && !ficha.entrada.jornada.coleta?.graduacao_concluida) {
      // 13/10/2026 (caso Kamila): o "sim" à pergunta de conclusão também vale (confirmacaoPelaConversa.ts).
      const trecho = declaracaoDeConclusao(falasDoLead(historico))
        ?? (leadConfirmouConclusao(historico) && await simPelaConversaLigado(supabase, ctx.telefone) ? TRECHO_SIM_A_PERGUNTA : null);
      if (trecho) {
        try {
          await registrarNaJornada(supabase, ctx.telefone, (j) => aplicarDeclaracaoNaJornada(j));
          ficha = (await carregarFicha(supabase, ctx)) ?? ficha;
          tel.registrar('ficha_conclusao_do_historico', { trecho });
        } catch (e) {
          console.error('[crm-agente-sdr] conclusão do histórico na ficha:', (e as Error)?.message ?? e);
        }
      }
    }
    // Leitura do lead pelo Jev (29/09/2026, leituraJev.ts): SOMA à ficha — preenche campo vazio com
    // certeza ≥ limiar e avisa a Luna do resto; nunca apaga o que a palavra-chave ou a Luna registraram.
    // Sombra: só registra o que faria. Sem leitura (off, sem chave, erro): a ficha de sempre.
    if (ctx.ficha && rodada === 0 && configLeitura) {
      const leitura = await leituraPromessa;
      if (leitura) {
        const efeitos = efeitosDaLeitura(leitura, configLeitura.limiar, ficha?.entrada.jornada ?? {},
          { pedidoMaterial: Boolean(pedidoPorPalavraChave) || ctx.fluxoDoValor?.pedido === 'valor' });
        const ativo = configLeitura.modo === 'ativo' && Boolean(ficha);
        if (ativo) {
          const coleta = efeitos.coleta as Record<string, unknown>;
          if (Object.keys(coleta).length || efeitos.pedidoMaterial) {
            try {
              const agora = new Date().toISOString();
              await registrarNaJornada(supabase, ctx.telefone, (j) => {
                // Relido na hora da escrita: só entra o campo que continua vazio.
                const atual = (j.coleta ?? {}) as Record<string, unknown>;
                const novos = Object.fromEntries(Object.entries(coleta).filter(([k]) => !String(atual[k] ?? '').trim()));
                return {
                  ...j,
                  ...(Object.keys(novos).length ? { coleta: { ...j.coleta, ...(novos as typeof j.coleta), atualizado_em: agora } } : {}),
                  ...(efeitos.pedidoMaterial ? { cronograma: { ...(j.cronograma ?? {}), pedido_em: agora, pedido_por: 'texto' as const } } : {}),
                };
              });
              ficha = (await carregarFicha(supabase, ctx)) ?? ficha;
            } catch (e) {
              tel.registrar('erro', { onde: 'leitura_jev_jornada' }, undefined, String((e as Error)?.message ?? e));
            }
          }
          if (efeitos.dorFinanceira) ctx.leituraJev = { dorFinanceira: true };
          avisosDaLeitura = efeitos.avisos;
        }
        tel.registrar('leitura_jev', {
          ...leitura, modo: configLeitura.modo, limiar: configLeitura.limiar,
          [ativo ? 'aplicado' : 'faria']: efeitos.aplicado,
          palavra_chave: { pedido_cronograma: pedidoPorPalavraChave },
        }, leitura.ms);
      }
    }
    if (ctx.ficha && rodada === 0) {
      if (ficha) {
        tel.registrar('ficha_atendimento', {
          grupo: ficha.avaliacao.grupo, cadastro: ficha.entrada.cadastro,
          falta: ficha.avaliacao.faltaParaCronograma, libera_cronograma: ficha.avaliacao.liberaCronograma,
          ja_perguntou: ficha.avaliacao.jaPerguntou, coleta: ficha.entrada.jornada.coleta ?? null,
          objecoes: ficha.entrada.jornada.objecoes ?? null, cronograma: ficha.entrada.jornada.cronograma ?? null,
          ...(ficha.entrada.jornada.valor ? { valor: ficha.entrada.jornada.valor } : {}),
          proximo_passo: ficha.avaliacao.proximoPasso,
        });
        // "Pergunta uma vez" é marcada DEPOIS do envio, pelo texto que saiu (marcarPerguntasDaFicha):
        // a rodada pode ser consumida por uma objeção e a pergunta não acontecer (18/09, 16:52).
      } else {
        // Leitura falhou: a volta segue sem a ficha (e sem a instrução dela). Não é erro da
        // rodada — o lead é respondido do mesmo jeito; fica visível no Debug como estado.
        tel.registrar('ficha_atendimento', { disponivel: false, motivo: 'leitura falhou; a volta seguiu sem a ficha' });
      }
    }
    // ▸ NÓ 5 · HISTÓRICO — limpa a memória para a API (tira pensamento antigo, junta falas seguidas).
    let messages = sanitizarHistorico(historico);
    historicoDaEtapa = messages;
    // Depois de uma ferramenta o último turno é o resultado dela, a não ser que um atendente tenha respondido o
    // lead NO MEIO da rodada (10/12/2026, 11h15: a transcrição do áudio da vendedora entrou no histórico entre a
    // consulta da agenda e o resultado, e a volta seguinte morreu com "assistant message prefill"; 2 rodadas em
    // 14 dias). A vez é da equipe: a IA encerra calada, como já faz quando o atendente responde antes da 1ª volta.
    if (rodada > 0 && avaliarFimDoHistorico(messages) === 'humano_respondeu') {
      await gravarConfirmacoesEntregues(); // o que o lead já recebeu nesta rodada fica no histórico
      tel.registrar('humano_respondeu_durante', { volta: rodada + 1, motivo: 'um atendente respondeu o lead no meio da rodada' });
      tel.registrar('rodada_fim', { voltas_llm: rodada, respondeu: false, motivo: 'humano_respondeu_durante' }, Date.now() - inicioRodada);
      return;
    }
    if (rodada === 0) {
      const fim = avaliarFimDoHistorico(messages);
      // Com a chave vez_da_equipe, chegar aqui significa que a vez da equipe já venceu (a conferência é no começo
      // da rodada): o atendente falou por último e não continuou. A fala do lead volta como turno final.
      const aposAtendente = fim === 'humano_respondeu' && vezDaEquipeNaRodada.regra === 'nova'
        ? comEntradaAposAtendente(messages, conteudo) : null;
      if (aposAtendente && aposAtendente.length > messages.length) {
        messages = historicoDaEtapa = aposAtendente;
        tel.registrar('entrada_reapresentada', { motivo: 'a vez da equipe venceu e o atendente tinha falado por último' });
      } else if (fim === 'humano_respondeu') {
        // Um vendedor respondeu o lead dentro da espera do João: a vez já foi atendida.
        tel.registrar('humano_respondeu_antes', { motivo: 'a última fala do histórico é de um atendente' });
        tel.registrar('rodada_fim', { voltas_llm: 0, respondeu: false, motivo: 'humano_respondeu_antes' }, Date.now() - inicioRodada);
        return;
      }
      if (fim === 'entrada_antes_da_ultima_fala') {
        messages = historicoDaEtapa = comEntradaPendente(messages, conteudo);
        tel.registrar('entrada_reapresentada', { motivo: 'lead escreveu enquanto a fala anterior da IA era gravada' });
      }
    }
    const contato = lerContatoNovo ? contatoNovo(historico) : null;
    contatoDaEtapa = ctx.fluxoDaEscola ? conversaDoContato(historico, messages, contato) : null;
    if (contato && rodada === 0) tel.registrar('contato_novo', { dias: contato.dias, etapa_do_contato: Boolean(contatoDaEtapa) });
    // Evidência vem das falas carregadas pelo servidor, nunca do motivo da tool.
    ctx.historicoConversa = historico;
    // PEDIDO DE VALOR (pedidoDeValor.ts): a mensagem do lead pede o valor (ou pede de novo, depois da quebra).
    // O motor chama a ferramenta aqui, em código: ela decide pela ficha (quebra ou cronograma), e a chamada fica
    // no histórico como qualquer outra. Se o retorno trouxer a fala pronta, a volta seguinte a entrega.
    if (rodada === 0 && ctx.fluxoDoValor?.pedido && ficha && !levaSoReacao) {
      const decisao = decidirPedidoDeValor(ficha.entrada, { pedido: ctx.fluxoDoValor.pedido, pedidoPendente: ficha.avaliacao.pedidoPendente });
      const cursoDoPedido = cursoDoCadastroParaFala(lead?.curso_interesse_original);
      const emCodigo = decisao.estado !== 'fora' && Boolean(cursoDoPedido);
      if (ctx.fluxoDoValor.pedido === 'valor' || emCodigo) {
        tel.registrar('pedido_de_valor', { pedido: ctx.fluxoDoValor.pedido, estado: decisao.estado, motivo: decisao.motivo,
          em_codigo: emCodigo, fala_fixa: ctx.fluxoDoValor.falaFixa, pedidos_antes: ficha.entrada.jornada.valor?.pedidos ?? 0 });
      }
      if (emCodigo) {
        const saida = await chamarEmCodigo({ id: `valor_${tel.rodadaId}`, name: 'envia_informacoes', input: { conteudo: 'valor', curso_escolhido: cursoDoPedido } });
        falaEmCodigo = falaProntaDoRetorno(saida) || null;
        continue;
      }
    }
    // FLUXO DO LINK DA ESCOLA (fluxoDaEscola.ts): a IA conferiu a formação e ela foi aprovada nesta rodada: o código
    // manda o cronograma com os horários, uma vez.
    const daEscola = ctx.fluxoDaEscola && ficha && !falaEmCodigo && !encerrouPorTool ? entregaDepoisDaAprovacao(ctx.fluxoDaEscola, {
      enviadoEm: ficha.entrada.jornada.cronograma?.enviado_em, reuniaoMarcada: lead?.agendado === true || agendouNestaRodada || marcadaNaAgenda === true,
      quebraEm: ficha.entrada.jornada.valor?.quebra_em, inicioRodada: ctx.ficha?.inicioRodada }) : null;
    if (daEscola && ctx.fluxoDaEscola) {
      // O link que faltava vai antes do cronograma: a última mensagem é a dos horários. A nota que o pedia sai do contexto.
      await garantirOLink(supabase, escolaDoLead);
      if (notaDoLink && ctx.fluxoDaEscola.continuo) contextoEfetivo = contextoEfetivo.replace(notaDoLink, () => '');
      const saida = await chamarEmCodigo({ id: `escola_${rodada}_${tel.rodadaId}`, ...daEscola });
      falaEmCodigo = falaProntaDoRetorno(saida) || null;
      motivoDaFalaEmCodigo = 'fluxo_da_escola';
      // Disse "agora não" e depois mudou de ideia: o follow-up que aquela resposta desligou volta com o cronograma.
      if (lead?.followup_desligado_motivo === MOTIVO_AGORA_NAO) await atualizarLead(supabase, remotejid, { followup_ativado: true });
      continue;
    }
    // Corte do prompt: lido a cada volta, porque o assunto pode aparecer no retorno de uma ferramenta.
    const situacoes = promptEnxuto ? situacoesDaConversa(messages, { temAula: Boolean(aulaDaCampanha) }) : null;
    if (situacoes && rodada === 0) tel.registrar('prompt_enxuto', { ...situacoes, cortados: blocosCortados(situacoes) });
    const contextoComMateriais = situacoes && !situacoes.estudante ? semReguaDeFormatura(contextoEfetivo) : contextoEfetivo;
    const instrucaoEncerramento = retornoPorFormatura ? INSTRUCAO_POS_RETORNO
      : encerramento?.tool === 'pausa_ia' && String(encerramento.input?.tipo ?? '') === 'pausa' ? INSTRUCAO_POS_PASSAGEM : INSTRUCAO_POS_PAUSA;
    const inicioLlm = Date.now();
    tel.registrar('llm_inicio', { volta: rodada + 1, provedor: provedor?.nome ?? 'anthropic' });
    // ▸ Monta o PEDIDO para a IA: prompt da persona + contexto (relógio, ficha, avisos) + histórico + ferramentas.
    // Aula v2: os DADOS COLETADOS já vão no contexto (contextoAulaV2), como no v9; sem ficha no pedido.
    // Prompt por etapa: a etapa é relida a cada volta (o lead pode aceitar e escolher horário na mesma rodada).
    const volta = porEtapa ? voltaPorEtapa(messages, {
      reuniaoMarcada: agendouNestaRodada ? true : marcadaNaAgenda,
      cursoComArtigo: cursoDaConversa(cursoDoCadastroParaFala(lead?.curso_interesse_original)),
      dadosColetados: entradaSemParcela(ficha?.entrada ?? {}),
      valorNaFerramenta,
      perguntaDeFormacao: perguntaDeFormacaoPronta ? perguntaProntaDaFicha(ficha?.avaliacao) : null,
      formacaoConferida: ficha?.avaliacao.formacaoConferidaNaReuniao === true,
      conclusaoConferida: ficha?.avaliacao.conclusaoConferidaNaReuniao === true,
      conclusaoDita: ficha?.avaliacao.graduacaoConcluida === true,
      graduacaoGuardada: String(ficha?.entrada.jornada.coleta?.graduacao || ficha?.avaliacao.profissao || ficha?.entrada.graduacaoSalva || ''),
      reuniaoAnterior: preparo.recontatoPorEtapa,
      momento: audioDeAbertura.previsto ? 'audio' : conviteNaoCabe ? 'sem_convite' : null,
      leadDaEscola: ctx.leadDaEscola === true,
      fluxoDoLink: Boolean(ctx.fluxoDaEscola) && !(ctx.semPosDefinida && portfolioJaFoi),
      fluxoContinuo: ctx.fluxoDaEscola?.continuo === true,
      contatoAtual: contatoDaEtapa,
      perguntaQuandoSeForma: lerContatoNovo,
      perguntaDoCadastro: daEscolaPeloCadastro,
    }) : null;
    if (volta) {
      etapaDaVolta = volta.leitura.etapa;
      if (rodada === 0) tel.registrar('prompt_por_etapa', { etapa: volta.leitura.etapa, convite_de: volta.leitura.convite_de, formacao: volta.leitura.formacao });
    }
    const baseFicha = volta ? volta.checkpoint : regrasSubstitutas ? undefined : aulaPiloto ? `DADOS COLETADOS (não são um roteiro): ${JSON.stringify(entradaSemParcela(ficha?.entrada ?? {}))}`
      : ctx.semPosDefinida && ficha?.texto ? fichaSemPos(ficha.texto) : ficha?.texto;
    const pedidoPrincipal = {
      // O texto por etapa é só nosso; o prompt inteiro já leva o nome do lead, e um lead João não vira outro nome.
      promptAgente: comForaDoAssunto(!ctx.personaDoNumero ? (volta ? volta.promptAgente : promptAgente)
        : volta ? comNomeDoAgente(volta.promptAgente, ctx.personaDoNumero)
        : leadSeChamaJoao(lead?.nome) ? promptAgente : comNomeDoAgente(promptAgente, ctx.personaDoNumero), foraDoAssunto),
      ...(volta ? { porEtapa: { bloco: ctx.personaDoNumero ? comNomeDoAgente(volta.bloco, ctx.personaDoNumero) : volta.bloco } } : {}),
      contextoEntregaMateriais,
      // Sem o bloco (leitura falhou), a instrução também fica de fora: ela aponta para ele.
      // Perguntas já feitas + respostas vêm do histórico a cada volta (perguntasRecentes.ts).
      contextoFicha: baseFicha
        ? [baseFicha, blocoDaLeitura(avisosDaLeitura), blocoPerguntasRecentes(messages), alertaFatoSemFonte(falasDoLead(messages).at(-1)), alertaSaudacao(conteudo)]
          .filter(Boolean).join('\n\n')
        : undefined,
      comFicha: !regrasSubstitutas && (Boolean(ficha) || aulaPiloto),
      ...(aulaPiloto && !regrasSubstitutas ? { instrucaoFicha: blocosDoPrompt(conjuntoPrompt).instrucaoAula ?? INSTRUCAO_AULA_PILOTO } : {}),
      ...(regrasSubstitutas ? { regrasSubstitutas } : {}),
      conjunto: conjuntoPrompt,
      ...(situacoes ? { corte: situacoes } : {}),
      // Encerramento vence reação: a despedida é o que importa nessa volta.
      contextoTemporal: encerrouPorTool
        ? `${contextoComMateriais}\n\n${instrucaoEncerramento}`
        : levaSoReacao
          ? `${contextoComMateriais}\n\n${INSTRUCAO_REACAO}`
          : contextoComMateriais,
      messages: comAvisoDeContatoNovo(historico, messages, contato),
      // A ação terminal já concluiu: esta volta só pode redigir a resposta.
      // Não permitir pausar/arquivar/agendar outra vez para tentar escrever o adeus.
      // Piloto: falta confirmação do lead ou a matriz já falhou ⇒ esta volta
      // só redige a pergunta/resposta; não repete cinco consultas sem saldo.
      tools: encerrouPorTool || (ctx.ficha && (ctx.compatibilidadeIndisponivel || ctx.perguntaFormacaoPendente)) ? [] : toolsPorEtapa ?? tools,
    };
    // ▸ Chama a IA (agente.ts). Se ela falhar, a rodada termina sem mensagem ao lead.
    let resp: any;
    if (falaEmCodigo && !encerrouPorTool) {
      resp = { content: [{ type: 'text', text: falaEmCodigo }], stop_reason: 'end_turn', origem: 'fala_em_codigo', usage: { input_tokens: 0, output_tokens: 0 } };
      tel.registrar('fala_em_codigo', { motivo: motivoDaFalaEmCodigo, texto: resumir(falaEmCodigo, 600) });
      falaEmCodigo = null;
      motivoDaFalaEmCodigo = 'pedido_de_valor';
    } else try {
      resp = await chamarAgentePrincipal({ ...pedidoPrincipal, provedor: provedorDaConversa, observarModelo });
    } catch (e) {
      // Sem reserva no Claude desde 09/11/2026: em 08/11 a OpenAI devolveu 429 por 3 h, cada volta
      // foi refeita no Claude e o saldo da Anthropic acabou (deixando sem IA tudo o que usa Claude).
      // Sem frase de "não consegui concluir" também (09/11/2026, pedido do Gustavo: 50 leads a
      // receberam em 08/11): a rodada termina com erro e nada vai ao lead.
      tel.registrar('modelo_indisponivel', { volta: rodada + 1, provedor: provedor?.nome ?? 'anthropic',
        motivo: cortar(String((e as Error)?.message ?? e), 500) });
      await gravarConfirmacoesEntregues(); // o lead já recebeu a confirmação: ela fica no histórico
      throw e;
    }
    // ▸ NÓ 11 · registra o que a IA respondeu nesta volta (é a linha "IA" na tela de Debug).
    // OUTPUT da IA (não o prompt): o que o modelo gerou nesta volta — raciocínio
    // (thinking), resposta crua (text) e as tools que ELA decidiu chamar.
    const blocosResp = (resp.content ?? []) as any[];
    const iaTexto = blocosResp.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    const iaPensamento = blocosResp.filter((b) => b.type === 'thinking').map((b) => b.thinking ?? '').join('\n').trim();
    const iaTools = blocosResp
      .filter((b) => b.type === 'tool_use')
      .map((b) => ({ nome: b.name, input: resumir(b.input, 600) }));
    tel.registrar('llm_chamada', {
      volta: rodada + 1,
      provedor: provedor?.nome ?? 'anthropic',
      agente: agenteEfetivo,
      modelo: resp.model ?? null,
      esforco: resp.esforco ?? null,
      raciocinio_encadeado: resp.raciocinio_encadeado === true,
      raciocinios_reenviados: resp.raciocinios_reenviados ?? 0,
      stop_reason: resp.stop_reason ?? null,
      ...(resp.origem ? { origem: resp.origem } : {}),
      canal_resposta: resp.canal_resposta ?? null,
      tokens_entrada: resp.usage?.input_tokens ?? null,
      tokens_saida: resp.usage?.output_tokens ?? null,
      // Sonnet 5 adaptativo: o TEXTO do thinking vem criptografado (vazio+signature),
      // mas o usage expõe quanto ele pensou — única observabilidade restante.
      tokens_pensamento: resp.usage?.output_tokens_details?.thinking_tokens ?? null,
      cache_lido: resp.usage?.cache_read_input_tokens ?? null,
      cache_escrito: resp.usage?.cache_creation_input_tokens ?? null,
      blocos: blocosResp.map((b) => b.type),
      pensamento: iaPensamento ? resumir(iaPensamento, 2000) : undefined,
      texto: iaTexto ? resumir(iaTexto, 2000) : undefined,
      tools_decididas: iaTools.length ? iaTools : undefined,
    }, Date.now() - inicioLlm);
    // A verificação de compatibilidade pediu um dado ao lead nesta rodada (CONFIRMAR_CONCLUSAO): a pergunta
    // dela é o que sai. Se a IA escreveu outra coisa, ou nada, o código põe a pergunta no lugar ANTES de a
    // fala ir para o histórico: fica gravado o que o lead recebeu (avaliacaoPelaFicha.ts).
    if (ctx.ficha && !ctx.soInformar && !encerrouPorTool && ctx.perguntaFormacaoPendente && !iaTools.length) {
      const comPergunta = falaComAPerguntaDaFuncao(iaTexto, ctx.perguntaFormacaoPendente);
      if (comPergunta.trocada) {
        tel.registrar('pergunta_formacao_em_codigo', { pergunta: comPergunta.fala, fala_da_ia: iaTexto ? resumir(iaTexto, 600) : null });
        resp.content = [...blocosResp.filter((b) => b.type !== 'text'), { type: 'text', text: comPergunta.fala }];
      }
    }
    // Horário escolhido com a formação por confirmar (horarioEscolhido.ts): a fala deste momento é do código,
    // quando a IA e o código concordam que é este o momento. Com a chave desligada só registra o que faria
    // (sombra), ao lado da fala da IA.
    if (ctx.ficha && !ctx.soInformar && !encerrouPorTool && !aulaPiloto && !aulaDaCampanha && iaTexto && !iaTools.length) try {
      const decisaoDoHorario = decidirFalaDoHorarioEscolhido({
        historico: messages, falaDoLead: conteudo, falaDaIa: iaTexto, agora: Date.now(),
        faladoEm: faladoEmOutroDia(preparo.itens ?? [], Date.now()),
        reuniaoDePe: lead?.agendado === true || agendouNestaRodada || marcadaNaAgenda === true,
        perguntaDaFuncao: ctx.perguntaFormacaoPendente, fuso: ctx.fusoDoLead,
        perguntaDaFicha: () => ficha ? perguntaDeFormacaoQueFalta(ficha, cursoDoCadastroParaFala(lead?.curso_interesse_original)) : null,
      });
      if (decisaoDoHorario.cabe || decisaoDoHorario.motivo !== 'sem_hora') {
        const aplicar = decisaoDoHorario.cabe && await chaveDeEnsaioLigada(supabase, CHAVE_HORARIO_ESCOLHIDO, ctx.telefone);
        tel.registrar('horario_escolhido', {
          cabe: decisaoDoHorario.cabe, aplicado: aplicar,
          ...(decisaoDoHorario.cabe ? { fala: decisaoDoHorario.fala, pergunta: decisaoDoHorario.pergunta } : { motivo: decisaoDoHorario.motivo }),
          ...(decisaoDoHorario.slot ? { horario: `${decisaoDoHorario.slot.data} ${decisaoDoHorario.slot.horario}` } : {}),
          fala_do_lead: resumir(conteudo, 300), fala_da_ia: resumir(iaTexto, 600),
        });
        if (aplicar && decisaoDoHorario.cabe) {
          resp.content = [...blocosResp.filter((b) => b.type !== 'text'), { type: 'text', text: decisaoDoHorario.fala }];
          resp.origem = 'fala_em_codigo';
        }
      }
    } catch (e) {
      // A leitura falhou: a fala da IA sai como está, e o erro fica no log.
      tel.registrar('erro', { onde: 'horario_escolhido' }, undefined, String((e as Error)?.message ?? e));
    }
    // Silêncio explícito ou canal bloqueado não gera assistant vazio no histórico
    // (além de não ter sido enviado, content: [] é inválido no próximo replay).
    // A confirmação que o lead já recebeu entra no histórico antes do que o modelo disser agora.
    await gravarConfirmacoesEntregues();
    if ((resp.content ?? []).length && (!registrarFalaAposEnvio || blocosResp.some((b) => b.type === 'tool_use'))) {
      await gravarMensagem(supabase, remotejid, { role: 'assistant', content: semRaciocinioNoTexto(resp.content) });
    }

    // ═══ NÓ 9 · TOOLS — a IA pediu ferramentas ══════════════════════════════════
    // Executa uma por vez (tools.ts → executarTool), grava os resultados no histórico e volta ao
    // início do loop para a IA ler o que as ferramentas devolveram. Se a ferramenta ENCERRA o
    // atendimento (pausa, retorno), a despedida sai aqui mesmo, em código.
    const toolUses = (resp.content ?? []).filter((b: any) => b.type === 'tool_use');
    if (toolUses.length) {
      await renovar();
      const outputs: Record<string, unknown>[] = [];
      // Confirmações de reunião desta volta: o texto entregue, ou null quando o envio falhou.
      const confirmacoesDaVolta: (string | null)[] = [];
      for (const tu of toolUses) {
        // uma function por vez, em ordem (idem "executa uma function por vez")
        const inicioTool = Date.now();
        // Canário: consulta idêntica já feita nesta rodada não executa de novo (consultaRepetida.ts).
        const repetida = consultasDaRodada?.repetida(tu.name, tu.input) ?? false;
        const output = repetida
          ? { id: tu.id, resultado: AVISO_CONSULTA_REPETIDA }
          : comPerguntaUnica(await executarFerramenta(tu, ctx) as Record<string, unknown>);
        await observarSemInterromper(observarModelo, { tipo: 'ferramenta', pedido: { tool: tu.name, input: tu.input },
          enviado: {}, resposta: output, provedor: 'executor' });
        tel.registrar('tool_exec', {
          tool: tu.name,
          input: resumir(tu.input, 800),
          // 8000: o chat mostra este retorno no (i); com 1200, 20% chegavam cortados.
          output: resumir(output, 8000),
          ...(repetida ? { repetida: true } : {}),
        }, Date.now() - inicioTool);
        // A reunião acabou de entrar na agenda (ou de mudar): a confirmação sai agora, antes de qualquer outra coisa.
        const confirmacao = confirmacaoDaReuniao(tu.name, output);
        if (confirmacao) {
          const entregue = await entregarConfirmacaoDaReuniao(confirmacao, tu.name);
          confirmacoesDaVolta.push(entregue);
          if (entregue !== null) {
            confirmacoesEntregues.push(confirmacao);
            // O modelo lê no retorno que a confirmação já foi: a vez seguinte dele é só para o resto.
            output.resultado = `${String(output.resultado ?? '')}\n${AVISO_CONFIRMACAO_ENTREGUE}`;
          }
        }
        if (ctx.fluxoDaEscola) anotarAprovacao(ctx.fluxoDaEscola, tu.name, tu.input, output);
        outputs.push(output);
      }
      await gravarMensagem(supabase, remotejid, { role: 'user', content: montarToolResults(outputs) });
      // A ferramenta devolveu a fala pronta (pedido de valor): a volta seguinte a entrega, sem o modelo.
      falaEmCodigo = outputs.map(falaProntaDoRetorno).find(Boolean) ?? falaEmCodigo;
      // Reunião criada ou remarcada nesta volta: a confirmação já foi ao lead.
      if (confirmacoesDaVolta.length) {
        agendouNestaRodada = true;
        const entregues = confirmacoesDaVolta.filter((t): t is string => t !== null);
        confirmacoesPorGravar.push(...entregues);
        // Envio recusado: o canal não está aceitando, e o modelo não teria como entregar. Fica o erro, visível.
        if (!entregues.length) {
          tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: false, motivo: 'confirmacao_nao_entregue' }, Date.now() - inicioRodada);
          return;
        }
        // Cenário de pausa: um atendente pausou a IA ou a equipe falou com o lead enquanto ela agendava.
        // Sai só a confirmação, e a rodada acaba sem outra chamada ao modelo. Pausa aplicada pela própria IA
        // nesta rodada não é esse cenário (mesma exceção do envio da fala): segue o caminho do encerramento.
        const pausaDaPropriaIa = pausouPorTool
          || toolUses.some((tu: any, i: number) => TOOLS_QUE_PAUSAM.has(tu.name) && toolConcluida(outputs[i]));
        const porQueSoAConfirmacao = pausaDaPropriaIa ? null
          : await iaPausada(remotejid) ? 'ia_pausada'
          : equipeFalouDesdeEm(await ultimasMensagens(supabase, telefone), inicioRodada) ? 'equipe_falou' : null;
        if (porQueSoAConfirmacao) {
          await gravarConfirmacoesEntregues();
          tel.registrar('so_a_confirmacao_da_reuniao', { por: porQueSoAConfirmacao });
          tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: true }, Date.now() - inicioRodada);
          return;
        }
        // Conversa normal: o modelo tem a vez dele para o que ficou pendente. A nota das reuniões lida no
        // começo ficou velha ("não há reunião marcada", ou o horário antigo): relê a agenda (reunioesDoLead.ts).
        const agora = await reunioesAgora(supabase, telefone, ctx.leadId);
        contextoEfetivo = trocarNotaDasReunioes(contextoEfetivo, notaReunioes, agora.nota);
        notaReunioes = agora.nota;
        marcadaNaAgenda = agora.marcada;
      }
      // Uma tentativa bloqueada não pausou nem encerrou. Também não pode enviar
      // a despedida gerada junto da inferência: a próxima volta recebe a recusa.
      // O retorno pode declarar o encerramento que a ferramenta executou (encerramento.ts): a verificação
      // que constata "sem graduação" pausa ou arquiva em código, e aqui vale como a pausa que ela fez.
      const toolsConcluidas = toolUses.map((tu: any, i: number) => {
        if (!toolConcluida(outputs[i])) return null;
        const declarado = encerramentoDeclarado(outputs[i]);
        return declarado ? { name: declarado.tool, input: declarado.input } : tu;
      }).filter(Boolean);
      if (toolsConcluidas.some((tu: any) => TOOLS_QUE_ENCERRAM.has(tu.name))) {
        encerrouPorTool = true;
        if (toolsConcluidas.some((tu: any) => TOOLS_QUE_PAUSAM.has(tu.name)) || outputs.some((o: any) => o?.ia_pausada === true)) pausouPorTool = true;
        retornoPorFormatura = toolsConcluidas.some(
          (tu: any) => tu.name === 'agendar_retorno' && tu.input?.tipo === 'formatura',
        );
        const tuFim = toolsConcluidas.find((tu: any) => TOOLS_QUE_ENCERRAM.has(tu.name));
        if (tuFim) encerramento = { tool: tuFim.name, input: (tuFim.input ?? {}) as Record<string, unknown> };
        if (outputs.some((output) => !toolConcluida(output))) continue;
        // 14/09/2026, Adriana: o text junto de pausa_ia era análise livre, e o
        // filtro retirava só algumas frases. Texto de tool_use NUNCA é resposta.
        // Encerramentos conhecidos têm despedida determinística, preservando o
        // adeus mesmo se o modelo escreveu só bastidor ou nenhum texto.
        // O fato tem de concordar (encerramento.ts, incompativelSemFato): a frase de formação incompatível só sai
        // com a verificação de formação reprovada nesta conversa.
        const formacaoDaConversa = formacaoNaConversa(messages);
        if (encerramento && incompativelSemFato(encerramento, formacaoDaConversa)) {
          tel.registrar('despedida_barrada', { motivo: 'incompativel', formacao: formacaoDaConversa, tool: encerramento.tool });
        }
        const despedida = respostaDoEncerramento(encerramento, { posExclusiva: posExclusivaDaConversa(messages), posReprovada: posReprovadaDaConversa(messages), regrasV2: ctx.regrasV2 === true, formacao: formacaoDaConversa });
        if (despedida) {
          const comEscola = comPresenteNaDespedida(despedida, encerramento, conversaTexto(messages), estaNaEscola);
          if (comEscola.anexou) tel.registrar('presente_escola_anexado', { onde: 'despedida_com_tool' });
          const comPresente = comPlataformasNaDespedida(comEscola.texto, encerramento, conversaTexto(messages), despedidaComPlataformas);
          if (comPresente.anexou) tel.registrar('despedida_com_plataformas', { onde: 'despedida_com_tool' });
          tel.registrar('despedida_deterministica', { tool: encerramento?.tool, motivo: encerramento ? motivoDoEncerramento(encerramento) : null, formacao: formacaoDaConversa });
          if (!aberturaControlada) await gravarMensagem(supabase, remotejid, { role: 'assistant', content: comPresente.texto });
          const despedidaEnviada = await enviarFala(humanizarTexto(comPresente.texto),
            (fala) => enviarResposta(ctx, fala, renovar, tel,
              pausouPorTool ? undefined : () => iaPausada(remotejid)));
          if (aberturaControlada && despedidaEnviada.envio.aceitos) {
            await gravarMensagem(supabase, remotejid, { role: 'assistant', content: despedidaEnviada.texto });
          }
          if (ctx.fluxoDaEscola?.continuo && despedidaEnviada.envio.aceitos) await fecharRodadaDaEscola(supabase, escolaDoLead, comPresente.texto);
          tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: true }, Date.now() - inicioRodada);
          return;
        }
      }
      continue;
    }

    // ═══ A IA ESCREVEU TEXTO — checagens antes de enviar ════════════════════════
    // Horário que não veio da agenda → devolve para a IA corrigir (1x) ou descarta.
    // Texto vazio ou só bastidor → pede de novo (1x).
    const textoDoModelo = (resp.content ?? [])
      .filter((b: any) => b.type === 'text')
      .map((b: any) => b.text)
      .join('\n')
      .trim();
    // A abertura da oferta sobrando na fala (travaAbertura.ts): repetida ao lado da fala do valor, ou antes do áudio
    // de abertura, que já é a abertura desta conversa.
    const texto = semAberturaSobrando(textoDoModelo, Boolean(audioDeAbertura.previsto));
    if (texto !== textoDoModelo) tel.registrar('abertura_sobrando_tirada', { com_audio: Boolean(audioDeAbertura.previsto) });
    // Reunião confirmada em código nesta rodada e nada pendente a dizer: o silêncio é a resposta certa.
    if (!texto && confirmacoesEntregues.length) {
      tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: true }, Date.now() - inicioRodada);
      return;
    }
    if (!texto && !encerrouPorTool && !levaSoReacao && !corrigiuSilencio) {
      corrigiuSilencio = true;
      tel.registrar('silencio_indevido_reinstruido', { canal: resp.canal_resposta ?? null, volta: rodada + 1 });
      await gravarMensagem(supabase, remotejid, { role: 'user', content: CORRECAO_SILENCIO });
      continue;
    }
    if (texto) {
      // Travas da fala (travasDaFala.ts): UMA lista, a mesma do simulador. Horário,
      // valor e reunião inventados, convite sem abertura e as três das regras v2. 1ª vez a fala volta para a
      // IA refazer; na reincidência, conforme a trava, a fala não sai ou sai como está.
      const veredito: VereditoDaFala = resp.origem === 'fala_em_codigo' ? { acao: 'passa' } : await conferirFala({
        texto, messages, comFicha: Boolean(ctx.ficha), v2: conjuntoPrompt === 'luna-v2', leadAgendado: lead?.agendado === true,
        marcadaNaAgenda, agendouNestaRodada, horarioDaAula: horarioDaAula(aulaDaCampanha?.inicio_em), fuso: ctx.fusoDoLead,
        ...(travaHorarioLida ? { lerOferecidos: async (fala: string, suspeitos: string[]) => {
          const inicioDaLeitura = Date.now();
          try {
            const oferecidos = await chamarHorariosOferecidos(fala, suspeitos, (m) => tel.registrar('llm_chamada', {
              volta: rodada + 1, agente: 'horarios_oferecidos', provedor: apoioDe(provedor)?.nome ?? 'anthropic', modelo: m.model ?? null,
              tokens_entrada: m.usage?.input_tokens ?? null, tokens_saida: m.usage?.output_tokens ?? null,
            }, Date.now() - inicioDaLeitura), apoioDe(provedor));
            tel.registrar('trava_horario_leitura', { suspeitos, oferecidos, liberou: oferecidos.length === 0, texto: resumir(fala, 600) });
            return oferecidos;
          } catch (e) {
            tel.registrar('erro', { onde: 'horarios_oferecidos' }, Date.now() - inicioDaLeitura, String((e as Error)?.message ?? e));
            return null;
          }
        } } : {}),
        abertura: {
          // Prompt por etapa: a abertura da oferta só existe na abordagem (decisão de 03/12).
          cabe: porEtapa ? etapaDaVolta === 'abordagem' : agenteEfetivo === 'agente_validacao' && !aulaPiloto,
          // Com o áudio de abertura nesta rodada, a abertura é ele: a trava não pede a abertura escrita.
          // Lead que recusou ou adiou nesta mensagem: a abertura não é exigida agora (ela volta quando o convite couber).
          ligada: async () => !audioDeAbertura.previsto && !conviteNaoCabe && await chaveDeEnsaioLigada(supabase, 'trava_abertura', telefone),
          curso: () => cursoDaAbertura(messages, cursoDoCadastroParaFala(lead?.curso_interesse_original)),
        },
      }, corrigiuTrava);
      if (veredito.acao !== 'passa') tel.registrar(veredito.evento.tipo, veredito.evento.dados);
      if (veredito.acao === 'reinstruir') {
        corrigiuTrava.add(veredito.cota);
        await gravarMensagem(supabase, remotejid, { role: 'user', content: veredito.correcao });
        continue;
      }
      // Trava de horário barrou pela segunda vez: no lugar do silêncio, a oferta do código com os horários reais
      // da última consulta (horarioOferecido.ts). Sem horário válido, ou com reunião de pé, segue descartada.
      if (veredito.acao === 'descartar' && veredito.trava === 'horario' && travaHorarioLida && !ofertaNoLugarDada
        && lead?.agendado !== true && marcadaNaAgenda !== true && !agendouNestaRodada) {
        const oferta = ofertaNoLugarDoSilencio(messages, Date.now(), ctx.fusoDoLead);
        if (oferta) {
          ofertaNoLugarDada = true;
          falaEmCodigo = oferta;
          motivoDaFalaEmCodigo = 'trava_de_horario';
          continue;
        }
      }
      if (veredito.acao === 'descartar') {
        tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: confirmacoesEntregues.length > 0 }, Date.now() - inicioRodada);
        return;
      }
      // Resposta que só existia como bastidor: pede de novo em vez de calar.
      if (!humanizarTexto(texto) && !corrigiuVazio && !confirmacoesEntregues.length) {
        corrigiuVazio = true;
        tel.registrar('resposta_vazia_reinstruida', { onde: 'resposta', texto: resumir(texto, 600) });
        await gravarMensagem(supabase, remotejid, {
          role: 'user',
          content: CORRECAO_VAZIO.replace('%TEXTO%', resumir(texto, 600)),
        });
        continue;
      }
      // ═══ NÓ 10 · SAÍDA — acabamentos e envio no WhatsApp ════════════════════════
      // Se um atendente pausou durante a geração, não envia. Senão: presente da Escola, link pedido,
      // certificado só depois da aula, cumprimento, humanizar e mandar em balões (saida.ts).
      // Última checagem antes de falar: a geração do LLM (com tools) pode ter levado
      // dezenas de segundos; se o atendente pausou nesse meio, NÃO envia. O recheck
      // entre chunks (passado a enviarResposta) cobre a pausa durante o dribble.
      // EXCEÇÃO: pausa aplicada pelo PRÓPRIO agente nesta rodada (pausouPorTool)
      // não engole a despedida — o recheck é pra pausa de atendente.
      if (!pausouPorTool && await iaPausada(remotejid)) {
        tel.registrar('envio_abortado_pausa', { onde: 'antes_envio', motivo: 'IA pausada durante a geração' });
      } else if (!pausouPorTool && equipeFalouDesdeEm(await ultimasMensagens(supabase, telefone), inicioRodada)) {
        // Duas vozes: a equipe falou com o lead enquanto a IA escrevia (vendedorNaConversa.ts).
        tel.registrar('vendedor_respondeu_o_lead', { onde: 'antes_envio' });
      } else {
        await suspenderEsteirasSeRetencao(texto);
        // É AQUI que a maioria das despedidas nasce: a esmagadora maioria das pausas vem
        // sem texto junto, então o loop dá mais uma volta só pra escrever o adeus.
        const comEscola = comPresenteNaDespedida(texto, encerramento, conversaTexto(messages), estaNaEscola);
        if (comEscola.anexou) tel.registrar('presente_escola_anexado', { onde: 'despedida_pos_pausa' });
        // A frase de formação incompatível sem reprovação registrada não é despedida reconhecida (incompativelSemFato).
        const fimReconhecido = encerramento && incompativelSemFato(encerramento, formacaoNaConversa(messages)) ? null : encerramento;
        const comPresente = comPlataformasNaDespedida(comEscola.texto, fimReconhecido, conversaTexto(messages), despedidaComPlataformas);
        if (comPresente.anexou) tel.registrar('despedida_com_plataformas', { onde: 'despedida_pos_pausa' });
        // Quem PEDE o link da Escola recebe o link (caso Leandro, 2026-09-11): o bloco de
        // quem já está dentro proibia mandar, e o modelo respondia "continua ativo" sem o
        // endereço. O prompt abriu a exceção; aqui é a garantia. Só acrescenta.
        const comLink = comLinkPedido(
          comPresente.texto, conteudo, estaNaEscola || jaTemOPresente(conversaTexto(messages)),
          ctx.fluxoDaEscola?.continuo ? LINK_DA_ESCOLA : undefined,
        );
        if (comLink.anexou) tel.registrar('link_escola_reenviado', { pedido: resumir(conteudo, 200) });
        // Certificado só depois da aula (28/09/2026): 2ª camada — o link não sai antes do fim,
        // mesmo que o modelo o tenha tirado do histórico (prompts-aula.ts, semCertificadoAntesDoFim).
        const semCertificadoBruto = semCertificadoAntesDoFim(comLink.texto, aulaDaCampanha);
        if (semCertificadoBruto.removido) tel.registrar('certificado_retido', { motivo: 'aula_nao_terminou' });
        // Link da aula sai com a grafia cadastrada: o modelo já trocou a caixa do id do YouTube.
        const linksCertos = corrigirLinksConhecidos(semCertificadoBruto.texto,
          [aulaDaCampanha?.link, aulaDaCampanha?.certificado_link]);
        if (linksCertos.corrigidos.length) tel.registrar('link_corrigido', { de: linksCertos.corrigidos });
        const semCertificado = { ...semCertificadoBruto, texto: linksCertos.texto };
        // Canário (26/09/2026): o cumprimento do lead é retribuído, garantido em código (saudacao.ts).
        const fala = ctx.ficha && !aberturaControlada
          ? garantirSaudacao(humanizarTexto(semCertificado.texto), conteudo)
          : { texto: humanizarTexto(semCertificado.texto), acrescentou: null };
        if (fala.acrescentou) tel.registrar('saudacao_garantida', { prefixo: fala.acrescentou });
        const { envio, texto: textoEnviado } = await enviarFala(fala.texto,
          (fala) => enviarResposta(ctx, fala, renovar, tel, pausouPorTool ? undefined : () => iaPausada(remotejid)));
        if (registrarFalaAposEnvio && envio?.aceitos) {
          await gravarMensagem(supabase, remotejid, { role: 'assistant', content: textoEnviado });
        }
        // Só mede: o modelo repetiu por conta própria a confirmação que o sistema já tinha enviado?
        if (confirmacoesEntregues.length && envio?.aceitos && repeteConfirmacao(textoEnviado ?? comLink.texto, confirmacoesEntregues)) {
          tel.registrar('confirmacao_repetida_pelo_modelo', {});
        }
        if (registrarFalaAposEnvio && !envio?.aceitos) {
          tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: false, motivo: envio?.estado ?? 'envio_sem_aceite' }, Date.now() - inicioRodada);
          return;
        }
        if (envio?.aceitos || !ctx.fluxoDaEscola?.continuo) await fecharRodadaDaEscola(supabase, escolaDoLead, fala.texto);
        // Ficha: o que o João acabou de perguntar vira estado — "pergunta uma vez" da coleta e a
        // pergunta da pós só contam quando a pergunta saiu de fato no texto enviado.
        if (ctx.ficha && ficha) {
          try {
            const marcas = await marcarPerguntasDaFicha(supabase, telefone, ficha, comLink.texto);
            if (marcas.length) tel.registrar('ficha_pergunta_feita', { marcas });
          } catch (e) {
            console.error('[crm-agente-sdr] jornada (perguntas):', (e as Error)?.message ?? e);
          }
        }
        // Áudio de abertura: a resposta da IA saiu; agora o áudio e os horários (nunca em despedida, pausa ou reunião marcada).
        if (audioDeAbertura.previsto && envio?.aceitos && !pausouPorTool && !encerrouPorTool && !encerramento && !agendouNestaRodada) {
          await executarAudioDeAbertura(supabase, {
            ctx, remotejid, previsto: audioDeAbertura.previsto, curso: String(lead?.curso_interesse_original ?? ''), historico: messages, tel,
            enviarFala: async (fala) => Boolean((await enviarResposta(ctx, fala, renovar, tel, () => iaPausada(remotejid))).aceitos),
            pausada: () => iaPausada(remotejid),
          });
        }
      }
    }
    tel.registrar('rodada_fim', { voltas_llm: rodada + 1, respondeu: Boolean(texto) }, Date.now() - inicioRodada);
    return;
  }
  // ▸ Chegou aqui = a IA ficou 8 voltas pedindo ferramentas sem responder. Vira erro na telemetria.
  await gravarConfirmacoesEntregues();
  tel.registrar('erro', { onde: 'loop' }, Date.now() - inicioRodada, `limite de ${MAX_RODADAS_TOOLS} rodadas de tools atingido`);
  console.error(`[crm-agente-sdr] ${remotejid}: limite de ${MAX_RODADAS_TOOLS} rodadas de tools atingido.`);
}

// ═══ NÓ 2 · BUFFER, TRAVA E ESPERA (n8n: Wait + Redis) ═══════════════════════
// Roda em segundo plano, depois que o Deno.serve já respondeu 200. Passo a passo:
//   1. áudio/imagem viram texto (midia.ts) e a mensagem entra no buffer;
//   2. tenta pegar a trava do lead — se outra execução já está com ela, sai (ela vai responder);
//   3. espera o lead parar de digitar (45 s em produção, 5 s no canário, 0 no telefone de teste);
//   4. pega TODAS as mensagens acumuladas (o "lote") e chama rodadaAgente;
//   5. repete enquanto chegar mensagem nova; no fim, solta a trava.
// ── processamento completo de um inbound (roda em background) ───────────────

async function processarInbound(payload: any): Promise<void> {
  const remotejid: string = payload.remotejid;
  let telAtual: Telemetria | null = null;
  // Telemetria do pré-processamento (transcrição/análise de mídia). Só vira uma
  // execução visível se a mídia registrar algum nó (texto puro não gera nada) ou
  // se cair no catch — então não polui a lista com rodadas vazias.
  const telPrep = criarTelemetria(supabase, remotejid);
  const observarPreparo = await observadorDaRodada(supabase, remotejid, telPrep.rodadaId, 'preparo', [payload.id].filter(Boolean));
  try {
    // Mídia é tratada ANTES do buffer (transcrição/análise), como no n8n.
    // ▸ 1. mídia → texto (transcrição do áudio pelo Gemini, descrição de imagem/documento).
    const tratada = await prepararMensagem(payload, telPrep);
    await capturarEtapa(observarPreparo, 'normalizacao', {
      tipo: payload.tipo, conteudo: payload.conteudo, quoted: payload.quoted ?? null,
    }, tratada);
    // Clique de botão: guarda em qual mensagem foi (cliqueDeBotao.ts). Antes se perdia aqui.
    const clique = cliqueDoPayload(payload);
    await bufferInserir(remotejid, {
      ...tratada,
      ...(clique ? { clique } : {}),
      msg_id: payload.id,
      timestamp: payload.timestamp,
      wa_account_id: payload.wa_account_id ?? null,
      agente_ia_persona: payload.agente_ia_persona ?? null,
      lead_id: payload.lead_id ?? null,
      oportunidade_id: payload.oportunidade_id ?? null,
    });

    // ▸ 2. trava: só uma execução por lead.
    const ganhouLock = await lockClaim(remotejid);
    await capturarEtapa(observarPreparo, 'buffer_entrada', { mensagem_id: payload.id, mensagem: tratada.mensagem }, {
      depositada: true, lock_obtido: ganhouLock,
      situacao: ganhouLock ? 'aguardando_acumulo' : 'aguardando_execucao_que_ja_possui_a_trava',
    });
    if (!ganhouLock) return; // quem segura o lock drena o buffer

    try {
      // 16/09/2026: telefone da allowlist de teste (crm_agente_sdr_config.teste_telefones) roda
      // SEM debounce, para o harness real não esperar 45 s por turno. Produção segue o config.
      // 18/09/2026: o canário da Luna tem o debounce DELE (vence a regra do telefone de teste).
      const delaySegundos = (await delayDoCanarioLuna(remotejid.replace(/\D/g, '')))
        ?? ((await permitidoNoTeste(remotejid.replace(/\D/g, ''))) ? 0 : await carregarDelaySegundos());
      const renovar = lockRenovar(remotejid);
      // Drena até esvaziar: cada lote espera o silêncio do debounce antes de
      // processar; mensagens que chegarem durante a rodada entram na próxima.
      // ▸ 3–5. espera o silêncio, confere áudio pendente e pausa, drena o lote e roda a IA.
      while (true) {
        // Silêncio da noite (mensagemDaNoite.ts, 23/12/2026): a mensagem fica na fila e a reconciliação a devolve de manhã.
        if (await silencioDaIa(supabase, remotejid, telPrep)) break;
        const esperouMs = await aguardarSilencio(remotejid, delaySegundos, renovar);
        const audio = await aguardarAudiosDoHistorico({
          contar: () => contarAudiosPendentes(supabase, remotejid),
          pausada: () => iaPausada(remotejid),
          renovar,
        });
        if (audio.pendentes || audio.esperouMs >= 2000) {
          telPrep.registrar('sincronizacao_audio', { estado: audio.estado, pendentes: audio.pendentes }, audio.esperouMs);
        }
        // Sem apagar o lote: ao liberar o lock, a drenagem de órfãos pode retomá-lo.
        if (audio.estado === 'aguardando') break;
        // Entradas novas durante a transcrição também precisam do debounce.
        if (audio.estado === 'pronto' && audio.esperouMs >= 2000) {
          await aguardarSilencio(remotejid, delaySegundos, renovar);
        }
        const itens = await bufferDrenar(remotejid);
        if (!itens.length) break;
        telAtual = criarTelemetria(supabase, remotejid);
        const observarLote = await observadorDaRodada(supabase, remotejid, telAtual.rodadaId, 'buffer', itens.map(i => i.msg_id).filter(Boolean));
        await capturarEtapa(observarLote, 'buffer_lote', { espera_configurada_s: delaySegundos, espera_ms: esperouMs }, {
          quantidade: itens.length, mensagens: itens.map(i => ({ id: i.msg_id, mensagem: i.mensagem })),
        });
        // Pausou durante o debounce (45s)? Não gera nem responde esta leva — o lead
        // fica registrado no histórico mas a IA não fala (defesa em profundidade barata).
        if (audio.estado === 'pausado' || await iaPausada(remotejid)) {
          await persistirEntradasDoLote(supabase, remotejid, itens, true);
          telAtual.registrar('envio_abortado_pausa', {
            onde: 'pos_debounce', mensagens_preservadas: itens.length,
          });
          break;
        }
        if (delaySegundos > 0) {
          telAtual.registrar('debounce', { config_s: delaySegundos, mensagens_acumuladas: itens.length }, esperouMs);
        }
        await rodadaAgente(remotejid, itens, telAtual);
      }
    } finally {
      await lockSoltar(remotejid);
    }
  } catch (e) {
    // Uma falha ao baixar/transcrever pode ocorrer depois de o vendedor pausar.
    // Preserva a origem (áudio pendente entra na fila) sem chamar o modelo novamente.
    try {
      if (await iaPausada(remotejid)) {
        await registrarEntrada(supabase, remotejid, { msg_id: payload.id }, { pausaObservada: true });
      }
    } catch { console.error('[crm-agente-sdr] não foi possível preservar entrada durante pausa'); }
    await capturarEtapa(observarPreparo, 'erro_processamento', { mensagem_id: payload.id }, { erro: 'Falha no processamento da entrada' });
    console.error(`[crm-agente-sdr] erro processando ${remotejid}:`, e);
    (telAtual ?? telPrep).registrar(
      'erro',
      { onde: 'processarInbound', stack: resumir((e as Error).stack ?? '', 1500) },
      undefined,
      (e as Error).message,
    );
    try { await lockSoltar(remotejid); } catch { /* melhor esforço */ }
  }
}

// ═══ AGENTE PELO n8n (30/09/2026, rotasN8n.ts) ═══════════════════════════════
// O n8n fez o buffer (Redis, 5 s) e a mídia; daqui para a frente é o MESMO caminho da produção:
// gates → trava do lead → rodadaAgente. Só a chamada da Luna e as ferramentas saem pelo n8n.
async function rodadaPeloN8n(lote: any, cfg: DesvioN8n): Promise<Response> {
  let remotejid = String(lote?.remotejid ?? '');
  if (!remotejid || !mesmoTelefone(remotejid, lote?.telefone)) return json({ error: 'remotejid/telefone obrigatórios' }, 400);
  const itens = itensDoLoteN8n(lote);
  if (!itens.length) return json({ error: 'lote_vazio' }, 400);
  // Cada mensagem passa pelos gates, como passaria vinda do gateway (registra a entrada, pausa, /limpar…).
  for (const item of itens) {
    const payload = payloadDaMensagem(lote, item);
    const barrado = await gatesDeEntrada(payload, true);
    if (barrado) return barrado;
    remotejid = String(payload.remotejid ?? remotejid);
  }
  // Rodada em andamento (a Luna ainda está respondendo): o lote entra no buffer e é drenado por ela.
  if (!(await lockClaim(remotejid))) {
    for (const item of itens) await bufferInserir(remotejid, item);
    return json({ ok: true, enfileirado: true });
  }
  const pontas: PontasDaRodada = {
    provedor: (p) => provedorPeloN8n(p, cfg),
    executarFerramenta: (chamada, ctx) => executarFerramentaPeloN8n(cfg, chamada, ctx),
  };
  const trabalho = (async () => {
    let tel = criarTelemetria(supabase, remotejid);
    try {
      let proximo: any[] = itens;
      while (proximo.length) {
        if (await iaPausada(remotejid)) {
          await persistirEntradasDoLote(supabase, remotejid, proximo, true);
          tel.registrar('envio_abortado_pausa', { onde: 'agente_pelo_n8n', mensagens_preservadas: proximo.length });
          break;
        }
        tel = criarTelemetria(supabase, remotejid);
        tel.registrar('agente_pelo_n8n', { mensagens: proximo.length });
        await rodadaAgente(remotejid, proximo, tel, pontas);
        proximo = await bufferDrenar(remotejid);
      }
    } catch (e) {
      console.error(`[crm-agente-sdr] agente pelo n8n ${remotejid}:`, e);
      tel.registrar('erro', { onde: 'rodadaPeloN8n', stack: resumir((e as Error).stack ?? '', 1500) }, undefined, (e as Error).message);
    } finally {
      await lockSoltar(remotejid);
    }
  })();
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(trabalho);
  else await trabalho;
  return json({ ok: true, rodada: 'iniciada' });
}

async function ferramentaPeloN8n(chamada: any, ctx: CtxConversa): Promise<Response> {
  if (!chamada?.id || !chamada?.name) return json({ error: 'chamada_invalida' }, 400);
  if (!mesmoTelefone(ctx.remotejid, ctx.telefone)) return json({ error: 'ctx_invalido' }, 400);
  const output = await executarTool(supabase, { id: String(chamada.id), name: String(chamada.name), input: chamada.input ?? {} }, ctx);
  return json({ ok: true, output, ctx: ctxParaJson(ctx) });
}

// ═══ NÓ 3 · GATES (função desde 30/09/2026) ══════════════════════════════════
// Mesmas barreiras para o relay do gateway e para o lote que vem do agente no n8n (viaN8n: aí o
// desvio "atendido_pelo_n8n" não vale, é justamente ele chamando). null = passou em tudo.
async function gatesDeEntrada(payload: any, viaN8n = false): Promise<Response | null> {
  // ═══ NÓ 3 · GATES — a IA pode falar com este lead? ═══════════════════════════
  // Cada `return json({ ok: true, skip: … })` abaixo é uma saída "não responder" (n8n: IF → false).
  // Ordem: é mensagem recebida? é de outro agente (aluno/RH)? pedido de reset de teste? o lead
  // existe e pode ser atendido? está pausado? é embaixador? é aluno matriculado? Passou em tudo → processarInbound.
  // Guards de entrada (mesma ordem do n8n).
  if (payload?.direcao !== 'inbound' || payload?.from_me === true) return json({ ok: true, skip: 'nao_inbound' });
  // Persona do assistente pedagógico (Suporte ao Aluno): quem atende é o crm-agente-aluno.
  // Sem esta tranca, a persona que o SDR não conhece cairia no 'qualificador' mais abaixo e o
  // João venderia pós para quem já é aluno. O webhook já desvia; isto é a segunda tranca.
  if (payload?.agente_ia_persona === 'aluno') return json({ ok: true, skip: 'persona_de_outro_agente' });
  // A persona do payload só existe no relay do webhook, que já desvia. O reconciliador reinjeta
  // SEM ela (só com o wa_account_id), e é aí que o João responderia pela 3250 ou pela linha do
  // RH se a allowlist dele (20260911233300) não estiver aplicada. Então quem manda é a persona
  // gravada na CONTA. Leitura que falha não barra (a conta fica sem persona): o João não para.
  if (PERSONAS_DE_OUTRO_AGENTE.has((await personaDaConta(supabase, payload?.wa_account_id)) ?? '')) {
    return json({ ok: true, skip: 'persona_de_outro_agente' });
  }
  if (!payload?.remotejid || !payload?.telefone) return json({ error: 'remotejid/telefone obrigatórios' }, 400);

  // Comando de reset usado nos testes (/excluirdados): apaga lead + mensagens.
  // ⚠️ Só para telefone de TESTE (luna_telefones, mesma régua do /limpar). Antes valia para
  // qualquer remotejid: um POST forjado (ou um lead real digitando o comando) apagava o
  // histórico de um lead de verdade (validação de segurança de 29/10/2026). Fora da lista,
  // o comando é ignorado sem apagar nada e sem acordar a IA.
  if (String(payload.conteudo ?? '').trim() === '/excluirdados') {
    if (!(await ehTelefoneDeTeste(supabase, String(payload.telefone)))) {
      return json({ ok: true, skip: 'excluirdados_fora_do_teste' });
    }
    await excluirDadosLead(supabase, payload.remotejid);
    await supabase.from('crm_agente_sdr_buffer').delete().eq('remotejid', payload.remotejid);
    return json({ ok: true, reset: true });
  }
  // Telefone de teste atendido pelo agente no n8n (29/09/2026, _shared/desvioN8n.ts): o gateway já
  // manda para lá; aqui só chega pela reconciliação de órfãos, e responder daria duas IAs.
  if (!viaN8n && vaiParaN8n(await carregarDesvioN8n(supabase), payload.remotejid)) {
    return json({ ok: true, skip: 'atendido_pelo_n8n' });
  }
  // /limpar (29/09/2026): recomeça o TESTE do zero mantendo o cadastro, só para telefones de teste
  // (limparTeste.ts). Número fora da lista segue o fluxo normal, como qualquer mensagem.
  if (ehComandoLimpar(payload.conteudo) && await ehTelefoneDeTeste(supabase, String(payload.telefone))) {
    try {
      return json({ ok: true, limpo: true,
        ...(await limparConversaDeTeste(supabase, payload.remotejid, String(payload.telefone), payload.wa_account_id ?? null)) });
    } catch (e) {
      console.error('[crm-agente-sdr] /limpar falhou:', (e as Error)?.message ?? e);
      return json({ ok: false, limpo: false, erro: (e as Error)?.message ?? String(e) }, 500);
    }
  }

  // Gate de atendimento. A persona é decidida pelo LEAD primeiro, depois pelo número:
  //  - lead com modo_recontato=true → persona 'recontato' em QUALQUER número (um disparo
  //    de no-show pode sair por um número qualificador, ex.: João IA SDR — quem responde
  //    lá também precisa do prompt de recontato, não do fluxo de lead novo).
  //  - número 'recontato' com lead FORA do modo → skip (NUNCA roda o qualificador nesse
  //    número — leads carregam iniciar_atendimento=true global, então sem esse gate o
  //    qualificador responderia comparecidos/leads antigos).
  //  - número 'qualificador' (padrão): atende quem tem iniciar_atendimento (lead novo).
  //  - número 'campanha_direta' (anúncio): o lead NUNCA passou por webhook de LP, então
  //    não existe em cliente_ppg_leads_sdr e cairia em 'sem_iniciar_atendimento' — ou seja,
  //    a IA nunca falaria com ninguém da campanha. Aqui o próprio clique no anúncio é o
  //    opt-in, então o lead é semeado na hora (respeitando não-perturbe e pausa).
  const ehCampanhaDireta = payload.agente_ia_persona === 'campanha_direta';
  if (ehCampanhaDireta && !(await permitidoNoTeste(payload.telefone))) {
    return json({ ok: true, skip: 'fora_da_allowlist_teste' });
  }

  let lead = await buscarLead(supabase, payload.remotejid);
  // Link de acesso da Escola (escolaNaEntrada.ts, 23/12/2026): sai antes das conferências abaixo. Quem está com a IA
  // pausada, é aluno ou escreveu de noite também pediu o link; só a conversa espera ou fica com a equipe.
  await linkDaEscolaNaEntrada(supabase, payload, lead, criarTelemetria(supabase, payload.remotejid));
  // O CRM captura a chegada durante pausa; esta conferência cobre a pausa aplicada
  // entre a persistência no webhook e o relay. Também barra replay após despausar.
  // Campanha direta pode ainda criar o lead abaixo. Não rejeitar sua primeira
  // mensagem só porque o CRM existe antes do cadastro SDR.
  if (lead) {
    try {
      const memoria = await registrarEntrada(supabase, payload.remotejid, { msg_id: payload.id }, {
        pausaObservada: pausaVigente(lead),
      });
      if (memoria.estado === 'contato_invalido') return json({ ok: true, skip: 'origem_contato_invalido' });
      if (memoria.estado === 'pausa') return json({ ok: true, skip: 'mensagem_recebida_em_pausa' });
      if (memoria.remotejid) payload.remotejid = memoria.remotejid;
    } catch {
      return json({ error: 'historico_entrada_indisponivel' }, 503);
    }
  }
  if (lead?.modo_recontato !== true) {
    if (payload.agente_ia_persona === 'recontato') return json({ ok: true, skip: 'fora_do_modo_recontato' });
    if (ehCampanhaDireta) {
      if (lead?.nao_perturbe === true) return json({ ok: true, skip: 'nao_perturbe' });
      if (!lead) {
        await criarLead(supabase, payload.remotejid); // nasce com iniciar_atendimento = true (default)
        lead = await buscarLead(supabase, payload.remotejid);
      } else if (lead.iniciar_atendimento !== true) {
        await atualizarLead(supabase, payload.remotejid, { iniciar_atendimento: true });
        lead.iniciar_atendimento = true;
      }
    }
    if (!lead || lead.iniciar_atendimento !== true) return json({ ok: true, skip: 'sem_iniciar_atendimento' });
  }
  if (pausaVigente(lead)) return json({ ok: true, skip: 'pausa_ia' });

  // EMBAIXADOR? Quem atende é a equipe, em qualquer número (_shared/embaixadorSemIa.ts, 30/12/2026).
  const semIa = await motivoSemIa(supabase, payload.telefone);
  if (semIa) {
    await pausarEmbaixador(supabase, payload.telefone, semIa);
    criarTelemetria(supabase, payload.remotejid).registrar('skip_embaixador', { telefone: payload.telefone, motivo: semIa });
    return json({ ok: true, skip: SKIP_EMBAIXADOR });
  }

  // Já é ALUNO? A IA não fala com aluno — pausa (uma vez) e o humano assume. Nas próximas
  // mensagens dele o guard de pausa_ia acima já corta, então isto roda no máximo 1×.
  if (await ehAlunoMatriculado(payload.telefone)) {
    await supabase.rpc('crm_set_pausa_ia', {
      p_telefone: payload.telefone,
      p_pausa: true,
      p_motivo: 'Contato é aluno matriculado — atendimento com um humano',
    });
    criarTelemetria(supabase, payload.remotejid).registrar('skip_aluno_matriculado', {
      telefone: payload.telefone,
      motivo: 'contato é aluno matriculado — IA pausada, atendimento humano',
    });
    return json({ ok: true, skip: 'aluno_matriculado' });
  }
  return null;
}

// ═══ NÓ 1 · TRIGGER — a porta de entrada (n8n: nó Webhook) ══════════════════
// Toda mensagem do lead chega aqui por HTTP, vinda do crm-whatsapp-webhook. Os crons também
// batem aqui para rodar as esteiras de follow-up (mode=followup / followup-template).
// Responde 200 NA HORA (o webhook desiste em 10 s) e o trabalho segue em segundo plano.
// ── entrada ─────────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok');
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  const url = new URL(req.url);

  // ▸ Quem chama (29/10/2026, validação pós-pentest): até aqui a entrada aceitava qualquer
  // pedido — uma mensagem forjada acionava o João (IA paga) contra qualquer lead. Agora:
  //   • relay do crm-whatsapp-webhook e crm_agente_sdr_reconciliar → chave de serviço exata;
  //   • crons de follow-up e roteiros de teste → x-followup-key (crm_agente_sdr_config);
  //   • mode=n8n → segredo próprio do desvio, conferido no bloco dele, mais abaixo;
  //   • ?token= legado (AGENTE_SDR_TOKEN), se configurado.
  if (url.searchParams.get('mode') !== 'n8n' && !(TOKEN && url.searchParams.get('token') === TOKEN)) {
    const { data: cfgAcesso } = await supabase
      .from('crm_agente_sdr_config')
      .select('followup_secret')
      .eq('id', 1)
      .maybeSingle();
    try {
      await exigirAcesso(req, {
        servico: true,
        segredo: { cabecalho: 'x-followup-key', valor: cfgAcesso?.followup_secret ?? '' },
      });
    } catch (e) {
      return respostaAcessoNegado(e);
    }
  }

  // Esteira de follow-up de JANELA ABERTA: disparada pelo cron (mode=followup),
  // não é um inbound. Varre os leads devidos e reabre as conversas que esfriaram.
  // Auth por SEGREDO COMPARTILHADO no banco (crm_agente_sdr_config.followup_secret),
  // enviado pelo cron no header x-followup-key. No self-hosted o service_role do
  // pg_net NÃO bate com o SUPABASE_SERVICE_ROLE_KEY do container, então não dá pra
  // autenticar por service_role; o segredo do banco resolve (e o front não lê, RLS
  // bloqueia). Vem ANTES da checagem do token de inbound. ?wait=1 roda síncrono
  // (teste manual vê estatísticas); sem isso, background + 200 na hora.
  // ▸ Não é mensagem de lead: é o cron do follow-up de janela aberta (followup.ts).
  if (url.searchParams.get('mode') === 'followup') {
    const { data: cfg } = await supabase
      .from('crm_agente_sdr_config')
      .select('followup_secret')
      .eq('id', 1)
      .maybeSingle();
    const segredo = cfg?.followup_secret ?? '';
    if (!segredo || !iguaisEmTempoConstante(req.headers.get('x-followup-key') ?? '', segredo)) {
      return json({ error: 'unauthorized' }, 401);
    }
    const limiteParam = Number(url.searchParams.get('limite'));
    const trabalho = rodarEsteiraFollowup(supabase, Number.isFinite(limiteParam) && limiteParam > 0 ? limiteParam : undefined);
    if (url.searchParams.get('wait') === '1') {
      return json({ ok: true, esteira: 'followup', ...(await trabalho) });
    }
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(trabalho);
    else await trabalho;
    return json({ ok: true, esteira: 'followup', modo: 'background' });
  }

  // Esteira de TEMPLATE (janela fechada): mesma auth da janela aberta. O cron chama
  // em vários horários do dia; o módulo espalha o envio por lead e respeita a trava
  // de 24h. ?wait=1 roda síncrono (vê estatísticas); ?hora=<0-23> força a hora do
  // tick (teste); ?limite=<n> limita os leads do tick.
  // ▸ Cron da esteira de template, para janela de 24 h fechada (followup-template.ts).
  if (url.searchParams.get('mode') === 'followup-template') {
    const { data: cfg } = await supabase
      .from('crm_agente_sdr_config')
      .select('followup_secret')
      .eq('id', 1)
      .maybeSingle();
    const segredo = cfg?.followup_secret ?? '';
    if (!segredo || !iguaisEmTempoConstante(req.headers.get('x-followup-key') ?? '', segredo)) {
      return json({ error: 'unauthorized' }, 401);
    }
    const limiteParam = Number(url.searchParams.get('limite'));
    // ⚠️ Number(null) === 0 — sem o guard de presença, tick SEM ?hora= rodava com
    // hora forçada 0 (= 21h BRT, fora de toda janela) e os crons naturais nunca
    // enviavam nada (bug pego em 2026-07-06, tarde inteira com devidos=0).
    const horaRaw = url.searchParams.get('hora');
    const horaParam = horaRaw === null ? NaN : Number(horaRaw);
    // ?cadeia=<n>: nº da rodada encadeada — a esteira se re-invoca em lotes de 300
    // até drenar os devidos do tick (encadearProximaRodada no followup-template.ts).
    const cadeiaRaw = url.searchParams.get('cadeia');
    const cadeiaParam = cadeiaRaw === null ? NaN : Number(cadeiaRaw);
    const trabalho = rodarEsteiraFollowupTemplate(supabase, {
      limite: Number.isFinite(limiteParam) && limiteParam > 0 ? limiteParam : undefined,
      horaUtc: Number.isFinite(horaParam) ? horaParam : undefined,
      cadeia: Number.isFinite(cadeiaParam) && cadeiaParam > 0 ? cadeiaParam : undefined,
    });
    if (url.searchParams.get('wait') === '1') {
      return json({ ok: true, esteira: 'followup-template', ...(await trabalho) });
    }
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(trabalho);
    else await trabalho;
    return json({ ok: true, esteira: 'followup-template', modo: 'background' });
  }

  // ▸ Rotas do agente no n8n (rotasN8n.ts): segredo do desvio + só telefone de teste.
  //   midia      → mídia do gateway vira texto (Gemini), antes de o n8n pôr no buffer;
  //   rodada     → o lote do buffer do n8n passa pelos gates e vira uma rodada (Luna e ferramentas pelo n8n);
  //   ferramenta → o fluxo 04 do n8n executa uma ferramenta com o ctx da rodada.
  if (url.searchParams.get('mode') === 'n8n') {
    const acao = url.searchParams.get('acao');
    // Formato v9 (rotasV9.ts, 01/10/2026): um endpoint por nó Postgres do SDR v9.0.
    if (ehAcaoV9(acao)) {
      let corpoV9: any;
      try { corpoV9 = await req.json(); } catch { return json({ error: 'payload inválido' }, 400); }
      const desvioV9 = await carregarDesvioN8n(supabase);
      const authV9 = autorizarN8n(desvioV9, segredoDoPedido(req), corpoV9?.remotejid ?? corpoV9?.telefone);
      if (!authV9.ok) return json({ error: authV9.erro }, authV9.status);
      if (corpoV9?.telefone && !mesmoTelefone(corpoV9?.remotejid, corpoV9.telefone)) return json({ error: 'remotejid/telefone divergentes' }, 400);
      try {
        const r = await rotaV9(acao, corpoV9, { supabase, provedorDoLead });
        return json(r.corpo, r.status);
      } catch (e) {
        console.error(`[crm-agente-sdr] n8n v9/${acao} falhou:`, (e as Error)?.message ?? e);
        return json({ ok: false, error: `falha_${acao}` }, 502);
      }
    }
    if (!ehAcaoN8n(acao)) return json({ error: 'acao_desconhecida' }, 400);
    let corpo: any;
    try { corpo = await req.json(); } catch { return json({ error: 'payload inválido' }, 400); }
    const desvio = await carregarDesvioN8n(supabase);
    const ctxDaFerramenta = acao === 'ferramenta' ? ctxDeJson(corpo?.ctx) : null;
    const alvo = acao === 'ferramenta' ? ctxDaFerramenta?.telefone : (corpo?.remotejid ?? corpo?.telefone);
    const auth = autorizarN8n(desvio, segredoDoPedido(req), alvo);
    if (!auth.ok) return json({ error: auth.erro }, auth.status);
    try {
      if (acao === 'midia') {
        return json({ ok: true, ...(await tratarMidiaN8n(corpo, criarTelemetria(supabase, String(corpo.remotejid ?? '')))) });
      }
      if (acao === 'ferramenta') return await ferramentaPeloN8n(corpo?.chamada, ctxDaFerramenta!);
      // O agente por passos (iniciar, definir, volta, executar, gravar, enviar, fim) saiu em 03/12/2026:
      // nenhum fluxo do n8n chamava mais essas ações (os fluxos atuais usam as rotas do v9, rotasV9.ts).
      return await rodadaPeloN8n(corpo, desvio!);
    } catch (e) {
      console.error(`[crm-agente-sdr] n8n/${acao} falhou:`, (e as Error)?.message ?? e);
      return json({ ok: false, error: `falha_${acao}` }, 502);
    }
  }

  // (A conferência de quem chama da entrada fica no começo do handler — 29/10/2026.)

  let payload: any;
  try { payload = await req.json(); } catch { return json({ error: 'payload inválido' }, 400); }

  // Preserva o que chegou antes de os gates canonizarem o telefone.
  const entradaRecebida = structuredClone(payload);
  const barrado = await gatesDeEntrada(payload);
  const respostaEntrada = barrado ?? json({ ok: true });
  const captura = capturarEntradaAgente(supabase, entradaRecebida, respostaEntrada, barrado ? undefined : structuredClone(payload));
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(captura);
  else await captura;
  if (barrado) return barrado;

  // ▸ Passou nos gates: dispara o nó 2 em segundo plano e responde 200 para o webhook.
  const trabalho = processarInbound(payload);
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(trabalho);
  } else {
    await trabalho;
  }
  return json({ ok: true });
});
