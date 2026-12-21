// Partes puras (sem Deno) da edge crm-agendamento-lembretes, para rodar no vitest (21/12/2026):
//  • aviso ao lead quando uma PESSOA remarca ou cancela a reunião (fila crm_reuniao_avisos_lead);
//  • troca da conta bloqueada pela Meta (pagamento pendente, erro 131042) pela conta reserva.
// Ver docs/CRM Comercial.md → "Lembretes de reunião".

export type Rota =
  | { via: 'meta'; wa_account_id: string | null } // null = conta padrão
  | { via: 'web'; wa_conexao_id: string };

export const rotaKey = (r: Rota) =>
  (r.via === 'web' ? `web:${r.wa_conexao_id}` : `meta:${r.wa_account_id ?? 'DEFAULT'}`);

/**
 * Rotas com a conta bloqueada trocada pela reserva dela (mapa conta → reserva, vindo de
 * crm_lembrete_reservas_ativas()). A rota padrão (wa_account_id null) vale pela conta padrão.
 * Reserva também bloqueada não serve: a rota fica como estava. Sem rota repetida.
 */
export function rotasComReserva(rotas: Rota[], reservas: Map<string, string>, padraoId: string | null): Rota[] {
  const saida: Rota[] = [];
  for (const r of rotas) {
    let nova = r;
    if (r.via === 'meta') {
      const efetiva = r.wa_account_id ?? padraoId;
      const reserva = efetiva ? reservas.get(efetiva) : undefined;
      if (reserva && !reservas.has(reserva)) nova = { via: 'meta', wa_account_id: reserva };
    }
    if (!saida.some((x) => rotaKey(x) === rotaKey(nova))) saida.push(nova);
  }
  return saida;
}

/** A conta do lead, trocada pela reserva quando bloqueada (decide quais toques valem). */
export function contaComReserva(conta: string | null, reservas: Map<string, string>): string | null {
  if (!conta) return conta;
  const reserva = reservas.get(conta);
  return reserva && !reservas.has(reserva) ? reserva : conta;
}

// ── Aviso de remarcação/cancelamento ao lead ────────────────────────────────
export type TipoAviso = 'remarcada' | 'cancelada';

/** Nome do modelo UTILITY criado em cada conta (scripts/lembretes-reuniao-replicar-templates.py criar-aviso). */
export const MODELO_AVISO: Record<TipoAviso, string> = {
  remarcada: 'aviso_reuniao_remarcada_utility',
  cancelada: 'aviso_reuniao_cancelada_utility',
};

/**
 * O texto do aviso (o mesmo do modelo, com {nome} {dia} {hora} {link}). Sai assim pela linha do
 * WhatsApp Web; pela Meta, o modelo da conta. Regra do comercial: aviso e lembrete de reunião
 * NUNCA oferecem remarcar nem cancelar. A Meta não aceita modelo que termina em variável: por
 * isso a frase final do de remarcação.
 */
export const TEXTO_AVISO: Record<TipoAviso, string> = {
  remarcada: 'Olá, {nome}! Sua reunião com a PPGVET foi remarcada para {dia}, às {hora}.\n\nLink: {link}\n\nTe aguardamos no novo horário.',
  cancelada: 'Olá, {nome}! Sua reunião com a PPGVET do dia {dia}, às {hora}, foi cancelada.',
};

/** Ordem dos {{1}}, {{2}}… do modelo de cada aviso. */
export const VARIAVEIS_AVISO: Record<TipoAviso, string[]> = {
  remarcada: ['nome', 'dia', 'hora', 'link'],
  cancelada: ['nome', 'dia', 'hora'],
};

/** O corpo do modelo da Meta: o texto do aviso com {{1}}, {{2}}… no lugar dos nomes. */
export function corpoDoModelo(tipo: TipoAviso): string {
  return TEXTO_AVISO[tipo].replace(/\{(nome|dia|hora|link)\}/g, (_, t) => `{{${VARIAVEIS_AVISO[tipo].indexOf(t) + 1}}}`);
}

export const ehTipoAviso = (t: string): t is TipoAviso => t === 'remarcada' || t === 'cancelada';
