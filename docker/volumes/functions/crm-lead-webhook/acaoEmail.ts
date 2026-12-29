/**
 * E-mail opt-in do webhook. A reserva persiste antes de chamar o motor de envio:
 * uma resposta incerta não autoriza repetir uma mensagem na próxima captação.
 * Não guarda o payload nem a chave do provedor; o destino vem do contato salvo.
 *
 * Desde 28/09/2026 o núcleo (`executarEnvioModeloEmail`) também serve os FLUXOS de
 * automação (edge `crm-fluxo-email`): a mesma validação de modelo, remetente e variáveis,
 * a mesma interpretação da resposta do `email-send`. O que muda por origem é só o
 * `contexto` — tipo, id e o que compõe a chave única. `executarAcaoEmail` continua sendo a
 * porta do webhook e gera exatamente a mesma chave de antes.
 */
import { renderizarEmailWebhook, semEstilo, VARIAVEL_MODELO, variavelSemValorSaiEmBranco } from "../email-send/renderizacaoWebhook.ts";
export interface LeadEmail {
  id: string;
  nome: string | null;
  email: string | null;
  whatsapp: string | null;
  curso_interesse: string | null;
}
export interface TemplateEmail {
  id: string;
  ativo: boolean;
  assunto: string;
  corpo_html: string;
  corpo_texto: string | null;
  uso?: string;
}
export interface RemetenteEmail {
  id: string;
  ativo: boolean;
  provider: string;
  dominio_verificado: boolean;
}
export interface ResultadoAcaoEmail {
  acao_id: string | null;
  /** `agendado` (24/12/2026): toque da cadência posto na fila para sair depois (ver agendarToqueDaCadencia). */
  status: "enviado" | "suprimido" | "duplicado" | "erro" | "ignorado" | "agendado";
  motivo?: string;
  log_id?: string;
}
/** Bloqueios do `email-send` que não são a lista de supressão: vão para o registro com o próprio motivo. */
const MOTIVOS_PROPRIOS = ["caixa_cheia", "preferencia", "apple_recusa_dominio", "dominio_digitado_errado", "dominio_antigo_parado", "nutricao_indisponivel", "nutricao_ja_inscrito"];
export interface ReservaEmail {
  chave: string;
  integration_id: string;
  acao_id: string;
  lead_id: string;
  template_id: string;
  remetente_id: string;
}
export interface PayloadEmailWebhook {
  template_id: string;
  remetente_id: string;
  destinatario_email: string;
  destinatario_nome: string;
  variaveis: Record<string, string>;
  contexto_tipo: ContextoEnvioModelo["tipo"];
  contexto_id: string;
  idempotencia_key: string;
}

/** De onde vem o envio e o que o torna único (além do endereço). */
export interface ContextoEnvioModelo {
  /** `automacao_crm`/`automacao_sac`: automações de funil (CRM V2) e do SAC 2.0 (02/10/2026). */
  tipo: "webhook" | "fluxo" | "automacao_crm" | "automacao_sac";
  /** Integração (webhook), fluxo ou automação. Vai para `emails_enviados.contexto_id`. */
  id: string;
  /** Prefixo versionado do hash — mudar invalida as reservas existentes. */
  namespace: string;
  /** Partes da chave ANTES do id da ação e do e-mail. */
  partesChave: string[];
}

export interface ReservaEnvioModelo {
  chave: string;
  contexto_id: string;
  acao_id: string;
  lead_id: string;
  template_id: string;
  remetente_id: string;
}

