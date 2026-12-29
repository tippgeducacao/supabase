// ig-agente — a IA do DIRECT DO INSTAGRAM (FASE DE TESTE, desde 24/09/2026)
// ----------------------------------------------------------------------------
// Quem chama: o ig-webhook, com service_role, em dois eventos:
//   inbound  DM de alguém que passou no gate (ig_agente_config + ig_contas + @ do teste)
//   echo     mensagem NOSSA numa conversa em que a IA já está. Se não foi a IA que
//            mandou, foi alguém do time pelo app do Instagram: a IA pausa ali.
//
// O cérebro é o ROTEIRO do Instagram (fluxo.ts, desenhado pelo Gustavo): a IA só entende
// a resposta da pessoa (classificador.ts — Luna 5.6 pela API da OpenAI, Claude de
// reserva) e as frases são fixas. Objetivo do roteiro:
// saber se a pessoa é formada ou estudante e pegar o WhatsApp, o canal de vendas.
// Capturou o WhatsApp (25/09/2026): card no funil 1.5 INSTAGRAM + RECIBO no WhatsApp; o
// PDF do portfólio vai quando a pessoa responde lá (ver capturarWhatsapp()).
//
// Uma DM, do começo ao fim (o "canvas"):
//   gate → token → "/reset"? → espera N s de silêncio → reserva a conversa (trava) →
//   histórico das últimas 24 h → classificador → roteiro decide o próximo passo →
//   balões pela API do Instagram → grava a etapa e libera a trava → chegou mensagem
//   nova no meio? repete.
//
// Responde 200 na hora e trabalha em background (EdgeRuntime.waitUntil), como o
// crm-agente-sdr. Deploy por git push (deploy-edges.yml). Mapa: docs/Instagram (IA + Chat).md
// ----------------------------------------------------------------------------
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { avaliarGateIg } from "../_shared/igAgenteGate.ts";
import { FILTRO_NAO_SAO_DM, TIPO_COMENTARIO_DE_LIVE } from "../_shared/igComentarioDeLive.ts";
import { ehTokenInvalido, enviarRespostaPrivadaIg, type ResultadoEnvioIg } from "../_shared/igMensageria.ts";
import { enviarComDonoDaConversa, ESPERAS_BUSCA_MANYCHAT_IA_MS, humanoAssumiuDuranteBusca } from "../_shared/igManychat.ts";
import {
  areaDoRecibo,
  componentesDoRecibo,
  dataDoRecibo,
  IG_RECIBO_IDIOMA,
  IG_RECIBO_TEMPLATE,
  IG_WA_ACCOUNT_ID,
  linkDoWhatsapp,
  nomeDoRecibo,
} from "../_shared/igWhatsapp.ts";
import { AREAS_DA_POS, CAMPO_AREA_DA_POS, lerAreaDaPos } from "../_shared/areaDaPos.ts";
import {
  decidirAberturaPorComentario, ehRespostaAComentario, JANELA_ABERTURA_POR_COMENTARIO_MS,
} from "./comentarioDeLive.ts";
import { type EtapaFluxo, type Passo, primeiroNomeConfiavel, TEXTOS } from "./fluxo.ts";
import { atrasoEntreBaloesMs, inicioDaJanela, type LinhaIg } from "./historico.ts";
import { pausaIgVigente } from "./pausa.ts";
import { ESTADO_INICIAL, type EstadoRoteiro, pensarRodada, type PlanoWhatsapp, separarNovas } from "./rodada.ts";

declare const EdgeRuntime: { waitUntil?: (p: Promise<unknown>) => void } | undefined;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });

const TTL_RESERVA_S = 150;
/** Quantas levas uma execução responde em sequência (mensagem nova chegando no meio). */
const MAX_RODADAS = 4;
/** Outra execução respondendo esta conversa: espera ela terminar (~60 s no total). */
const ESPERA_OCUPADA_MS = 3_000;
const TENTATIVAS_OCUPADA = 20;
/** O eco pode chegar antes de gravarmos o envio da IA: dá tempo para a gravação. */
const ESPERA_ECO_MS = 4_000;
const COMANDO_RESET = "/reset";
const DESCULPA = "Desculpa, tive um problema aqui e não consegui responder. Pode mandar de novo? 🙏";

