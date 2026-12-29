// Edge Function: email-send
// Renderiza template, checa idempotência e envia pelo motor escolhido
// pelo `provider` do remetente (email_remetentes.provider):
//
//   gmail  -> Gmail API com OAuth do Workspace (calendar_integrations). E-mail 1:1:
//             a resposta do aluno cai na caixa e o enviado aparece na thread.
//   ses    -> Amazon SES. Disparo em massa/automação: métrica de entrega real,
//             bounce/spam pelo SNS e domínio próprio.
//   resend -> Resend. Disparo em massa/automação com eventos assinados e domínio próprio.
//
// A separação é de propósito: bounce de campanha não pode queimar a reputação do
// domínio que manda o e-mail de aprovação de TCC. Ver docs/E-mail e Caixas.md.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { formatarFrom, linkCliqueEmail, linkDescadastro, tagSegura } from "../_shared/envioComum.ts";
import { envolverCliquesNoHtml, marcarLinksDoEmailNoHtml, utmNomeDoEnvio } from "../_shared/emailBuilder/links.ts";
import { marcarLinksNoTexto } from "../_shared/utmEnvio.ts";
import { imagensPeloDominioPublico, urlPublicaEmail } from "../_shared/urlPublicaEmail.ts";
import { ErroEnvio, obterProvedor, provedorEfetivo } from "../_shared/emailProviders/index.ts";
import { acessibilidadeDoEmail } from "../_shared/acessibilidadeDoEmail.ts";
import { buscarPreferencia, buscarSupressao, supressaoBarraEnvio, supressaoSeAplica, TEXTO_PREFERENCIAS, textoDoLinkDePreferencias } from "../_shared/supressao.ts";
import { corrigirEmail, dominioDigitadoErrado, situacaoMxDoEmail, substitutoDoDominioParado } from "../_shared/dominioEmail.ts";
import { conferirConsultaIdempotente, permiteNovaChaveIdempotente, respostaEnvioExistente } from "./idempotencia.ts";
import { contextoDeAutomacao, emailEhMarketing, renderizarEmailWebhook, variavelSemValorSaiEmBranco } from "./renderizacaoWebhook.ts";
import { resolverModeloCampanhaAB } from "./campanhaAB.ts";
import { cifrarVaga, DESTINO_POS, linkComVaga, temLinkDePos } from "../_shared/vagaDaAula.ts";
import { anexosParaLog, buildRFC2822, enviarRfcAoGmail, LIMITE_ANEXOS_BYTES, totalAnexosBytes } from "./gmail.ts";
import { expandirVariaveis, renderizarTags } from "../_shared/emailBuilder/mergeTags.ts";
import { respostaOpcoesCampanhas } from "../_shared/emailCampanhasCapacidades.ts";
import { autorizarEnvioEmail, conferirContaEnvioEmail, ErroAcessoEnvioEmail } from "../_shared/emailSendAuth.ts";
import { CODIGO_RESERVA_RESEND, lerLiberacaoCotaResend, motivoReservaResend, type LiberacaoCotaResend } from "../_shared/emailCotaResend.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GOOGLE_CLIENT_ID =Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID")!;
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET")!;

interface SendPayload {
  template_id?: string;
  automacao_id?: string | null;
  remetente_id?: string;
  destinatario_email: string;
  destinatario_nome?: string;
  variaveis?: Record<string, string>;
  /**
   * Nomes, em `variaveis`, cujo valor é HTML montado por quem chama (ex.: `docs_faltantes`
   * do TCC, montado e escapado item a item pelo funil-email-dispatch). Só vale no corpo
   * HTML; o resto continua escapado. Não abre nada novo: quem passa na autorização já
   * pode mandar `corpo_html` inteiro.
   */
  variaveis_html?: string[];
  contexto_tipo?: string;
  contexto_id?: string;
  campanha_envio_id?: string;
  anexos?: Array<{ filename: string; content_base64: string; content_type?: string }>;
  idempotencia_key?: string;
  // Janela (min) p/ a dedup por idempotencia_key. Sem isto, casa QUALQUER linha com a
  // mesma key (mesmo antiga) → reenvio de etapa >24h virava falso "duplicado" sem entrega.
  idempotencia_janela_min?: number;
  assunto?: string;
  corpo_html?: string;
  corpo_texto?: string;
  usuario_esperado?: string;
}

/**
 * Renderiza as merge tags do envio pelo MOTOR COMPARTILHADO, o mesmo que a prévia do
 * construtor usa.
 *
 * Antes daqui morava um regex de uma linha, `/\{\{\s*([\w.]+)\s*\}\}/`, que não
 * casa tag com filtro. E o prompt do sistema ENSINA a IA a escrever
 * `{{contato.primeiro_nome | fallback:"Olá"}}` — então a prévia mostrava "Olá Ana" e a
 * campanha entregava a chave crua ao destinatário. Já havia um modelo de marketing
 * salvo assim, pronto para disparo.
 *
 * `naoResolvida: "literal"` preserva exatamente o comportamento antigo para os 29
 * modelos legados do funil de TCC: tag sem valor continua saindo como `{{nome}}`.
 * Escapamos só o HTML — assunto é cabeçalho e o corpo de texto é text/plain —, que é a
 * mesma régua do caminho de webhook em `renderizacaoWebhook.ts`.
 */