export interface DependenciasEnvioModelo extends Omit<DependenciasAcaoEmail, "reservar"> {
  /** true exclusivamente para quem inseriu/assumiu a reserva; conflitos retornam false. */
  reservar(reserva: ReservaEnvioModelo): Promise<boolean>;
}
export interface DependenciasAcaoEmail {
  carregarLead(id: string): Promise<LeadEmail | null>;
  carregarTemplate(id: string): Promise<TemplateEmail | null>;
  carregarRemetente(id: string): Promise<RemetenteEmail | null>;
  /** true exclusivamente para quem inseriu a chave única; conflitos retornam false. */
  reservar(reserva: ReservaEmail): Promise<boolean>;
  finalizar(chave: string, resultado: ResultadoAcaoEmail): Promise<void>;
  /** emails_enviados tem o mesmo modelo para o mesmo endereço (já normalizado) nas últimas 24h. */
  enviadoNas24h(templateId: string, email: string): Promise<boolean>;
  enviar(payload: PayloadEmailWebhook): Promise<{ ok: boolean; status: number; corpo: unknown }>;
  resolverVariavel(modelo: string, dados: unknown): string;
  /**
   * Links PESSOAIS do contato para este modelo (27/11/2026, cadência por pós v2): a agenda
   * (`link_agenda_reuniao`), o cronograma (`link_cronograma`) e cada opção de resposta
   * (`link_resposta_<n>`). Quem assina é o banco (`crm_cadencia_email_links`). Só é chamado
   * quando o modelo usa alguma dessas variáveis; o que não vier fica com o fallback do modelo.
   * Na mesma resposta vem o NÚMERO DO TOQUE (28/11/2026): `link_whatsapp` e `whatsapp_numero`,
   * lidos do fluxo do funil — ver VARIAVEL_DO_TOQUE.
   */
  linksPessoais?(leadId: string, templateId: string): Promise<Record<string, unknown> | null>;
}

/** Variáveis de link pessoal que o envio monta sozinho (ninguém mapeia na tela). */
export const VARIAVEL_LINK_PESSOAL = /^(?:link_agenda_reuniao|link_cronograma|link_resposta_[0-9]{1,2})$/;

/**
 * O WhatsApp do toque (28/11/2026): o número que aparece no e-mail é o do modelo de WhatsApp do
 * MESMO toque, lido do fluxo do funil pelo banco — trocou o número do toque no fluxo, o e-mail
 * acompanha. Não é pessoal (é igual para todo contato), então pode aparecer em qualquer ponto
 * do modelo; em troca, só entra no formato EXATO (endereço do wa.me de um número brasileiro e
 * o número escrito "(46) 99915-9811"). Fora disso, vale o fallback do modelo.
 */
export const VARIAVEL_DO_TOQUE: Readonly<Record<string, RegExp>> = Object.freeze({
  link_whatsapp: /^https:\/\/wa\.me\/55[0-9]{10,11}$/,
  whatsapp_numero: /^\([0-9]{2}\) [0-9]{4,5}-[0-9]{4}$/,
});
const formatoDoToque = (nome: string): RegExp | null =>
  Object.prototype.hasOwnProperty.call(VARIAVEL_DO_TOQUE, nome) ? VARIAVEL_DO_TOQUE[nome] : null;
/** Nome que o envio preenche sozinho: valor mapeado na tela (ou vindo do payload) é ignorado. */
export const variavelDoSistema = (nome: string): boolean => VARIAVEL_LINK_PESSOAL.test(nome) || formatoDoToque(nome) !== null;

