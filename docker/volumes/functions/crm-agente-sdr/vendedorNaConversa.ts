// Duas vozes (01/12/2026, plano IA SDR): em 7 dias, 17% das conversas com vendedor tiveram IA e vendedor
// falando com o lead com até 3 min de diferença. A pausa "atendente em conversa" (respostaAutomatica.ts) só
// vale com 2 falas na memória, e o "vendedor respondeu antes" (historico.ts) olha a ORDEM da memória, onde a
// fala do lead entra depois da do vendedor. Aqui vale o HORÁRIO real, em crm_whatsapp_messages, que também
// tem figurinha, documento e outra conexão (a memória não tem).
//  · vendedorRespondeuOLead: no começo da rodada, a equipe já respondeu a última mensagem do lead → IA quieta.
//    Disparo em massa do vendedor vem ANTES da resposta do lead, então não cala a IA (caso Welinton, 16/10).
//  · equipeEmConversa: a equipe respondeu o lead nos últimos 15 min → IA quieta (parte 2).
//  · equipeFalouDesde: antes de enviar, a equipe falou enquanto a IA escrevia → a fala da IA não sai.
import { phoneVariants } from './conta.ts';

type Mensagem = { direcao?: string | null; tipo?: string | null; metadata?: { origem?: string | null; em_lote?: boolean | null } | null; status_entrega?: string | null; created_at?: string | null };
type Consulta = PromiseLike<{ data: unknown; error: unknown }> & {
  in: (coluna: string, valores: string[]) => Consulta;
  gte: (coluna: string, valor: string) => Consulta;
  order: (coluna: string, opcoes: { ascending: boolean }) => Consulta;
  limit: (quantidade: number) => Consulta;
};
type Banco = { from: (tabela: string) => { select: (colunas: string) => unknown } };

const JANELA_MS = 2 * 3600_000;
const daEquipe = (m: Mensagem) => m.direcao === 'outbound' && m.metadata?.origem === 'humano' && m.status_entrega !== 'failed';
const quando = (m: Mensagem) => Date.parse(String(m.created_at ?? ''));

/** Da mais nova para a mais antiga. A equipe respondeu depois da última mensagem do lead? */
export function vendedorRespondeuOLead(mensagens: readonly Mensagem[]): boolean {
  const lead = mensagens.find((m) => m.direcao === 'inbound');
  const equipe = mensagens.find(daEquipe);
  return Boolean(lead && equipe) && quando(equipe!) > quando(lead!);
}

export function equipeFalouDesdeEm(mensagens: readonly Mensagem[], desdeMs: number): boolean {
  return mensagens.some((m) => daEquipe(m) && quando(m) > desdeMs);
}

/**
 * Parte 2 (01/12/2026): a equipe está NA conversa = respondeu o lead (houve mensagem dele até 60 min antes) nos
 * últimos `minutos`. Mesmo que o lead já tenha respondido de volta, a vez é da equipe (24 h: 60 de 612 rodadas,
 * ex.: vendedora manda áudio, lead "então blz", IA pergunta a colação por cima). Disparo em massa não conta: não
 * responde nada do lead.
 */
export function equipeEmConversa(mensagens: readonly Mensagem[], agora: number, minutos = 15): boolean {
  return mensagens.some((m) => daEquipe(m) && agora - quando(m) <= minutos * 60_000 && mensagens.some((l) =>
    l.direcao === 'inbound' && quando(l) <= quando(m) && quando(m) - quando(l) <= 60 * 60_000));
}

/** Últimas mensagens do telefone (todas as conexões), da mais nova para a mais antiga. Falha → [] (a IA segue). */
export async function ultimasMensagens(supabase: Banco, telefone: string, agora = Date.now(), janelaMs = JANELA_MS): Promise<Mensagem[]> {
  const telefones = phoneVariants(telefone);
  if (!telefones.length) return [];
  try {
    const { data, error } = await (supabase.from('crm_whatsapp_messages')
      .select('direcao, tipo, metadata, status_entrega, created_at') as Consulta)
      .in('telefone', telefones)
      .gte('created_at', new Date(agora - janelaMs).toISOString())
      .order('created_at', { ascending: false })
      .limit(40);
    return error || !Array.isArray(data) ? [] : data as Mensagem[];
  } catch {
    return [];
  }
}

// ── Espera do follow-up (28/12/2026) ──────────────────────────────────────────────────────────────
// Caso: a SDR ofereceu 18:30 e 19:30, o lead não respondeu em 13 min e o follow-up ofereceu 16h ou 18h por cima.
// A vez da equipe (10 min, abaixo) serve para o lead que ficou sem resposta. Aqui é o contrário: a equipe
// respondeu e quem está devendo é o lead. O toque espera 2 h desde a última fala da equipe.
// Em 7 dias, 259 dos 397 toques dados com a equipe por último saíram antes de 2 h. A resposta da IA à fala do
// lead não muda. Lote e reação não contam: não são a equipe conversando.
export const MOTIVO_EQUIPE_POR_ULTIMO = 'equipe_falou_por_ultimo';
export const MINUTOS_ESPERA_FOLLOWUP = 120;