const dormir = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function log(...partes: unknown[]) {
  console.log("[ig-agente]", ...partes);
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

type Conversa = {
  contaId: string;
  igsid: string;
  igUserId: string;
  token: string;
  nome: string;
  username: string;
  /** ig_agente_config.modo ≠ 'ligado'. Até 30/11/2026 toda saída ia com modo_teste: true. */
  modoTeste: boolean;
};

type Reserva = {
  status: string;
  ultimo_inbound_em?: string;
  estagio?: string;
  historico_desde?: string | null;
  teste_tool_chamadas?: unknown;
};

// ── Gate: a mesma régua do ig-webhook, conferida de novo antes de falar ─────────
async function abrirConversa(
  contaId: string,
  igsid: string,
): Promise<{ conversa: Conversa; debounceS: number } | { motivo: string }> {
  const [{ data: cfg }, { data: conta }, { data: perfil }, { data: segredo }] = await Promise.all([
    supabase.from("ig_agente_config").select("modo, usernames_teste, debounce_segundos").eq("id", 1).maybeSingle(),
    supabase.from("ig_contas").select("ig_user_id, ativo, agente_ia_ativo").eq("id", contaId).maybeSingle(),
    supabase.from("ig_perfis").select("username, nome").eq("igsid", igsid).maybeSingle(),
    supabase.from("ig_contas_secrets").select("access_token").eq("conta_id", contaId).maybeSingle(),
  ]);
  const gate = avaliarGateIg({
    modo: cfg?.modo,
    usernamesTeste: cfg?.usernames_teste,
    contaIaAtiva: conta?.ativo === true && conta?.agente_ia_ativo === true,
    username: perfil?.username,
  });
  if (!gate.liberado) return { motivo: gate.motivo };
  const token = String(segredo?.access_token ?? "");
  if (!token) return { motivo: "sem_token" };
  return {
    conversa: {
      contaId,
      igsid,
      igUserId: String(conta?.ig_user_id ?? ""),
      token,
      nome: String(perfil?.nome || perfil?.username || "").trim(),
      username: String(perfil?.username ?? "").trim(),
      modoTeste: cfg?.modo !== "ligado",
    },
    debounceS: Number(cfg?.debounce_segundos ?? 5),
  };
}

// ── Saída: grava o que foi (ou não foi) para o direct ─────────────────────────
// ⚠️ `ig_mensagens.status_entrega` tem CHECK: só 'sent' | 'delivered' | 'read' | 'failed'.
// Em 24/09/2026 este código gravava 'enviado', o banco recusava, o eco da própria IA
// ficava como "humano" e a IA se pausava depois da 1ª resposta. Se esta escrita falha, a
// IA se desconhece: por isso o erro vai para o log em voz alta.
async function registrarSaida(c: Conversa, texto: string, envio: ResultadoEnvioIg, metadata: Record<string, unknown>) {
  const base = {
    conta_id: c.contaId,
    ig_user_id: c.igUserId,
    contato_igsid: c.igsid,
    direcao: "outbound",
    tipo: "text",
    conteudo: texto,
  };
  const { error } = envio.ok
    // upsert SEM ignoreDuplicates: se o eco do webhook chegou antes e gravou a mensagem
    // como "humano", esta escrita corrige para a origem certa. É isso que impede a IA de
    // achar que um humano assumiu e se pausar sozinha.
    ? await supabase.from("ig_mensagens").upsert(
      { ...base, mid: envio.mid, status_entrega: "sent", metadata: { is_echo: false, ...metadata } },
      { onConflict: "mid" },
    )
    : await supabase.from("ig_mensagens").insert(
      { ...base, mid: null, status_entrega: "failed", erro: envio.erro, metadata: { is_echo: false, ...metadata } },
    );
  if (error) console.error("[ig-agente] NÃO GRAVOU A SAÍDA — o eco vai parecer humano e pausar a IA:", error.message);
}

// Pergunta da área (30/12/2026): ligada para todos ou só para os @ de teste. Consulta à parte de propósito: se falhar, vale o
// roteiro de sempre e a IA não para.
async function perguntaAreaLigada(username: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("ig_agente_config").select("pergunta_area, pergunta_area_usernames").eq("id", 1).maybeSingle();
    if (error || !data) return false;
    const eu = username.trim().replace(/^@/, "").toLowerCase();
    const teste: unknown[] = Array.isArray(data.pergunta_area_usernames) ? data.pergunta_area_usernames : [];
    return data.pergunta_area === true || (eu !== "" && teste.some((u) => String(u).trim().replace(/^@/, "").toLowerCase() === eu));
  } catch {
    return false; // sem a chave, o roteiro de sempre
  }
}

