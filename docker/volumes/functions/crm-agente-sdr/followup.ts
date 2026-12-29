// crm-agente-sdr/followup.ts — ESTEIRA DE FOLLOW-UP DE JANELA ABERTA do João.
//
// Port do fluxo n8n "Followup PPG - Claude (Prod)", com 3 mudanças combinadas
// com o usuário (jun/2026):
//   1. PROMPT reescrito pra ORDEM NOVA do funil (horário antes da formação) —
//      ver prompts-followup.ts.
//   2. 7 toques na janela aberta (o n8n só tinha 3 ligados + lixo de teste).
//   3. SEM teto de tentativas (a trava de 4 do n8n saiu): a esteira de janela
//      FECHADA (template) é separada e cuida do pós-24h.
//
// Como roda: cron chama o index com mode=followup (sem payload de inbound). Esta
// varredura seleciona os leads elegíveis, decide o próximo toque devido por lead
// e REABRE a conversa pelo MESMO pipeline do agente principal (fraciona + delay
// + crm-whatsapp-send). Tudo sob o lock por remotejid (não pisa numa rodada de
// inbound em andamento).
//
// Régua de produção (minutos desde a última msg do lead, ancorada em
// timestamp_mensagem): 15min · 1h · 2h · 4h · 7h · 12h · 23h. Todos DENTRO das
// 24h da janela do Meta — texto livre fora disso a Meta rejeita (erro 131047),
// é a esteira de template que assume.
//
// 16/09/2026: a geração SPIN por pós (spinFollowup.ts, de 11/09) foi RETIRADA — nas
// fases de pendência ela repetia a mesma pergunta em todo toque (145 leads / 330
// toques redundantes em 7 dias). O gerador voltou a ser só o clássico
// (prompts-followup.ts). Ficaram do período: seleção via RPC
// crm_sdr_followup_candidatos (filtro V2), o checkpoint `interrompido` e a contagem
// de partes aceitas. Ver docs/IA e Copilotos.md.

// deno-lint-ignore-file no-explicit-any
import { FOLLOWUP_SYSTEM } from './prompts-followup.ts';
import { chamarAnthropic, MODELO_AGENTE, type ProvedorIA } from './agente.ts';
import { selecionarProvedorDoLead } from './pilotoOpenai.ts';
import { FOLLOWUP_PILOTO_SYSTEM } from './followupPiloto.ts';
import { contextoFollowupCarreira, corrigirPremissaDeCarreira, perguntaRepetida, planejarFollowupCarreira, validarFollowupCarreira } from './followupCarreira.ts';
import {
  dadosDaEscolha, dadosDoToque, escolhaDoToque, escopoDoMapa, falaDoToque, FOLLOWUP_MAPA_SYSTEM, followupMapaLigado, mapaDoLead, semContextoRepetido,
  semGenericasLigado, semRetomadasGenericas, soRetomadasConcretas, toqueDoMapa, usadosDoMapa,
} from './followupMapa.ts';
import { chaveDeEnsaioLigada, ETIQUETA_RESPOSTA_AUTOMATICA, falaDoFollowupDoRobo, marcarRespostasAutomaticas, respostaAutomaticaLigada, soRoboRespondeu } from './respostaAutomatica.ts';
import { jaPerguntou } from './aberturaMapa.ts';
import { followupDosHorarios, ultimaFalaOfereceuHorario } from './agendaEscolhida.ts';
import { conviteFeito, followupDaPendencia } from './followupPendencia.ts';
import { cursoDaConversa } from './ganchoLote.ts';
import { cursoDoCadastroParaFala, origemNoLugarDaPos } from './indicacaoPortfolio.ts';
import { registrarNaJornada, registrarPosPerguntadaNaJornada } from './fichaAtendimento.ts';
import { fichaDoLeadNaRodada } from './fichaDoLead.ts';
import { cabeFigurinhaNoToque, carregarFigurinha, CHAVE_FOLLOWUP_FIGURINHA, ehRegistroDeFigurinha, enviarFigurinha, jornadaComFigurinha, registroDaFigurinhaNoHistorico } from './followupFigurinha.ts';
import {
  cabePerguntaDaPos, candidatosDoToque, CHAVE_FOLLOWUP_TOQUES, dadosDoPortao, ESCOPO_TOQUE, falaDaPos, FOLLOWUP_TOQUE_SYSTEM, horarioJaOfertadoNoCiclo, toquesDeHorarioNoCiclo,
  ID_TOQUE_HORARIO, ID_TOQUE_TEM_POS, formacaoRetomadaNoCiclo, lerPortao, CHAVE_FOLLOWUP_NOME_ESPORADICO, nomeDaVez, NOME_FORA_DA_VEZ, parDaConsulta, passoDoMapaNoCiclo, perguntasJaFeitas, prepararToqueDeHorario,
  CHAVE_TOQUE_HORARIO_NA_AGENDA, ESPERA_APOS_OFERTA_MIN, PREFIXO_CONSULTA_DO_TOQUE, prepararToqueNaAgenda, restricaoDoLead, type PedidoDeAgenda, type RestricaoDoLead, type TipoDeToque, ultimoTipoDoCiclo,
} from './followupToques.ts';
import { lerEtapa, perguntaPendenteDaFormacao } from './etapa.ts';
import { carregarPersonaDoNumero, CHAVE_NOME_DO_AGENTE, comNomeDoAgente, notaDoNomeDoAgente, PERSONA_PADRAO } from './nomeDoAgente.ts';
import { CHAVE_FORMACAO_DONO_UNICO, situacaoDaFormacao } from './situacaoDaFormacao.ts';
import { CHAVE_ESTUDANTE_PAUSA, perguntaDaDataNoToque, prazoDoEstudante, retornoDaFormatura } from './estudanteForaDoPrazo.ts';
import { CHAVE_FOLLOWUP_FORMACAO_PENDENTE, CHAVE_FOLLOWUP_ONDE_PAROU, conversaDaIa, falaDaChamada, formacaoPendente, ID_TOQUE_CHAMADA, ID_TOQUE_FORMACAO, silencioViraChamada } from './followupFormacaoPendente.ts';
import { CHAVE_PERGUNTA_DO_CADASTRO } from './fluxoDaEscola.ts';
import { carregarAulaParaFollowup, contextoAulaPiloto, INSTRUCAO_AULA_PILOTO } from './contextoAulaPiloto.ts';
import { type AulaParaPrompt, semCertificadoAntesDoFim } from './prompts-aula.ts';
import { carregarModoTrocaNumero, carregarSinalTrocaDeNumero, notaTrocaDeNumero, resumoDoSinal } from './trocaDeNumero.ts';
import { NOTA_ABERTURA_CONTROLADA } from './aberturaTrocaNumero.ts';
import { carregarDiasSemAtendimento, extrairPrimeiroNome, hojeIsoBrasilia, montarContextoTemporal, quandoFalarComVoce } from './contexto.ts';
import { silencioAte } from '../_shared/silencioNoturno.ts';
import { INSTRUCAO_MEMORIA_HUMANA } from './memoriaHumana.ts';
import { carregarStatusMateriais } from './envioMateriais.ts';
import {
  atualizarLead,
  buscarLead,
  carregarHistorico,
  filtrarBastidorDoHistorico,
  gravarMensagem,
  INICIO_HISTORICO_HUMANO,
  MARCADOR_ATENDIMENTO_HUMANO,
  MARCADOR_FOLLOWUP,
  type Msg,
} from './historico.ts';
import { enviarResposta } from './saida.ts';
import { enviarFala } from './enviarFala.ts';
// Só os tipos: a consulta de agenda entra por import dinâmico (tools.ts lê o ambiente ao carregar).
import type { CtxConversa, DadosDisponibilidade } from './tools.ts';
import { criarTelemetria, resumir, type Telemetria } from './eventos.ts';
import { contaDoLead, dadosDaConta } from './conta.ts';
import { chaveJanelaAberta, enfileirarAteTeto } from './fila.ts';
import { conferirVezDaEquipe, equipeEmConversa, MOTIVO_VEZ_DA_EQUIPE, ultimasMensagens, vendedorRespondeuOLead } from './vendedorNaConversa.ts';

// Cadência da JANELA ABERTA — 7 toques, em minutos desde a última msg do lead.
const CADENCIA_MIN = [15, 60, 120, 240, 420, 720, 1380];
const JANELA_ABERTA_MIN = 1440;   // 24h Meta: fora disso é a esteira de template
const LOCK_TTL_SEGUNDOS = 240;    // mesmo TTL do lock do inbound
// ⚠️ Teto DIMENSIONADO PRO TIMEOUT do worker (5min): cada lead custa ~40-60s (geração LLM
// + dribble de 2+ chunks com 12s de delay cada). Com 30 leads (6 ondas de 5) o tick passava
// de 5min e o worker MORRIA no meio do dribble — mensagem gerada, toque JÁ consumido
// (follow_up marca antes do envio, anti-duplicação) e NADA enviado, sem erro na telemetria
// (caso Waleska, 2026-07-03, após o disparo encher a cadência: 1.931 avaliações → 163
// envios em 6h). 10 leads = 2 ondas ≈ 2min, com folga; o tick roda a cada 2min → vazão
// de ~300/h, de sobra. NÃO subir sem repensar o dribble.
const MAX_LEADS_POR_TICK = 10;    // teto por varredura; resto vem no próximo tick
const CONCORRENCIA = 5;           // leads processados em paralelo por tick

// ── pausa noturna: NÃO reabre conversa de madrugada ─────────────────────────
// De noite (22:00 às 06:30 de Brasília) a esteira de janela aberta fica em silêncio —
// não mandar follow-up no meio da noite. A varredura é curto-circuitada por
// inteiro nesse intervalo. Quando volta de manhã o catch-up de proximoToqueDevido
// manda UM toque por lead que cruzou thresholds na madrugada (não uma rajada).
// O horário é o mesmo da resposta da IA e do cadastro novo (_shared/silencioNoturno.ts, 23/12/2026).
// Não deu para ler o horário: espera o próximo ciclo, daqui a 2 minutos.
async function dentroDaPausaNoturna(supabase: any): Promise<boolean> {
  try {
    return (await silencioAte(supabase, null)) !== null;
  } catch (e) {
    console.error('[crm-agente-sdr][followup] pausa noturna não lida, ciclo pulado:', (e as Error)?.message ?? e);
    return true;
  }
}

