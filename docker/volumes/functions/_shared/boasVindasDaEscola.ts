// A boas-vindas da Escola de Especialização: qual foi a última, por qual número, e se a conversa dela está aberta.
//
// Quem usa: o agente (crm-agente-sdr/escolaNaEntrada.ts e escolaNaRodada.ts) e o webhook do cadastro
// (crm-lead-webhook/boasVindasRepetida.ts).
//
// Por que existe (24/12/2026, caso 0346): a pessoa tocou no botão, recebeu o link e, menos de um minuto depois, se
// cadastrou de novo. A segunda boas-vindas recomeçou a conversa: o link saiu outra vez e "você já é formado(a)?" foi
// repetida por cima da resposta dela. Das 24 pessoas que tinham recebido o link até ali, 3 se cadastraram de novo em
// menos de 3 minutos.
import { phoneVariants } from '../crm-whatsapp-send/telefoneConversa.ts';

/** Uma conversa só: cadastro repetido não recomeça nada (crm_agente_sdr_config). */
export const CHAVE_FLUXO_CONTINUO = 'escola_fluxo_continuo';
export const MODELO_DO_LINK = 'escola_link_de_acesso_utility_v1';
const MODELOS_ANTIGOS = 'escola_boas_vindas_';

export const ehBoasVindasDaEscola = (template: string): boolean => template === MODELO_DO_LINK || template.startsWith(MODELOS_ANTIGOS);

export type BoasVindas = { id: string; nome: string; em: string; conta: string | null };

/** A última boas-vindas da Escola que este telefone recebeu: a do link ou as antigas, por curso. */
// deno-lint-ignore no-explicit-any
export async function ultimaBoasVindas(banco: any, telefone: string): Promise<BoasVindas | null> {
  const { data, error } = await banco.from('crm_whatsapp_messages')
    .select('wa_message_id, template_name, created_at, wa_account_id')
    .in('telefone', phoneVariants(telefone)).eq('direcao', 'outbound').eq('tipo', 'template').neq('status_entrega', 'failed')
    .or(`template_name.eq.${MODELO_DO_LINK},template_name.like.${MODELOS_ANTIGOS}*`)
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error(`boas-vindas da Escola: ${error.message}`);
  const m = data?.[0];
  return m?.wa_message_id
    ? { id: String(m.wa_message_id), nome: String(m.template_name), em: String(m.created_at), conta: m.wa_account_id ? String(m.wa_account_id) : null }
    : null;
}

/** Ele está escrevendo em outro número nosso, e não no que mandou a boas-vindas da Escola? */
export const ehOutroNumero = (boasVindas: BoasVindas | null, conta: string | null | undefined): boolean =>
  Boolean(boasVindas?.conta && conta && boasVindas.conta !== conta);

const UM_DIA_MS = 24 * 60 * 60_000;
/**
 * A conversa da Escola está aberta? Sim quando a última boas-vindas saiu nas últimas 24 h (o botão dela ainda está lá)
 * ou quando ele escreveu nas últimas 24 h no número que a mandou.
 */
// deno-lint-ignore no-explicit-any
export async function conversaDaEscolaAberta(banco: any, telefone: string, agora: number): Promise<boolean> {
  const boasVindas = await ultimaBoasVindas(banco, telefone);
  if (!boasVindas) return false;
  if (agora - Date.parse(boasVindas.em) < UM_DIA_MS) return true;
  if (!boasVindas.conta) return false;
  const { data, error } = await banco.from('crm_whatsapp_messages').select('id')
    .in('telefone', phoneVariants(telefone)).eq('direcao', 'inbound').eq('wa_account_id', boasVindas.conta)
    .gte('created_at', new Date(agora - UM_DIA_MS).toISOString()).limit(1);
  if (error) throw new Error(`conversa da Escola: ${error.message}`);
  return Array.isArray(data) && data.length > 0;
}