// O que a pessoa disse querer: na conversa (a IA do WhatsApp lê) e no campo "Área da pós" do contato (a cadência lê).
// Falha aqui não segura o recibo nem o roteiro.
async function gravarAreaDaPos(c: Conversa, depois: EstadoRoteiro, leadId?: string) {
  const area = lerAreaDaPos(depois.areaPos);
  if (!area && !depois.interessePos) return;
  const { error } = await supabase.from("ig_conversa_ia")
    .update({ area_pos: area, interesse_pos: depois.interessePos ?? null, updated_at: new Date().toISOString() })
    .eq("conta_id", c.contaId).eq("igsid", c.igsid);
  if (error) log("não gravou a área da pós na conversa:", error.message);
  if (!area || !leadId) return;
  const { error: erroCampo } = await supabase.from("crm_campo_valores")
    .upsert({ lead_id: leadId, campo_id: CAMPO_AREA_DA_POS, value_text: AREAS_DA_POS[area] }, { onConflict: "lead_id,campo_id" });
  if (erroCampo) log("não gravou a área da pós no contato:", erroCampo.message);
}

// O link do fim do roteiro abre o número que manda o recibo — lido do cadastro da conta.
async function linkDoRecibo(contaWa: string = IG_WA_ACCOUNT_ID): Promise<string> {
  const { data } = await supabase.from("crm_whatsapp_accounts").select("numero_display")
    .eq("id", contaWa).maybeSingle();
  return linkDoWhatsapp(data?.numero_display ?? null);
}

// Instagram; se a conversa é do ManyChat (roteamento de conversas da Meta), pelo ManyChat.
// Contato novo demora a aparecer no ManyChat: a IA procura de novo por ~1 min, parando se
// alguém do time assumir nesse meio tempo (ESPERAS_BUSCA_MANYCHAT_IA_MS).
function enviarDireto(c: Conversa, texto: string, origem: "ia" | "sistema") {
  return enviarComDonoDaConversa(supabase, {
    contaId: c.contaId, igsid: c.igsid, token: c.token, nome: c.nome, username: c.username,
  }, texto, { origem }, fetch, {
    esperasBuscaMs: ESPERAS_BUSCA_MANYCHAT_IA_MS,
    aindaPode: async () => !(await estaPausada(c)),
  });
}

// Pausa com prazo (pausada_ate, botão do SAC desde 08/10/2026): vencida = IA de volta,
// sem esperar o cron ig-pausa-ia-expirar.
async function estaPausada(c: Conversa): Promise<boolean> {
  const { data } = await supabase.from("ig_conversa_ia").select("pausada, pausada_ate")
    .eq("conta_id", c.contaId).eq("igsid", c.igsid).maybeSingle();
  return pausaIgVigente(data);
}

// ── /reset: recomeça o teste do zero (espelho do /excluirdados do WhatsApp) ────
async function zerarConversa(c: Conversa) {
  const agora = new Date().toISOString();
  const { error } = await supabase.from("ig_conversa_ia").upsert({
    conta_id: c.contaId,
    igsid: c.igsid,
    estagio: "validacao",
    pausada: false,
    pausa_motivo: null,
    pausada_em: null,
    pausada_ate: null,
    historico_desde: agora,
    respondido_ate: agora,
    reserva_token: null,
    reserva_ate: null,
    teste_tool_chamadas: [],
    fluxo_etapa: "boas_vindas",
    fluxo_tentativas: 0,
    situacao: null,
    area: null,
    telefone: null,
    data_formacao: null,
    whatsapp_enviado_em: null,
    updated_at: agora,
  }, { onConflict: "conta_id,igsid" });
  if (error) {
    log("reset falhou:", error.message);
    return;
  }
  if (await perguntaAreaLigada(c.username)) {
    await supabase.from("ig_conversa_ia").update({ area_pos: null, interesse_pos: null }).eq("conta_id", c.contaId).eq("igsid", c.igsid);
  }
  const texto = "🔄 conversa zerada (modo teste). pode começar de novo.";
  const envio = await enviarDireto(c, texto, "sistema");
  if (!(envio.ok && envio.via === "manychat")) {
    await registrarSaida(c, texto, envio, { origem: "sistema", comando: "reset" });
  }
}

// ── WhatsApp capturado: CRM + RECIBO (25/09/2026) ─────────────────────────────
// 1. lead + card no funil 1.5 INSTAGRAM na etapa de etapaCrmInstagram() e "Data prevista
//    de formação" (RPC ig_whatsapp_capturar);
// 2. o RECIBO (IG_RECIBO_TEMPLATE) pelo número dos SDRs, PPG Educação (desde 03/11/2026), ou
//    pelo dos vendedores quando o card fica em funil de vendedor (chave card_no_1_1).
//    O template do portfólio vira MARKETING em qualquer BM; o recibo é UTILIDADE. O PDF
//    vai quando a pessoa responder no WhatsApp: crm-whatsapp-webhook → portfolioInstagram.ts.
// Roda ANTES da resposta no direct: a IA só diz "te mandei" se o recibo saiu mesmo.
type Captura = PlanoWhatsapp & { ok: boolean; erro: string | null; lead_id?: string; oportunidade_id?: string; wa_account_id?: string };