// ── estado do follow no lead (coluna follow_up, texto "follow_0N") ──────────
function stageDoFollowUp(follow_up: string | null | undefined): number {
  const m = String(follow_up ?? '').match(/(\d+)/);
  return m ? parseInt(m[1], 10) : 0;
}
function followUpDoStage(stage: number): string {
  return `follow_0${stage}`;
}

// Toque devido AGORA, ou null se nenhum. Retorna o ESTÁGIO ESPERADO = quantos
// toques já deveriam ter saído (thresholds cruzados), não jaEnviado+1. Isso evita
// RAJADA quando a esteira fica parada ou o cron atrasa: um lead que acumulou (ex.:
// 5h parado, nenhum follow ainda) recebe UM toque de catch-up agora (o do momento),
// não os toques perdidos em sequência. Os toques perdidos são pulados — o estilo da
// mensagem é guiado pela contagem de tentativas REAIS (marcadores no histórico),
// não pelo número do estágio, então o lead vê uma 1ª-tentativa coerente mesmo que o
// estágio "pule" pra 4. Depois de enviado, esperado==jaEnviado e só volta a disparar
// quando o elapsed cruzar o próximo threshold (cadência normal daí pra frente).
function proximoToqueDevido(elapsedMin: number, jaEnviado: number): number | null {
  if (elapsedMin >= JANELA_ABERTA_MIN) return null; // janela fechada (vira esteira de template)
  let esperado = 0;
  for (let i = 0; i < CADENCIA_MIN.length; i++) {
    if (elapsedMin >= CADENCIA_MIN[i]) esperado = i + 1;
  }
  if (esperado <= jaEnviado) return null; // já em dia
  return esperado;
}

// ── lock por remotejid (mesmas RPCs do inbound; coordena as duas esteiras) ──
async function lockClaim(supabase: any, remotejid: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('crm_agente_sdr_lock_claim', {
    p_remotejid: remotejid,
    p_ttl_segundos: LOCK_TTL_SEGUNDOS,
  });
  if (error) {
    console.error(`[crm-agente-sdr][followup] lock claim ${remotejid}: ${error.message}`);
    return false; // em erro, NÃO envia (evita double-send concorrente)
  }
  return data === true;
}
const lockRenovar = (supabase: any, remotejid: string) => async () => {
  await supabase.rpc('crm_agente_sdr_lock_renovar', { p_remotejid: remotejid, p_ttl_segundos: LOCK_TTL_SEGUNDOS });
};
async function lockSoltar(supabase: any, remotejid: string): Promise<void> {
  await supabase.from('crm_agente_sdr_lock').delete().eq('remotejid', remotejid);
}

// Lead acabou de mandar mensagem? Então deixa o inbound cuidar — não interrompe.
async function bufferTemMensagem(supabase: any, remotejid: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('crm_agente_sdr_buffer')
    .select('id')
    .eq('remotejid', remotejid)
    .limit(1);
  if (error) throw new Error('Não foi possível verificar o buffer antes do follow-up');
  return (data?.length ?? 0) > 0;
}

// ── seleção: leads elegíveis com a última msg dentro da janela [15min, 24h) ──
// Filtro grosso no banco (booleans + janela); a decisão fina do toque é em TS,
// pra a régua CADENCIA_MIN viver num lugar só. timestamp_mensagem é texto ISO-Z
// (gravado por new Date().toISOString()), então a comparação lexicográfica
// equivale à cronológica.
export async function selecionarCandidatos(supabase: any): Promise<any[]> {
  const agora = Date.now();
  const maisNovoQue = new Date(agora - JANELA_ABERTA_MIN * 60_000).toISOString();   // < 24h
  // 28/12/2026: o corte de cada toque vai junto, e o banco devolve só quem já está na hora do próximo. Antes vinham os
  // 300 parados há mais tempo, quase todos esperando, e com mais de 300 quem parou há pouco ficava de fora.
  const cortes = CADENCIA_MIN.map((min) => new Date(agora - min * 60_000).toISOString());
  // 10/10/2026: a RPC deixou de excluir contato com oportunidade em funil V2 (a regra
  // segurava 83% dos leads). O V2 segue valendo só para a esteira de template.
  const { data, error } = await supabase.rpc('crm_sdr_followup_candidatos', {
    p_mais_novo_que: maisNovoQue, p_cortes: cortes, p_limite: 300,
  });
  if (error) throw new Error(`selecionarCandidatos: ${error.message}`);
  return data ?? [];
}

// ── montagem das mensagens pro Claude (transcrição texto, API-válida) ───────
function blocosParaTexto(content: string | any[]): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .filter((b: any) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b: any) => b.text)
      .join('\n');
  }
  return '';
}

// Funde turnos consecutivos do mesmo role, garante 1ª msg user e injeta as
// INFORMAÇÕES DA TENTATIVA na última msg user (mantém os marcadores no histórico
// pro modelo contar tentativas e detectar o último estilo).
export function montarMensagensFollowup(history: Msg[], tentativaAtual: number, nomeCtx: string, cursoCtx: string, piloto = false, dadosDoMapa = '', idsValidos = false): Msg[] {
  // Só o FIM da conversa importa pro follow (checkpoint + último estilo estão nos
  // turnos recentes); o nº da tentativa é contado FORA, no histórico COMPLETO, e
  // injetado abaixo. ⚠️ Cap de 16 (medido 2026-07-27): o cap de 40 NÃO mordia —
  // conversa típica tem <40 turnos e o input seguia em ~7,8k/chamada.
  history = filtrarBastidorDoHistorico(history).slice(-16);
  const norm: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of history) {
    if (!m || !m.role) continue;
    const texto = blocosParaTexto(m.content).trim();
    if (!texto) continue;
    const ult = norm[norm.length - 1];
    if (ult && ult.role === m.role) ult.content += '\n' + texto;
    else norm.push({ role: m.role, content: texto });
  }
  while (norm.length && norm[0].role !== 'user') {
    // O corte pode começar no envio do vendedor. Preserva esse contexto como assistant,
    // com abertura técnica explícita, sem inventar uma resposta do lead.
    if (norm[0].content.includes(MARCADOR_ATENDIMENTO_HUMANO)) {
      norm.unshift({ role: 'user', content: INICIO_HISTORICO_HUMANO });
      break;
    }
    norm.shift();
  }
  if (!norm.length) norm.push({ role: 'user', content: '[início de conversa]' });

  const info =
    MARCADOR_FOLLOWUP +
    '\n\nINFORMAÇÕES DA TENTATIVA DE FOLLOW-UP:\n' +
    `- Esta é a ${tentativaAtual}ª tentativa de follow-up.\n` +
    `- Dados do lead: nome = ${nomeCtx}, curso de interesse = ${cursoCtx}.\n` +
    (dadosDoMapa ? `- ${dadosDoMapa}`
      : piloto && !idsValidos
      ? '- Leia o que a pessoa já contou. Priorize impedimentos e pendências reais; nos demais casos, combine perguntas da pós, retomadas de agenda e perguntas gerais disponíveis, considerando a preferência desta tentativa e sem repetir assunto respondido. Gere o JSON pedido.'
      : piloto
      ? '- Leia o que a pessoa já contou. Priorize impedimentos e pendências reais; nos demais casos, use só uma opção de ids_validos (pergunta_id exato), considerando a preferência desta tentativa quando houver e sem repetir assunto respondido. Se nenhuma opção serve, deixe message e pergunta_id vazios. Gere o JSON pedido.'
      : '- Analise o histórico, identifique o checkpoint e o último estilo usado, escolha um estilo diferente e gere a mensagem no formato JSON pedido.');

  const ult = norm[norm.length - 1];
  if (ult.role === 'user') ult.content += '\n\n' + info;
  else norm.push({ role: 'user', content: info });
  return norm as Msg[];
}

/** O histórico que o follow-up lê: com a chave, a mensagem pronta do WhatsApp do lead vai etiquetada. */
export async function historicoDoFollowup(supabase: any, remotejid: string, tel: Telemetria | null, forcar?: boolean): Promise<Msg[]> {
  const history = await carregarHistorico(supabase, remotejid);
  if (!(forcar ?? await respostaAutomaticaLigada(supabase, String(remotejid).split('@')[0]))) return history;
  const { history: marcado, marcadas } = marcarRespostasAutomaticas(history);
  if (marcadas) tel?.registrar('followup_resposta_automatica', { marcadas });
  return marcado;
}

function contarTentativas(history: Msg[]): number {
  let n = 0;
  for (const m of history) {
    if (m.role !== 'user') continue;
    const t = blocosParaTexto(m.content);
    if (t.includes(MARCADOR_FOLLOWUP)) n++;
  }
  return n;
}

/** No piloto, uma resposta real reabre o ciclo. Marcadores de testes/campanhas
 * anteriores não transformam o primeiro follow-up deste atendimento no quinto. */
export function contarTentativasDoCiclo(history: Msg[]): number {
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role !== 'user') continue;
    const texto = blocosParaTexto(m.content);
    // O toque da figurinha não conta: ela vai na frente e a sequência começa inteira depois dela (followupFigurinha.ts).
    if (texto.includes(MARCADOR_FOLLOWUP)) { if (!ehRegistroDeFigurinha(history[i + 1])) n++; continue; }
    if (texto.startsWith('[CORRECAO_INTERNA_AUTO_IGNORE]') || texto === INICIO_HISTORICO_HUMANO) continue;
    if (ehMensagemRealDoLead(m)) break;
  }
  return n;
}

