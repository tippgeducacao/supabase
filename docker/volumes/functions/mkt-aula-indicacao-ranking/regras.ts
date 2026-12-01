// Cruza o ranking da aula com o CRM pelo e-mail (sem diferenciar maiúsculas).

export interface LeadCrm {
  id: string;
  email: string | null;
  whatsapp: string | null;
  profissao: string | null;
  cargo: string | null;
  empresa_id: string | null;
  mesclado_para: string | null;
  arquivado: boolean | null;
  created_at: string;
}

export interface CardCrm {
  id: string;
  lead_id: string | null;
  empresa_id: string | null;
  status: string | null;
  criada_em: string;
  etapa: string | null;
  vendedor: string | null;
}

/** O que a aba mostra de cada pessoa que está no CRM. */
export interface NoCrm {
  leadId: string;
  whatsapp: string | null;
  profissao: string | null;
  empresaId: string | null;
  empresa: string | null;
  etapa: string | null;
  status: string | null;
  vendedor: string | null;
}

/**
 * Um lead por e-mail: o que não foi mesclado nem arquivado e, entre eles, o mais novo.
 * O card é o mais novo do lead (B2C) ou, sem ele, o da empresa do lead (B2B, ex.: NR 01).
 */
export function cruzarComCrm(
  emails: string[],
  leads: LeadCrm[],
  cards: CardCrm[],
  empresas: Map<string, string>,
): Record<string, NoCrm> {
  const peso = (l: LeadCrm) => (l.mesclado_para ? 2 : 0) + (l.arquivado ? 1 : 0);
  const maisNovo = <T>(a: T, b: T, data: (x: T) => string) => (data(b) > data(a) ? b : a);
  const porEmail = new Map<string, LeadCrm>();
  for (const l of leads) {
    const e = l.email?.trim().toLowerCase();
    if (!e) continue;
    const atual = porEmail.get(e);
    if (!atual || peso(l) < peso(atual) || (peso(l) === peso(atual) && l.created_at > atual.created_at)) porEmail.set(e, l);
  }
  const porLead = new Map<string, CardCrm>();
  const porEmpresa = new Map<string, CardCrm>();
  for (const c of cards) {
    if (c.lead_id) porLead.set(c.lead_id, porLead.has(c.lead_id) ? maisNovo(porLead.get(c.lead_id)!, c, (x) => x.criada_em) : c);
    if (c.empresa_id) porEmpresa.set(c.empresa_id, porEmpresa.has(c.empresa_id) ? maisNovo(porEmpresa.get(c.empresa_id)!, c, (x) => x.criada_em) : c);
  }
  const saida: Record<string, NoCrm> = {};
  for (const email of emails) {
    const l = porEmail.get(email.trim().toLowerCase());
    if (!l) continue;
    const card = porLead.get(l.id) ?? (l.empresa_id ? porEmpresa.get(l.empresa_id) : undefined);
    saida[email] = {
      leadId: l.id,
      whatsapp: l.whatsapp,
      profissao: l.cargo || l.profissao,
      empresaId: l.empresa_id,
      empresa: l.empresa_id ? empresas.get(l.empresa_id) ?? null : null,
      etapa: card?.etapa ?? null,
      status: card?.status ?? null,
      vendedor: card?.vendedor ?? null,
    };
  }
  return saida;
}