async function capturarWhatsapp(c: Conversa, telefone: string, depois: EstadoRoteiro, plano: PlanoWhatsapp): Promise<Captura> {
  const falhou = (erro: string): Captura => {
    log("WhatsApp capturado, mas o recibo NÃO saiu:", erro, c.igsid);
    return { ...plano, ok: false, erro: erro.slice(0, 500) };
  };
  const { data: crm, error: erroCrm } = await supabase.rpc("ig_whatsapp_capturar", {
    p_conta_id: c.contaId,
    p_igsid: c.igsid,
    p_telefone: telefone,
    p_nome: c.nome || null,
    p_area: depois.area,
    p_data_formacao: plano.data_formacao,
    p_etapa_crm: plano.etapa_crm,
    p_wa_account_id: IG_WA_ACCOUNT_ID,
  });
  if (erroCrm) return falhou(`CRM: ${erroCrm.message}`);
  const leadId = crm?.lead_id ? String(crm.lead_id) : undefined;
  const oportunidadeId = crm?.oportunidade_id ? String(crm.oportunidade_id) : undefined;
  // Funil de vendedor: a função devolve o número dos vendedores; senão, o de sempre.
  const contaWa = crm?.wa_account_id ? String(crm.wa_account_id) : IG_WA_ACCOUNT_ID;
  await gravarAreaDaPos(c, depois, leadId);

  try {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/crm-whatsapp-send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_ROLE}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        wa_account_id: contaWa,
        telefone,
        tipo: "template",
        template_name: IG_RECIBO_TEMPLATE,
        template_lang: IG_RECIBO_IDIOMA,
        template_components: componentesDoRecibo(
          nomeDoRecibo(primeiroNomeConfiavel(c.nome), c.username, c.nome),
          areaDoRecibo(depois.area),
          dataDoRecibo(),
        ),
        lead_id: leadId,
        oportunidade_id: oportunidadeId,
      }),
    });
    // deno-lint-ignore no-explicit-any
    const resposta: any = await r.json().catch(() => ({}));
    if (!r.ok || resposta?.error) {
      const erro = `recibo: ${resposta?.error ?? `HTTP ${r.status}`}${resposta?.meta_code ? ` (Meta ${resposta.meta_code})` : ""}`;
      await supabase.from("ig_conversa_ia").update({ recibo_erro: erro.slice(0, 500), updated_at: new Date().toISOString() })
        .eq("conta_id", c.contaId).eq("igsid", c.igsid);
      return { ...falhou(erro), lead_id: leadId, oportunidade_id: oportunidadeId };
    }
  } catch (e) {
    return { ...falhou(`recibo: ${e instanceof Error ? e.message : String(e)}`), lead_id: leadId, oportunidade_id: oportunidadeId };
  }

  // O telefone vai JÁ aqui (e não só no fim da rodada): é por ele que o webhook do
  // WhatsApp acha o PDF pendente quando a pessoa responder.
  const agora = new Date().toISOString();
  const { error: erroMarca } = await supabase.from("ig_conversa_ia")
    .update({ telefone, recibo_enviado_em: agora, recibo_erro: null, portfolio_enviado_em: null, updated_at: agora })
    .eq("conta_id", c.contaId).eq("igsid", c.igsid);
  if (erroMarca) log("recibo saiu, mas não gravou o pendente do PDF:", erroMarca.message);
  log("WhatsApp capturado: card no CRM e recibo enviado", JSON.stringify({ igsid: c.igsid, lead_id: leadId, oportunidade_id: oportunidadeId, etapa_crm: plano.etapa_crm }));
  return { ...plano, ok: true, erro: null, lead_id: leadId, oportunidade_id: oportunidadeId, wa_account_id: contaWa };
}

