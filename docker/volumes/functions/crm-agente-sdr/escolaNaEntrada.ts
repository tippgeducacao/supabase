// O link de acesso da Escola sai aqui, na porta de entrada da mensagem (fluxoDaEscola.ts, 23/12/2026).
//
// Por que na entrada, e não na rodada da IA: medido em 23/12, 4 de 27 pessoas que tocaram no botão do modelo não
// receberam resposta nenhuma, porque a IA não atende aluno nem conversa pausada, e de noite ela espera a manhã. O link
// é o que a pessoa pediu: sai antes de todas essas conferências, e a conversa segue as regras de sempre.
//
// É também o dono do estado do fluxo (`jornada.escola`): preso ao modelo enviado. Modelo novo, estado novo; se o último
// modelo de boas-vindas for o antigo, o estado sai e o lead segue no fluxo antigo.
// deno-lint-ignore-file no-explicit-any
import { phoneVariants } from './conta.ts';
import { ehLeadDaEscola } from './cadastroNaEscola.ts';
import { extrairPrimeiroNome } from './contexto.ts';
import type { Telemetria } from './eventos.ts';
import { registrarNaJornada } from './fichaAtendimento.ts';
import { cabeOLink, ehBotaoDoLink, estadoDaEscola, falaDoLink, MODELO_DO_LINK, textoDoLead, type EstadoDaEscola } from './fluxoDaEscola.ts';
import { gravarMensagem, type Msg } from './historico.ts';

export type Conversa = { telefone: string; waAccountId: string | null; leadId: string | null; oportunidadeId: string | null };

/** Manda uma mensagem do fluxo pelo crm-whatsapp-send, com o texto como foi aprovado. `ok` = a Meta aceitou. */
export async function mandarPelaEscola(c: Conversa, corpo: Record<string, unknown>, buscar: typeof fetch = fetch): Promise<{ ok: boolean; erro?: string }> {
  try {
    const sendUrl = (Deno.env.get('AGENTE_SDR_SEND_URL') ?? `${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/crm-whatsapp-send`).replace(/\/$/, '');
    const res = await buscar(sendUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ telefone: c.telefone, origem: 'ia', wa_account_id: c.waAccountId, lead_id: c.leadId, oportunidade_id: c.oportunidadeId, ...corpo }),
    });
    const r = await res.json().catch(() => null);
    return res.ok && r?.success === true ? { ok: true } : { ok: false, erro: `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, erro: (e as Error)?.message ?? String(e) };
  }
}

const VALIDADE_DO_MODELO_MS = 30 * 24 * 60 * 60_000;
/** O último modelo de boas-vindas da Escola que este telefone recebeu: o do link ou os antigos, por curso. */
async function ultimoModelo(supabase: any, telefone: string, agora: number): Promise<{ id: string; nome: string; em: string } | null> {
  const { data, error } = await supabase.from('crm_whatsapp_messages')
    .select('wa_message_id, template_name, created_at')
    .in('telefone', phoneVariants(telefone)).eq('direcao', 'outbound').eq('tipo', 'template').neq('status_entrega', 'failed')
    .or(`template_name.eq.${MODELO_DO_LINK},template_name.like.escola_boas_vindas_*`)
    .gte('created_at', new Date(agora - VALIDADE_DO_MODELO_MS).toISOString())
    .order('created_at', { ascending: false }).limit(1);
  if (error) throw new Error(`modelo da Escola: ${error.message}`);
  const m = data?.[0];
  return m?.wa_message_id ? { id: String(m.wa_message_id), nome: String(m.template_name), em: String(m.created_at) } : null;
}

/** Chamado em toda mensagem recebida, antes das conferências. Nunca derruba a entrada: falhou, fica no log e segue. */
export async function linkDaEscolaNaEntrada(supabase: any, payload: any, lead: any, tel: Pick<Telemetria, 'registrar'>,
  mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<void> {
  const fala = textoDoLead(payload?.interactive_reply?.title ?? payload?.conteudo);
  const antes = estadoDaEscola(lead?.jornada);
  if (!antes && !ehBotaoDoLink(fala) && !ehLeadDaEscola(lead?.contexto_campanha)) return;
  const telefone = String(payload.telefone ?? '').replace(/\D/g, '');
  const agora = Date.now();
  try {
    const modelo = await ultimoModelo(supabase, telefone, agora);
    const salvar = (e: EstadoDaEscola | undefined) => registrarNaJornada(supabase, telefone, (j) => ({ ...j, escola: e }));
    if (modelo?.nome !== MODELO_DO_LINK) {
      if (antes) await salvar(undefined);
      return;
    }
    const estado: EstadoDaEscola = antes?.modelo_id === modelo.id ? antes : { modelo_id: modelo.id, modelo_em: modelo.em };
    if (!cabeOLink(estado, { msgId: payload.id, fala, agora })) {
      if (estado !== antes) await salvar(estado);
      return;
    }
    // Marcado antes de enviar: o segundo toque, que chega enquanto o link sai, já encontra a marca.
    await salvar({ ...estado, link_em: new Date(agora).toISOString(), link_msg: String(payload.id ?? '') });
    const texto = falaDoLink(extrairPrimeiroNome(lead?.nome));
    const envio = await mandar({ telefone, waAccountId: payload.wa_account_id ?? null, leadId: payload.lead_id ?? null, oportunidadeId: payload.oportunidade_id ?? null },
      { tipo: 'text', conteudo: texto });
    tel.registrar('escola_link', { enviado: envio.ok, clique: ehBotaoDoLink(fala) }, Date.now() - agora, envio.erro);
    if (!envio.ok) {
      await salvar(estado); // sem a marca, a próxima mensagem dele tenta de novo
      return;
    }
    await gravarMensagem(supabase, String(lead?.remotejid ?? payload.remotejid), { role: 'assistant', content: texto } as Msg);
  } catch (e) {
    tel.registrar('erro', { onde: 'escola_link' }, undefined, (e as Error)?.message ?? String(e));
  }
}
