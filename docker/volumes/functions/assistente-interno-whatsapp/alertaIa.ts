// Alerta de IA sem crédito / chave morta (23/09/2026). Régua PURA: sem Deno, sem banco, sem
// rede — o tick (alertaIaTick.ts) busca os dados e envia; aqui só se decide O QUE e QUANDO.
//
// Por que existe: o João (crm-agente-sdr) ficou sem crédito da Anthropic 3 vezes em 9 dias
// (14/09: 319 rodadas mortas, 17/09: 158, 22/09: 867) e ninguém foi avisado: os leads ficaram
// horas no vácuo até alguém estranhar. A falha já estava gravada em crm_agente_sdr_eventos.erro
// ("Anthropic: HTTP 400: ... credit balance is too low ..."); faltava alguém olhar.
//
// Falha que NÃO se cura sozinha (sem crédito/quota, chave inválida, conta bloqueada) alerta com
// 1 na janela. Sobrecarga e rate limit (429 sem quota, 5xx, 529) só alertam em RAJADA
// (LIMIAR_SOBRECARGA): falha isolada passa sozinha e alerta que grita sem motivo vira ruído.
// A rajada entrou em 30/11/2026: 15–16/11 (~12 h, até 63 leads por janela) e 25/11 (151 rodadas)
// foram 429 da OpenAI e ninguém soube. Em 30 dias, fora desses apagões, o máximo foi 9 em 10 min.

export type ProvedorIa = "anthropic" | "openai" | "deepseek";
export type MotivoIa = "sem_credito" | "chave_invalida" | "conta_bloqueada" | "sobrecarga";

/** Janela olhada a cada tick. O cron roda a cada 2 min; 10 min cobre tick perdido. */
export const JANELA_MIN = 10;
/**
 * Falhas na janela para disparar. Crédito zerado é determinístico: 1 já é certeza. Era 2 até 29/12/2026,
 * mas canal de pouco movimento não junta 2: em 19/12 o aluno e o RH falharam 8 vezes, nunca 2 em 10 min.
 */
export const LIMIAR_FALHAS = 1;
/** Sobrecarga/rate limit só alerta em rajada: 10 na janela (ver o porquê no topo). */
export const LIMIAR_SOBRECARGA = 10;
/** Enquanto continuar falhando, no máximo 1 mensagem por provedor a cada 60 min. */
export const REPETIR_MIN = 60;
/** Lembrete quando só falha IA que não atende lead: o robô da ficha tenta dia e noite e lembraria de hora em hora. */
export const REPETIR_SEM_LEAD_MIN = 6 * 60;
/** Estado "falhando" sem nenhuma falha nova por 24 h é esquecido em silêncio (provedor desligado). */
export const ESQUECER_MIN = 24 * 60;

const NOME: Record<ProvedorIa, string> = { anthropic: "Anthropic (Claude)", openai: "OpenAI", deepseek: "DeepSeek" };
const MOTIVO_TXT: Record<MotivoIa, string> = {
  sem_credito: "sem crédito / quota esgotada",
  chave_invalida: "chave de API inválida ou revogada",
  conta_bloqueada: "conta ou organização bloqueada",
  sobrecarga: "provedor sobrecarregado ou limite de uso (erro 429/5xx em rajada)",
};
const ONDE_RESOLVER: Record<ProvedorIa, string> = {
  anthropic: "console.anthropic.com → Settings → Billing (recarregar crédito) / API Keys",
  openai: "platform.openai.com → Settings → Billing / API keys",
  deepseek: "platform.deepseek.com → Top up / API keys",
};
const ONDE_VER_SOBRECARGA: Record<ProvedorIa, string> = {
  anthropic: "status.anthropic.com e console.anthropic.com → Settings → Limits",
  openai: "status.openai.com e platform.openai.com → Settings → Limits",
  deepseek: "status.deepseek.com e platform.deepseek.com",
};
const JOAO = "João (Agente SDR)";
const CHAT = "chat do site";
const MIMOSA = "Mimosa";
const ALUNO = "IA do aluno";
const RH = "IA do RH";
const FICHA = "robô da ficha";
const LEADS_SEM_RESPOSTA = "Os leads estão ficando SEM resposta.";
const EFEITO: Record<string, string> = {
  [JOAO]: LEADS_SEM_RESPOSTA,
  [CHAT]: LEADS_SEM_RESPOSTA,
  [MIMOSA]: "A Mimosa está devolvendo erro para quem usa.",
  [ALUNO]: "Os alunos estão ficando SEM resposta da IA.",
  [RH]: "Os candidatos estão ficando SEM resposta da IA.",
  [FICHA]: "A ficha dos leads parou de atualizar.",
};
const POR_PREFIXO: Record<string, string> = { webchat: CHAT, mimosa: MIMOSA, aluno: ALUNO, rh: RH, ficha: FICHA };
/** Quem falhou, pelo prefixo do remotejid (sem prefixo = conversa do João no WhatsApp). */
const origemDoJid = (jid: string | null): string => POR_PREFIXO[jid?.split(":")[0] ?? ""] ?? JOAO;