const USA_LINK_PESSOAL = /\{\{\s*(?:link_agenda_reuniao|link_cronograma|link_resposta_[0-9]{1,2}|link_whatsapp|whatsapp_numero)\b/;

/**
 * O link pessoal só entra quando é o endereço INTEIRO de um `href` (e, no texto puro, onde for).
 * Dentro de `src` de imagem, no meio de outro endereço ou no assunto ele sairia do e-mail sem
 * o contato clicar — um modelo editado com `<img src="https://fora/?x={{link_resposta_1}}">`
 * entregaria o link de cada pessoa a um terceiro, e o link permite agir em nome dela. Usado de
 * outro jeito, a variável fica sem valor e vale o fallback do modelo.
 */
export function linkPessoalBemUsado(nome: string, template: Pick<TemplateEmail, "assunto" | "corpo_html">): boolean {
  if (!VARIAVEL_LINK_PESSOAL.test(nome)) return false;
  const tag = new RegExp(`\\{\\{\\s*${nome}\\b[^{}]*\\}\\}`, "g");
  const comoHref = new RegExp(`<a\\b[^<>]*?\\bhref\\s*=\\s*(["'])\\{\\{\\s*${nome}\\b[^{}]*\\}\\}\\1`, "gi");
  if (tag.test(template.assunto ?? "")) return false;
  const html = template.corpo_html ?? "";
  return (html.match(tag) ?? []).length === (html.match(comoHref) ?? []).length;
}

/** `enviadoNas24h` no banco. O e-mail chega normalizado (como é gravado); o filtro por
 *  destinatário vem primeiro para usar idx_emails_enviados_dest_modelo. */
export async function modeloEnviadoNas24h(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cliente de versões diferentes do supabase-js (webhook × fila)
  admin: { from(tabela: string): any }, templateId: string, email: string,
): Promise<boolean> {
  const { data, error } = await admin.from("emails_enviados").select("id")
    .eq("destinatario_email", email).eq("template_id", templateId)
    .gte("criado_em", new Date(Date.now() - 24 * 3600_000).toISOString())
    .neq("status", "falhou").limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VARIAVEL = /^[\w.]{1,100}$/;
const temControles = (valor: string) => [...valor].some((letra) => letra.charCodeAt(0) < 32 || letra.charCodeAt(0) === 127);
const objeto = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function normalizarDestinatarioEmail(valor: unknown): string | null {
  if (typeof valor !== "string") return null;
  const email = valor.trim().toLowerCase();
  if (email.length > 254 || temControles(email)) return null;
  const [local, dominio, extra] = email.split("@");
  if (extra !== undefined || !local || local.length > 64 || !dominio || !dominio.includes(".")) return null;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")) return null;
  if (!dominio.split(".").every((parte) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(parte))) return null;
  return email;
}

function conteudoEmailLegivel(html: string): boolean {
  // Modelos antigos podem ser fragmentos HTML. Exigir html/body descartaria
  // e-mails já válidos; o necessário é uma mensagem legível, e não só CSS vazio.
  const corpo = html.replace(/<(script|style|head)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const texto = corpo
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "")
    .replace(/&(?:nbsp|#160|#x0*a0);/gi, " ").trim();
  // Imagem é conteúdo, com ou sem `alt` (06/11/2026): e-mail só de imagens é legítimo e NÃO pode
  // ser barrado — a regra anterior exigia `alt` preenchido e ignorou 20.770 pessoas do fluxo
  // Tortuga (4 imagens, `alt=""`). Só o e-mail VAZIO (sem texto e sem nenhuma imagem) é recusado.
  return !!texto || /<img\b[^>]*\bsrc\s*=\s*["']?\s*[^\s"'>]/i.test(corpo);
}

/** `exigirValor = false` (fluxo/automação): variável sem valor sai em branco, não invalida. */
function validarModelo(modelo: string, variaveis: Record<string, string>, permiteDescadastro: boolean, exigirValor: boolean): boolean {
  let valido = true;
  // `{{x | fallback:"…"}}` vale mesmo sem valor: o renderizador usa o texto do fallback.
  const restante = modelo.replace(VARIAVEL_MODELO, (_token, chave: string, fbAspas?: string, fbEntidade?: string) => {
    if (chave === "descadastro_url") {
      if (!permiteDescadastro) valido = false;
    } else if (exigirValor && fbAspas === undefined && fbEntidade === undefined
      && (!Object.hasOwn(variaveis, chave) || !variaveis[chave].trim())) valido = false;
    return "";
  });
  return valido && !/\{\{|\}\}|\{webhook=/i.test(semEstilo(restante));
}

export async function chaveReserva(namespace: string, partes: string[], email: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([namespace, ...partes, email]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * O toque da cadência por pós (T1) saía no MESMO segundo do "Cadastro recebido" (24/12/2026):
 * as duas ações estão na mesma integração e o webhook manda tudo na hora. O toque agora vai para
 * a fila dos e-mails automáticos (`crm_fluxo_email_envios`, origem `webhook`) com
 * `disponivel_em` = agora + 60 min; o `crm-fluxo-email` manda com o mesmo núcleo do envio. O
 * cadastro recebido (e qualquer modelo fora de `crm_cadencia_email_modelos`) segue imediato.
 *
 * A chave da fila é a MESMA da reserva do webhook (integração, ação, e-mail): uma vez por endereço,
 * como antes. As variáveis do payload são resolvidas aqui, porque a fila não guarda o payload.
 * `null` = não adia (não é toque, faltou dado ou a fila falhou): o envio imediato decide, como sempre.
 *
 * `params.enviar_em` (29/12/2026, lembrete da aula): hora certa em ISO, em geral `{webhook=aula_lembrete_em}`. Vale para
 * qualquer modelo e NUNCA cai no envio imediato: hora passada ou inválida é ignorada, fila fora do ar é erro.
 */
export const ATRASO_TOQUE_CADENCIA_MIN = 60;

export interface DependenciasAgendarToque {
  carregarLead(id: string): Promise<LeadEmail | null>;
  ehToqueDaCadencia(templateId: string): Promise<boolean>;
  /** A chave já foi reservada pelo envio imediato (`crm_webhook_email_envios`). */
  jaReservado(chave: string): Promise<boolean>;
  /** true = inseriu; false = a chave já estava na fila. */
  enfileirar(linha: {
    origem: "webhook"; automacao_id: string; chave: string; acao_ref: string; lead_id: string;
    oportunidade_id: string | null; params: Record<string, unknown>; disponivel_em: string;
  }): Promise<boolean>;
  resolverVariavel(modelo: string, dados: unknown): string;
}

export async function agendarToqueDaCadencia(entrada: {
  integrationId: string;
  acao: { id?: unknown; params?: unknown };
  leadId: string | null;
  oportunidadeId: string | null;
  dados: unknown;
}, deps: DependenciasAgendarToque, agora: Date = new Date()): Promise<ResultadoAcaoEmail | null> {
  const acaoId = typeof entrada.acao.id === "string" ? entrada.acao.id.trim() : "";
  const params = entrada.acao.params;
  if (!acaoId || !entrada.leadId || !UUID.test(entrada.leadId) || !UUID.test(entrada.integrationId)
    || !objeto(params) || typeof params.template_id !== "string" || !UUID.test(params.template_id)) return null;
  const { enviar_em: marcado, ...semHora } = params;
  const hora = typeof marcado === "string" && marcado.trim() ? new Date(deps.resolverVariavel(marcado, entrada.dados)) : null;
  if (hora && !(hora.getTime() > agora.getTime())) return { acao_id: acaoId, status: "ignorado", motivo: "hora_do_envio_passou" };
  try {
    if (!hora && !(await deps.ehToqueDaCadencia(params.template_id))) return null;
    const email = normalizarDestinatarioEmail((await deps.carregarLead(entrada.leadId))?.email);
    if (!email) return null;
    const chave = await chaveReserva("crm-webhook-email/v1", [entrada.integrationId, acaoId], email);
    const resultado = (status: ResultadoAcaoEmail["status"], motivo: string): ResultadoAcaoEmail => ({ acao_id: acaoId, status, motivo });
    if (await deps.jaReservado(chave)) return resultado("duplicado", "acao_ja_reservada");
    const variaveis: Record<string, unknown> = {};
    if (objeto(params.variaveis)) {
      for (const [k, modelo] of Object.entries(params.variaveis)) {
        variaveis[k] = typeof modelo === "string" ? deps.resolverVariavel(modelo, entrada.dados) : modelo;
      }
    }
    const inseriu = await deps.enfileirar({
      origem: "webhook", automacao_id: entrada.integrationId, chave, acao_ref: acaoId, lead_id: entrada.leadId,
      oportunidade_id: entrada.oportunidadeId, params: { ...semHora, variaveis },
      disponivel_em: (hora ?? new Date(agora.getTime() + ATRASO_TOQUE_CADENCIA_MIN * 60_000)).toISOString(),
    });
    return inseriu ? resultado("agendado", hora ? "agendado_para_a_hora" : "toque_da_cadencia_em_60_min") : resultado("duplicado", "acao_ja_reservada");
  } catch {
    return hora ? { acao_id: acaoId, status: "erro", motivo: "agendamento_falhou" } : null;
  }
}

/** Falhas desta ação nunca derrubam o cadastro nem as outras ações da integração. */
export async function executarAcaoEmail(entrada: {
  integrationId: string;
  acao: { id?: unknown; params?: unknown };
  leadId: string | null;
  dados: unknown;
}, deps: DependenciasAcaoEmail): Promise<ResultadoAcaoEmail> {
  return await executarEnvioModeloEmail({
    contexto: { tipo: "webhook", id: entrada.integrationId, namespace: "crm-webhook-email/v1", partesChave: [entrada.integrationId] },
    acao: entrada.acao, leadId: entrada.leadId, dados: entrada.dados,
  }, {
    ...deps,
    reservar: (r) => deps.reservar({
      chave: r.chave, integration_id: r.contexto_id, acao_id: r.acao_id, lead_id: r.lead_id,
      template_id: r.template_id, remetente_id: r.remetente_id,
    }),
  });
}

/**
 * O envio de um modelo ao e-mail salvo do contato — núcleo comum a webhook e fluxo.
 * Valida tudo ANTES de reservar; reserva ANTES de enviar; nunca repete o incerto.
 */
export async function executarEnvioModeloEmail(entrada: {
  contexto: ContextoEnvioModelo;
  acao: { id?: unknown; params?: unknown };
  leadId: string | null;
  dados: unknown;
}, deps: DependenciasEnvioModelo): Promise<ResultadoAcaoEmail> {
  const { contexto } = entrada;
  const acaoId = typeof entrada.acao.id === "string" ? entrada.acao.id.trim() : "";
  const resultado = (status: ResultadoAcaoEmail["status"], motivo?: string): ResultadoAcaoEmail => ({
    acao_id: acaoId || null, status, ...(motivo ? { motivo } : {}),
  });
  if (!acaoId || acaoId.length > 200 || temControles(acaoId)) return resultado("ignorado", "acao_invalida");
  if (!UUID.test(contexto.id) || !entrada.leadId || !UUID.test(entrada.leadId)) return resultado("ignorado", "contato_indisponivel");
  const params = entrada.acao.params;
  if (!objeto(params) || typeof params.template_id !== "string" || !UUID.test(params.template_id)
    || typeof params.remetente_id !== "string" || !UUID.test(params.remetente_id)) return resultado("ignorado", "configuracao_incompleta");
  if (params.variaveis !== undefined && !objeto(params.variaveis)) return resultado("ignorado", "variaveis_invalidas");

  let chave: string;
  let payload: PayloadEmailWebhook;
  try {
    // A consulta é executada depois das ações de edição: e-mail recebido no payload
    // não pode substituir um endereço já salvo, nem escolher template/remetente.
    const lead = await deps.carregarLead(entrada.leadId);
    const email = normalizarDestinatarioEmail(lead?.email);
    if (!lead || !email) return resultado("ignorado", "contato_sem_email_valido");
    const [template, remetente] = await Promise.all([
      deps.carregarTemplate(params.template_id), deps.carregarRemetente(params.remetente_id),
    ]);
    if (!template?.ativo) return resultado("ignorado", "template_indisponivel");
    if (!remetente?.ativo || !["resend", "ses"].includes(remetente.provider) || !remetente.dominio_verificado) {
      return resultado("ignorado", "remetente_indisponivel");
    }
    if (!template.assunto?.trim() || typeof template.corpo_html !== "string" || !conteudoEmailLegivel(template.corpo_html)) {
      return resultado("ignorado", "template_incompleto");
    }
    const nome = String(lead.nome ?? "").trim();
    const primeiroNome = nome.split(/\s+/)[0] ?? "";
    const telefone = String(lead.whatsapp ?? "");
    const curso = String(lead.curso_interesse ?? "");
    // Os nomes com ponto são o catálogo aninhado do editor de modelos ({{contato.primeiro_nome}});
    // espelham VARIAVEIS_EMAIL_AUTOMATICAS do front (webhookEmail.ts). Valor mapeado ganha.
    const variaveis: Record<string, string> = Object.assign(Object.create(null), {
      nome, primeiro_nome: primeiroNome, email, telefone, curso,
      "contato.nome": nome, "contato.primeiro_nome": primeiroNome, "contato.email": email,
      "contato.telefone": telefone, "curso.nome": curso,
    });
    // Links pessoais: só o endereço https assinado pelo banco entra. Falhou ou não veio, o
    // modelo usa o fallback dele (agenda geral, PDF do cronograma) — o e-mail não deixa de sair.
    if (deps.linksPessoais
      && [template.assunto, template.corpo_html, template.corpo_texto ?? ""].some((texto) => USA_LINK_PESSOAL.test(texto))) {
      try {
        const links = await deps.linksPessoais(lead.id, params.template_id);
        for (const [nomeLink, endereco] of Object.entries(objeto(links) ? links : {})) {
          if (typeof endereco !== "string") continue;
          const doToque = formatoDoToque(nomeLink);
          if (doToque) {
            if (doToque.test(endereco)) variaveis[nomeLink] = endereco;
            continue;
          }
          if (VARIAVEL_LINK_PESSOAL.test(nomeLink)
            && /^https:\/\/[^\s"'<>{}]{1,600}$/.test(endereco)
            && linkPessoalBemUsado(nomeLink, template)) variaveis[nomeLink] = endereco;
        }
      } catch {
        /* sem link pessoal: vale o fallback do modelo */
      }
    }
    // Fluxo/automação: a regra de quem recebe é do fluxo — dado que faltar sai em branco.
    const emBranco = variavelSemValorSaiEmBranco(contexto.tipo);
    const mapeadas = params.variaveis ?? {};
    if (Object.keys(mapeadas).length > 100) return resultado("ignorado", "variaveis_invalidas");
    // Variável com fallback no modelo: valor mapeado que resolve vazio (ex.: {primeiro_nome}
    // de contato sem nome) cai no fallback em vez de barrar o envio.
    const comFallback = new Set<string>();
    for (const texto of [template.assunto, template.corpo_html, template.corpo_texto ?? ""]) {
      for (const m of texto.matchAll(VARIAVEL_MODELO)) if (m[2] !== undefined || m[3] !== undefined) comFallback.add(m[1]);
    }
    for (const [chaveVariavel, modelo] of Object.entries(mapeadas)) {
      // Nome reservado, como `descadastro_url`: o link pessoal é do sistema. Valor mapeado para
      // ele (inclusive vindo do payload público de uma página de captação) é ignorado — senão um
      // endereço escolhido por terceiros sairia num e-mail assinado pela casa, ou um valor vazio
      // apagaria o link do contato.
      // Idem o número do toque (`link_whatsapp`, `whatsapp_numero`): quem diz é o fluxo do funil.
      if (variavelDoSistema(chaveVariavel)) continue;
      if (!VARIAVEL.test(chaveVariavel) || ["descadastro_url", "__proto__", "prototype", "constructor"].includes(chaveVariavel)
        || typeof modelo !== "string" || modelo.length > 10_000) return resultado("ignorado", "variaveis_invalidas");
      // Resolver o texto inteiro sem validar cada token mascararia "Olá {ausente}".
      const tokenVazio = (modelo.match(/\{webhook=[^}]+\}/g) ?? []).some((token) => !deps.resolverVariavel(token, entrada.dados).trim());
      const valor = deps.resolverVariavel(modelo, entrada.dados);
      if (/\{webhook=|\{\{|\}\}/i.test(valor)) return resultado("ignorado", "variavel_ausente");
      if (tokenVazio || !valor.trim()) {
        // Com fallback no modelo, o valor que resolveu vazio cede a vez ao fallback — inclusive
        // quando a variável tem valor automático do contato: `{primeiro_nome_limpo}` recusa
        // "teste" ou "MV 123", e antes o e-mail saía com essa 1ª palavra crua em vez do "Olá"
        // do modelo (27/11/2026).
        if (comFallback.has(chaveVariavel)) { variaveis[chaveVariavel] = ""; continue; }
        if (emBranco) continue;
        return resultado("ignorado", "variavel_ausente");
      }
      if (valor.length > 10_000) return resultado("ignorado", "variaveis_invalidas");
      variaveis[chaveVariavel] = valor;
    }
    if (Object.values(variaveis).some((v) => /\{webhook=|\{\{|\}\}/i.test(v))) return resultado("ignorado", "variavel_ausente");
    if (!validarModelo(template.assunto, variaveis, false, !emBranco) || !validarModelo(template.corpo_html, variaveis, true, !emBranco)
      || !validarModelo(template.corpo_texto ?? "", variaveis, true, !emBranco)) return resultado("ignorado", "variavel_ausente");
    const assunto = template.assunto.replace(VARIAVEL_MODELO, (_m, k: string, fbAspas?: string, fbEntidade?: string) =>
      variaveis[k]?.trim() ? variaveis[k] : fbAspas ?? fbEntidade ?? "");
    if (temControles(assunto)) return resultado("ignorado", "assunto_invalido");
    try {
      // A mesma regra roda novamente no motor de envio, preservando template_id
      // no histórico. Aqui impede consumir uma reserva com HTML/links inválidos.
      renderizarEmailWebhook({ assunto: template.assunto, corpoHtml: template.corpo_html,
        corpoTexto: template.corpo_texto, variaveis, semValorEmBranco: emBranco });
    } catch {
      return resultado("ignorado", "template_invalido");
    }

    // Leads que dividem o mesmo e-mail rodam cada um o seu fluxo: sem isto o mesmo
    // endereço recebia o mesmo modelo 17–23 vezes (25/11/2026).
    // `repetir_modelo` (29/12/2026): e-mail da aula, um por aula. Duas inscrições no mesmo dia são dois e-mails;
    // a chave única (ficha + ação + endereço) continua impedindo repetir o da mesma aula.
    if (params.repetir_modelo !== true && await deps.enviadoNas24h(params.template_id, email)) return resultado("duplicado", "mesmo_modelo_24h");
    chave = await chaveReserva(contexto.namespace, [...contexto.partesChave, acaoId], email);
    payload = {
      template_id: params.template_id, remetente_id: params.remetente_id,
      destinatario_email: email, destinatario_nome: nome, variaveis,
      contexto_tipo: contexto.tipo, contexto_id: contexto.id,
      idempotencia_key: `${contexto.namespace}/${chave}`,
    };
    const inseriu = await deps.reservar({
      chave, contexto_id: contexto.id, acao_id: acaoId, lead_id: lead.id,
      template_id: params.template_id, remetente_id: params.remetente_id,
    });
    if (!inseriu) return resultado("duplicado", "acao_ja_reservada");
  } catch {
    return resultado("erro", "consulta_ou_reserva_falhou");
  }

  let final: ResultadoAcaoEmail;
  try {
    const resposta = await deps.enviar(payload);
    const corpo = objeto(resposta.corpo) ? resposta.corpo : {};
    // HTTP 200 pode significar supressão ou dedup; só aceitação expressa é envio.
    if (resposta.ok && corpo.suprimido === true) {
      final = resultado("suprimido", MOTIVOS_PROPRIOS.find((m) => m === corpo.motivo) ?? "destinatario_suprimido");
    }
    else if (corpo.duplicado === true) final = resultado("duplicado", "envio_ja_registrado");
    else if (resposta.ok && corpo.ok === true && typeof corpo.log_id === "string" && UUID.test(corpo.log_id)) {
      final = { ...resultado("enviado"), log_id: corpo.log_id };
    } else final = resultado("erro", resposta.ok ? "resposta_invalida" : "envio_recusado");
    const logId = corpo.log_id ?? corpo.id;
    if (!final.log_id && typeof logId === "string" && UUID.test(logId)) final.log_id = logId;
  } catch {
    final = resultado("erro", "resultado_desconhecido");
  }
  try {
    await deps.finalizar(chave, final);
  } catch {
    // A reserva continua bloqueando novo envio. O log da captação mostra o estado
    // conhecido, sem transformar aceitação do provedor em autorização de repetição.
    final = { ...final, motivo: "registro_resultado_pendente" };
  }
  return final;
}