// ── GUARDA DE DESINTERESSE: retenção pendente = SILÊNCIO (2026-07-14) ───────
// Caso real (lead Lucas): o lead mandou um áudio dizendo que não é o momento
// ("tô com a neném pequena, gasta bastante"), o João fez a pergunta de retenção
// ("prefere que eu te chame quando abrir a próxima turma?") — e 16 MINUTOS depois
// esta esteira cutucou ("a neném foi crescendo um pouco e vc conseguiu respirar
// mais?"). Insistir com quem acabou de dizer que não é o momento é o pior
// movimento possível: o lead já demonstrou desinteresse e o João está ESPERANDO a
// resposta dele — a esteira não pode falar por cima disso.
//
// A pergunta de retenção é uma frase FIXA dos prompts (a oferta da PRÓXIMA TURMA),
// então a detecção é determinística: se, DEPOIS da última mensagem real do lead,
// o João ofereceu a próxima turma, a retenção está pendente → não manda follow e
// DESLIGA as esteiras (followup_ativado=false cobre janela aberta E template; a
// conversa segue normal se o lead responder — o inbound não é bloqueado).
// ⚠️ O regex TEM que casar a OFERTA de retenção ("te chame quando abrir a próxima
// turma"), não a expressão "próxima turma" solta: o template de abertura do disparo
// fala em "vagas da próxima turma" e um regex frouxo desligaria a esteira de milhares
// de leads normais (medido: 3.248 falsos positivos contra 44 retenções reais).
const RE_RETENCAO = /(te cham\w*|te avis\w*)[^.?!]{0,40}pr[óo]xima turma|n[ãa]o (est[áa]|t[áa]) atuando mais na [áa]rea|especializar n[ãa]o [ée] prioridade|pesa mais hoje, tempo ou investimento/i;

function ehMensagemRealDoLead(m: Msg): boolean {
  if (m.role !== 'user') return false;
  // Entradas com arquivo + legenda agora são um único turno de blocos text.
  // Só resultados de tools (inclusive misturados com texto) ficam fora da autoria.
  if (Array.isArray(m.content) && !m.content.every((bloco) => bloco?.type === 'text')) return false;
  const t = blocosParaTexto(m.content);
  // Marcador de follow não é fala do lead; mensagem pronta do WhatsApp dele também não (respostaAutomatica.ts).
  return Boolean(t) && !t.includes(MARCADOR_FOLLOWUP) && !t.startsWith(ETIQUETA_RESPOSTA_AUTOMATICA);
}

export function retencaoPendente(history: Msg[]): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (ehMensagemRealDoLead(m)) return false;           // o lead falou depois: retenção respondida
    if (m.role === 'assistant' && RE_RETENCAO.test(blocosParaTexto(m.content))) return true;
  }
  return false;
}

// 11/09/2026: após uma ausência, perguntar quando podemos chamar cria uma
// espera por resposta, não uma oportunidade de cutucar 15 minutos depois. O
// silêncio vale para a geração da janela aberta, sem
// pausar a IA, desligar a cadência ou consumir o toque. A resposta real do lead
// libera a avaliação normal. Meet e retorno com data já combinada são outros fluxos.
export function retornoPendente(history: Msg[]): boolean {
  for (let i = history.length - 1; i >= 0; i--) {
    const mensagem = history[i];
    const texto = blocosParaTexto(mensagem.content).trim();
    if (mensagem.role === 'user') {
      if (texto.startsWith('[CORRECAO_INTERNA_AUTO_IGNORE]') || texto === INICIO_HISTORICO_HUMANO) continue;
      if (ehMensagemRealDoLead(mensagem)) return false;
      continue;
    }
    // Tools sem texto não são uma nova fala do atendente. Uma fala posterior
    // substitui a pergunta antiga, mesmo que não contenha outra pergunta.
    if (!texto) continue;
    const normalizado = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const perguntas = normalizado.match(/[^.!?\n]*\?/g) ?? [];
    return perguntas.some((pergunta) => {
      if (/\b(?:meet|reuniao|monitor|agendar|agendamento|videochamada|ligacao)\b/.test(pergunta)) return false;
      const prazo = /\b(?:quando|que (?:dia|hora|horario|periodo)|qual (?:e )?(?:o )?(?:melhor )?(?:dia|hora|horario|periodo))\b/;
      const contato = /\b(?:te (?:chamar|chamo|retornar)|entrar em contato|retomar(?:mos)? (?:(?:a|nossa|essa) conversa(?: por aqui)?|(?:por aqui|pelo whatsapp)))\b/;
      return prazo.test(pergunta) && contato.test(pergunta);
    });
  }
  return false;
}

// Parser do JSON {steps, final_answer, message} (port de "Processa Resposta do Claude").
function parseResposta(resp: any): { message: string; final_answer: string; pergunta_id: string } {
  const content = resp?.content ?? [];
  const bloco = Array.isArray(content) ? content.find((b: any) => b.type === 'text') : null;
  let texto = String(bloco?.text ?? '').trim();
  texto = texto.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  let parsed: any = null;
  try {
    parsed = JSON.parse(texto);
  } catch {
    const m = texto.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch { /* ignora */ } }
  }
  return {
    message: String(parsed?.message ?? '').trim(),
    final_answer: String(parsed?.final_answer ?? '').trim(),
    pergunta_id: String(parsed?.pergunta_id ?? '').trim(),
  };
}

/** O portão dos toques preparados em código (followupToques.ts): o modelo só decide se a mensagem sai. */
async function portaoDoToque(
  supabase: any, lead: any, tel: Telemetria, history: Msg[],
  o: { tipo: TipoDeToque | 'formacao' | 'figurinha'; fala: string; tentativa: number; stage: number; nomeCtx: string; cursoCtx: string; provedor: ProvedorIA },
): Promise<{ enviar: boolean; motivo: string }> {
  const inicio = Date.now();
  let provedor = o.provedor;
  if (provedor?.formato === 'openai' && !provedor.cacheDeveloper
    && await chaveDeEnsaioLigada(supabase, 'cache_followup_developer', lead.numero_formatado ?? lead.remotejid)) {
    provedor = { ...provedor, cacheDeveloper: true };
  }
  const resp = await chamarAnthropic({
    model: MODELO_AGENTE,
    max_tokens: 1024,
    thinking: { type: 'disabled' },
    system: [
      { type: 'text', text: FOLLOWUP_TOQUE_SYSTEM, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: montarContextoTemporal(await carregarDiasSemAtendimento(supabase)) },
    ],
    messages: montarMensagensFollowup(history, o.tentativa, o.nomeCtx, o.cursoCtx, true, dadosDoPortao(o.tipo, o.fala)),
  }, {}, provedor);
  const bloco = Array.isArray(resp?.content) ? resp.content.find((b: any) => b.type === 'text') : null;
  const decisao = ['max_tokens', 'refusal'].includes(resp?.stop_reason)
    ? { enviar: false, motivo: 'resposta_incompleta' } : lerPortao(String(bloco?.text ?? ''));
  tel.registrar('llm_chamada', {
    volta: 1,
    agente: 'followup',
    provedor: provedor?.nome ?? 'anthropic',
    stage: o.stage,
    tentativa: o.tentativa,
    modelo: resp?.model ?? null,
    stop_reason: resp?.stop_reason ?? null,
    final_answer: `toque_${o.tipo}:${decisao.enviar ? 'sai' : decisao.motivo}`,
    tokens_entrada: resp?.usage?.input_tokens ?? null,
    tokens_saida: resp?.usage?.output_tokens ?? null,
    tokens_pensamento: resp?.usage?.output_tokens_details?.thinking_tokens ?? null,
    cache_lido: resp?.usage?.cache_read_input_tokens ?? null,
    cache_escrito: resp?.usage?.cache_creation_input_tokens ?? null,
  }, Date.now() - inicio);
  return decisao;
}

/**
 * Situação da formação (situacaoDaFormacao.ts, 15/12/2026): quem a ficha diz que não tem graduação não recebe toque
 * nenhum (figurinha, horário, pergunta). Só segura o toque: encerrar o atendimento é do agente principal.
 */
async function semGraduacaoSeguraOToque(supabase: any, lead: any, history: readonly Msg[]): Promise<boolean> {
  return situacaoDaFormacao({ historico: history, coleta: lead.jornada?.coleta }) === 'sem_graduacao'
    && await chaveDeEnsaioLigada(supabase, CHAVE_FORMACAO_DONO_UNICO, lead.numero_formatado ?? lead.remotejid);
}

/** O prazo do estudante (estudanteForaDoPrazo.ts), com a chave ligada. A conferência aprovou = não é mais assunto daqui. */
async function prazoNoToque(supabase: any, lead: any, history: readonly Msg[]) {
  const prazo = lead.agendado === true ? null : prazoDoEstudante(lead.jornada?.coleta);
  if (!prazo || prazo.prazo === 'cabe' || situacaoDaFormacao({ historico: history, coleta: lead.jornada?.coleta }) === 'aprovada') return null;
  return await chaveDeEnsaioLigada(supabase, CHAVE_ESTUDANTE_PAUSA, lead.numero_formatado ?? lead.remotejid) ? prazo : null;
}

// ── geração pelo provedor selecionado: OpenAI no piloto, Anthropic nos demais ──
type FollowupGerado = { message: string; final_answer: string; provedorResposta: 'openai' | 'anthropic'; perguntaCarreira?: { escopo: string; pergunta_id: string }; consultaAgenda?: Msg[] };

/**
 * O follow-up da vez. Com a pergunta da graduação pendente e já retomada (followupFormacaoPendente.ts), o toque
 * que sairia em silêncio vira a chamada pelo nome ("Gustavo?"), uma vez por ciclo.
 */
export async function gerarFollowup(...args: Parameters<typeof gerarFollowupDaVez>): Promise<FollowupGerado> {
  const gerado = await gerarFollowupDaVez(...args);
  const [supabase, lead, , tel, history, , opcoes] = args;
  if (gerado.message || !opcoes || !silencioViraChamada(gerado.final_answer)) return gerado;
  const ciclo = lead.timestamp_mensagem;
  if (formacaoRetomadaNoCiclo(lead.jornada, ciclo, ID_TOQUE_CHAMADA)) return gerado;
  if (!formacaoRetomadaNoCiclo(lead.jornada, ciclo, ID_TOQUE_FORMACAO)) return gerado;
  if (!(await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_FORMACAO_PENDENTE, lead.numero_formatado ?? lead.remotejid))) return gerado;
  const ondeParou = await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_ONDE_PAROU, lead.numero_formatado ?? lead.remotejid);
  const pendente = formacaoPendente({ historico: ondeParou ? conversaDaIa(history) : history, agora: Date.now(), nome: '', jaRetomada: true });
  const fala = pendente?.situacao === 'aguardando' ? falaDaChamada(extrairPrimeiroNome(lead.nome)) : '';
  if (!fala) return gerado;
  tel.registrar('followup_toque', { tipo: 'chamada', enviar: true, motivo: 'ok', no_lugar_de: gerado.final_answer });
  return { message: fala, final_answer: 'toque_chamada', provedorResposta: gerado.provedorResposta,
    perguntaCarreira: { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_CHAMADA } };
}

