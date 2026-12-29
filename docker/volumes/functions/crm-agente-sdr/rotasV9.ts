// Endpoints do agente no n8n em FORMATO v9 (01/10/2026). O Gustavo quer o esqueleto do "SDR v9.0
// multi-agent Claude (Production)" nó por nó: cada nó Postgres/Supabase do v9 vira uma chamada
// aqui, o Claude vira a Luna (por `luna`, que devolve a resposta no formato do Claude para os nós
// de depois não mudarem) e o router vira o Jev (o pedido sai de `router_pedido`).
// Autorização: a mesma do resto das rotas do n8n (segredo do desvio + telefone na lista de teste),
// feita no index.ts antes de chegar aqui. Lead de verdade não passa por estas rotas.

import { cortar as cortarSemPartirEmoji } from './textoSeguro.ts';
import { atualizarAgenteComRatchet, atualizarLead, buscarLead, carregarHistorico, criarLead, jidsDoTelefone, limparParaRouter, sanitizarHistorico } from './historico.ts';
import { pausaVigente } from './pausa.ts';
import {
  carregarDiasSemAtendimento, extrairPrimeiroNome, montarContextoTemporal, montarPerguntaFormacao,
  notaDoCurso, renderPrompt,
} from './contexto.ts';
import { encontrarFormacao } from './formacaoReconhecida.ts';
import { criarTelemetria } from './eventos.ts';
import { calcularDelaySegundos, fracionarResposta } from './saida.ts';
import { notaDoNome } from './nomeDoLead.ts';
import { contextoEspecialidadeCannabis } from './especialidadeCannabis.ts';
import { carregarReunioesDoLead, notaDasReunioes } from './reunioesDoLead.ts';
import { blocoElegibilidadeFormatura, limiteFormaturaFormatado } from './elegibilidadeFormatura.ts';
import { objecaoDaPos, sobreDaObjecaoDeTempo, toolBuscaCarreira } from './carreiraPos.ts';
import { type AulaParaPrompt, montarVarsAula } from './prompts-aula.ts';
import { cursoDaConversa } from './ganchoLote.ts';
import { carregarTools, chamarAnthropic, MODELO_AGENTE, provedorDaConversa, type ProvedorIA, ROTULO_CONTEXTO_TEMPORAL } from './agente.ts';
import { TOOL_RESPONDER_AO_CLIENTE } from './canalResposta.ts';
import { AULA_V2_ABERTURA, AULA_V2_REGRAS, varsAulaV2 } from './prompts-aula-v2.ts';
import { buscaCarreiraDaAula, contextoAulaV2, toolsDaAulaV2 } from './aulaV2.ts';
import { type CtxConversa, executarTool } from './tools.ts';
import { contaDoLead } from './conta.ts';
import { montarDossieRecontato } from './prompts-recontato.ts';
import { limparConversaDeTeste } from './limparTeste.ts';
import { carregarConfigRouterJev, pedidoJevRouter } from './routerJev.ts';

// A busca do perfil (ideia do Wellinton): coletada a atuação, a IA diz o perfil e recebe só as
// perguntas daquele perfil. Desde 06/10/2026 os perfis são os da pós da aula (toolBuscaCarreira);
// esta é a versão genérica, para a pós sem perfis próprios.
export const TOOL_BUSCA_CARREIRA = toolBuscaCarreira(null);

export const ACOES_V9 = [
  'lead', 'criar_lead', 'tocar_lead', 'mensagens', 'gravar_mensagem', 'apagar_mensagem', 'agente',
  'contexto', 'tools', 'luna', 'router_pedido', 'tool', 'enviar_texto', 'limpar', 'carreira', 'fracionar',
] as const;
export type AcaoV9 = typeof ACOES_V9[number];
export function ehAcaoV9(v: unknown): v is AcaoV9 {
  return (ACOES_V9 as readonly string[]).includes(String(v));
}

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SEND_URL = (Deno.env.get('AGENTE_SDR_SEND_URL') ?? `${SUPABASE_URL}/functions/v1/crm-whatsapp-send`).replace(/\/$/, '');

type Deps = { supabase: any; provedorDoLead: (telefone: string) => Promise<ProvedorIA | null> };