/** De quanto em quanto tempo lembrar, conforme quem está falhando agora. */
export const repetirMin = (f: ResumoFalhas): number =>
  f.origens.every((o) => o === ALUNO || o === RH || o === FICHA) ? REPETIR_SEM_LEAD_MIN : REPETIR_MIN;

/**
 * Lê o texto de erro que o crm-agente-sdr grava (agente.ts: `${provedor}: HTTP <status>: <corpo>`)
 * e diz se é falha de cobrança/chave. `null` = outro erro (não alerta).
 */
export function classificarErroIa(erro: string | null | undefined): { provedor: ProvedorIa; motivo: MotivoIa } | null {
  const t = String(erro ?? "");
  let provedor: ProvedorIa | null = null;
  if (/^\s*Anthropic:/i.test(t)) provedor = "anthropic";
  else if (/^\s*OpenAI:/i.test(t)) provedor = "openai";
  else if (/^\s*deepseek:/i.test(t)) provedor = "deepseek";
  if (!provedor) return null;

  if (/credit balance is too low|insufficient_quota|exceeded your current quota|billing_hard_limit|insufficient balance/i.test(t)
    || (provedor === "deepseek" && /HTTP 402/.test(t))) {
    return { provedor, motivo: "sem_credito" };
  }
  if (/HTTP 401|authentication_error|invalid[_ ]api[_ -]key|invalid x-api-key|incorrect api key/i.test(t)) {
    return { provedor, motivo: "chave_invalida" };
  }
  if (/HTTP 403/.test(t) && /permission_error|account_deactivated|organization.*(disabled|deactivated)|access_terminated/i.test(t)) {
    return { provedor, motivo: "conta_bloqueada" };
  }
  if (/HTTP (429|5\d\d)\b/.test(t)) return { provedor, motivo: "sobrecarga" };
  return null;
}

export interface EventoErro { erro: string | null; remotejid: string | null; criado_em: string }
export interface ResumoFalhas {
  provedor: ProvedorIa;
  motivo: MotivoIa;
  n: number;
  leads: number;
  primeira: string;
  ultima: string;
  /** Quem falhou: "João (Agente SDR)", "chat do site", "Mimosa". */
  origens: string[];
}

/** Agrupa os erros da janela por provedor. O motivo é o mais frequente (empate: o mais recente). */
/**
 * Falhas do chat do site (webchat_sessoes.falhas, gravadas pelo webchat_ia_publicar) no formato
 * dos eventos do SDR. Existe porque o chat roda na Anthropic e o João do WhatsApp em outro
 * provedor: o chat ficou 3 dias sem crédito (14 a 16/11/2026) e este alerta não viu.
 */
export function falhasDoChat(sessoes: { id: string; falhas: unknown }[], desde: string): EventoErro[] {
  const limite = Date.parse(desde);
  const out: EventoErro[] = [];
  for (const s of sessoes) {
    for (const f of Array.isArray(s.falhas) ? s.falhas : []) {
      const em = Date.parse(String(f?.em ?? ""));
      if (!(em >= limite)) continue;
      out.push({ erro: String(f?.erro ?? ""), remotejid: `webchat:${s.id}`, criado_em: new Date(em).toISOString() });
    }
  }
  return out;
}

/**
 * Falhas da Mimosa (mimosa_vendas_uso), no formato dos eventos do SDR. A Mimosa grava o erro do
 * SDK sem o nome do provedor ("400 {…credit balance is too low…}"); o provedor sai do modelo.
 * Existe porque o crédito da Anthropic acabou em 29/10, 09/11 e 16/11/2026 e só a Mimosa sentiu
 * (o João já roda na OpenAI). "cancelado" (o usuário parou) não vira falha.
 */
export function falhasDaMimosa(linhas: { erro: string | null; modelo: string | null; conversa_id: string | null; iniciado_em: string }[]): EventoErro[] {
  const out: EventoErro[] = [];
  for (const l of linhas) {
    if (!l.erro || !/^\s*claude/i.test(l.modelo ?? "")) continue;
    out.push({ erro: `Anthropic: HTTP ${l.erro}`, remotejid: `mimosa:${l.conversa_id ?? "?"}`, criado_em: l.iniciado_em });
  }
  return out;
}