async function gerarFollowupDaVez(
  supabase: any,
  lead: any,
  stage: number,
  tel: Telemetria,
  history: Msg[],
  contextoMateriais = '',
  opcoes?: { provedor: ProvedorIA; contexto: string; mapa?: boolean; semGenericas?: boolean; semRepeticao?: boolean; semCatalogo?: boolean; roboSequencia?: boolean; materialLote?: boolean; idsValidos?: boolean; toques?: boolean },
): Promise<{ message: string; final_answer: string; provedorResposta: 'openai' | 'anthropic'; perguntaCarreira?: { escopo: string; pergunta_id: string }; consultaAgenda?: Msg[] }> {
  const remotejid = lead.remotejid;
  const tentativaAtual = (opcoes ? contarTentativasDoCiclo(history) : contarTentativas(history)) + 1;
  if (await semGraduacaoSeguraOToque(supabase, lead, history)) {
    tel.registrar('followup_toque', { tipo: 'silencio', motivo: 'sem_graduacao', tentativa: tentativaAtual });
    return { message: '', final_answer: 'sem_graduacao', provedorResposta: opcoes?.provedor?.nome === 'openai' ? 'openai' : 'anthropic' };
  }

  const nomeDoCadastro = extrairPrimeiroNome(lead.nome);
  // O nome vai de vez em quando, não em todo toque (followupToques.ts, nomeDaVez).
  const nome = opcoes && nomeDoCadastro && await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_NOME_ESPORADICO, lead.numero_formatado ?? remotejid)
    ? nomeDaVez(nomeDoCadastro, tentativaAtual) : nomeDoCadastro;
  // Quem só respondeu com mensagem pronta (16/10/2026, pedido do Gustavo): "pode conversar agora?" e
  // "temos uma condição promocional liberada hoje, eu preciso falar com você hoje.", e depois silêncio.
  if (opcoes && soRoboRespondeu(history)
    && (opcoes.roboSequencia ?? await chaveDeEnsaioLigada(supabase, 'followup_robo_sequencia', lead.numero_formatado ?? remotejid))) {
    const fala = falaDoFollowupDoRobo(tentativaAtual, nome);
    tel.registrar('followup_robo_sequencia', { tentativa: tentativaAtual, silencio: !fala });
    return { message: fala, final_answer: fala ? 'sequencia_do_robo' : 'sequencia_do_robo_fim',
      provedorResposta: opcoes.provedor?.nome === 'openai' ? 'openai' : 'anthropic' };
  }
  // Três tipos de toque (followupToques.ts, 04/12/2026; chave `followup_toques`): com a chave, o toque que repete
  // os horários oferecidos e o que repete a pergunta pendente (abaixo) dão lugar ao toque de horário da agenda.
  const comToques = Boolean(opcoes) && lead.contexto_campanha?.persona !== 'aula'
    && (opcoes!.toques ?? await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_TOQUES, lead.numero_formatado ?? remotejid));
  // Horários oferecidos que ainda valem (agendaEscolhida.ts, 17/10/2026, caso Manu): o 1º toque oferece os
  // mesmos horários de novo, em vez de "ainda faz sentido procurar um horário…?".
  if (opcoes && !comToques && tentativaAtual === 1 && ultimaFalaOfereceuHorario(history)
    && await chaveDeEnsaioLigada(supabase, 'followup_horarios_ofertados', lead.numero_formatado ?? remotejid)) {
    const fala = followupDosHorarios(history, nome, Date.now());
    if (fala) {
      tel.registrar('followup_horarios_ofertados', { tentativa: tentativaAtual });
      return { message: fala, final_answer: 'horarios_ofertados', provedorResposta: opcoes.provedor?.nome === 'openai' ? 'openai' : 'anthropic' };
    }
  }
  // Antes do convite (followupPendencia.ts, 17/10/2026, caso José): quem parou numa pergunta nossa recebe a
  // pergunta de novo com o gancho da oferta; as retomadas de agenda só valem depois do convite (abaixo).
  const antesDoConvite = opcoes && lead.contexto_campanha?.persona !== 'aula'
    && await chaveDeEnsaioLigada(supabase, 'followup_antes_do_convite', lead.numero_formatado ?? remotejid);
  if (antesDoConvite && !comToques && tentativaAtual === 1) {
    const fala = followupDaPendencia(history, nome, cursoDoCadastroParaFala(lead.curso_interesse_original),
      { semLote: origemNoLugarDaPos(lead.curso_interesse_original) });
    if (fala) {
      tel.registrar('followup_pendencia_lote', { tentativa: tentativaAtual });
      return { message: fala, final_answer: 'pendencia_com_lote', provedorResposta: opcoes!.provedor?.nome === 'openai' ? 'openai' : 'anthropic' };
    }
  }
  // Origem no lugar da pós ("Captação orgânica por:", "Cadastrado por:Fulana") conta como cadastro vazio
  // (indicacaoPortfolio.ts): o modelo do toque não recebe esse texto como se fosse o curso do lead.
  const curso = cursoDoCadastroParaFala(lead.curso_interesse_original);
  // Cadastro vazio pode ter resposta explícita no histórico humano. Sem essa resposta,
  // a instrução de memória manda OMITIR o dado (sem "e aí ," ou "a pós em ."). Os dados
  // vão no bloco INFORMAÇÕES DA TENTATIVA (última mensagem) — o system fica ESTÁTICO.
  const nomeCtx = nome || (nomeDoCadastro ? NOME_FORA_DA_VEZ : '(ausente no cadastro; use apenas autoidentificação explícita do lead no histórico)');
  const cursoCtx = curso || '(ausente no cadastro; use apenas curso explicitamente escolhido pelo lead no histórico)';
  let planoCarreira = opcoes ? planejarFollowupCarreira(curso, lead.jornada?.followup_carreira) : null;
  if (planoCarreira && antesDoConvite && !conviteFeito(history)) {
    planoCarreira = { ...planoCarreira, retomadas: planoCarreira.retomadas.filter((r) => r.tipo !== 'agenda') };
  }
  if (planoCarreira && (opcoes?.semGenericas ?? await semGenericasLigado(supabase, lead.numero_formatado ?? remotejid))) {
    planoCarreira = semRetomadasGenericas(planoCarreira);
  }
  // ▸ Três tipos de toque (followupToques.ts): o código escolhe o tipo da vez e prepara o conteúdo; horário e
  //   genérica saem daqui mesmo, depois do portão. O mapa segue pelo caminho de sempre (abaixo), com o passo dele.
  let mapaDoToque: Awaited<ReturnType<typeof mapaDoLead>> = null;
  let passoMapa: { passo: 2 | 3; primeiro: boolean } | null = null;
  let usadosDoToque: Set<string> | null = null;
  if (comToques) {
    const provedorResposta = opcoes!.provedor?.nome === 'openai' ? 'openai' as const : 'anthropic' as const;
    const leitura = lerEtapa(history, { reuniaoMarcada: lead.agendado === true });
    if (leitura.formacao === 'reprovada') {
      tel.registrar('followup_toque', { tipo: 'silencio', motivo: 'formacao_reprovada', tentativa: tentativaAtual });
      return { message: '', final_answer: 'formacao_reprovada', provedorResposta };
    }
    const ciclo = lead.timestamp_mensagem;
    const mapaDaPos = planoCarreira && lead.jornada?.coleta?.atua_na_area !== 'nao' ? await mapaDoLead(supabase, curso) : null;
    // O disparo em massa e a fala do atendente não são onde a conversa da IA parou (followupFormacaoPendente.ts, 28/12).
    const ondeParou = await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_ONDE_PAROU, lead.numero_formatado ?? remotejid);
    const conversa = ondeParou ? conversaDaIa(history) : history;
    // A conversa parou numa pergunta nossa sobre a graduação (followupFormacaoPendente.ts): o toque é essa
    // pergunta, uma vez; enquanto ela segue sem resposta, não sai horário nem a pergunta da pós.
    let pendente = await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_FORMACAO_PENDENTE, lead.numero_formatado ?? remotejid)
      ? formacaoPendente({ historico: conversa, agora: Date.now(), nome,
        jaRetomada: formacaoRetomadaNoCiclo(lead.jornada, ciclo, ID_TOQUE_FORMACAO),
        daEscola: Boolean(lead.jornada?.escola) && await chaveDeEnsaioLigada(supabase, CHAVE_PERGUNTA_DO_CADASTRO, lead.numero_formatado ?? remotejid) })
      : null;
    // Ainda estuda e não deu a data: o toque é só a pergunta da data, se ninguém perguntou. Perguntado, silêncio.
    if (pendente?.situacao !== 'perguntar' && (await prazoNoToque(supabase, lead, history))?.prazo === 'sem_data') {
      const pergunta = perguntaDaDataNoToque(history, lead.jornada?.coleta, nome);
      if (!pergunta) {
        tel.registrar('followup_toque', { tipo: 'silencio', motivo: 'estudante_sem_data', tentativa: tentativaAtual });
        return { message: '', final_answer: 'estudante_sem_data_retido', provedorResposta };
      }
      pendente = { situacao: 'perguntar', fala: pergunta, comHorario: false };
    }
    if (pendente?.situacao === 'perguntar') {
      const portao = await portaoDoToque(supabase, lead, tel, history,
        { tipo: 'formacao', fala: pendente.fala, tentativa: tentativaAtual, stage, nomeCtx, cursoCtx, provedor: opcoes!.provedor });
      tel.registrar('followup_toque', { tipo: 'formacao', tentativa: tentativaAtual, enviar: portao.enviar, motivo: portao.motivo, com_horario: pendente.comHorario });
      if (!portao.enviar) return { message: '', final_answer: `toque_formacao_retido:${portao.motivo}`, provedorResposta };
      return { message: pendente.fala, final_answer: 'toque_formacao', provedorResposta,
        perguntaCarreira: { escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_FORMACAO } };
    }
    // Estudante sem aprovação da conferência (situacaoDaFormacao.ts): o toque não oferece horário. Com a data de
    // formatura a conferência decide (aprovada ou não aceita) e ele deixa de ser "estudante" aqui. No ensaio de 15/12
    // a "data" anotada era "tranquei a faculdade no 9 termo": olhar só se o campo estava preenchido deixava passar.
    const semHorario = situacaoDaFormacao({ historico: history, coleta: lead.jornada?.coleta }) === 'estudante'
      && await chaveDeEnsaioLigada(supabase, CHAVE_FORMACAO_DONO_UNICO, lead.numero_formatado ?? remotejid);
    for (const tipo of candidatosDoToque(tentativaAtual, ultimoTipoDoCiclo(lead.jornada, ciclo))) {
      if (pendente?.situacao === 'aguardando' && tipo !== 'mapa') continue;
      if (semHorario && tipo === 'horario') {
        tel.registrar('followup_toque', { tipo, tentativa: tentativaAtual, enviar: false, motivo: 'estudante_sem_aprovacao' });
        continue;
      }
      if (tipo === 'mapa') {
        if (!mapaDaPos) continue;
        const passo = passoDoMapaNoCiclo(lead.jornada, ciclo, mapaDaPos.mapa.grupo);
        const usados = new Set([...usadosDoMapa(lead.jornada, mapaDaPos.mapa.grupo), ...perguntasJaFeitas(mapaDaPos.mapa, history)]);
        if (!escolhaDoToque(mapaDaPos.mapa, lead, passo.passo, usados) && !toqueDoMapa(mapaDaPos.mapa, lead, passo.passo, usados)) continue;
        mapaDoToque = mapaDaPos; passoMapa = passo; usadosDoToque = usados;
        break;
      }
      let preparado: { fala: string; id: string; consulta?: Msg[]; horarios?: string[]; restricao?: RestricaoDoLead | null } | null = null;
      if (tipo === 'horario') {
        let agenda: DadosDisponibilidade | null = null;
        const ctxAgenda: CtxConversa = { remotejid, telefone: String(remotejid).split('@')[0], waAccountId: null, leadId: null, oportunidadeId: null };
        // Toque de horário pela agenda (followupToques.ts, 10/12/2026): consulta sempre, respeita o recorte que o
        // lead pediu e conta a oferta da IA como oferta.
        const naAgenda = await chaveDeEnsaioLigada(supabase, CHAVE_TOQUE_HORARIO_NA_AGENDA, lead.numero_formatado ?? remotejid);
        const iaOfereceu = naAgenda && ultimaFalaOfereceuHorario(conversa);
        if (iaOfereceu && Date.now() - Date.parse(String(ciclo ?? '')) < ESPERA_APOS_OFERTA_MIN * 60_000) {
          // A IA acabou de oferecer horário e o lead ainda não respondeu: nenhum toque repete a pergunta agora.
          tel.registrar('followup_toque', { tipo, tentativa: tentativaAtual, enviar: false, motivo: 'oferta_recente' });
          return { message: '', final_answer: 'toque_horario_retido:oferta_recente', provedorResposta };
        }
        const restricao = naAgenda ? restricaoDoLead(history, ondeParou ? hojeIsoBrasilia() : undefined) : null;
        const consultarAgenda = async (pedido: PedidoDeAgenda = {}) => {
          // Agenda fora do ar não derruba o toque: o tipo seguinte assume.
          try { agenda = await (await import('./tools.ts')).dadosDisponibilidade(supabase, { curso_escolhido: curso, ...pedido }, ctxAgenda); return agenda; }
          catch (e) { tel.registrar('followup_toque_agenda_falhou', { tentativa: tentativaAtual }, undefined, (e as Error).message); return null; }
        };
        const pos = curso ? cursoDaConversa(curso).replace(/^d/, '') : '';
        const conviteJaFeito = leitura.convite || leitura.lead_quer_horario || horarioJaOfertadoNoCiclo(lead.jornada, ciclo);
        const perguntaFormacao = leitura.formacao === 'pendente' ? perguntaPendenteDaFormacao(history) : '';
        const toque = naAgenda ? await prepararToqueNaAgenda({
          historico: history, agora: Date.now(), temPos: Boolean(curso), nome, pos, conviteFeito: conviteJaFeito || iaOfereceu, perguntaFormacao,
          ofertasNoCiclo: toquesDeHorarioNoCiclo(lead.jornada, ciclo) + (iaOfereceu ? 1 : 0),
          restricao, consultar: consultarAgenda,
        }) : await prepararToqueDeHorario({
          historico: history, agora: Date.now(), temPos: Boolean(curso), nome,
          pos: curso ? cursoDaConversa(curso).replace(/^d/, '') : '',
          conviteFeito: leitura.convite || leitura.lead_quer_horario || horarioJaOfertadoNoCiclo(lead.jornada, ciclo),
          ofertasNoCiclo: toquesDeHorarioNoCiclo(lead.jornada, ciclo),
          // A verificação parou numa pergunta ao lead e ele não respondeu: o toque leva a mesma pergunta.
          // Sem pergunta pendente o toque não pede formação (quem pergunta é o agente principal).
          perguntaFormacao: leitura.formacao === 'pendente' ? perguntaPendenteDaFormacao(history) : '',
          consultar: async () => {
            // Agenda fora do ar não derruba o toque: o tipo seguinte assume.
            // A mesma consulta do agente principal (tools.ts), sem data pedida: de agora até os próximos dias.
            try { agenda = await (await import('./tools.ts')).dadosDisponibilidade(supabase, { curso_escolhido: curso }, ctxAgenda); return agenda; }
            catch (e) { tel.registrar('followup_toque_agenda_falhou', { tentativa: tentativaAtual }, undefined, (e as Error).message); return null; }
          },
        });
        if (toque) {
          const idConsulta = `${PREFIXO_CONSULTA_DO_TOQUE}${Date.now()}`;
          const consultada = agenda as DadosDisponibilidade | null;
          preparado = { fala: toque.fala, id: ID_TOQUE_HORARIO, horarios: toque.horarios.map((h) => `${h.data} ${h.horario}`), restricao,
            ...(toque.daAgenda && consultada
              ? { consulta: parDaConsulta(curso, (await import('./tools.ts')).saidaDisponibilidade({ ...consultada, horarios: toque.horarios, avanco: undefined }, idConsulta, true), idConsulta) } : {}) };
        }
      } else if (cabePerguntaDaPos(lead, history)) {
        preparado = { fala: falaDaPos(nome), id: ID_TOQUE_TEM_POS };
      }
      if (!preparado) continue;
      const portao = await portaoDoToque(supabase, lead, tel, history,
        { tipo, fala: preparado.fala, tentativa: tentativaAtual, stage, nomeCtx, cursoCtx, provedor: opcoes!.provedor });
      tel.registrar('followup_toque', { tipo, tentativa: tentativaAtual, enviar: portao.enviar, motivo: portao.motivo,
        ...(preparado.horarios ? { horarios: preparado.horarios, da_agenda: Boolean(preparado.consulta) } : {}),
        ...(preparado.restricao ? { restricao: preparado.restricao } : {}) });
      if (!portao.enviar) return { message: '', final_answer: `toque_${tipo}_retido:${portao.motivo}`, provedorResposta };
      return { message: preparado.fala, final_answer: `toque_${tipo}`, provedorResposta,
        perguntaCarreira: { escopo: ESCOPO_TOQUE, pergunta_id: preparado.id },
        ...(preparado.consulta ? { consultaAgenda: preparado.consulta } : {}) };
    }
    // Nenhum tipo coube (ou é a vez do mapa, abaixo): do gerador de sempre sobra só a retomada do cronograma.
    // As perguntas de agenda sem horário e o catálogo antigo não voltam por aqui.
    if (planoCarreira) {
      planoCarreira = { ...planoCarreira, perguntas: [], retomadas: planoCarreira.retomadas.filter((r) => r.id === 'retomada:geral_material') };
    }
    if (!mapaDoToque) tel.registrar('followup_toque', { tipo: 'livre', tentativa: tentativaAtual });
  }
  // ▸ Follow-up pelo mapa de carreira do Wellinton (followupMapa.ts, 13/10/2026). Só no piloto OpenAI,
  //   fora da persona aula, e com a chave ligada (ou forçada pelo ensaio). O código escolhe a pergunta
  //   do toque; o modelo só escreve a frase de contexto antes dela.
  //   As perguntas do mapa são para quem trabalha na área: quem já disse que não atua fica fora.
  const comMapa = comToques ? mapaDoToque
    : opcoes && planoCarreira && lead.contexto_campanha?.persona !== 'aula' && lead.jornada?.coleta?.atua_na_area !== 'nao'
    && (opcoes.mapa ?? await followupMapaLigado(supabase, lead.numero_formatado ?? remotejid))
    ? await mapaDoLead(supabase, curso) : null;
  // "conseguiu abrir o cronograma?" sem cronograma enviado (16/10/2026, caso Luiza): só com envio registrado
  // (pela IA, na jornada, ou pelo vendedor, no histórico).
  if (planoCarreira && !lead.jornada?.cronograma?.enviado_em
    && !history.some((m) => m.role === 'assistant' && /solicitou o envio do documento|te enviei o cronograma/i.test(blocosParaTexto(m.content)))) {
    planoCarreira = { ...planoCarreira, retomadas: planoCarreira.retomadas.filter((r) => r.id !== 'retomada:geral_material') };
  }
  // Catálogo antigo de perguntas técnicas (16/10/2026): fora do mapa, ele dava "no crédito rural, a pós
  // aborda análise e concessão de crédito. que parte desse processo…?" (18 de 106 envios numa tarde depois
  // que as genéricas saíram). Com a chave, sobram a pendência, a agenda e o material.
  if (planoCarreira && !comMapa && (opcoes?.semCatalogo ?? await chaveDeEnsaioLigada(supabase, 'followup_sem_catalogo', lead.numero_formatado ?? remotejid))) {
    planoCarreira = { ...planoCarreira, perguntas: [] };
  }
  const usados = usadosDoToque ?? (comMapa ? usadosDoMapa(lead.jornada, comMapa.mapa.grupo) : new Set<string>());
  // Nos três tipos de toque o passo do mapa é o do ciclo (carreira, ganho, carreira), não o número da tentativa.
  const passoDoMapa = passoMapa?.passo ?? tentativaAtual;
  // Sem perfil registrado, o toque 2 leva a pergunta de cada perfil e o modelo escolhe pela conversa.
  const escolha = comMapa ? escolhaDoToque(comMapa.mapa, lead, passoDoMapa, usados) : null;
  const toqueFixo = comMapa && !escolha ? toqueDoMapa(comMapa.mapa, lead, passoDoMapa, usados) : null;
  const noMapa = Boolean(escolha || toqueFixo);
  // Toque 1 fica como é hoje (é o que mais traz resposta). Do 2 em diante, sem pergunta do mapa, sobra só
  // o que retoma algo concreto; a preferência vai como "agenda" para o modelo não pedir um tema que saiu.
  const soConcretas = Boolean(comMapa && planoCarreira && !noMapa && tentativaAtual >= 2);
  if (soConcretas && planoCarreira) planoCarreira = soRetomadasConcretas(planoCarreira);
  const posFalada = comMapa ? cursoDaConversa(comMapa.pos).replace(/^d/, '') : '';
  const contextoTemporal = montarContextoTemporal(await carregarDiasSemAtendimento(supabase)) + contextoMateriais + (opcoes?.contexto ?? '')
    + (planoCarreira && !noMapa ? contextoFollowupCarreira(planoCarreira, soConcretas ? 7 : tentativaAtual, opcoes?.idsValidos !== false) : '');
  const messages = montarMensagensFollowup(history, tentativaAtual, nomeCtx, cursoCtx, Boolean(opcoes),
    escolha && comMapa ? dadosDaEscolha(escolha, comMapa.mapa, nome, posFalada, lead.jornada?.coleta)
      : toqueFixo ? dadosDoToque(toqueFixo, nome, posFalada, lead.jornada?.coleta) : '', opcoes?.idsValidos !== false);

  // O nome da IA é do número também na retomada (nomeDoAgente.ts): o toque não se apresenta como João no número da Amanda.
  const personaFollowup = opcoes && await chaveDeEnsaioLigada(supabase, CHAVE_NOME_DO_AGENTE, lead.numero_formatado ?? remotejid)
    ? await carregarPersonaDoNumero(supabase, await contaDoLead(supabase, String(remotejid).split('@')[0], { direcao: 'inbound' }).catch(() => null))
    : PERSONA_PADRAO;
  const inicio = Date.now();
  // thinking disabled EXPLÍCITO: no Sonnet 5, omitir liga o adaptativo — o follow-up
  // devolve JSON curto em 1024 tokens (thinking truncaria a resposta).
  const pedido = {
    model: MODELO_AGENTE,
    max_tokens: 1024,
    thinking: { type: 'disabled' },
    // System ESTÁTICO (nome/curso vão no bloco de dados da última mensagem) →
    // cache COMPARTILHADO entre TODOS os follow-ups: ~1 chamada a cada 1-2 min
    // mantém o TTL de 5 min sempre quente, então quase toda chamada lê a 0,1x.
    // O temporal (muda a cada minuto) fica FORA do prefixo, depois do breakpoint.
    system: [
      { type: 'text', text: comNomeDoAgente(noMapa ? FOLLOWUP_MAPA_SYSTEM : opcoes ? FOLLOWUP_PILOTO_SYSTEM : FOLLOWUP_SYSTEM, personaFollowup) },
      { type: 'text', text: INSTRUCAO_MEMORIA_HUMANA, cache_control: { type: 'ephemeral' } },
      { type: 'text', text: contextoTemporal + notaDoNomeDoAgente(personaFollowup) },
    ],
    messages,
  };
  // Sem reserva no Claude desde 09/11/2026 (ver a rodada principal no index.ts): falhou, o erro
  // sobe e o toque não é consumido.
  let provedor = opcoes?.provedor ?? null;
  // Instruções fixas no cache (30/11/2026, chave cache_followup_developer): o follow-up gravava ~6.500
  // tokens por chamada e lia 0, porque `instructions` de topo ficam fora do cache (provedorOpenai.ts).
  if (provedor?.formato === 'openai' && !provedor.cacheDeveloper
    && await chaveDeEnsaioLigada(supabase, 'cache_followup_developer', lead.numero_formatado ?? remotejid)) {
    provedor = { ...provedor, cacheDeveloper: true };
  }
  const resp = await chamarAnthropic(pedido, {}, provedor);
  let out = ['max_tokens', 'refusal'].includes(resp?.stop_reason)
    ? { message: '', final_answer: 'resposta_incompleta', pergunta_id: '' } : parseResposta(resp);
  // Na escolha, o perfil que o modelo leu da conversa vem em pergunta_id; sem perfil reconhecido vale a
  // pergunta que divide o caminho.
  const toque = escolha ? (escolha.porPerfil[out.pergunta_id] ?? escolha.semPerfil) : toqueFixo;
  if (noMapa && comMapa && !toque) {
    out = { message: '', final_answer: 'sem_pergunta_do_mapa', pergunta_id: '' };
  } else if (toque && comMapa) {
    // A pergunta sai como o Wellinton escreveu: se o modelo a mudou, vai a literal. Pergunta já feita
    // na conversa não se repete (silêncio), e o silêncio do modelo é respeitado.
    // A lembrança do que ele contou só abre o toque 2; nos seguintes sai a pergunta, com o nome.
    const bruta = falaDoToque(out.message, toque, nome, posFalada, passoMapa ? passoMapa.primeiro : tentativaAtual === 2);
    const literalReposto = bruta.literalReposto;
    const fala = semContextoRepetido(bruta.fala, history.filter((m) => m.role === 'assistant').map((m) => blocosParaTexto(m.content)).slice(-6));
    const repetida = Boolean(fala) && perguntaRepetida(fala, history);
    tel.registrar('followup_mapa', { id: toque.id, etapa: toque.etapa, ramo: toque.ramo, grupo: comMapa.mapa.grupo,
      literal_reposto: literalReposto, repetida, silencio: !fala });
    out = repetida ? { message: '', final_answer: 'pergunta_repetida', pergunta_id: '' }
      : { message: fala, final_answer: out.final_answer || toque.etapa, pergunta_id: fala ? toque.id : '' };
  } else if (planoCarreira) {
    const corrigida = corrigirPremissaDeCarreira(out.message, out.pergunta_id, planoCarreira, history);
    if (corrigida !== out.message) {
      tel.registrar('followup_premissa_corrigida', { pergunta_id: out.pergunta_id });
      out = { ...out, message: corrigida };
    }
    const motivo = validarFollowupCarreira(out.message, out.pergunta_id, planoCarreira, history);
    if (motivo) {
      tel.registrar('followup_conteudo_recusado', { motivo, pergunta_id: out.pergunta_id });
      out = { message: '', final_answer: motivo, pergunta_id: '' };
    }
  }
  // Retomada do cronograma (17/10/2026, caso Higor): o modelo escrevia "o envio do material sobre X está
  // registrado. conseguiu abrir o arquivo?", copiando a condição interna da opção. A fala é a do Gustavo, e o
  // "ainda hoje" sai do relógio (quandoFalarComVoce): fora do expediente, o próximo dia de atendimento.
  if (out.message && out.pergunta_id === 'retomada:geral_material' && opcoes
    && (opcoes.materialLote ?? await chaveDeEnsaioLigada(supabase, 'followup_material_lote', lead.numero_formatado ?? remotejid))) {
    const quando = quandoFalarComVoce(undefined, await carregarDiasSemAtendimento(supabase));
    out = { ...out, message: `${nome ? `${nome}, ` : ''}nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro. já conseguiu olhar o cronograma? eu preciso falar com você ${quando}.` };
    tel.registrar('followup_material_lote', { quando });
  }
  // Pergunta que já fizemos, com outras palavras (16/10/2026, caso Yasmim): 16 min depois de "em que mês e
  // ano vc pretende concluir…?", o toque 1 mandou "em que mês e ano você prevê concluir…?". A conferência de
  // repetição da carreira exige 80% das palavras iguais; esta (jaPerguntou) tolera "vc"/"você" e sinônimo solto.
  if (out.message && opcoes && (opcoes.semRepeticao ?? await chaveDeEnsaioLigada(supabase, 'followup_sem_repeticao', lead.numero_formatado ?? remotejid))) {
    const pergunta = out.message.match(/[^.!?\n]*\?/g)?.at(-1) ?? '';
    if (pergunta && jaPerguntou(pergunta, history)) {
      tel.registrar('followup_conteudo_recusado', { motivo: 'pergunta_ja_feita', pergunta_id: out.pergunta_id || null });
      out = { message: '', final_answer: 'pergunta_ja_feita', pergunta_id: '' };
    }
  }
  tel.registrar('llm_chamada', {
    volta: 1,
    agente: 'followup',
    provedor: provedor?.nome ?? 'anthropic',
    stage,
    tentativa: tentativaAtual,
    modelo: resp?.model ?? null,
    stop_reason: resp?.stop_reason ?? null,
    final_answer: out.final_answer,
    tokens_entrada: resp?.usage?.input_tokens ?? null,
    tokens_saida: resp?.usage?.output_tokens ?? null,
    tokens_pensamento: resp?.usage?.output_tokens_details?.thinking_tokens ?? null,
    cache_lido: resp?.usage?.cache_read_input_tokens ?? null,
    cache_escrito: resp?.usage?.cache_creation_input_tokens ?? null,
  }, Date.now() - inicio);
  return { message: out.message, final_answer: out.final_answer, provedorResposta: provedor?.nome === 'openai' ? 'openai' : 'anthropic',
    ...(toque && comMapa && out.message ? { perguntaCarreira: { escopo: escopoDoMapa(comMapa.mapa.grupo), pergunta_id: toque.id } }
      : planoCarreira && out.message && out.pergunta_id !== 'pendencia'
      ? { perguntaCarreira: { escopo: planoCarreira.escopo, pergunta_id: out.pergunta_id } } : {}),
  };
}