function renderTemplate(s: string, dados: Record<string, unknown>, html = false, variaveisHtml: string[] = []): string {
  return renderizarTags(s, dados, { escapar: html, naoResolvida: "literal", variaveisHtml });
}

async function refreshGoogleToken(refreshToken: string): Promise<{ access_token: string; expires_in: number } | null> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) {
    console.error("refresh failed", await res.text());
    return null;
  }
  return await res.json();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return respostaOpcoesCampanhas(corsHeaders);
  if (req.method !== "POST") return new Response(JSON.stringify({ error: "Método não permitido." }), { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } });

  try {
    const supabaseAdmin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    const acesso = await autorizarEnvioEmail(supabaseAdmin, req.headers.get("Authorization"), {
      permitirInterno: true, chaveServico: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
    });
    const userId = acesso.usuarioId;
    const payload = (await req.json()) as SendPayload;
    conferirContaEnvioEmail(payload.usuario_esperado, userId);
    if (!payload.destinatario_email) {
      return new Response(JSON.stringify({ error: "destinatario_email obrigatório" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Validar a fila ANTES da dedup impede reservar uma chave de campanha para
    // outro destinatário/conteúdo usando o endpoint de envio comum.
    const modeloCampanha = await resolverModeloCampanhaAB(supabaseAdmin, payload, acesso.interno);

    // Idempotência (opcionalmente limitada a uma janela de tempo)
    if (payload.idempotencia_key) {
      let dupQuery = supabaseAdmin
        .from("emails_enviados")
        .select("id, status, provider, provider_message_id, contexto_tipo, contexto_id, destinatario_email, template_id")
        .eq("idempotencia_key", payload.idempotencia_key);
      if (payload.idempotencia_janela_min && payload.idempotencia_janela_min > 0) {
        const desde = new Date(Date.now() - payload.idempotencia_janela_min * 60_000).toISOString();
        dupQuery = dupQuery.gte("criado_em", desde);
      }
      const { data: existente, error: erroDuplicado } = await dupQuery
        .order("criado_em", { ascending: false })
        .limit(1)
        .maybeSingle();
      conferirConsultaIdempotente(erroDuplicado, existente, payload);
      if (existente) {
        const duplicado = respostaEnvioExistente(existente);
        return new Response(JSON.stringify(duplicado.corpo), {
          status: duplicado.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // Resolve template
    let assunto = payload.assunto ?? "";
    let corpoHtml = payload.corpo_html ?? "";
    let corpoTexto = payload.corpo_texto ?? null;
    let remetenteId = payload.remetente_id ?? null;
    const templateId = payload.template_id ?? null;
    let usoModelo: string | null = null;
    let avisoLiberado = false;
    // Vira o utm_campaign dos links (utmDoEmail).
    let nomeModelo: string | null = null;
    // Convite de aula: o link leva a inscrição em um toque (vagaDaAula.ts).
    let aulaEvento: string | null = null;

    if (modeloCampanha) {
      assunto = modeloCampanha.assunto;
      corpoHtml = modeloCampanha.corpo_html;
      corpoTexto = modeloCampanha.corpo_texto;
      const { data: nomeAB } = await supabaseAdmin.from("email_templates").select("nome").eq("id", modeloCampanha.id).maybeSingle();
      nomeModelo = nomeAB?.nome ?? null;
      usoModelo = "marketing";
    } else if (templateId) {
      const { data: tpl, error: tplErr } = await supabaseAdmin
        .from("email_templates").select("*").eq("id", templateId).single();
      if (tplErr || !tpl) {
        return new Response(JSON.stringify({ error: "template não encontrado" }), {
          status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      assunto = tpl.assunto;
      corpoHtml = tpl.corpo_html;
      corpoTexto = tpl.corpo_texto;
      remetenteId = remetenteId ?? tpl.remetente_id;
      usoModelo = tpl.uso ?? null;
      avisoLiberado = tpl.aviso_liberado === true;
      nomeModelo = tpl.nome ?? null;
      aulaEvento = tpl.aula_evento ?? null;
      if (contextoDeAutomacao(payload.contexto_tipo) && !tpl.ativo) {
        return new Response(JSON.stringify({ error: "Modelo de e-mail inativo." }), {
          status: 422, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    const vars = payload.variaveis ?? {};
    if (contextoDeAutomacao(payload.contexto_tipo)) {
      try {
        if (!templateId) throw new Error("Modelo de e-mail obrigatório no envio automático.");
        ({ assunto, corpoHtml, corpoTexto } = renderizarEmailWebhook({ assunto, corpoHtml, corpoTexto, variaveis: vars,
          semValorEmBranco: variavelSemValorSaiEmBranco(payload.contexto_tipo) }));
      } catch {
        return new Response(JSON.stringify({ error: "Confira o conteúdo e as variáveis do modelo de e-mail.", codigo: "modelo_webhook_invalido" }), {
          status: 422, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    } else {
      // A bag do envio é PLANA; os modelos são escritos com o catálogo aninhado.
      const dados = expandirVariaveis(vars);
      const variaveisHtml = Array.isArray(payload.variaveis_html)
        ? payload.variaveis_html.filter((v): v is string => typeof v === "string")
        : [];
      assunto = renderTemplate(assunto, dados);
      corpoHtml = renderTemplate(corpoHtml, dados, true, variaveisHtml);
      if (corpoTexto) corpoTexto = renderTemplate(corpoTexto, dados);
    }

    // UTM em TODO e-mail, não só no de campanha, e também na parte em texto (17/11/2026, padrão v4 de
    // src/lib/marketing/utmPadrao.ts): só link de site nosso, e o que o autor já marcou fica como está.
    corpoHtml = marcarLinksDoEmailNoHtml(corpoHtml, nomeModelo);
    // Descrição de imagem e idioma para leitor de tela e para quem abre sem imagens (29/12/2026).
    corpoHtml = acessibilidadeDoEmail(corpoHtml, assunto);
    if (corpoTexto) corpoTexto = marcarLinksNoTexto(corpoTexto, { source: "email", medium: "email", campaign: utmNomeDoEnvio(nomeModelo) || null });

    // Resolve remetente -> caixa Gmail
    if (!remetenteId) {
      return new Response(JSON.stringify({ error: "remetente_id obrigatório" }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const ehCampanha = emailEhMarketing(payload.contexto_tipo, usoModelo, avisoLiberado);
    // Aquecimento dos domínios novos (24/12/2026): o banco decide se este envio já vai pelo
    // remetente novo (`email_rota_aquecimento`: rota, degrau do dia, faixa do lead, modo). Só
    // marketing. Erro ou resposta estranha = remetente de sempre: o aquecimento nunca segura envio.
    const remetenteDoPedido = remetenteId;
    const fluxoId = payload.contexto_tipo === "fluxo" && UUID.test(payload.contexto_id ?? "") ? payload.contexto_id! : null;
    if (ehCampanha) {
      const { data: rota, error: erroRota } = await supabaseAdmin.rpc("email_rota_aquecimento", {
        p_email: payload.destinatario_email, p_remetente_id: remetenteId, p_fluxo_id: fluxoId, p_template_id: modeloCampanha?.id ?? templateId,
      });
      if (erroRota) console.error("email-send: rota do aquecimento falhou", erroRota.message);
      else if (typeof rota === "string" && UUID.test(rota)) remetenteId = rota;
    }
    let { data: rem, error: remErr } = await supabaseAdmin
      .from("email_remetentes").select("*").eq("id", remetenteId).single();
    // O remetente novo nasce `ativo = false` (fora do rodízio por setor); a rota é quem libera.
    // Mesma checagem de disparo de baixo, menos o `ativo`; reprovou = volta para o do pedido.
    if (remetenteId !== remetenteDoPedido && (remErr || !rem || !["ses", "resend"].includes(rem.provider) || !rem.dominio_verificado)) {
      console.error("email-send: remetente do aquecimento não está pronto; segue o de sempre", remetenteId);
      remetenteId = remetenteDoPedido;
      ({ data: rem, error: remErr } = await supabaseAdmin
        .from("email_remetentes").select("*").eq("id", remetenteId).single());
    }
    // Domínio antigo parado (29/12/2026): vale para tudo que passa aqui, também quando a rota acima falha.
    const antigo = substitutoDoDominioParado(rem?.email_completo ?? "", ehCampanha);
    if (antigo.parado) {
      const { data: novo } = antigo.por
        ? await supabaseAdmin.from("email_remetentes").select("*").eq("email_completo", antigo.por).eq("dominio_verificado", true).maybeSingle()
        : { data: null };
      if (!novo) {
        return new Response(JSON.stringify({
          ok: true, suprimido: true, motivo: "dominio_antigo_parado",
          destinatario: payload.destinatario_email,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      rem = novo;
      remetenteId = novo.id;
    }
    const roteado = remetenteId !== remetenteDoPedido;
    if (remErr || !rem) {
      return new Response(JSON.stringify({ error: "remetente não encontrado" }), {
        status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    if (!["gmail", "ses", "resend"].includes(rem.provider)) {
      return new Response(JSON.stringify({ error: "Provedor do remetente inválido." }), {
        status: 412, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const provider = rem.provider as "gmail" | "ses" | "resend";
    const caixaEmail = rem.gmail_caixa_email ?? rem.email_completo;
    const fromName = rem.nome_remetente;
    const replyTo = rem.reply_to_email;
    if (contextoDeAutomacao(payload.contexto_tipo) && ((!rem.ativo && !roteado) || provider === "gmail" || !rem.dominio_verificado)) {
      return new Response(JSON.stringify({ error: "Selecione um remetente de disparo ativo e verificado." }), {
        status: 422, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // SMTP explícito é o circuito local de desenvolvimento e não usa a conta Resend.
    if (provider === "resend" && provedorEfetivo(provider) !== "smtp" && (!Deno.env.get("RESEND_API_KEY")?.trim()
      || !Deno.env.get("RESEND_WEBHOOK_SECRET")?.trim()
      || Deno.env.get("RESEND_DRY_RUN")?.toLowerCase() === "true")) {
      return new Response(JSON.stringify({
        error: "O Resend ainda não está pronto para enviar. Confira a chave, a assinatura dos eventos e o modo de simulação em Testar conexão.",
        codigo: "resend_configuracao_pendente",
      }), { status: 412, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Domínio digitado errado que é de um estranho (28/12/2026): nenhum e-mail sai, nem o transacional.
    // No 1:1 do Gmail (TCC, Secretaria) volta ERRO com o endereço provável: quem mandou precisa saber
    // que não foi, e esses chamadores tratam qualquer 200 como enviado.
    if (dominioDigitadoErrado(payload.destinatario_email)) {
      if (!supressaoSeAplica(provider, ehCampanha)) {
        return new Response(JSON.stringify({
          error: `O e-mail ${payload.destinatario_email} parece digitado errado (o certo deve ser ${corrigirEmail(payload.destinatario_email)}). Corrija no cadastro e envie de novo.`,
          codigo: "dominio_digitado_errado",
        }), { status: 422, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        ok: true, suprimido: true, motivo: "dominio_digitado_errado",
        destinatario: payload.destinatario_email,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Supressão: quem deu bounce duro/spam não recebe mais DISPARO; descadastro só barra
    // marketing (24/12/2026). Não vale para o 1:1 do Gmail (funil TCC) — lá a Secretaria decide reenviar.
    if (supressaoSeAplica(provider, ehCampanha)) {
      const suprimido = await buscarSupressao(supabaseAdmin, payload.destinatario_email);
      if (suprimido && supressaoBarraEnvio(suprimido.motivo, ehCampanha)) {
        return new Response(JSON.stringify({
          ok: true, suprimido: true, motivo: suprimido.motivo,
          destinatario: payload.destinatario_email,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // Página de preferências (28/12/2026): desligou este tipo, não recebe.
    const preferencia = ehCampanha
      ? await buscarPreferencia(supabaseAdmin, {
        email: payload.destinatario_email, contexto: payload.contexto_tipo ?? null, templateId: modeloCampanha?.id ?? templateId, fluxoId,
      })
      : null;
    if (preferencia?.recebe === false) {
      return new Response(JSON.stringify({
        ok: true, suprimido: true, motivo: "preferencia",
        destinatario: payload.destinatario_email,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Domínio que não recebe e-mail (24/12/2026): não existe ou MX nulo; o envio só daria bounce e
    // queimaria o domínio. Não envia e suprime como bounce. DNS fora ou sem MX mas com A deixa seguir.
    if (supressaoSeAplica(provider, ehCampanha)) {
      let mx = "desconhecido";
      try { mx = await situacaoMxDoEmail(supabaseAdmin, payload.destinatario_email); }
      catch (e) { console.warn("email-send: MX não conferido", e instanceof Error ? e.message : String(e)); }
      if (mx === "sem_mx") {
        const { error: erroSup } = await supabaseAdmin.from("email_supressoes").upsert({
          email: payload.destinatario_email.toLowerCase().trim(), motivo: "bounce", detalhe: "dominio_sem_mx", origem_tipo: "mx",
        }, { onConflict: "email", ignoreDuplicates: true });
        if (erroSup) console.error("email-send: supressão do domínio sem MX falhou", erroSup.message);
        return new Response(JSON.stringify({
          ok: true, suprimido: true, motivo: "dominio_sem_mx",
          destinatario: payload.destinatario_email,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // Nutrição (17/12/2026): lead parado, mensal que já recebeu no mês ou no teto não recebe
    // e-mail de marketing. A regra e o modo (simulação/ligado) moram em `crm_nutricao_trava`, que
    // também barra caixa cheia há menos de 30 dias (28/12/2026) — a única que vale para captação e SAC.
    // Sem resposta da trava o e-mail NÃO sai (29/12/2026; antes seguia): é ela que sabe quem tocou em "Pode encerrar".
    // Tenta duas vezes, porque um tropeço do banco não pode custar o envio.
    if (ehCampanha) {
      let travado: unknown = "indisponivel";
      for (let tentativa = 0; tentativa < 2 && travado === "indisponivel"; tentativa++) {
        const { data, error: erroTrava } = await supabaseAdmin.rpc("crm_nutricao_trava", {
          p_canal: "email", p_lead_id: null, p_email: payload.destinatario_email, p_telefone: null,
          p_contexto: payload.contexto_tipo, p_template_id: modeloCampanha?.id ?? templateId, p_escolheu: preferencia?.recebe === true, p_fluxo_id: fluxoId,
        });
        if (erroTrava) console.error("email-send: trava da nutrição falhou", erroTrava.message);
        else travado = data;
      }
      if (travado) {
        return new Response(JSON.stringify({
          ok: true, suprimido: true, motivo: travado === "caixa_cheia" ? travado : `nutricao_${travado}`,
          destinatario: payload.destinatario_email,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // Um modelo por endereço por dia nos envios automáticos (24/12/2026): lead com 2 oportunidades
    // roda 2 execuções que chegam aqui no mesmo segundo, e a guarda `mesmo_modelo_24h` (leitura)
    // perdia a corrida (65 pares em 14 dias). A reserva é ÚNICA no banco; a mesma chave de
    // idempotência passa (repetição do mesmo envio). Erro na reserva deixa seguir, como a trava.
    if (contextoDeAutomacao(payload.contexto_tipo) && templateId && payload.idempotencia_key) {
      const { data: reservou, error: erroReserva } = await supabaseAdmin.rpc("email_reservar_modelo_dia", {
        p_email: payload.destinatario_email, p_template_id: templateId, p_chave: payload.idempotencia_key,
      });
      if (erroReserva) console.error("email-send: reserva do modelo no dia falhou", erroReserva.message);
      else if (reservou === false) {
        return new Response(JSON.stringify({
          ok: true, duplicado: true, motivo: "mesmo_modelo_dia",
          destinatario: payload.destinatario_email,
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // --- Motor Gmail: resolve a caixa conectada e o token ------------------------
    let accessToken = "";
    if (provider === "gmail") {
      // A mesma caixa costuma ter VÁRIAS linhas (uma por reconexão/agenda) e mais de uma
      // com is_primary=true — a secretaria@ chegou a 16 linhas, 4 "primárias", só 1 viva.
      // Ordenar só por is_primary deixava o Postgres escolher uma qualquer do empate e,
      // de 22/09 em diante, era sempre uma de refresh token morto: 0 boas-vindas da
      // Escola enviadas. updated_at sobe a cada renovação (trigger), então a mais
      // recente é a viva; e se mesmo assim ela recusar, tentamos a próxima.
      const { data: candidatas } = await supabaseAdmin
        .from("calendar_integrations")
        .select("id, oauth_access_token, oauth_refresh_token, oauth_token_expires_at, scopes, account_email")
        .eq("account_email", caixaEmail)
        .not("oauth_refresh_token", "is", null)
        .order("is_primary", { ascending: false })
        .order("updated_at", { ascending: false })
        .limit(10);
      const comEnvio = (candidatas ?? []).filter((c) => !c.scopes || c.scopes.includes("gmail.send"));
      const integ = comEnvio[0] ?? candidatas?.[0];

      if (!integ?.oauth_refresh_token) {
        return new Response(JSON.stringify({
          error: "Caixa não conectada ao Google. Conecte via Calendário e reautorize com escopos Gmail.",
          caixa: caixaEmail,
        }), { status: 412, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
      if (integ.scopes && !integ.scopes.includes("gmail.send")) {
        return new Response(JSON.stringify({
          error: "Conexão Google sem escopo gmail.send. Reconecte essa caixa para autorizar envio de email.",
          caixa: caixaEmail,
        }), { status: 412, headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Renova token se expirado/quase — na primeira candidata que o Google aceitar.
      accessToken = "";
      for (const cand of comEnvio) {
        const expiresAt = cand.oauth_token_expires_at ? new Date(cand.oauth_token_expires_at).getTime() : 0;
        if (cand.oauth_access_token && expiresAt - Date.now() >= 60_000) {
          accessToken = cand.oauth_access_token as string;
          break;
        }
        const refreshed = await refreshGoogleToken(cand.oauth_refresh_token as string);
        if (!refreshed) continue;
        accessToken = refreshed.access_token;
        await supabaseAdmin.from("calendar_integrations").update({
          oauth_access_token: accessToken,
          oauth_token_expires_at: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
        }).eq("id", cand.id);
        break;
      }
      if (!accessToken) {
        return new Response(JSON.stringify({ error: "Falha ao renovar token Google" }), {
          status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      // `provider === "ses"` não precisa de checagem prévia: a AWS só é contatada no
      // envio, e sem credencial o SDK devolve erro nomeado que o catch traduz.
    }

    // Anexo grande demais: recusa ANTES de gravar log. Passar disso derrubava o worker
    // (21/12/2026) ou levava recusa do Gmail, e a pessoa só via "sistema instável".
    const totalAnexos = totalAnexosBytes(payload.anexos);
    if (totalAnexos > LIMITE_ANEXOS_BYTES) {
      const mb = (n: number) => (n / 1048576).toFixed(2).replace(".", ",");
      return new Response(JSON.stringify({
        error: `Os anexos somam ${mb(totalAnexos)} MB e o limite é ${mb(LIMITE_ANEXOS_BYTES)} MB. Comprima o PDF ou mande um link do Drive.`,
        codigo: "anexos_grandes",
      }), { status: 413, headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // Cria log enfileirado
    const logRow = {
      template_id: templateId,
      automacao_id: payload.automacao_id ?? null,
      remetente_id: remetenteId,
      contexto_tipo: payload.contexto_tipo ?? null,
      contexto_id: payload.contexto_id ?? null,
      destinatario_email: payload.destinatario_email,
      destinatario_nome: payload.destinatario_nome ?? null,
      assunto_render: assunto,
      corpo_html_render: corpoHtml,
      corpo_texto_render: corpoTexto,
      anexos: anexosParaLog(payload.anexos),
      status: "enfileirado",
      provider,
      idempotencia_key: payload.idempotencia_key ?? null,
      enviado_por: userId,
    };

    let { data: log, error: logErr } = await supabaseAdmin
      .from("emails_enviados").insert(logRow).select("id").single();

    // ⚠️ idempotencia_key tem índice ÚNICO GLOBAL (idx_emails_enviados_idempot, SEM
    // janela). Quando a dedup é por JANELA (idempotencia_janela_min) e a etapa já foi
    // enviada FORA da janela, o SELECT de dedup acima libera o reenvio, mas este INSERT
    // colidiria com a linha antiga (mesma chave) → "falha ao registrar log" e o e-mail
    // não sai (ex.: reenviar a etapa de um TCC que já passou por ela dias atrás).
    if (logErr && (logErr as { code?: string }).code === "23505" && payload.idempotencia_key) {
      // Distingue 2 causas da colisão:
      //  (a) CORRIDA real — outro disparo gravou a MESMA chave AGORA (dentro da janela):
      //      é duplicado de verdade, NÃO reenvia.
      //  (b) REENVIO legítimo de etapa enviada FORA da janela: grava NOVO registro com
      //      chave de-colidida (preserva o histórico e entrega o e-mail).
      let dupCheck = supabaseAdmin
        .from("emails_enviados").select("id, status, provider, provider_message_id, contexto_tipo, contexto_id, destinatario_email, template_id")
        .eq("idempotencia_key", payload.idempotencia_key);
      if (payload.idempotencia_janela_min && payload.idempotencia_janela_min > 0) {
        const desde = new Date(Date.now() - payload.idempotencia_janela_min * 60_000).toISOString();
        dupCheck = dupCheck.gte("criado_em", desde);
      }
      const { data: recente, error: erroRecente } = await dupCheck
        .order("criado_em", { ascending: false }).limit(1).maybeSingle();
      conferirConsultaIdempotente(erroRecente, recente, payload);
      if (recente) {
        const duplicado = respostaEnvioExistente(recente);
        return new Response(JSON.stringify(duplicado.corpo), {
          status: duplicado.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      if (!permiteNovaChaveIdempotente(payload.idempotencia_janela_min, payload.contexto_tipo, payload.idempotencia_key)) {
        throw new Error("Já existe uma reserva deste envio. A chave foi preservada; confira o log antes de reenviar.");
      }
      const retry = await supabaseAdmin
        .from("emails_enviados")
        .insert({ ...logRow, idempotencia_key: `${payload.idempotencia_key}:${Date.now()}-${crypto.randomUUID()}` })
        .select("id").single();
      log = retry.data;
      logErr = retry.error;
    }

    if (logErr || !log) {
      return new Response(JSON.stringify({ error: "falha ao registrar log", details: logErr?.message }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Rastreio de clique e abertura só em marketing (email.md, 28/12/2026): transacional sai com o link
    // cru e sem pixel. Exceção: o 1:1 do Gmail mantém o pixel, que alimenta o selo "aberto" do TCC.
    // ⚠️ Tem que ser a URL PÚBLICA: no self-hosted, SUPABASE_URL é http://kong:8000,
    // que nenhum cliente de e-mail alcança — o pixel apontou pra lá por muito tempo
    // e por isso NENHUMA abertura foi registrada. Mesmo motivo vale pro descadastro.
    const basePublicaEmail = urlPublicaEmail((chave) => Deno.env.get(chave));
    corpoHtml = imagensPeloDominioPublico(corpoHtml, (chave) => Deno.env.get(chave));

    // Cliques: embrulha os links ANTES do pixel e do descadastro, que não são
    // conteúdo do e-mail e têm rastreio próprio.
    if (ehCampanha) {
      let codigoDaVaga: string | null = null;
      const destinoDaVaga = aulaEvento ?? (temLinkDePos(corpoHtml) ? DESTINO_POS : null);
      if (destinoDaVaga) {
        try {
          const { data: vaga, error } = await supabaseAdmin.rpc("email_dados_da_vaga", { p_email: payload.destinatario_email });
          if (error) throw new Error(error.message);
          if (vaga?.segredo) codigoDaVaga = await cifrarVaga({
            evento: destinoDaVaga, email: payload.destinatario_email.trim().toLowerCase(), ...vaga,
            validade: destinoDaVaga === DESTINO_POS ? Math.floor(Date.now() / 1000) + 60 * 86400 : undefined,
          }, vaga.segredo);
        } catch (e) {
          // Sem o código o link abre o formulário de sempre.
          console.warn("[email-send] vaga em um toque não montada", { envio: log.id, motivo: e instanceof Error ? e.message : "desconhecido" });
        }
      }
      try {
        corpoHtml = await envolverCliquesNoHtml(
          corpoHtml,
          (href, info) => linkCliqueEmail(basePublicaEmail, log.id, codigoDaVaga && destinoDaVaga ? linkComVaga(href, destinoDaVaga, codigoDaVaga) : href, info),
          // O descadastro precisa chegar inteiro: tem token próprio e é o que o
          // Gmail aciona no one-click.
          (href) => href.includes("/functions/v1/email-descadastro") || href.includes("/functions/v1/email-track-"),
        );
      } catch (e) {
        // Rastreio é acessório: e-mail não deixa de sair porque a assinatura falhou.
        console.warn("[email-send] cliques não rastreados", { envio: log.id, motivo: e instanceof Error ? e.message : "desconhecido" });
      }
    }
    if (ehCampanha || provider === "gmail") {
      const pixelTag = `<img src="${basePublicaEmail}/functions/v1/email-track-open?id=${log.id}" width="1" height="1" alt="" style="display:none" />`;
      if (/<\/body>/i.test(corpoHtml)) {
        corpoHtml = corpoHtml.replace(/<\/body>/i, `${pixelTag}</body>`);
      } else {
        corpoHtml = `${corpoHtml}\n${pixelTag}`;
      }
    }

    // Descadastro: obrigatório em disparo de massa (Gmail/Yahoo exigem one-click
    // de quem manda volume) e é o que alimenta a lista de supressão.
    const urlDescadastro = provider !== "gmail"
      ? await linkDescadastro(basePublicaEmail, payload.destinatario_email)
      : null;
    if (urlDescadastro && (ehCampanha || contextoDeAutomacao(payload.contexto_tipo))) {
      // O link só existe depois de resolvido o remetente, então a variável
      // {{descadastro_url}} é substituída aqui, num segundo passe.
      const usaVariavel = /\{\{\s*descadastro_url\s*\}\}/.test(corpoHtml);
      if (usaVariavel) {
        if (preferencia?.ativo) corpoHtml = textoDoLinkDePreferencias(corpoHtml);
        corpoHtml = corpoHtml.replace(/\{\{\s*descadastro_url\s*\}\}/g, urlDescadastro);
      } else if (ehCampanha) {
        // Se o template não posiciona o link, pendura um rodapé discreto —
        // disparo de massa sem descadastro visível é o caminho curto pro spam.
        const rodape =
          `<div style="margin-top:24px;padding-top:12px;border-top:1px solid #e5e7eb;` +
          `font-size:12px;color:#6b7280;text-align:center">` +
          `<a href="${urlDescadastro}" style="color:#6b7280">${preferencia?.ativo ? TEXTO_PREFERENCIAS : "Descadastrar deste tipo de e-mail"}</a>` +
          `</div>`;
        if (/<\/body>/i.test(corpoHtml)) {
          corpoHtml = corpoHtml.replace(/<\/body>/i, `${rodape}</body>`);
        } else {
          corpoHtml = `${corpoHtml}\n${rodape}`;
        }
      }
      // Quem lê somente texto também precisa conseguir sair da lista.
      if (corpoTexto != null) {
        corpoTexto = /\{\{\s*descadastro_url\s*\}\}/.test(corpoTexto)
          ? corpoTexto.replace(/\{\{\s*descadastro_url\s*\}\}/g, urlDescadastro)
          : ehCampanha ? `${corpoTexto}\n\nDescadastrar: ${urlDescadastro}` : corpoTexto;
      }
    }

    // --- Motores de disparo (Resend/SES; SMTP só com override explícito em dev) ---
    if (provider === "ses" || provider === "resend") {
      // Reserva da conta Resend para outros sistemas (14/10/2026): o PPGVET para quando o uso
      // da CONTA chega a limite - reserva (200.000 - 5.000). A régua é do banco
      // (`email_resend_cota_liberar`); consulta que falha LIBERA — a trava protege a reserva,
      // mas não pode derrubar todo e-mail do sistema por erro de leitura.
      const usaContaResend = provider === "resend" && provedorEfetivo(provider) === "resend";
      let cota: LiberacaoCotaResend | null = null;
      if (usaContaResend) {
        const { data: liberacao, error: erroCota } = await supabaseAdmin.rpc("email_resend_cota_liberar");
        if (erroCota) {
          console.warn("[email-send] reserva do Resend não conferida; envio liberado", { envio: log.id, motivo: erroCota.message });
        } else {
          cota = lerLiberacaoCotaResend(liberacao);
          if (!cota.liberado) {
            const motivo = motivoReservaResend(cota);
            await supabaseAdmin.from("emails_enviados").update({
              status: "falhou", erro_msg: `${CODIGO_RESERVA_RESEND}: ${motivo}`.slice(0, 500),
            }).eq("id", log.id).eq("status", "enfileirado");
            // 429 de propósito: é o que faz o disparador PAUSAR a campanha em vez de gastar a
            // lista inteira em falhas (email-campaign-dispatcher).
            return new Response(JSON.stringify({
              error: "Limite do PPGVET no Resend atingido", details: motivo, codigo: CODIGO_RESERVA_RESEND,
              log_id: log.id, rate_limited: true,
            }), { status: 429, headers: { ...corsHeaders, "Content-Type": "application/json" } });
          }
          if (cota.sonda) console.info("[email-send] reserva do Resend: envio-sonda para reler o uso do ciclo", { envio: log.id });
        }
      }

      const cabecalhos: Record<string, string> = {};
      // One-click só em marketing (conteúdo e comercial); transacional vai sem (regra do email.md,
      // 24/12/2026). O link no corpo segue a régua de cima.
      if (urlDescadastro && ehCampanha) {
        // "Cancelar inscrição" do Gmail desliga só o tipo deste e-mail (dono, 29/12/2026); sair de tudo é pela página.
        const tipo = preferencia?.ativo && preferencia.tipo ? `&tipo=${encodeURIComponent(preferencia.tipo)}` : "";
        cabecalhos["List-Unsubscribe"] = `<${urlDescadastro}${tipo}>`;
        cabecalhos["List-Unsubscribe-Post"] = "List-Unsubscribe=One-Click";
      }

      try {
        const provedor = obterProvedor({ doRemetente: rem.provider });
        const { providerMessageId, usoMensalConta } = await provedor.send({
          from: formatarFrom(fromName, rem.email_completo),
          to: payload.destinatario_email,
          subject: assunto,
          html: corpoHtml,
          text: corpoTexto ?? undefined,
          replyTo: replyTo ?? undefined,
          headers: Object.keys(cabecalhos).length ? cabecalhos : undefined,
          attachments: payload.anexos?.map((a) => ({
            filename: a.filename,
            content: a.content_base64,
            contentType: a.content_type,
          })),
          tags: [
            { name: "log_id", value: tagSegura(log.id) },
            ...(payload.contexto_tipo ? [{ name: "contexto", value: tagSegura(payload.contexto_tipo) }] : []),
          ],
          // O log já existe antes da chamada. A chave não muda se o provedor
          // precisar reconhecer a mesma requisição e respeita a janela do funil.
          idempotencyKey: `email-send/${log.id}`,
          // Conjunto de configuração separado por tipo: sem ele o SES não publica os
          // eventos de bounce/complaint no SNS, e a supressão nunca é alimentada.
          configurationSet: ehCampanha
            ? Deno.env.get("SES_CONFIGURATION_SET_MKT")
            : Deno.env.get("SES_CONFIGURATION_SET_TX"),
        });

        const { error: metadadosErro } = await supabaseAdmin.from("emails_enviados").update({
          corpo_html_render: corpoHtml,
          corpo_texto_render: corpoTexto,
          provider_message_id: providerMessageId,
          enviado_em: new Date().toISOString(),
        }).eq("id", log.id);
        // O webhook pode confirmar entrega antes de o POST de envio retornar.
        // Nunca rebaixar entregue/bounce/complaint para apenas enviado.
        const { error: statusErro } = await supabaseAdmin.from("emails_enviados").update({
          status: "enviado",
        }).eq("id", log.id).eq("status", "enfileirado");
        if (metadadosErro || statusErro) console.error("email-send: envio aceito, persistência pendente", log.id);

        // Uso do ciclo da conta, lido na resposta do próprio envio: é o que fecha (ou reabre,
        // quando o ciclo renova) a trava da reserva.
        if (usaContaResend && usoMensalConta != null) {
          const { error: erroUso } = await supabaseAdmin.rpc("email_resend_cota_registrar", { p_uso: usoMensalConta });
          if (erroUso) console.warn("[email-send] uso do Resend não registrado", { envio: log.id, motivo: erroUso.message });
        }

        return new Response(JSON.stringify({
          ok: true, log_id: log.id, provider, provider_message_id: providerMessageId,
          ...(metadadosErro || statusErro ? { persistencia_pendente: true } : {}),
        }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      } catch (e) {
        const erro = e instanceof ErroEnvio ? e : new ErroEnvio("Não foi possível confirmar o envio. Confira o log antes de reenviar.", { repetivel: false });
        await supabaseAdmin.from("emails_enviados").update({
          status: "falhou", erro_msg: `${erro.codigo ?? "erro"}: ${erro.message}`.slice(0, 500),
        }).eq("id", log.id).eq("status", "enfileirado");

        // O próprio Resend disse que a conta acabou: a conta está cheia. Fecha a trava para não
        // gastar uma chamada por e-mail até o ciclo renovar (a sonda de 6 h reabre).
        if (usaContaResend && erro.codigo === "monthly_quota_exceeded" && cota?.limitePlano != null) {
          const { error: erroUso } = await supabaseAdmin.rpc("email_resend_cota_registrar", { p_uso: cota.limitePlano });
          if (erroUso) console.warn("[email-send] cota esgotada não registrada", { envio: log.id, motivo: erroUso.message });
        }

        // Preserva o 429 para o dispatcher pausar a campanha em vez de insistir.
        return new Response(JSON.stringify({
          error: `${provider === "resend" ? "Resend" : "SES"} falhou`, details: erro.message, codigo: erro.codigo,
          log_id: log.id, rate_limited: erro.rateLimited,
        }), {
          status: erro.rateLimited ? 429 : 502,
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
    }

    // --- Motor Gmail: monta RFC 2822 e envia (com 1 retry em 429) ----------------
    const rfc = buildRFC2822({
      fromEmail: caixaEmail, fromName,
      to: payload.destinatario_nome
        ? `${payload.destinatario_nome} <${payload.destinatario_email}>`
        : payload.destinatario_email,
      subject: assunto, html: corpoHtml, text: corpoTexto, replyTo,
      anexos: payload.anexos,
    });

    async function callGmail() {
      return await enviarRfcAoGmail(rfc, accessToken);
    }
    let gmailRes = await callGmail();
    if (gmailRes.status === 429) {
      // Backoff CURTO de propósito: o edge-runtime self-hosted mata o worker em
      // ~60s (WorkerRequestCancelled). Um sleep de 60s aqui garantia a morte do
      // worker (e do dispatcher que o chama em lote) → toast "non-2xx". 4s segura
      // o burst de 429 sem estourar o wall-clock; se persistir, devolve o 502 abaixo.
      await new Promise((r) => setTimeout(r, 4_000));
      gmailRes = await callGmail();
    }
    const gmailData = await gmailRes.json();

    if (!gmailRes.ok) {
      await supabaseAdmin.from("emails_enviados").update({
        status: "falhou", erro_msg: JSON.stringify(gmailData),
      }).eq("id", log.id);
      // Preserva o 429 (rate limit) do Gmail p/ o chamador reagir — o
      // email-campaign-dispatcher pausa a campanha quando recebe 429. Demais falhas = 502.
      const rateLimited = gmailRes.status === 429;
      return new Response(
        JSON.stringify({ error: "Gmail API falhou", details: gmailData, log_id: log.id, rate_limited: rateLimited }),
        { status: rateLimited ? 429 : 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    await supabaseAdmin.from("emails_enviados").update({
      status: "enviado",
      corpo_html_render: corpoHtml,
      gmail_message_id: gmailData.id ?? null,
      gmail_thread_id: gmailData.threadId ?? null,
      enviado_em: new Date().toISOString(),
    }).eq("id", log.id);

    return new Response(JSON.stringify({
      ok: true, log_id: log.id, gmail_id: gmailData.id, thread_id: gmailData.threadId,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (e) {
    if (e instanceof ErroAcessoEnvioEmail) return new Response(JSON.stringify({ error: e.message, code: e.code }), {
      status: e.status, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
    const msg = e instanceof Error ? e.message : "erro desconhecido";
    return new Response(JSON.stringify({ error: msg }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
