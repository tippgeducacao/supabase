// Lead que se cadastrou na Escola de Especialização (21/12/2026, pedido do Gustavo).
//
// A campanha nova capta o lead pelo cadastro na Escola de Especialização da PPG: ele se cadastra para assistir às
// aulas gratuitas dos cursos, não para pedir informação de uma pós. O webhook grava isso no lead pelo PRODUTO
// "Escola" da ação de criar oportunidade (`contexto_campanha.persona = 'escola'`, crm-lead-webhook/personaDoProduto.ts).
// Aqui o FATO vai para o contexto da rodada, do mesmo jeito que a inscrição nova (inscricaoNova.ts): sem ele a IA
// atende como se o lead tivesse pedido a pós. O atendimento continua o do SDR Pós (ficha, agenda, reunião).
// A abordagem e o áudio próprios da Escola ainda dependem do texto e da gravação do Gustavo.

export const PERSONA_ESCOLA = 'escola';

const objeto = (v: unknown): Record<string, unknown> =>
  (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});

function diaEmBrasilia(iso: unknown): string | null {
  const bruto = typeof iso === 'string' ? iso.trim() : '';
  const d = new Date(bruto);
  if (!bruto || Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);
}

/** O lead está no contexto da Escola? */
export function ehLeadDaEscola(contextoCampanha: unknown): boolean {
  return objeto(contextoCampanha).persona === PERSONA_ESCOLA;
}

/** A nota para o contexto; '' quando o lead não veio do cadastro na Escola. */
export function notaDoCadastroNaEscola(contextoCampanha: unknown): string {
  if (!ehLeadDaEscola(contextoCampanha)) return '';
  return '\n\n[DADO DO CADASTRO — CADASTRO NA ESCOLA DE ESPECIALIZAÇÃO]\n'
    + JSON.stringify({ cadastrou_na_escola_em: diaEmBrasilia(objeto(contextoCampanha).disparado_em) })
    + '\n[FIM DO DADO DO CADASTRO]\n'
    + 'Ele se cadastrou na Escola de Especialização da PPG para assistir às aulas gratuitas dos cursos. '
    + 'Ele chegou pelas aulas, não por um pedido de informação da pós.';
}
