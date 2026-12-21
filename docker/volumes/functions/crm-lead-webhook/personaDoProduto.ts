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