// ── processa um lead (sob lock, com revalidação fresca) ─────────────────────
export async function processarFollowupLead(supabase: any, leadSel: any, stageSel: number): Promise<boolean> {
  const inicioRodada = Date.now();
  const remotejid = leadSel.remotejid;
  if (!(await lockClaim(supabase, remotejid))) return false; // inbound em andamento, pula
  const tel = criarTelemetria(supabase, remotejid);
  try {
    // Lead acabou de responder? Deixa o inbound assumir.
    if (await bufferTemMensagem(supabase, remotejid)) {
      tel.registrar('followup_pulado', { motivo: 'buffer_inbound_ativo', stage: stageSel });
      return false;
    }
    // Revalida com o estado FRESCO (mudou entre a seleção e agora?).
    const lead = await buscarLead(supabase, remotejid);
    if (!lead) return false;
    if (lead.followup_ativado !== true) return false;
    if (lead.iniciar_atendimento !== true) return false;
    if (lead.modo_recontato === true) return false; // virou recontato no meio-tempo
    if (lead.pausa_ia === true) return false;
    if (lead.atendimento_finalizado === true) return false;

    const ts = Date.parse(lead.timestamp_mensagem ?? '');
    if (!Number.isFinite(ts)) return false;
    const elapsedMin = (Date.now() - ts) / 60_000;
    const stage = proximoToqueDevido(elapsedMin, stageDoFollowUp(lead.follow_up));
    if (stage === null) {
      tel.registrar('followup_pulado', { motivo: 'nao_mais_devido', elapsed_min: Math.round(elapsedMin) });
      return false; // lead respondeu / já fez o toque / janela fechou nesse meio-tempo
    }
    if (stage !== stageSel) {
      tel.registrar('followup_pulado', { motivo: 'job_obsoleto', stage_job: stageSel, stage_atual: stage });
      return false;
    }

    // Duas vozes (vendedorNaConversa.ts, 01/12/2026): a equipe respondeu depois da última mensagem do lead (últimas
    // 2 h) → a vez é dela; o toque fica para a próxima passada do relógio.
    // Com a chave vez_da_equipe (04/12/2026) a vez tem prazo: só segura o toque enquanto a equipe respondeu há
    // 10 min ou menos. A marca na conversa é da rodada do agente; aqui só se lê.
    const vezNoFollowup = await conferirVezDaEquipe(supabase, lead.numero_formatado ?? remotejid, Date.now(), false);
    if (vezNoFollowup.regra === 'nova') {
      if (vezNoFollowup.vez) {
        tel.registrar('followup_pulado', { motivo: MOTIVO_VEZ_DA_EQUIPE, stage });
        return false;
      }
    } else {
      const mensagensDaEquipe = await ultimasMensagens(supabase, lead.numero_formatado ?? remotejid);
      if (vendedorRespondeuOLead(mensagensDaEquipe) || equipeEmConversa(mensagensDaEquipe, Date.now())) {
        tel.registrar('followup_pulado', { motivo: 'vendedor_respondeu_o_lead', stage });
        return false;
      }
    }

    tel.registrar('followup_avaliacao', { stage, elapsed_min: Math.round(elapsedMin), ja_enviado: stageDoFollowUp(lead.follow_up) });

    // GUARDA DE DESINTERESSE (ver retencaoPendente): o João ofereceu a próxima
    // turma e o lead ainda não respondeu → silêncio, e as esteiras são desligadas
    // (janela aberta E template). Insistir com quem acabou de dizer que não é o
    // momento é o pior movimento possível.
    const history = await historicoDoFollowup(supabase, remotejid, tel);
    if (retencaoPendente(history)) {
      await atualizarLead(supabase, remotejid, { followup_ativado: false, followup_desligado_motivo: 'retencao_pendente' });
      tel.registrar('followup_pulado', { motivo: 'retencao_pendente', stage, esteiras: 'desligadas' });
      return false;
    }
    if (retornoPendente(history)) {
      tel.registrar('followup_pulado', { motivo: 'retorno_pendente', stage });
      return false;
    }

    const telefone = String(remotejid).split('@')[0];
    // Estudante longe de se formar, com a data anotada e sem o retorno agendado: agenda agora, pausa e não manda nada.
    const prazo = await prazoNoToque(supabase, lead, history);
    if (prazo?.prazo === 'longe') {
      const retorno = await retornoDaFormatura(supabase, { telefone, meses: prazo.meses, motivo: `Conclusão informada: ${lead.jornada?.coleta?.tempo_formacao}`, pausar: true });
      tel.registrar('followup_pulado', { motivo: 'estudante_fora_do_prazo', stage, retorno_em: retorno.retorno_em ?? null, ia_pausada: retorno.ia_pausada === true });
      return false;
    }
    const contaLead = await contaDoLead(supabase, telefone, { direcao: 'inbound' });
    const contextoMateriais = await carregarStatusMateriais(supabase, { telefone, waAccountId: contaLead });
    const provedor = await selecionarProvedorDoLead(supabase, telefone);
    let contextoPiloto = '';
    let leadGeracao = lead;
    let aulaDoLead: AulaParaPrompt | null = null;
    if (provedor) {
      // A conta escolhida continua sendo a do inbound; não abrir janela nem trocar
      // número para conseguir enviar um follow-up. Ausência da conta cancela o piloto.
      if (!contaLead) {
        tel.registrar('followup_pulado', { motivo: 'sem_conta_do_inbound', stage });
        return false;
      }
      contextoPiloto ='\n\nDADOS JÁ COLETADOS (não perguntar de novo): ' + JSON.stringify(lead.jornada?.coleta ?? {})
        + await fichaDoLeadNaRodada(supabase, { telefone }, tel);
      if (lead.contexto_campanha?.persona === 'aula') {
        const aula = await carregarAulaParaFollowup(supabase, lead);
        if (!aula) { tel.registrar('followup_pulado', { motivo: 'aula_sem_contexto' }); return false; }
        aulaDoLead = aula;
        leadGeracao = { ...lead, curso_interesse_original: aula.curso_nome ?? '' };
        contextoPiloto += '\n\n' + INSTRUCAO_AULA_PILOTO + contextoAulaPiloto(aula);
      }
      if (await carregarModoTrocaNumero(supabase, telefone) === 'ativo') {
        const aberturaControlada = provedor.nome === 'openai';
        if (aberturaControlada) contextoPiloto += '\n\n' + NOTA_ABERTURA_CONTROLADA;
        const sinal = await carregarSinalTrocaDeNumero(supabase, { telefone, contaAtual: contaLead, itens: [], contasNoLote: 1, somenteSaidas: true });
        if (sinal.trocou) {
          const [atual, anterior] = await Promise.all([dadosDaConta(supabase, contaLead), dadosDaConta(supabase, sinal.contaAnterior)]);
          contextoPiloto += '\n\n' + notaTrocaDeNumero(sinal, { atual, anterior }, { agendado: lead.agendado, iniciativa: 'followup' });
          tel.registrar('troca_de_numero', { ...resumoDoSinal(sinal), origem: 'followup', aplicado: true });
        }
      }
    }
    // Figurinha no primeiro toque (followupFigurinha.ts): só no toque de 15 minutos, uma vez por lead, e só quando
    // o portão dos toques deixa (o mesmo que segura quem recusou, se despediu ou pediu para parar). Ligada para
    // todos em 11/12 às 15h11 sem o portão, ela saiu para um lead que tinha pedido para parar e para outro com
    // 23 horas de silêncio em que todos os toques tinham sido segurados; foi desligada às 15h15.
    if (provedor && contaLead && cabeFigurinhaNoToque({ stage, tentativasNoCiclo: contarTentativasDoCiclo(history), jornada: lead.jornada })
      && !(await semGraduacaoSeguraOToque(supabase, lead, history)) && !prazo
      && !history.some(ehRegistroDeFigurinha) && lead.contexto_campanha?.persona !== 'aula' && !soRoboRespondeu(history)
      && await chaveDeEnsaioLigada(supabase, CHAVE_FOLLOWUP_FIGURINHA, lead.numero_formatado ?? remotejid)) {
      const figurinha = await carregarFigurinha(supabase);
      if (figurinha) {
        const portao = await portaoDoToque(supabase, lead, tel, history, {
          tipo: 'figurinha', fala: `(figurinha, sem texto) ${figurinha.descricao}`, tentativa: 1, stage,
          nomeCtx: extrairPrimeiroNome(lead.nome) || '(ausente no cadastro)', cursoCtx: String(leadGeracao.curso_interesse_original ?? '') || '(ausente no cadastro)', provedor,
        });
        tel.registrar('followup_toque', { tipo: 'figurinha', tentativa: 1, enviar: portao.enviar, motivo: portao.motivo });
        if (!portao.enviar) {
          // O portão segurou: o toque é consumido sem mensagem, como qualquer outro toque segurado.
          await atualizarLead(supabase, remotejid, { follow_up: followUpDoStage(stage) });
          tel.registrar('followup_pulado', { motivo: 'mensagem_vazia', stage, final_answer: `toque_figurinha_retido:${portao.motivo}` });
          return false;
        }
        if (await bufferTemMensagem(supabase, remotejid)) {
          tel.registrar('followup_pulado', { motivo: 'estado_mudou_durante_geracao', stage });
          return false;
        }
        const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
        const envio = await enviarFigurinha(figurinha, {
          telefone, waAccountId: contaLead, serviceRole: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
          sendUrl: (Deno.env.get('AGENTE_SDR_SEND_URL') ?? `${supabaseUrl}/functions/v1/crm-whatsapp-send`).replace(/\/$/, ''),
        });
        if (envio.ok) {
          await atualizarLead(supabase, remotejid, { follow_up: followUpDoStage(stage) });
          await gravarMensagem(supabase, remotejid, { role: 'user', content: MARCADOR_FOLLOWUP });
          await gravarMensagem(supabase, remotejid, registroDaFigurinhaNoHistorico(figurinha));
          try { await registrarNaJornada(supabase, telefone, (j) => jornadaComFigurinha(j, figurinha.chave, new Date().toISOString())); }
          catch { tel.registrar('followup_figurinha_memoria_falhou', { chave: figurinha.chave }); }
          tel.registrar('followup_enviado', { stage, final_answer: 'figurinha', conta: contaLead, figurinha: figurinha.chave, message: figurinha.descricao });
          return true;
        }
        // Não saiu (arquivo sumiu, Meta recusou): o toque de texto de sempre assume, logo abaixo.
        tel.registrar('followup_figurinha_falhou', { stage, chave: figurinha.chave }, undefined, envio.erro);
      }
    }
    const { message, final_answer, provedorResposta, perguntaCarreira, consultaAgenda } = await gerarFollowup(supabase, leadGeracao, stage, tel, history, contextoMateriais,
      provedor ? { provedor, contexto: contextoPiloto } : undefined);
    // Gerar leva tempo: uma resposta, pausa ou reunião no intervalo
    // cancela esta retomada. Não consumir o toque da conversa que acabou de reabrir.
    const interrompido = async () => {
      const atual = await buscarLead(supabase, remotejid);
      return !atual || atual.pausa_ia === true || atual.agendado === true
        || atual.atendimento_finalizado === true || atual.iniciar_atendimento !== true
        || atual.followup_ativado !== true || atual.modo_recontato === true
        || Date.parse(atual.timestamp_mensagem ?? '') !== ts
        || await bufferTemMensagem(supabase, remotejid);
    };
    if (await interrompido()) {
      tel.registrar('followup_pulado', { motivo: 'estado_mudou_durante_geracao', stage });
      return false;
    }
    if (!message) {
      // Modelo julgou que não cabe follow agora: consome o toque pra não reavaliar
      // todo tick (o checkpoint acima garante que o lead não respondeu no meio).
      await atualizarLead(supabase, remotejid, { follow_up: followUpDoStage(stage) });
      tel.registrar('followup_pulado', { motivo: 'mensagem_vazia', stage, final_answer });
      return false;
    }

    // Com 2+ números qualificadores em produção, o texto livre TEM que sair pelo
    // número onde a janela de 24h do lead está aberta = o do último INBOUND dele
    // (a janela da Meta é por número×lead). null (lead sem inbound rastreável) →
    // conta ativa, comportamento antigo.
    const ctx: CtxConversa = {
      remotejid,
      telefone,
      waAccountId: contaLead,
      leadId: null,
      oportunidadeId: null,
    };
    // Avança o estágio ANTES de enviar (claim do toque): evita reenvio duplicado
    // se algo falhar no meio. No pior caso pula UM toque (invisível) em vez de
    // mandar a mesma mensagem duas vezes.
    await atualizarLead(supabase, remotejid, { follow_up: followUpDoStage(stage) });
    // Marcador no histórico (conta a tentativa; o agente principal ignora).
    await gravarMensagem(supabase, remotejid, { role: 'user', content: MARCADOR_FOLLOWUP });
    // Certificado só depois da aula (28/09/2026): o link não sai antes do fim (prompts-aula.ts).
    const semCertificado = semCertificadoAntesDoFim(message, aulaDoLead);
    if (semCertificado.removido) tel.registrar('certificado_retido', { motivo: 'aula_nao_terminou', origem: 'followup' });
    // Envia pelo MESMO pipeline (fraciona + delay + crm-whatsapp-send).
    const { envio, texto: textoEnviado } = await enviarFala(semCertificado.texto,
      (fala) => enviarResposta(ctx, fala, lockRenovar(supabase, remotejid), tel, interrompido));
    if (!envio.aceitos) {
      tel.registrar('followup_pulado', { motivo: 'nenhuma_parte_aceita', stage });
      return false;
    }
    // Horários do toque (followupToques.ts): a consulta de agenda entra no histórico antes da fala, como numa
    // rodada do agente principal. É dela que a trava de horário e a criação da reunião leem o que foi oferecido.
    for (const registro of consultaAgenda ?? []) await gravarMensagem(supabase, remotejid, registro);
    // Fala do follow no histórico (pro próximo toque detectar o estilo usado).
    await gravarMensagem(supabase, remotejid, { role: 'assistant', content: [{ type: 'text', text: textoEnviado }] });
    if (perguntaCarreira) {
      try {
        const registrada = await registrarNaJornada(supabase, telefone, j => {
          const comToque = { ...j, followup_carreira: [
            ...(Array.isArray(j.followup_carreira) ? j.followup_carreira : [])
              .filter(p => !(p.escopo === perguntaCarreira.escopo && p.pergunta_id === perguntaCarreira.pergunta_id)),
            { ...perguntaCarreira, enviado_em: new Date().toISOString() },
          ] };
          // A pergunta da pós feita pelo toque conta para a ficha: o agente principal não pergunta de novo.
          return perguntaCarreira.escopo === ESCOPO_TOQUE && perguntaCarreira.pergunta_id === ID_TOQUE_TEM_POS
            ? registrarPosPerguntadaNaJornada(comToque) : comToque;
        });
        if (!registrada) throw new Error('jornada_ausente');
      } catch {
        // A fala aceita continua no histórico; nunca reenviar por falha posterior de memória.
        tel.registrar('followup_carreira_memoria_falhou', perguntaCarreira);
      }
    }
    tel.registrar('followup_enviado', { stage, final_answer, conta: contaLead, ...(perguntaCarreira ?? {}), message: resumir(message, 300) });
    return true;
  } catch (e) {
    tel.registrar('erro', { onde: 'processarFollowupLead', remotejid }, undefined, (e as Error).message);
    console.error(`[crm-agente-sdr][followup] ${remotejid}:`, e);
    return false;
  } finally {
    await lockSoltar(supabase, remotejid);
  }
}