/** Até quando (ms) o follow-up espera. null = o lead falou por último, ou a espera acabou. */
export function esperaDoFollowup(mensagens: readonly Mensagem[], agora: number): number | null {
  const equipe = mensagens.find((m) => daEquipe(m) && m.metadata?.em_lote !== true && m.tipo !== 'reaction');
  if (!equipe) return null;
  const lead = mensagens.find((m) => m.direcao === 'inbound' && m.tipo !== 'reaction');
  if (lead && quando(lead) >= quando(equipe)) return null;
  const ate = quando(equipe) + MINUTOS_ESPERA_FOLLOWUP * 60_000;
  return agora < ate ? ate : null;
}

/** Lê a conversa e aplica esperaDoFollowup. Falha na leitura → null (o follow-up segue, como nas outras regras). */
export async function conferirEsperaDoFollowup(supabase: Banco, telefone: string, agora = Date.now()): Promise<number | null> {
  return esperaDoFollowup(await ultimasMensagens(supabase, telefone, agora, MINUTOS_ESPERA_FOLLOWUP * 60_000), agora);
}

// ── A vez da equipe (04/12/2026) ───────────────────────────────────────────────────────────────────
// Caso do PDF: o lead respondeu "só à noite" ao convite da IA, a atendente mandou um PDF 44 s depois e a IA
// cedeu a vez (regra acima). A atendente não continuou, a conversa não mostrava nada e ninguém respondeu o lead:
// a IA só age em mensagem nova e o follow-up pulava pelo mesmo motivo. Em 4 dias a IA cedeu a vez 70 vezes; em
// 24 a equipe não voltou a falar em 2 h. Decisão do Gustavo: a vez da equipe tem prazo (10 min desde a última
// mensagem dela), aparece na conversa e, vencido o prazo, a IA retoma e responde o que ficou pendente.
//  · Uma regra só no lugar de três (atendenteFalouHaPouco 30 min, vendedorRespondeuOLead sem prazo,
//    equipeEmConversa 15 min), atrás da chave `vez_da_equipe`. Desligada, valem as três como antes.
//  · A marcação vai em crm_lead_chat_eventos, a fila de marcadores que a conversa do SAC já desenha.
//  · A retomada é do banco (crm_agente_sdr_retomar_vez, cron de 1 min): reapresenta a última mensagem do lead
//    ao agente, pelo mesmo caminho do reconciliador. A entrada é idempotente pelo id da mensagem.
export const CHAVE_VEZ_DA_EQUIPE = 'vez_da_equipe';
/** Motivo da `rodada_fim` quando a IA cede a vez. É por ele que o banco acha o que retomar. */
export const MOTIVO_VEZ_DA_EQUIPE = 'vez_da_equipe';
export const MARCADOR_IA_AGUARDANDO = 'ia_aguardando_equipe';
export const MARCADOR_IA_RETOMOU = 'ia_retomou';
const MINUTOS_DA_VEZ = 10;

export type VezDaEquipe = { desde: number; ate: number; minutos: number };

/**
 * A equipe respondeu o lead (houve mensagem dele até 60 min antes) há `minutos` ou menos: a vez é dela, mesmo
 * que o lead já tenha respondido de volta. Disparo em massa não conta: não responde nada do lead.
 */
export function vezDaEquipe(mensagens: readonly Mensagem[], agora: number, minutos = MINUTOS_DA_VEZ): VezDaEquipe | null {
  const resposta = mensagens.find((m) => daEquipe(m) && mensagens.some((l) =>
    l.direcao === 'inbound' && quando(l) <= quando(m) && quando(m) - quando(l) <= 60 * 60_000));
  if (!resposta) return null;
  const desde = quando(resposta);
  const ate = desde + minutos * 60_000;
  return agora <= ate ? { desde, ate, minutos } : null;
}

// deno-lint-ignore no-explicit-any
type BancoLivre = { from: (tabela: string) => any };
const fim8 = (telefone: string) => String(telefone ?? '').replace(/\D/g, '').slice(-8);