/** Falhas das IAs do aluno e do RH (onb_agente_eventos, rh_agente_eventos): o motivo já vem "Anthropic: HTTP <status>: <corpo>". */
export function falhasDeAgente(
  quem: "aluno" | "rh",
  linhas: { telefone: string | null; detalhe: { motivo?: string } | null; criada_em: string }[],
): EventoErro[] {
  return linhas.map((l) => ({ erro: l.detalhe?.motivo ?? null, remotejid: `${quem}:${l.telefone ?? "?"}`, criado_em: l.criada_em }));
}

const ERRO_DA_FICHA: Record<string, string> = {
  SEM_CREDITO: "Anthropic: HTTP 400: credit balance is too low",
  CHAVE_RECUSADA: "Anthropic: HTTP 401",
};
/** O robô da ficha guarda só o código da última falha (crm_ficha_extracao_config), sem o corpo do erro. */
export function falhaDaFicha(cfg: { falha_codigo: string | null; falha_em: string | null } | null, desde: string): EventoErro[] {
  const erro = ERRO_DA_FICHA[cfg?.falha_codigo ?? ""];
  if (!erro || !cfg?.falha_em || Date.parse(cfg.falha_em) < Date.parse(desde)) return [];
  return [{ erro, remotejid: "ficha:robo", criado_em: cfg.falha_em }];
}

type Acumulado = { n: number; jids: Set<string>; primeira: string; ultima: string; motivos: Map<MotivoIa, number>; motivoUltimo: MotivoIa; origens: Set<string> };

/**
 * Agrupa os erros da janela por provedor. Falha grave (crédito, chave, conta) tem prioridade:
 * havendo alguma, o resumo conta SÓ as graves (igual a antes da sobrecarga existir) e o motivo é
 * o mais frequente entre elas (empate: o mais recente). Sem grave, o resumo é da sobrecarga.
 */
export function resumirFalhas(eventos: EventoErro[]): Map<ProvedorIa, ResumoFalhas> {
  const graves = new Map<ProvedorIa, Acumulado>();
  const sobrecarga = new Map<ProvedorIa, Acumulado>();
  for (const ev of eventos) {
    const c = classificarErroIa(ev.erro);
    if (!c) continue;
    const acc = c.motivo === "sobrecarga" ? sobrecarga : graves;
    let a = acc.get(c.provedor);
    if (!a) {
      a = { n: 0, jids: new Set(), primeira: ev.criado_em, ultima: ev.criado_em, motivos: new Map(), motivoUltimo: c.motivo, origens: new Set() };
      acc.set(c.provedor, a);
    }
    a.n++;
    if (ev.remotejid) a.jids.add(ev.remotejid);
    a.origens.add(origemDoJid(ev.remotejid));
    if (ev.criado_em < a.primeira) a.primeira = ev.criado_em;
    if (ev.criado_em >= a.ultima) { a.ultima = ev.criado_em; a.motivoUltimo = c.motivo; }
    a.motivos.set(c.motivo, (a.motivos.get(c.motivo) ?? 0) + 1);
  }
  const out = new Map<ProvedorIa, ResumoFalhas>();
  for (const provedor of new Set([...graves.keys(), ...sobrecarga.keys()])) {
    const a = graves.get(provedor) ?? sobrecarga.get(provedor)!;
    let motivo = a.motivoUltimo;
    let max = a.motivos.get(motivo) ?? 0;
    for (const [m, q] of a.motivos) if (q > max) { motivo = m; max = q; }
    out.set(provedor, {
      provedor, motivo, n: a.n, leads: a.jids.size, primeira: a.primeira, ultima: a.ultima, origens: [...a.origens].sort(),
    });
  }
  return out;
}

export interface EstadoIa {
  provedor: string;
  falhando_desde: string | null;
  ultima_falha_em: string | null;
  ultimo_alerta_em: string | null;
}

export type AcaoIa = "alertar" | "lembrar" | "voltou" | "esquecer" | "nada";

/**
 * Decide o que fazer com UM provedor neste tick.
 *  · falhas ≥ limiar e sem alerta há repetirMin → "alertar" (1º do apagão) ou "lembrar";
 *  · estava falhando, zero falhas na janela e houve chamada BEM-SUCEDIDA depois da última
 *    falha → "voltou" (sem sucesso não se afirma nada: de madrugada não há tráfego);
 *  · estava falhando e nada acontece há ESQUECER_MIN → "esquecer" (limpa sem mensagem).
 */
