// Persona que o PRODUTO do card grava no lead do agente SDR (`cliente_ppg_leads_sdr.contexto_campanha`).
//
// Incidente (18 a 20/12/2026, webhook "Lovable | Pós | Medicina Integrativa" e mais 5 com produto "pos"):
// o produto "pos" tem `ia_persona = 'qualificador'`, mas a coluna só aceita 'aula', 'pos' e 'escola'
// (check `cliente_ppg_leads_sdr_contexto_campanha_persona`). O cadastro do lead na base do agente era
// RECUSADO pelo banco e o erro não era lido: o lead recebia o template, respondia e a IA não atendia
// ("A IA não atende este contato"). 15 de 17 leads novos da Integrativa ficaram assim.
//
// A coluna é o MODO de campanha do lead, não o nome do agente: 'qualificador' é o atendimento padrão
// da pós e não precisa de modo nenhum. Só vira contexto a persona que a coluna aceita. 'aula' fica de
// fora de propósito: a persona de aula exige a aula cadastrada (vem do fluxo de aula, não do produto).

/** Personas de produto que a coluna `contexto_campanha` aceita por este caminho. */
export const PERSONAS_DE_PRODUTO_NO_LEAD = ['pos', 'escola'] as const;

export function contextoDoProduto(iaPersona: string | null | undefined, produtoChave: string | null | undefined,
  agora: Date = new Date()): Record<string, unknown> | null {
  const persona = String(iaPersona ?? '').trim();
  if (!(PERSONAS_DE_PRODUTO_NO_LEAD as readonly string[]).includes(persona)) return null;
  return { persona, produto: produtoChave ?? null, origem: 'webhook', disparado_em: agora.toISOString() };
}

/**
 * O contexto do lead que JÁ existe depois de uma inscrição nova (21/12/2026, decisão do Gustavo: "o cadastro
 * mais recente vence"). Quem tem oportunidade de pós e se cadastra na Escola passa a ser lead da Escola; quem
 * estava na Escola e se inscreve numa pós volta ao atendimento padrão da pós. O contexto de AULA não é mexido
 * por aqui: ele carrega a aula (link, horário) e é o fluxo de aula que cuida dele. Reunião marcada e IA pausada
 * não entram na conta: trocar o contexto não desmarca a reunião nem tira a pausa.
 */
export function contextoDepoisDaInscricao(atual: unknown, doProduto: Record<string, unknown> | null,
  produtoChave: string | null | undefined): { mudar: boolean; contexto: Record<string, unknown> | null } {
  const a = atual && typeof atual === 'object' && !Array.isArray(atual) ? atual as Record<string, unknown> : null;
  const igual = { mudar: false, contexto: a };
  if (a && !(PERSONAS_DE_PRODUTO_NO_LEAD as readonly unknown[]).includes(a.persona)) return igual;
  if (doProduto) return a?.persona === doProduto.persona ? igual : { mudar: true, contexto: doProduto };
  if (produtoChave === 'pos' && a?.persona === 'escola') return { mudar: true, contexto: null };
  return igual;
}