/** A regra para este telefone. null = chave desligada ou leitura falhou (valem as três regras antigas). */
export async function regraDaVezDaEquipe(supabase: BancoLivre, telefone: string): Promise<{ minutos: number } | null> {
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config')
      .select('vez_da_equipe, vez_da_equipe_telefones, vez_da_equipe_minutos').eq('id', 1).maybeSingle();
    if (error || !data) return null;
    const fim = fim8(telefone);
    const lista: unknown[] = Array.isArray(data.vez_da_equipe_telefones) ? data.vez_da_equipe_telefones : [];
    const naLista = fim.length === 8 && lista.some((t) => fim8(String(t)) === fim);
    if (data.vez_da_equipe !== true && !naLista) return null;
    const minutos = Number(data.vez_da_equipe_minutos);
    return { minutos: Number.isInteger(minutos) && minutos >= 1 && minutos <= 120 ? minutos : MINUTOS_DA_VEZ };
  } catch {
    return null;
  }
}

const horaDeBrasilia = (ms: number) =>
  new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(new Date(ms));

export function textoDaEspera(vez: VezDaEquipe): string {
  return `A equipe respondeu o lead às ${horaDeBrasilia(vez.desde)}. A IA volta a responder se a equipe ficar ${vez.minutos} min sem falar.`;
}

export function textoDaRetomada(minutos: number): string {
  return `A equipe ficou ${minutos} min sem falar com o lead.`;
}

async function ultimoMarcador(supabase: BancoLivre, sub8: string): Promise<{ tipo: string; criado_em: string } | null> {
  const { data, error } = await supabase.from('crm_lead_chat_eventos').select('tipo, criado_em')
    .eq('telefone_sub8', sub8).in('tipo', [MARCADOR_IA_AGUARDANDO, MARCADOR_IA_RETOMOU])
    .order('criado_em', { ascending: false }).limit(1);
  if (error) throw new Error(String(error.message ?? error));
  return Array.isArray(data) && data[0] ? data[0] : null;
}

/** Marca "IA aguardando a equipe" na conversa, uma vez por resposta da equipe. Devolve se marcou agora. */
export async function marcarEspera(supabase: BancoLivre, telefone: string, vez: VezDaEquipe): Promise<boolean> {
  const sub8 = fim8(telefone);
  if (sub8.length !== 8) return false;
  const ultimo = await ultimoMarcador(supabase, sub8);
  if (ultimo?.tipo === MARCADOR_IA_AGUARDANDO && Date.parse(ultimo.criado_em) >= vez.desde) return false;
  const { error } = await supabase.from('crm_lead_chat_eventos')
    .insert({ telefone_sub8: sub8, tipo: MARCADOR_IA_AGUARDANDO, descricao: textoDaEspera(vez), ator_nome: 'João (IA)' });
  if (error) throw new Error(String(error.message ?? error));
  return true;
}

/** A IA voltou a atender depois de ter cedido a vez: marca "IA retomou" (só se a última marca era de espera). */
export async function marcarRetomadaSeEsperava(supabase: BancoLivre, telefone: string, minutos: number): Promise<boolean> {
  const sub8 = fim8(telefone);
  if (sub8.length !== 8) return false;
  const ultimo = await ultimoMarcador(supabase, sub8);
  if (ultimo?.tipo !== MARCADOR_IA_AGUARDANDO) return false;
  const { error } = await supabase.from('crm_lead_chat_eventos')
    .insert({ telefone_sub8: sub8, tipo: MARCADOR_IA_RETOMOU, descricao: textoDaRetomada(minutos), ator_nome: 'João (IA)' });
  if (error) throw new Error(String(error.message ?? error));
  return true;
}

export type ConferenciaDaVez =
  | { regra: 'antiga' }
  | { regra: 'nova'; vez: VezDaEquipe | null; marcou: boolean; retomou: boolean; erro?: string };

/**
 * A conferência do começo da rodada (e do follow-up, com `marcar: false`). Com a chave ligada: a equipe tem a
 * vez → a IA não fala e a conversa ganha a marca; a vez acabou → a IA segue e, se estava esperando, marca a
 * retomada. Falha ao gravar a marca não muda a decisão: a IA cede a vez do mesmo jeito e o erro vai no retorno.
 */
export async function conferirVezDaEquipe(supabase: BancoLivre & Banco, telefone: string, agora = Date.now(), marcar = true): Promise<ConferenciaDaVez> {
  const regra = await regraDaVezDaEquipe(supabase, telefone);
  if (!regra) return { regra: 'antiga' };
  const vez = vezDaEquipe(await ultimasMensagens(supabase, telefone, agora), agora, regra.minutos);
  if (!marcar) return { regra: 'nova', vez, marcou: false, retomou: false };
  try {
    if (vez) return { regra: 'nova', vez, marcou: await marcarEspera(supabase, telefone, vez), retomou: false };
    return { regra: 'nova', vez: null, marcou: false, retomou: await marcarRetomadaSeEsperava(supabase, telefone, regra.minutos) };
  } catch (e) {
    return { regra: 'nova', vez, marcou: false, retomou: false, erro: String((e as Error)?.message ?? e) };
  }
}