// Pool de concorrência simples (sem libs).
async function comConcorrencia<T>(itens: T[], limite: number, fn: (t: T) => Promise<void>): Promise<void> {
  let i = 0;
  const workers = Array.from({ length: Math.min(limite, itens.length) }, async () => {
    while (i < itens.length) {
      const idx = i++;
      await fn(itens[idx]);
    }
  });
  await Promise.all(workers);
}

// ── entrada da esteira (chamada pelo index quando mode=followup) ────────────
// limite: teto de leads neste disparo (default MAX_LEADS_POR_TICK). Use um valor
// baixo (ex.: ?limite=3) pra um teste controlado antes de liberar geral.
export async function rodarEsteiraFollowup(
  supabase: any,
  limite?: number,
  opcoes?: { enfileirar?: boolean },
): Promise<{ candidatos: number; devidos: number; enviados: number; enfileirados?: number }> {
  const telSweep = criarTelemetria(supabase, 'followup-sweep');
  const inicio = Date.now();

  // Pausa noturna: não reabre conversa de madrugada.
  if (await dentroDaPausaNoturna(supabase)) {
    telSweep.registrar('followup_tick', { pausa_noturna: true, candidatos: 0, devidos: 0, enviados: 0 }, Date.now() - inicio);
    return { candidatos: 0, devidos: 0, enviados: 0 };
  }

  const cap = Number.isFinite(limite) && (limite as number) > 0 ? Math.floor(limite as number) : MAX_LEADS_POR_TICK;
  const candidatos = await selecionarCandidatos(supabase);

  const agora = Date.now();
  const devidos: { lead: any; stage: number }[] = [];
  for (const lead of candidatos) {
    const ts = Date.parse(lead.timestamp_mensagem ?? '');
    if (!Number.isFinite(ts)) continue;
    const elapsedMin = (agora - ts) / 60_000;
    const stage = proximoToqueDevido(elapsedMin, stageDoFollowUp(lead.follow_up));
    if (stage !== null) devidos.push({ lead, stage });
    // Na fila o teto vale para os jobs NOVOS (enfileirarAteTeto), não para os devidos:
    // quem já está enfileirado e não consome o toque não pode gastar as vagas do tick.
    if (!opcoes?.enfileirar && devidos.length >= cap) break;
  }

  if (opcoes?.enfileirar) {
    const enfileirados = await enfileirarAteTeto(supabase, devidos.map(({ lead, stage }) => ({
      tipo: 'janela_aberta' as const,
      remotejid: String(lead.remotejid),
      toque: stage,
      referencia_em: new Date(Date.parse(lead.timestamp_mensagem)).toISOString(),
      dedupe_key: chaveJanelaAberta(lead.remotejid, stage, lead.timestamp_mensagem),
      payload: { stage },
      // A janela aberta expira em 24h; ela tem precedência sobre templates no consumo.
      prioridade: 10,
    })), cap);
    telSweep.registrar('followup_tick', {
      candidatos: candidatos.length,
      devidos: devidos.length,
      enfileirados,
      modo: 'fila',
    }, Date.now() - inicio);
    return { candidatos: candidatos.length, devidos: devidos.length, enviados: 0, enfileirados };
  }

  let enviados = 0;
  await comConcorrencia(devidos, CONCORRENCIA, async (d) => {
    const ok = await processarFollowupLead(supabase, d.lead, d.stage);
    if (ok) enviados++;
  });

  telSweep.registrar('followup_tick', {
    candidatos: candidatos.length,
    devidos: devidos.length,
    enviados,
  }, Date.now() - inicio);
  return { candidatos: candidatos.length, devidos: devidos.length, enviados };
}

// Entrada estreita do consumidor da fila. O estado completo é buscado novamente por
// processarFollowupLead; o payload não é fonte de verdade e só carrega o estágio que
// estava devido quando o produtor criou o job.
export async function processarFollowupEnfileirado(
  supabase: any,
  remotejid: string,
  stage: number,
): Promise<boolean> {
  return processarFollowupLead(supabase, { remotejid }, stage);
}