// ── Uma rodada: histórico → classificador → roteiro → balões → libera a trava ──
// O "pensar" (classificador + roteiro) é rodada.ts, o mesmo que o harness
// ig-agente-simular roda. Aqui fica só o que toca banco e Instagram.
// Devolve false quando não adianta tentar a próxima leva (token da conta morto).
async function responderRodada(c: Conversa, tokenReserva: string, reserva: Reserva): Promise<boolean> {
  let baloes: string[] = [];
  let passo: Passo | null = null;
  let etapa: EtapaFluxo = "boas_vindas";
  let registro: Record<string, unknown> = {};
  let erroCerebro: string | null = null;
  let areaDepois: EstadoRoteiro = ESTADO_INICIAL;

  try {
    const { data: estado, error: erroEstado } = await supabase.from("ig_conversa_ia")
      .select("fluxo_etapa, fluxo_tentativas, situacao, area, data_formacao, telefone, respondido_ate, historico_desde")
      .eq("conta_id", c.contaId).eq("igsid", c.igsid).maybeSingle();
    if (erroEstado) throw new Error(`estado: ${erroEstado.message}`);
    etapa = (estado?.fluxo_etapa ?? "boas_vindas") as EtapaFluxo;
    const antes: EstadoRoteiro = {
      etapa,
      tentativas: Number(estado?.fluxo_tentativas ?? 0),
      situacao: estado?.situacao ?? null,
      area: estado?.area ?? null,
      dataFormacao: estado?.data_formacao ?? null,
      telefone: estado?.telefone ?? null,
    };
    const perguntaArea = await perguntaAreaLigada(c.username);
    if (perguntaArea) {
      const { data: dito } = await supabase.from("ig_conversa_ia").select("area_pos, interesse_pos")
        .eq("conta_id", c.contaId).eq("igsid", c.igsid).maybeSingle();
      antes.areaPos = dito?.area_pos ?? null;
      antes.interessePos = dito?.interesse_pos ?? null;
    }

    const { data: linhas, error } = await supabase.from("ig_mensagens")
      .select("direcao, tipo, conteudo, created_at")
      .eq("conta_id", c.contaId)
      .eq("contato_igsid", c.igsid)
      .gte("created_at", inicioDaJanela(reserva.historico_desde, new Date()))
      .lte("created_at", String(reserva.ultimo_inbound_em))
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) throw new Error(`histórico: ${error.message}`);

    // O que esta rodada responde = o que a pessoa mandou depois da última resposta.
    const { historico, novas, semFala } = separarNovas((linhas ?? []) as LinhaIg[], estado?.respondido_ate, estado?.historico_desde);
    const linkWhatsapp = await linkDoRecibo();
    const rodada = await pensarRodada({ estado: antes, historico, novas, semFala, nomePerfil: c.nome, linkWhatsapp, perguntaArea });
    if (rodada.erro) log("classificador:", rodada.erro);
    if (rodada.calada) log("mídia sem texto no meio do roteiro — a IA não responde", c.igsid);
    passo = rodada.passo;
    baloes = rodada.baloes;
    areaDepois = rodada.estadoDepois;
    registro = {
      nome: "roteiro",
      etapa,
      classificacao: rodada.classificacao,
      proxima: passo.proximaEtapa,
      modelo: rodada.modelo,
      erro_classificador: rodada.erro,
      ...(rodada.calada ? { calada: rodada.calada } : {}),
    };
    if (rodada.whatsapp && passo.telefone) {
      const captura = await capturarWhatsapp(c, passo.telefone, rodada.estadoDepois, rodada.whatsapp);
      registro.whatsapp = captura;
      if (!captura.ok) {
        // Recibo não saiu: a pessoa confere o número e manda de novo — a etapa volta ao
        // pedido do WhatsApp e o telefone não é gravado como capturado.
        passo = { ...passo, mensagens: [TEXTOS.whatsappNaoFoi], proximaEtapa: "pergunta_whatsapp", telefone: undefined, enviarWhatsapp: false };
        baloes = [TEXTOS.whatsappNaoFoi];
        registro.proxima = passo.proximaEtapa;
      } else if (captura.wa_account_id && captura.wa_account_id !== IG_WA_ACCOUNT_ID) {
        // O recibo saiu pelo número dos vendedores: o link do direct abre a conversa nele.
        const linkCerto = await linkDoRecibo(captura.wa_account_id);
        baloes = baloes.map((b) => b.replaceAll(linkWhatsapp, linkCerto));
      }
    }
  } catch (e) {
    erroCerebro = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    log("a rodada falhou:", erroCerebro);
    passo = null;
    baloes = [DESCULPA];
  }

  const metadata = {
    origem: erroCerebro ? "sistema" : "ia",
    modo_teste: c.modoTeste,
    fluxo_etapa: passo?.proximaEtapa ?? etapa,
    ...(erroCerebro ? { erro_cerebro: erroCerebro } : {}),
  };
  let enviados = 0;
  let humanoAssumiu = false;
  let tokenMorto = false;
  for (const balao of baloes) {
    // O humano pode ter respondido pelo app enquanto o João pensava.
    if (await estaPausada(c)) {
      humanoAssumiu = true;
      log("humano assumiu no meio da rodada — parou de enviar", c.igsid);
      break;
    }
    if (enviados > 0) await dormir(atrasoEntreBaloesMs(balao));
    const envio = await enviarDireto(c, balao, "ia");
    if (!envio.ok && humanoAssumiuDuranteBusca(envio.erro)) {
      humanoAssumiu = true;
      log("humano assumiu enquanto a IA procurava a pessoa no ManyChat — não enviou", c.igsid);
      break;
    }
    // Pelo ManyChat não há mid: a linha nasce do eco, marcada como da IA pelo gatilho
    // trg_ig_mensagens_eco_manychat (ig_envios_manychat).
    if (!(envio.ok && envio.via === "manychat")) await registrarSaida(c, balao, envio, metadata);
    if (!envio.ok) {
      log("envio falhou:", JSON.stringify(envio.erro));
      tokenMorto = ehTokenInvalido(envio.erro);
      break;
    }
    enviados++;
  }

  // O cursor só anda se a rodada resolveu: respondeu, escolheu o silêncio ou o humano
  // assumiu. Envio que falhou deixa a mensagem pendente para a próxima DM tentar de novo
  // — e a etapa do roteiro também não anda, para a pergunta ser refeita.
  const resolveu = baloes.length === 0 || enviados > 0 || humanoAssumiu;
  if (resolveu && passo) {
    const agora = new Date().toISOString();
    const { error: erroEtapa } = await supabase.from("ig_conversa_ia").update({
      fluxo_etapa: passo.proximaEtapa,
      fluxo_tentativas: passo.tentativas,
      ...(passo.situacao ? { situacao: passo.situacao } : {}),
      ...(passo.area ? { area: passo.area } : {}),
      ...(passo.dataFormacao ? { data_formacao: passo.dataFormacao } : {}),
      ...(passo.telefone ? { telefone: passo.telefone, whatsapp_enviado_em: agora } : {}),
      updated_at: agora,
    }).eq("conta_id", c.contaId).eq("igsid", c.igsid).eq("reserva_token", tokenReserva);
    if (erroEtapa) log("não gravou a etapa do roteiro:", erroEtapa.message);
    // Capturou o WhatsApp: a área já foi gravada junto do card.
    if (!passo.telefone && (passo.areaPos || passo.interessePos)) await gravarAreaDaPos(c, areaDepois);
  }
  const { error } = await supabase.rpc("ig_ia_liberar", {
    p_conta_id: c.contaId,
    p_igsid: c.igsid,
    p_token: tokenReserva,
    p_respondido_ate: resolveu ? reserva.ultimo_inbound_em : null,
    p_estagio: null,
    p_tools: [{ ...registro, em: new Date().toISOString() }],
  });
  if (error) log("não liberou a trava:", error.message);
  return resolveu && !tokenMorto;
}