export function decidirAcao(opts: {
  falhas: ResumoFalhas | undefined;
  estado: EstadoIa | undefined;
  ultimoSucesso: string | null;
  agora: number;
}): AcaoIa {
  const { falhas, estado, ultimoSucesso, agora } = opts;
  if (falhas && falhas.n >= (falhas.motivo === "sobrecarga" ? LIMIAR_SOBRECARGA : LIMIAR_FALHAS)) {
    const ult = estado?.ultimo_alerta_em ? new Date(estado.ultimo_alerta_em).getTime() : null;
    if (ult !== null && agora - ult < repetirMin(falhas) * 60000) return "nada";
    return estado?.falhando_desde ? "lembrar" : "alertar";
  }
  if (!estado?.falhando_desde || falhas) return "nada";
  const ultimaFalha = estado.ultima_falha_em ?? estado.falhando_desde;
  if (ultimoSucesso && ultimoSucesso > ultimaFalha) return "voltou";
  if (agora - new Date(ultimaFalha).getTime() >= ESQUECER_MIN * 60000) return "esquecer";
  return "nada";
}

// Brasília = UTC-3 sem horário de verão desde 2019 (mesma conta do entrevistas.ts).
export function horaSP(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 3600 * 1000);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")} ${d.toISOString().slice(11, 16)}`;
}

export function duracao(deIso: string, ateIso: string): string {
  const min = Math.max(0, Math.round((new Date(ateIso).getTime() - new Date(deIso).getTime()) / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h${String(m).padStart(2, "0")}` : `${h}h`;
}

/** Texto do alerta. Nunca inclui o corpo do erro: o 401 da OpenAI traz a chave mascarada. */
export function textoAlerta(f: ResumoFalhas, falhandoDesde: string | null, lembrete: boolean): string {
  const desde = falhandoDesde ?? f.primeira;
  const titulo = lembrete ? `⚠️ *IA AINDA FORA — ${NOME[f.provedor]}*` : `🚨 *IA FORA DO AR — ${NOME[f.provedor]}*`;
  const quem = f.origens.join(", ");
  const efeito = [...new Set(f.origens.map((o) => EFEITO[o]))].join(" ");
  const contato = f.origens.some((o) => EFEITO[o] === LEADS_SEM_RESPOSTA) ? "lead" : "conversa";
  const sobrecarga = f.motivo === "sobrecarga";
  return [
    titulo,
    `Motivo: ${MOTIVO_TXT[f.motivo]}.`,
    `Falhando desde ${horaSP(desde)} (${quem}): ${f.n} falha${f.n === 1 ? "" : "s"} em ${f.leads} ${contato}${f.leads === 1 ? "" : "s"} nos últimos ${JANELA_MIN} min. ${efeito}`,
    sobrecarga ? `Ver: ${ONDE_VER_SOBRECARGA[f.provedor]}.` : `Resolver em: ${ONDE_RESOLVER[f.provedor]}.`,
    sobrecarga ? `Costuma passar sozinho; se durar, avaliar outro modelo ou provedor.` : `O crédito é da conta inteira: outras IAs do sistema também param.`,
    `Novo aviso em ${repetirMin(f) / 60} h se continuar; aviso quando voltar.`,
  ].join("\n");
}

export function textoVoltou(provedor: ProvedorIa, falhandoDesde: string, ultimaFalha: string, total: number | null, leads: number | null): string {
  // Só o João entra nesta conta: apagão que não pegou o João vem com 0 e fica sem número.
  const numeros = total
    ? ` ${total} rodada${total === 1 ? "" : "s"} morreram${leads !== null ? ` em ${leads} lead${leads === 1 ? "" : "s"}` : ""}.`
    : "";
  return [
    `✅ *IA VOLTOU — ${NOME[provedor]}*`,
    `A IA voltou a responder. Ficou fora de ${horaSP(falhandoDesde)} a ${horaSP(ultimaFalha)} (${duracao(falhandoDesde, ultimaFalha)}).${numeros}`,
    `Quem escreveu nesse intervalo NÃO é resgatado sozinho: ver "Quando a IA cai" em docs/IA e Copilotos.md antes de qualquer replay.`,
  ].join("\n");
}

/** Telefone para envio (55 + DDD + número). `null` = vazio, placeholder (000…) ou implausível. */
export function telefoneParaEnvio(raw: string | null | undefined): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (!d || /^(\d)\1+$/.test(d)) return null;
  d = d.replace(/^0+/, "");
  if (d.length >= 12 && d.startsWith("55")) d = d.slice(2);
  if (d.length < 10 || d.length > 11) return null;
  if (Number(d.slice(0, 2)) < 11) return null;
  return `55${d}`;
}
