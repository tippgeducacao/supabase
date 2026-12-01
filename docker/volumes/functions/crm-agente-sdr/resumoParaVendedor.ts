// O que o vendedor recebe quando a IA marca a reunião (30/11/2026, fase 3.2 do plano IA SDR).
//
// Por quê: nas 999 reuniões da IA em 90 dias, "Porque o lead quer fazer a pós?"
// (agendamentos.principal_dor_objetivo) chegou vazio em 100% e as observações sem nada da conversa,
// embora a IA já guarde objetivo, trabalho, formação, objeções e material no cadastro dela
// (cliente_ppg_leads_sdr). O vendedor repetia as perguntas. Montado em CÓDIGO, a partir do que já
// está gravado, sem depender do modelo lembrar e sem chamada de IA a mais.

export type LeadSdrParaResumo = {
  objetivos_profissionais?: string | null;
  situacao_trabalho_atual?: string | null;
  vinculo_trabalho?: string | null;
  experiencia_area?: string | null;
  formacao_academica?: string | null;
  jornada?: {
    coleta?: { graduacao?: string; graduacao_concluida?: string; tempo_formacao?: string | null; area_atuacao?: string;
      atua_na_area?: string; possui_pos?: string; qual_pos?: string };
    objecoes?: Record<string, number>;
    cronograma?: { enviado_em?: string };
    /** Regras v2 (regrasV2.ts): parcela em reais que o lead disse caber, depois da pergunta da IA. */
    parcela_desejada?: { valor?: string };
  } | null;
};

export type ResumoParaVendedor = { principal_dor_objetivo: string | null; local_trabalho: string | null; observacoes: string | null };

const limpo = (v: unknown, max = 200): string => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const dataBr = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const sp = new Date(d.getTime() - 3 * 3600 * 1000); // Brasília = UTC-3, sem horário de verão
  return `${String(sp.getUTCDate()).padStart(2, '0')}/${String(sp.getUTCMonth() + 1).padStart(2, '0')}`;
};
const CONCLUSAO: Record<string, string> = { sim: 'concluída', cursando: 'cursando', nao: 'não concluída' };

export function resumoParaVendedor(l: LeadSdrParaResumo | null | undefined): ResumoParaVendedor {
  if (!l) return { principal_dor_objetivo: null, local_trabalho: null, observacoes: null };
  const c = l.jornada?.coleta ?? {};
  const objetivo = limpo(l.objetivos_profissionais, 500);
  const trabalho = limpo(l.situacao_trabalho_atual || c.area_atuacao || l.experiencia_area);
  const linhas: string[] = [];
  const graduacao = limpo(c.graduacao || l.formacao_academica);
  if (graduacao) {
    const extra = [CONCLUSAO[c.graduacao_concluida ?? ''], limpo(c.tempo_formacao, 60)]
      .filter(Boolean).join(', ');
    linhas.push(`Formação: ${graduacao}${extra ? ` (${extra})` : ''}`);
  }
  const atuacao = [limpo(c.area_atuacao || l.experiencia_area), limpo(l.vinculo_trabalho)].filter(Boolean).join(' · ');
  if (atuacao) linhas.push(`Atua: ${atuacao}${c.atua_na_area === 'sim' ? ' (na área da pós)' : c.atua_na_area === 'nao' ? ' (fora da área da pós)' : ''}`);
  if (objetivo) linhas.push(`Objetivo: ${limpo(objetivo, 200)}`);
  if (c.possui_pos === 'sim') linhas.push(`Já tem pós${c.qual_pos ? `: ${limpo(c.qual_pos, 80)}` : ''}`);
  const objecoes = Object.entries(l.jornada?.objecoes ?? {}).filter(([, n]) => Number(n) > 0)
    .map(([tipo, n]) => `${tipo.replace(/_/g, ' ')}${Number(n) > 1 ? ` (${n}x)` : ''}`);
  if (objecoes.length) linhas.push(`Objeções que a IA tratou: ${objecoes.join(', ')}`);
  const parcela = limpo(l.jornada?.parcela_desejada?.valor, 30);
  if (parcela) linhas.push(`Parcela que o lead disse caber: ${parcela} (a IA não confirmou se cabe)`);
  const cronograma = l.jornada?.cronograma?.enviado_em ? dataBr(l.jornada.cronograma.enviado_em) : '';
  if (cronograma) linhas.push(`Cronograma enviado em ${cronograma}`);
  return {
    principal_dor_objetivo: objetivo || null,
    local_trabalho: trabalho || null,
    observacoes: linhas.length ? `Resumo da IA (conversa no WhatsApp):\n${linhas.map((x) => `• ${x}`).join('\n')}` : null,
  };
}