async function reservar(c: Conversa, token: string): Promise<Reserva | null> {
  const { data, error } = await supabase.rpc("ig_ia_reservar", {
    p_conta_id: c.contaId,
    p_igsid: c.igsid,
    p_token: token,
    p_ttl_segundos: TTL_RESERVA_S,
  });
  if (error) {
    log("reserva falhou:", error.message);
    return null;
  }
  return data as Reserva;
}

// Responde o que estiver pendente, em levas, até esvaziar.
async function responderPendentes(c: Conversa) {
  for (let leva = 0; leva < MAX_RODADAS; leva++) {
    const token = crypto.randomUUID();
    let reserva = await reservar(c, token);
    // Outra execução respondendo: ela drena o que chegar, mas esta mensagem pode ter
    // chegado depois da última olhada dela. Esperar e tentar de novo fecha o buraco.
    for (let t = 0; reserva?.status === "ocupada" && t < TENTATIVAS_OCUPADA; t++) {
      await dormir(ESPERA_OCUPADA_MS);
      reserva = await reservar(c, token);
    }
    if (reserva?.status !== "reservada") {
      if (reserva?.status !== "sem_pendencia") log("sem rodada:", reserva?.status ?? "erro", c.igsid);
      return;
    }
    if (!(await responderRodada(c, token, reserva))) return;
  }
}

// ── Conversa do time: a IA entra mesmo assim (04/12/2026) ────────────────────
// Até 03/12 a IA ficava de fora de conversa em que o time tinha escrito nos últimos 7 dias
// (só o "Oii, tudo bem" do ManyChat passava, e pela vírgula: o "Oii tudo bem?" mandado em
// massa pelo time desde 26/11 barrava a IA em 100% das respostas, e o time ficava esperando
// por ela). Decisão do Gustavo: a IA entra em todos os atendimentos. Se alguém do time
// escrever DEPOIS que ela entrou, tratarEco pausa a conversa, como antes.

