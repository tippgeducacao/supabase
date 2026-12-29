// O período que o estudante marcou nas LPs de pós (29/12/2026, pedido do Gustavo: "só para os estudantes vamos deixar
// mais assertivo"). A LP pergunta "Eu sou" e, para quem está na faculdade, o período, que ficava só no CRM
// (campo `periodo_faculdade`). A pergunta continua a mesma: o período não diz o curso nem a data em que ele se forma.
import { phoneVariants } from '../crm-whatsapp-send/telefoneConversa.ts';
import { chaveDeEnsaioLigada } from '../_shared/chaveDeEnsaio.ts';

export const CHAVE_PERGUNTA_COM_PERIODO = 'pergunta_com_periodo';
const CAMPO = 'periodo_faculdade';
/** Um semestre muda o período: resposta mais velha que isto não se cita. */
const DIAS_QUE_VALE = 90;

// deno-lint-ignore no-explicit-any
type Banco = any;

/** "10º período" quando a resposta combina com o "Eu sou" de agora; null quando não. */
export function periodoQueVale(resposta: unknown, cadastro: string | null | undefined): string | null {
  const n = Number(/^\s*(\d{1,2})\s*[ºo°]?\s*per[ií]odo\s*$/i.exec(String(resposta ?? ''))?.[1] ?? 0);
  if (n < 1 || n > 12) return null;
  // Cadastro novo com outra faixa: o período é de um formulário antigo.
  const eu = String(cadastro ?? '');
  if (/\b10\s*º/.test(eu) ? n < 9 : /\b8\s*º/.test(eu) && n > 8) return null;
  return `${n}º período`;
}

/** O período do formulário de quem está na faculdade. Falha de leitura = null: a pergunta sai sem ele. */
export async function periodoDoEstudante(supabase: Banco, ctx: { telefone: string; leadId?: string | null }, cadastro: string | null, agora = new Date()): Promise<string | null> {
  try {
    if (!await chaveDeEnsaioLigada(supabase, CHAVE_PERGUNTA_COM_PERIODO, ctx.telefone)) return null;
    let leadId = ctx.leadId;
    if (!leadId) {
      const { data } = await supabase.from('leads').select('id').in('whatsapp', phoneVariants(ctx.telefone))
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      leadId = data?.id;
    }
    if (!leadId) return null;
    const { data, error } = await supabase.from('crm_campo_valores').select('value_text, crm_campos!inner(alias)')
      .eq('lead_id', leadId).eq('crm_campos.alias', CAMPO)
      .gte('updated_at', new Date(agora.getTime() - DIAS_QUE_VALE * 86_400_000).toISOString()).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    return periodoQueVale(data?.value_text, cadastro);
  } catch (e) {
    console.error('[crm-agente-sdr] período da faculdade (segue sem ele):', (e as Error)?.message ?? e);
    return null;
  }
}
