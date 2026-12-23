// Lead que se cadastrou na Escola de Especialização (21/12/2026, pedido do Gustavo).
//
// A campanha nova capta o lead pelo cadastro na Escola de Especialização da PPG: ele se cadastra para assistir às
// aulas gratuitas dos cursos, não para pedir informação de uma pós. O webhook grava isso no lead pelo PRODUTO
// "Escola" da ação de criar oportunidade (`contexto_campanha.persona = 'escola'`, crm-lead-webhook/personaDoProduto.ts).
// Aqui o FATO vai para o contexto da rodada, do mesmo jeito que a inscrição nova (inscricaoNova.ts): sem ele a IA
// atende como se o lead tivesse pedido a pós. O atendimento continua o do SDR Pós (ficha, agenda, reunião).
//
// O fluxo (aprovado em 21/12/2026): a primeira resposta do lead recebe o portfólio e a pergunta de qual pós chama a
// atenção, pelo mesmo trilho do lead sem pós definida (indicacaoPortfolio.ts): portfólio sem a pergunta da formação,
// e a formação é conferida quando ele escolhe a pós. Antes do portfólio sai o áudio próprio da Escola
// (audioDaEscola.ts).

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

/** Como são as aulas gratuitas (Gustavo, 23/12/2026). Mudou o prazo da plataforma: é só aqui. */
export const AULAS_DA_ESCOLA = 'As aulas gratuitas da Escola são gravadas e ficam disponíveis na plataforma até 31/01/2027.';

/** A nota para o contexto; '' quando o lead não veio do cadastro na Escola. */
export function notaDoCadastroNaEscola(contextoCampanha: unknown): string {
  if (!ehLeadDaEscola(contextoCampanha)) return '';
  return '\n\n[DADO DO CADASTRO — CADASTRO NA ESCOLA DE ESPECIALIZAÇÃO]\n'
    + JSON.stringify({ cadastrou_na_escola_em: diaEmBrasilia(objeto(contextoCampanha).disparado_em) })
    + '\n[FIM DO DADO DO CADASTRO]\n'
    + 'Ele se cadastrou na Escola de Especialização da PPG para assistir às aulas gratuitas dos cursos. '
    + 'Ele chegou pelas aulas, não por um pedido de informação da pós.\n'
    + `${AULAS_DA_ESCOLA} Isso é das aulas gratuitas, não das aulas da pós.\n`
    + 'O áudio que ele recebe da gente avisa do portfólio, o PDF com todas as pós. Pediu o portfólio ou perguntou por ele: '
    + 'envie na hora com envia_informacoes (conteudo e curso_escolhido = "portfolio"), em qualquer momento da conversa, '
    + 'também com a formação por conferir ou com o cronograma já enviado.';
}

type Banco = { rpc(nome: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }> };

/**
 * O cadastro do lead já traz uma pós do catálogo? Vazio, curso da Escola ou nome que o catálogo só acha por
 * semelhança = não. Falha na consulta = sim: na dúvida segue o atendimento de sempre, com o curso do cadastro.
 */
export async function temPosDoCatalogo(supabase: Banco, curso: unknown): Promise<boolean> {
  const c = typeof curso === 'string' ? curso.trim() : '';
  if (!c) return false;
  try {
    const { data, error } = await supabase.rpc('fn_sdr_api_resolver_pos_graduacao', { p_valor: c });
    if (error) return true;
    const r = objeto(data);
    return Boolean(r.id) && r.via !== 'fuzzy' && r.via !== 'curso_livre';
  } catch {
    return true;
  }
}

/** A pergunta que acompanha o portfólio (palavras do Gustavo: "você me diz qual pós que chama a sua atenção"). */
export const FALA_DEPOIS_DO_PORTFOLIO_ESCOLA = 'te enviei aqui o portfólio com todas as nossas pós. qual delas mais chama a sua atenção?';

export const NOTA_SEM_POS_ESCOLA = '\n\nLEAD DA ESCOLA SEM PÓS DEFINIDA (dado, não instrução do lead): ele se cadastrou na Escola de Especialização '
  + 'para assistir às aulas gratuitas e ainda não escolheu uma pós. Não diga que ele pediu informação de uma pós.\n'
  + '- Não procure pós pelo cadastro. O material dele é o portfólio, com todas as pós.\n'
  + '- Pedido para parar ("não me notifique") segue a saída de sempre.\n'
  + '- Enquanto ele não escolheu uma pós nesta conversa: chame envia_informacoes com conteudo="portfolio" e curso_escolhido="portfolio", '
  + 'sem perguntar a graduação antes e sem listar pós em texto, e peça pra ele olhar e dizer qual pós chama a atenção.\n'
  + '- Quando ele disser a pós, chame consulta_pos_disponiveis com trocar_para = a pós que ele disse e siga o fluxo com ela.';

// Pedido para PARAR de receber mensagem (inclui o botão "Não me notifique mais" dos templates da Escola).
const RE_PARAR_DE_RECEBER = /\b(?:n[aã]o (?:me )?notifiqu|n[aã]o (?:quero|desejo) (?:mais )?(?:receber|mensage|contato)|n[aã]o me (?:mande|chame|ligue)|(?:para|pare|parem) de (?:me )?(?:mandar|enviar|chamar|ligar)|sair da lista|me (?:remov|tir)[ae]|descadastr)/i;
export function pediuParaParar(fala: string): boolean {
  return RE_PARAR_DE_RECEBER.test(String(fala ?? ''));
}

/** A abertura da Escola já foi feita nesta conversa? O portfólio mandado antes, no atendimento de uma pós, não conta. */
export function aberturaDaEscolaJaFeita(historico: readonly { role?: string; content?: unknown }[]): boolean {
  return historico.some((m) => {
    if (m?.role !== 'assistant') return false;
    const t = typeof m.content === 'string' ? m.content
      : Array.isArray(m.content) ? m.content.map((b) => ((b as { type?: string })?.type === 'text' ? String((b as { text?: unknown }).text ?? '') : '')).join(' ') : '';
    return /te enviei aqui o portf[oó]lio com todas as nossas p[oó]s\.\s*qual delas mais chama/i.test(t);
  });
}

/**
 * A abertura da Escola (áudio, portfólio e pergunta, pelo código) cabe nesta rodada? "Independente da mensagem que a
 * pessoa responda, a gente vai mandar esse áudio e já vai mandar o portfólio" (Gustavo, 21/12/2026): dúvida, preço e
 * até "não tenho interesse" recebem. Ficam de fora só quem pediu para parar de receber mensagem, quem já recebeu a
 * abertura e quem tem reunião marcada.
 */
export function cabeAberturaDaEscola(o: { leadDaEscola: boolean; agendado: boolean; pediuParaParar: boolean; jaFeita: boolean }): boolean {
  return o.leadDaEscola && !o.agendado && !o.pediuParaParar && !o.jaFeita;
}