// ── Eventos ──────────────────────────────────────────────────────────────────
async function tratarInbound(contaId: string, igsid: string, mid: string) {
  const aberta = await abrirConversa(contaId, igsid);
  if ("motivo" in aberta) {
    log("gate fechado:", aberta.motivo, igsid);
    return;
  }
  const { conversa, debounceS } = aberta;

  const { data: gatilho } = await supabase.from("ig_mensagens").select("conteudo, tipo").eq("mid", mid).maybeSingle();
  if (String(gatilho?.conteudo ?? "").trim().toLowerCase() === COMANDO_RESET) {
    await zerarConversa(conversa);
    return;
  }
  // Menção em story não é conversa: "menção ao story não vamos atuar" (Gustavo, 28/09/2026).
  // A IA abria com "Tudo ótimo por aqui!" como se a pessoa tivesse perguntado algo. Se ela
  // escrever de verdade depois, a rodada daquela mensagem atende normalmente.
  if (gatilho?.tipo === "story_mention" && !String(gatilho?.conteudo ?? "").trim()) {
    log("menção em story — a IA não atua", igsid);
    return;
  }

  // Quem manda três mensagens seguidas recebe UMA resposta: se chegou outra depois
  // desta, a execução DELA responde tudo. Reação e comentário de live não contam: nenhum
  // dos dois aciona a IA, então a DM ficaria esperando uma execução que não existe.
  if (debounceS > 0) await dormir(debounceS * 1000);
  const { data: ultima } = await supabase.from("ig_mensagens").select("mid")
    .eq("conta_id", contaId)
    .eq("contato_igsid", igsid)
    .eq("direcao", "inbound")
    .not("tipo", "in", FILTRO_NAO_SAO_DM)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (ultima?.mid && ultima.mid !== mid) return;

  await responderPendentes(conversa);
}

async function tratarEco(contaId: string, igsid: string, mid: string) {
  await dormir(ESPERA_ECO_MS);
  const { data: msg } = await supabase.from("ig_mensagens").select("metadata").eq("mid", mid).maybeSingle();
  const origem = String(msg?.metadata?.origem ?? "");
  if (origem === "ia" || origem === "sistema") return;
  // Não foi a IA: alguém do time respondeu pelo app. A IA sai da conversa até alguém
  // reativar no SAC (ou o /reset no teste) — nunca fala por cima de um humano.
  // Pausa COM PRAZO ainda valendo (botão do SAC, 08/10/2026) fica como está: quem pausou
  // por 10 min/1 h escolheu que a Flávia volte depois. Pausa vencida vira permanente.
  const agora = new Date().toISOString();
  const { data } = await supabase.from("ig_conversa_ia")
    .update({ pausada: true, pausa_motivo: "humano_respondeu", pausada_em: agora, pausada_ate: null, updated_at: agora })
    .eq("conta_id", contaId)
    .eq("igsid", igsid)
    .or(`pausada.eq.false,pausada_ate.lte.${agora}`)
    .select("igsid");
  if (data?.length) log("humano respondeu pelo app — IA pausada nesta conversa", igsid);
}

// ── Comentário de live: a IA abre a conversa (12/11/2026) ─────────────────────
// A pessoa comentou numa live e ainda não mandou DM. A IA responde o comentário com UMA
// mensagem (resposta privada, `recipient.comment_id`) e deixa o roteiro na pergunta de
// formação; quando a pessoa responder no direct, a rodada normal continua dali. Quando a
// IA fica de fora, e por quê: comentarioDeLive.ts.
async function jaRespondeuComentario(c: Conversa): Promise<boolean> {
  const desde = new Date(Date.now() - JANELA_ABERTURA_POR_COMENTARIO_MS).toISOString();
  const { data } = await supabase.from("ig_mensagens").select("direcao, status_entrega, metadata")
    .eq("conta_id", c.contaId).eq("contato_igsid", c.igsid).eq("direcao", "outbound")
    .gte("created_at", desde).limit(100);
  // deno-lint-ignore no-explicit-any
  return ((data ?? []) as any[]).some(ehRespostaAComentario);
}