const soDigitos = (v: unknown) => String(v ?? '').split('@')[0].replace(/\D/g, '');

async function carregarAula(supabase: any, aulaId: string): Promise<AulaParaPrompt | null> {
  const { data, error } = await supabase.from('crm_aulas')
    .select('titulo, tema, inicio_em, link, certificado_link, certificado_instrucoes, monitor_nome, cursos(nome)')
    .eq('id', aulaId).eq('ativo', true).maybeSingle();
  if (error || !data) return null;
  return {
    titulo: data.titulo, tema: data.tema ?? null, inicio_em: data.inicio_em, link: data.link ?? null,
    certificado_instrucoes: data.certificado_instrucoes ?? null, monitor_nome: data.monitor_nome ?? null,
    certificado_link: data.certificado_link ?? null, curso_nome: data.cursos?.nome ?? null,
  };
}

/** O ctx das ferramentas, montado a partir do lead (no v9 não existe o estado da rodada). */
async function ctxDoLead(supabase: any, corpo: any, lead: any): Promise<CtxConversa> {
  const remotejid = String(corpo.remotejid);
  const telefone = soDigitos(corpo.telefone ?? remotejid);
  const campanha = lead?.contexto_campanha ?? null;
  return {
    remotejid, telefone,
    waAccountId: corpo.wa_account_id || await contaDoLead(supabase, telefone, { direcao: 'inbound', incluirRecontato: true }),
    leadId: corpo.lead_id || null, oportunidadeId: corpo.oportunidade_id || null,
    nome: lead?.nome ?? null,
    ficha: { inicioRodada: new Date().toISOString() },
    // As travas leem a conversa (a agenda consultada, a evidência de formação): sem o histórico,
    // o confirmar_agendamento recusava com "nenhuma consulta de agenda foi feita" (teste de 02/10/2026).
    historicoConversa: await carregarHistorico(supabase, remotejid),
    // A IA de aula v2 lê ferramentas que só informam (soInformar).
    ...(campanha?.persona === 'aula' ? { soInformar: true } : {}),
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cortar = (texto: string, max: number) => (texto.length > max ? cortarSemPartirEmoji(texto, max) + '…' : texto);

/** A rodada do n8n: o fluxo pai gera um id por mensagem do lead e manda em todas as chamadas. */
export function rodadaDoN8n(corpo: any): string | undefined {
  const id = String(corpo?.rodada_id ?? '');
  return UUID.test(id) ? id : undefined;
}

/**
 * O evento `llm_chamada` de uma chamada feita pelo agente no n8n (12/11/2026). Mesmos campos da
 * produção (index.ts), para o Uso de IA e o Debug do Agente somarem os dois caminhos sem tratar
 * diferente. O pedido é montado INTEIRO no n8n; aqui só se registra o que voltou.
 */
export function eventoLlmDoN8n(resposta: any, provedor: ProvedorIA, corpo: any): Record<string, unknown> {
  const blocos: any[] = Array.isArray(resposta?.content) ? resposta.content : [];
  const texto = blocos.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
  const ferramentas = blocos.filter((b) => b?.type === 'tool_use').map((b) => String(b.name));
  return {
    agente_pelo_n8n: true,
    execucao_n8n: corpo?.execucao_n8n != null ? String(corpo.execucao_n8n) : null,
    volta: Number.isInteger(corpo?.volta) ? corpo.volta : null,
    agente: typeof corpo?.agente === 'string' ? corpo.agente : null,
    provedor: provedor?.nome ?? 'anthropic',
    modelo: resposta?.model ?? null,
    stop_reason: resposta?.stop_reason ?? null,
    tokens_entrada: resposta?.usage?.input_tokens ?? null,
    tokens_saida: resposta?.usage?.output_tokens ?? null,
    tokens_pensamento: resposta?.usage?.output_tokens_details?.thinking_tokens ?? null,
    cache_lido: resposta?.usage?.cache_read_input_tokens ?? null,
    cache_escrito: resposta?.usage?.cache_creation_input_tokens ?? null,
    blocos: blocos.map((b) => b?.type),
    texto: texto ? cortar(texto, 2000) : undefined,
    tools_decididas: ferramentas.length ? ferramentas : undefined,
  };
}

/**
 * Qual persona atende, na MESMA ordem da produção (index.ts, nó 7): no-show (recontato) › aula ›
 * número de anúncio (campanha direta) › pós. O lead em `modo_recontato` manda mesmo que o número
 * seja outro; a aula vence o número de anúncio.
 */
export type PersonaN8n = 'recontato' | 'aula' | 'campanha_direta' | 'qualificador';
export function personaDoN8n(lead: any, temAula: boolean, personaDoNumero: unknown): PersonaN8n {
  if (lead?.modo_recontato === true || personaDoNumero === 'recontato') return 'recontato';
  if (temAula) return 'aula';
  return personaDoNumero === 'campanha_direta' ? 'campanha_direta' : 'qualificador';
}

/** Número de anúncio: o router só pode promover ao fechamento depois de nome E formação coletados. */
export function coletaFeitaDoLead(lead: any): boolean {
  return Boolean(String(lead?.nome ?? '').trim() && String(lead?.formacao_academica ?? '').trim());
}

/**
 * O pedido EM PEÇAS do agente no n8n (13/11/2026). No canvas cada peça é uma raia que se lê sozinha:
 * `prompt` (os blocos de texto, na ordem), `historico` (as linhas de conversation_history como
 * estão no banco), `contexto` (o texto do sistema sobre o lead) e `tools`. Aqui elas viram
 * `system` e `messages` com as MESMAS funções da produção — parear tool_use com tool_result,
 * fundir turnos e colar o contexto no fim do último turno é ajuste de formato, não decisão do agente,
 * e antes morava num nó de código de 73 linhas dentro do n8n.
 * - `historico_so_dialogo: true` (o router): só o diálogo em texto, sem contexto colado.
 * - Pedido que já traz `messages` (formato antigo) passa como veio.
 */
export function montarPedidoDoN8n(pedido: any): any {
  if (!pedido || typeof pedido !== 'object') return {};
  const { prompt, historico, contexto, historico_so_dialogo, ...resto } = pedido;
  const saida: any = { ...resto };
  if (Array.isArray(prompt)) {
    const textos = prompt.map((p: unknown) => String(p ?? '')).filter((p: string) => p.trim() !== '');
    // O cache fecha no último bloco do prompt: o que vem depois (histórico, contexto) muda a cada rodada.
    saida.system = textos.map((text: string, i: number) =>
      (i === textos.length - 1 ? { type: 'text', text, cache_control: { type: 'ephemeral' } } : { type: 'text', text }));
  }
  if (!Array.isArray(historico)) return saida;
  const brutas = historico.filter((m: any) => m && m.role);
  if (historico_so_dialogo === true) { saida.messages = limparParaRouter(brutas); return saida; }
  const messages: any[] = sanitizarHistorico(brutas);
  // Conversa que começa pelo template (fala nossa): um turno do lead antes, sem perder o template.
  if (!messages.length || messages[0].role !== 'user') messages.unshift({ role: 'user', content: '[início de conversa]' });
  // Contexto do lead: no FIM do último turno, depois do bloco que fecha o cache (como a produção).
  const ult = messages[messages.length - 1];
  const blocos: any[] = Array.isArray(ult.content) ? ult.content.map((b: any) => ({ ...b })) : [{ type: 'text', text: String(ult.content) }];
  if (blocos.length) blocos[blocos.length - 1] = { ...blocos[blocos.length - 1], cache_control: { type: 'ephemeral' } };
  if (typeof contexto === 'string' && contexto.trim() !== '') blocos.push({ type: 'text', text: ROTULO_CONTEXTO_TEMPORAL + contexto });
  messages[messages.length - 1] = { ...ult, content: blocos };
  saida.messages = messages;
  return saida;
}

export async function rotaV9(acao: AcaoV9, corpo: any, deps: Deps): Promise<{ status: number; corpo: unknown }> {
  const { supabase } = deps;
  const remotejid = String(corpo?.remotejid ?? '');
  const ok = (c: unknown) => ({ status: 200, corpo: c });

  switch (acao) {
    // SF Busca o Lead / Verredura no BD / busca status da pausa / get agente: o mesmo SELECT do lead.
    case 'lead': {
      const lead = await buscarLead(supabase, remotejid);
      return ok({ existe: Boolean(lead), ia_pausada: pausaVigente(lead), ...(lead ?? {}) });
    }
    case 'criar_lead': {
      if (!(await buscarLead(supabase, remotejid))) await criarLead(supabase, remotejid);
      return ok(await buscarLead(supabase, remotejid));
    }
    // Atualiza timeStamp BD Leads: o lead respondeu, a régua de follow-up recomeça (igual ao sistema).
    case 'tocar_lead': {
      await atualizarLead(supabase, remotejid, {
        timestamp_mensagem: new Date().toISOString(), follow_up: null,
        template_1_dia: false, template_2_dia: false, template_3_dia: false, template_4_dia: false,
        template_5_dia: false, template_6_dia: false, template_7_dia: false, template_followup_em: null,
      });
      return ok(await buscarLead(supabase, remotejid));
    }
    // pegar as mensagens por Remotejid / Puxar todo histórico / pega as mensagens: uma linha por mensagem.
    case 'mensagens': {
      const { data, error } = await supabase.from('cliente_ppg_mensagens_sdr')
        .select('id, remotejid, conversation_history, timestamp')
        .in('remotejid', jidsDoTelefone(remotejid)).order('id', { ascending: true });
      if (error) throw new Error(`mensagens: ${error.message}`);
      return ok(data ?? []);
    }
    // inclui mensagem do usuario / do Agente / resposta da function / arquivo: grava conversation_history.
    case 'gravar_mensagem': {
      const historico = corpo?.conversation_history;
      if (!historico?.role) return { status: 400, corpo: { error: 'conversation_history.role obrigatório' } };
      const { data, error } = await supabase.from('cliente_ppg_mensagens_sdr')
        .insert({ remotejid, conversation_history: historico, timestamp: new Date().toISOString() })
        .select('id, remotejid, conversation_history, timestamp').maybeSingle();
      if (error) throw new Error(`gravar_mensagem: ${error.message}`);
      return ok(data);
    }
    // deletar o file data: só uma mensagem do PRÓPRIO lead.
    case 'apagar_mensagem': {
      const { error } = await supabase.from('cliente_ppg_mensagens_sdr').delete()
        .eq('id', corpo?.id).in('remotejid', jidsDoTelefone(remotejid));
      if (error) throw new Error(`apagar_mensagem: ${error.message}`);
      return ok({ apagada: corpo?.id ?? null });
    }
    // Execute a SQL query1 / Atualiza o Agente: o ratchet (quem é qualificador não volta).
    case 'agente': {
      const lead = await buscarLead(supabase, remotejid);
      const proximo = corpo?.next_agent === 'agente_qualificador' ? 'agente_qualificador' : 'agente_validacao';
      await atualizarAgenteComRatchet(supabase, remotejid, lead?.agente_atual ?? null, proximo);
      return ok(await buscarLead(supabase, remotejid));
    }
    // normalizador de Curso e Contexto Temporal: o contexto que o sistema monta para a IA.
    case 'contexto': {
      const lead = await buscarLead(supabase, remotejid);
      const telefone = soDigitos(corpo?.telefone ?? remotejid);
      const campanha = lead?.contexto_campanha ?? null;
      const aula = campanha?.persona === 'aula' && campanha.aula_id ? await carregarAula(supabase, campanha.aula_id) : null;
      // A persona do NÚMERO (recontato, campanha_direta) vem do fluxo pai; a do lead, do cadastro.
      const persona = personaDoN8n(lead, Boolean(aula), corpo?.persona);
      // Na aula, o curso é o da aula em TUDO (vars, nota do curso, Cannabis). Até 02/10/2026 o
      // contexto levava o do cadastro (Bovinos) junto com o da aula (Cannabis), e a IA usava o do
      // cadastro nas ferramentas. Sem aula, segue o do cadastro.
      const curso = aula ? (aula.curso_nome ?? '') : (lead?.curso_interesse_original ?? '');
      const vars: Record<string, string> = {
        nome: extrairPrimeiroNome(lead?.nome), curso_interesse_original: curso,
        curso_com_artigo: cursoDaConversa(curso),
        // Usada pelo prompt de fechamento; sem ela o n8n mandava o marcador vazio (12/11/2026).
        pergunta_formacao: montarPerguntaFormacao(encontrarFormacao(lead?.formacao_academica ?? '')),
        ...(aula ? montarVarsAula(aula) : {}),
      };
      const agora = new Date();
      const reunioes = await carregarReunioesDoLead(supabase, telefone, corpo?.lead_id ?? null);
      // Na aula, o bloco de ELEGIBILIDADE da venda (régua de estudante com ordens: "pergunte mês e ano
      // antes de decidir qualquer coisa") vira um dado só. Com ele, "me formei em janeiro" virou a
      // pergunta do ano (teste do Gustavo, 01/10/2026). A trava de verdade é a do verificar_compatibilidade.
      const relogio = aula
        ? montarContextoTemporal(await carregarDiasSemAtendimento(supabase)).replace(blocoElegibilidadeFormatura(),
          `DATA-LIMITE PARA QUEM AINDA CURSA A GRADUAÇÃO (interna, não cite): conclui até ${limiteFormaturaFormatado()}, segue; depois, retorno perto da formatura.`)
        : montarContextoTemporal(await carregarDiasSemAtendimento(supabase));
      // Com aula, a pós é a da aula e já está no catálogo: a nota do cadastro (que manda revalidar no
      // catálogo e chama o curso de "dado do cadastro") confundia a IA com o curso do formulário.
      const notaCurso = aula
        ? '\n\n[PÓS DA AULA] ' + JSON.stringify({ pos_da_aula: curso }) + ' (já confirmada no catálogo; é esta a pós da conversa)'
        : notaDoCurso(curso);
      let contexto = relogio + notaDoNome(vars.nome) + notaCurso
        + contextoEspecialidadeCannabis(curso) + notaDasReunioes(reunioes, agora);
      // DADOS COLETADOS, missão da aula e nota do ramo: as mesmas peças da produção com a v2 (aulaV2.ts).
      contexto += await contextoAulaV2(supabase, lead, aula, agora);
      // No-show: o contexto é o relógio + o dossiê da reunião que ele não compareceu (como a produção).
      if (persona === 'recontato') {
        const dossie = montarDossieRecontato(lead?.contexto_recontato);
        if (dossie) contexto = `${montarContextoTemporal(await carregarDiasSemAtendimento(supabase))}\n\n${dossie}`;
      }
      // O texto da abertura de aula vem do sistema (prompts-aula-v2.ts): o n8n e a produção leem o mesmo.
      const varsV2 = aula ? { ...vars, ...varsAulaV2(aula.curso_nome) } : vars;
      const textosAula = aula ? { prompt_aula_v2: renderPrompt(AULA_V2_ABERTURA, varsV2), regras_aula_v2: renderPrompt(AULA_V2_REGRAS, varsV2) } : {};
      // As variáveis vão também soltas: o prompt no n8n as lê como {{ $json.nome }}.
      // varsV2 = vars + as da pós da aula: o texto da aula mora no n8n e as lê soltas, como as outras.
      return ok({ ...varsV2, persona, coleta_feita: coletaFeitaDoLead(lead), agente_atual: lead?.agente_atual ?? null, vars: varsV2, contexto, aula, ...textosAula });
    }
    // puxa tools do bd: as ferramentas da Luna para o agente, no formato do Claude, + o canal de resposta.
    case 'tools': {
      const provedor = await deps.provedorDoLead(soDigitos(corpo?.telefone ?? remotejid));
      const agente = String(corpo?.agente ?? 'agente_validacao');
      const base = await carregarTools(supabase, agente, provedor, 'luna');
      // Número de anúncio (toolsDaVez da produção): a abertura usa as tools da persona própria; o
      // fechamento é o qualificador de sempre, ganhando só a atualizar_dados_lead (ordem estável: no fim).
      if (corpo?.persona === 'campanha_direta' && agente !== 'agente_aula') {
        const daCampanha = await carregarTools(supabase, 'agente_campanha_direta', provedor, 'luna');
        if (agente !== 'agente_qualificador') return ok({ agente, tools: [...daCampanha, TOOL_RESPONDER_AO_CLIENTE] });
        const nomes = new Set(base.map((t: any) => t?.name));
        const extras = daCampanha.filter((t: any) => t?.name === 'atualizar_dados_lead' && !nomes.has(t.name));
        return ok({ agente, tools: [...base, ...extras, TOOL_RESPONDER_AO_CLIENTE] });
      }
      if (agente !== 'agente_aula') return ok({ agente, tools: [...base, TOOL_RESPONDER_AO_CLIENTE] });
      // Na aula: descrições enxutas + busca_carreira da pós da aula + canal (aulaV2.ts, o mesmo da produção).
      const lead = await buscarLead(supabase, remotejid);
      const campanha = lead?.contexto_campanha ?? null;
      const aula = campanha?.persona === 'aula' && campanha.aula_id ? await carregarAula(supabase, campanha.aula_id) : null;
      return ok({ agente, tools: await toolsDaAulaV2(supabase, [...base, TOOL_RESPONDER_AO_CLIENTE], aula?.curso_nome ?? '') });
    }
    // Anthropic Claude Sonnet 4.5 → a Luna, ou o Claude do piloto (`claude_telefones`, 14/10/2026) com o
    // mesmo pedido. Entra e sai no formato do Claude.
    case 'luna': {
      const provedor = provedorDaConversa(await deps.provedorDoLead(soDigitos(corpo?.telefone ?? remotejid)));
      if (!provedor) return { status: 409, corpo: { error: 'telefone fora do canário da Luna e do piloto do Claude' } };
      const pedido = montarPedidoDoN8n(corpo?.pedido);
      const inicio = Date.now();
      const tel = criarTelemetria(supabase, remotejid, rodadaDoN8n(corpo));
      try {
        const resposta = await chamarAnthropic(
          { model: provedor.modelo ?? MODELO_AGENTE, max_tokens: pedido.max_tokens ?? 8192, system: pedido.system, messages: pedido.messages, tools: pedido.tools,
            // O router do n8n força a ferramenta de decisão; sem isto o modelo podia responder em texto.
            ...(pedido.tool_choice ? { tool_choice: pedido.tool_choice } : {}),
            // Raciocínio: o que o n8n pedir; sem pedido, no Claude vale o da produção (montarPedidoPrincipal)
            // e a Luna usa o esforço do provedor.
            ...(pedido.thinking ? { thinking: pedido.thinking } : provedor.formato === 'anthropic' ? { thinking: { type: 'adaptive' } } : {}) },
          {}, provedor);
        // A chamada feita pelo n8n aparece no Uso de IA e no Debug do Agente como as da produção.
        tel.registrar('llm_chamada', eventoLlmDoN8n(resposta, provedor, corpo), Date.now() - inicio);
        return ok(resposta);
      } catch (e) {
        tel.registrar('llm_chamada', { agente_pelo_n8n: true, execucao_n8n: corpo?.execucao_n8n ?? null, agente: corpo?.agente ?? null },
          Date.now() - inicio, (e as Error)?.message ?? String(e));
        throw e;
      }
    }
    // Claude - Agente Router → Jev: o pedido no formato dele + o limiar da config.
    case 'router_pedido': {
      const config = await carregarConfigRouterJev(supabase);
      return ok({ pedido: pedidoJevRouter(corpo?.messages ?? []), limiar: config?.limiar ?? 0.8, modo: config?.modo ?? 'off' });
    }
    // Roteamento das Functions → subworkflow → aqui: executa a ferramenta com o ctx do lead.
    case 'tool': {
      const chamada = corpo?.chamada;
      if (!chamada?.id || !chamada?.name) return { status: 400, corpo: { error: 'chamada_invalida' } };
      const lead = await buscarLead(supabase, remotejid);
      // IA de aula: a objeção vem primeiro da tabela da pós (Ebook). A base geral é a da venda e, para
      // "to sem dinheiro", devolvia a resposta de condição especial já oferecendo horário (02/10/2026).
      if (chamada.name === 'consulta_objecoes' && lead?.contexto_campanha?.persona === 'aula' && lead.contexto_campanha.aula_id) {
        const aula = await carregarAula(supabase, lead.contexto_campanha.aula_id);
        let sobre: 'conversa' | 'pos' | null = null;
        if (chamada.input?.tipo_objecao === 'objecao_tempo') {
          const historico = await carregarHistorico(supabase, remotejid);
          const ultimaDoAgente = [...historico].reverse().find((m: any) => m?.role === 'assistant'
            && (typeof m.content === 'string' || (Array.isArray(m.content) && m.content.some((b: any) => b?.type === 'text'))));
          const texto = typeof ultimaDoAgente?.content === 'string' ? ultimaDoAgente.content
            : (ultimaDoAgente?.content ?? []).filter((b: any) => b?.type === 'text').map((b: any) => b.text).join(' ');
          sobre = sobreDaObjecaoDeTempo(String(chamada.input?.mensagem_lead ?? ''), texto);
        }
        const daPos = await objecaoDaPos(supabase, aula?.curso_nome, chamada.input?.tipo_objecao, sobre);
        if (daPos) {
          const resposta = daPos.resposta.replace(/\{nome\}/g, extrairPrimeiroNome(lead?.nome) || '').replace(/,\s*\?/g, '?');
          return ok({ output: { id: String(chamada.id), resposta_objecao: resposta, fonte: 'pós da aula', ...(sobre ? { sobre } : {}) } });
        }
      }
      const ctx = await ctxDoLead(supabase, corpo, lead);
      const output = await executarTool(supabase, { id: String(chamada.id), name: String(chamada.name), input: chamada.input ?? {} }, ctx, { comDados: true });
      return ok({ output: { id: String(chamada.id), ...output } });
    }
    // Envia Mensagem CRM: um balão de texto pelo crm-whatsapp-send (a chave fica no sistema).
    case 'enviar_texto': {
      const texto = String(corpo?.texto ?? '').trim();
      if (!texto) return { status: 400, corpo: { error: 'texto vazio' } };
      const lead = await buscarLead(supabase, remotejid);
      if (pausaVigente(lead)) return ok({ enviado: false, motivo: 'ia_pausada' });
      const telefone = soDigitos(corpo?.telefone ?? remotejid);
      const res = await fetch(SEND_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${SERVICE_ROLE}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telefone, tipo: 'text', origem: 'ia', conteudo: texto,
          wa_account_id: corpo?.wa_account_id || await contaDoLead(supabase, telefone, { direcao: 'inbound', incluirRecontato: true }),
          lead_id: corpo?.lead_id || null, oportunidade_id: corpo?.oportunidade_id || null,
        }),
      });
      const retorno = await res.json().catch(() => null);
      return { status: res.ok ? 200 : 502, corpo: { enviado: res.ok, status: res.status, retorno } };
    }
    // Fraciona a resposta: a MESMA limpeza e divisão em balões da produção (saida.ts), para a conversa
    // do n8n sair igual. Devolve os balões e a espera antes de cada um; o envio é do n8n (enviar_texto).
    case 'fracionar': {
      const texto = String(corpo?.texto ?? '');
      if (!texto.trim()) return { status: 400, corpo: { error: 'texto vazio' } };
      const baloes = await fracionarResposta(texto);
      return ok({ baloes: baloes.map((t, i) => ({ texto: t, espera_segundos: i === 0 ? 0 : calcularDelaySegundos(t) })) });
    }
    // busca_carreira: a linha da tabela de carreira da pós da aula para o perfil que a IA leu do lead.
    case 'carreira': {
      const lead = await buscarLead(supabase, remotejid);
      const campanha = lead?.contexto_campanha ?? null;
      const aula = campanha?.persona === 'aula' && campanha.aula_id ? await carregarAula(supabase, campanha.aula_id) : null;
      return ok(await buscaCarreiraDaAula(supabase, remotejid, String(corpo?.perfil ?? ''), aula?.curso_nome ?? '', lead));
    }
    // reset da conversa (/excluirdados) → Deleta o Lead + Deleta mensagens: a limpeza de teste do sistema.
    case 'limpar': {
      const telefone = soDigitos(corpo?.telefone ?? remotejid);
      return ok(await limparConversaDeTeste(supabase, remotejid, telefone, corpo?.wa_account_id ?? null));
    }
  }
}
