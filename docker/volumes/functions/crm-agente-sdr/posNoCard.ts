// A pós que o lead disse na conversa vira a marca do CARD (30/12/2026, chave `pos_no_card`).
//
// A cadência do 1.1 escolhe a mensagem pelo segmento da oportunidade do Dia 9 em diante. Quem vem de formulário já chega
// marcado; quem vem do Instagram não, e a resposta à pergunta "qual pós te interessa?" ficava só no cadastro da IA. A regra
// de quais cards podem ser marcados mora na função do banco: só card aberto dos funis de entrada e só se estiver sem pós.
import { chaveDeEnsaioLigada } from '../_shared/chaveDeEnsaio.ts';

type Banco = Parameters<typeof chaveDeEnsaioLigada>[0] & {
  rpc(nome: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
type Saida = Record<string, unknown> | null | undefined;

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** A pós que esta ferramenta mostra que o LEAD escolheu; null = a chamada não prova escolha. */
export function posDaFerramenta(nome: string, input: Record<string, unknown> | null | undefined, saida: Saida): string | null {
  if (nome === 'consulta_pos_disponiveis') {
    if (saida?.status !== 'interesse_atualizado') return null;
    return texto((saida.curso as { nome?: unknown } | undefined)?.nome) || null;
  }
  // Só o cronograma que saiu: pedir material do portfólio, ou um envio recusado, não é escolher a pós.
  if (nome === 'envia_informacoes') return saida?.cronograma_enviado === true ? texto(input?.curso_escolhido) || null : null;
  // A checagem roda com a pós que ele disse. A alternativa só é checada depois dela, e a função não troca marca que já existe.
  if (nome === 'verificar_compatibilidade_curso') return saida?.output === 'FALHA_TECNICA' ? null : texto(input?.curso_interesse) || null;
  if (nome === 'confirmar_agendamento') return saida?.agendamento_id ? texto(input?.curso_escolhido) || null : null;
  return null;
}

/** Marca e segue: falha não muda a resposta ao lead. */
export async function marcarPosNoCard(
  supabase: Banco,
  ctx: { modoTeste?: boolean; leadId: string | null; telefone: string },
  nome: string, input: Record<string, unknown> | null | undefined, saida: Saida,
): Promise<void> {
  if (ctx.modoTeste || !ctx.leadId) return;
  const pos = posDaFerramenta(nome, input, saida);
  if (!pos) return;
  try {
    if (!await chaveDeEnsaioLigada(supabase, 'pos_no_card', ctx.telefone)) return;
    const { error } = await supabase.rpc('crm_agente_marcar_pos_no_card', { p_lead_id: ctx.leadId, p_pos: pos });
    if (error) console.error('[crm-agente-sdr] pós no card:', error.message);
  } catch (e) {
    console.error('[crm-agente-sdr] pós no card:', (e as Error)?.message ?? e);
  }
}