async function tratarComentarioDeLive(contaId: string, igsid: string, mid: string) {
  const aberta = await abrirConversa(contaId, igsid);
  if ("motivo" in aberta) {
    log("gate fechado (comentário de live):", aberta.motivo, igsid);
    return;
  }
  const { conversa } = aberta;

  const { data: comentario } = await supabase.from("ig_mensagens").select("tipo, metadata").eq("mid", mid).maybeSingle();
  const commentId = String(comentario?.metadata?.comment_id ?? "");
  if (comentario?.tipo !== TIPO_COMENTARIO_DE_LIVE || !commentId) return;

  // Sem espera e sem nova tentativa: dois comentários seguidos da mesma pessoa — o segundo
  // encontra a trava e desiste (uma abertura por pessoa). Pausada = alguém do time assumiu.
  const tokenReserva = crypto.randomUUID();
  const reserva = await reservar(conversa, tokenReserva);
  if (reserva?.status !== "reservada") {
    log("comentário de live sem rodada:", reserva?.status ?? "erro", igsid);
    return;
  }

  const registro: Record<string, unknown> = { nome: "comentario_de_live", comment_id: commentId };
  try {
    const { data: estado } = await supabase.from("ig_conversa_ia").select("fluxo_etapa")
      .eq("conta_id", contaId).eq("igsid", igsid).maybeSingle();
    registro.etapa = estado?.fluxo_etapa ?? "boas_vindas";
    const decisao = decidirAberturaPorComentario({
      etapa: estado?.fluxo_etapa,
      jaRespondeuComentario: await jaRespondeuComentario(conversa),
    });
    if (!decisao.abre) {
      registro.calada = decisao.motivo;
      log("comentário de live — a IA não abre:", decisao.motivo, igsid);
    } else {
      const texto = TEXTOS.aberturaComentarioDeLive(primeiroNomeConfiavel(conversa.nome));
      const envio = await enviarRespostaPrivadaIg(conversa.token, commentId, texto, conversa.igUserId || null);
      await registrarSaida(conversa, texto, envio, {
        origem: "ia", fluxo_etapa: "pergunta_formacao", resposta_privada: true, comment_id: commentId,
      });
      if (envio.ok) {
        registro.proxima = "pergunta_formacao";
        const { error } = await supabase.from("ig_conversa_ia")
          .update({ fluxo_etapa: "pergunta_formacao", fluxo_tentativas: 0, updated_at: new Date().toISOString() })
          .eq("conta_id", contaId).eq("igsid", igsid).eq("reserva_token", tokenReserva);
        if (error) log("não gravou a etapa do roteiro (comentário de live):", error.message);
      } else {
        // Live encerrada, comentário já respondido, token morto: fica com o SDR (o card existe).
        registro.erro_envio = envio.erro;
        log("resposta ao comentário de live recusada:", JSON.stringify(envio.erro));
      }
    }
  } catch (e) {
    registro.erro = (e instanceof Error ? e.message : String(e)).slice(0, 500);
    log("comentário de live falhou:", registro.erro);
  }

  // p_respondido_ate NULO de propósito: o cursor não anda. Uma DM de verdade que tenha
  // chegado junto continua pendente para a rodada DELA responder; o comentário entra
  // naquela rodada como contexto. Quem impede a 2ª abertura é `jaRespondeuComentario`.
  const { error } = await supabase.rpc("ig_ia_liberar", {
    p_conta_id: contaId,
    p_igsid: igsid,
    p_token: tokenReserva,
    p_respondido_ate: null,
    p_estagio: null,
    p_tools: [{ ...registro, em: new Date().toISOString() }],
  });
  if (error) log("não liberou a trava (comentário de live):", error.message);
}

// Quem chama: o ig-webhook (service_role) e, desde 28/09/2026, a operação — reenvio a quem
// ficou sem resposta (a chave do cofre do banco é a do projeto antigo e não vale aqui). Mesma
// chave do harness do João e do ig-agente-simular: crm_agente_sdr_config.followup_secret,
// no header x-followup-key.
async function autorizado(req: Request): Promise<boolean> {
  const auth = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (SERVICE_ROLE && auth === SERVICE_ROLE) return true;
  const chave = req.headers.get("x-followup-key") ?? "";
  if (!chave) return false;
  const { data } = await supabase.from("crm_agente_sdr_config").select("followup_secret").eq("id", 1).maybeSingle();
  const segredo = String(data?.followup_secret ?? "");
  return Boolean(segredo) && chave === segredo;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "método não suportado" }, 405);
  if (!(await autorizado(req))) return json({ error: "não autorizado" }, 401);

  // deno-lint-ignore no-explicit-any
  let body: any = null;
  try {
    body = await req.json();
  } catch {
    body = null;
  }
  const evento = String(body?.evento ?? "");
  const contaId = String(body?.conta_id ?? "");
  const igsid = String(body?.igsid ?? "");
  const mid = String(body?.mid ?? "");
  if (!contaId || !igsid || !mid || (evento !== "inbound" && evento !== "echo" && evento !== "live_comment")) {
    return json({ error: "payload inválido" }, 400);
  }

  const tratar = evento === "echo" ? tratarEco : evento === "live_comment" ? tratarComentarioDeLive : tratarInbound;
  const trabalho = tratar(contaId, igsid, mid)
    .catch((e) => console.error("[ig-agente] falhou:", e instanceof Error ? e.message : String(e)));
  if (typeof EdgeRuntime !== "undefined" && EdgeRuntime?.waitUntil) {
    EdgeRuntime.waitUntil(trabalho);
  } else {
    await trabalho;
  }
  return json({ ok: true });
});
