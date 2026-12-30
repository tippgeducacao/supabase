// O link de acesso da Escola sai aqui, na porta de entrada da mensagem (fluxoDaEscola.ts, 23/12/2026).
//
// Por que na entrada, e não na rodada da IA: medido em 23/12, 4 de 27 pessoas que tocaram no botão do modelo não
// receberam resposta nenhuma, porque a IA não atende aluno nem conversa pausada, e de noite ela espera a manhã. O link
// é o que a pessoa pediu: sai antes de todas essas conferências, e a conversa segue as regras de sempre.
//
// Desde 24/12/2026 (chave escola_fluxo_continuo) só o TOQUE no botão solta o link aqui: quem escreve é lido primeiro, na
// rodada (escolaNaRodada.ts), que manda o link junto da resposta.
//
// É também o dono do estado do fluxo (`jornada.escola`). Cadastro novo não o recomeça: anda só a data da boas-vindas
// (fluxoDaEscola.ts, comABoasVindas). Se a última boas-vindas for a antiga, o estado sai e o lead segue no fluxo antigo.
// Mensagem em outro número nosso não mexe em nada: a conversa da Escola é a do número que mandou a boas-vindas.
// deno-lint-ignore-file no-explicit-any
import { CHAVE_FLUXO_CONTINUO, ehOutroNumero, MODELO_DO_LINK, ultimaBoasVindas } from '../_shared/boasVindasDaEscola.ts';
import { chaveDeEnsaioLigada } from '../_shared/chaveDeEnsaio.ts';
import { ehLeadDaEscola } from './cadastroNaEscola.ts';
import { extrairPrimeiroNome } from './contexto.ts';
import { cabeOLinkAntes, LINK_ANTES } from './escolaAntes.ts';
import type { Telemetria } from './eventos.ts';
import { registrarNaJornada } from './fichaAtendimento.ts';
import { cabeOLink, comABoasVindas, ehBotaoDoLink, estadoDaEscola, falaDoLink, LINK_DA_ESCOLA, textoDoLead, type EstadoDaEscola } from './fluxoDaEscola.ts';
import { cartaoDoLink } from './cartaoDoLink.ts';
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

/** Manda o link de acesso e registra: estado, histórico da IA e telemetria. true = a Meta aceitou. */
export async function enviarOLink(supabase: any, o: {
  conversa: Conversa; remotejid: string; nome: unknown; estado: EstadoDaEscola; tel: Pick<Telemetria, 'registrar'>;
  /** Quem soltou o link: o toque no botão ou a rodada (ele escreveu). */
  porque: 'toque' | 'escreveu'; msgId?: string; link?: string;
}, mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<boolean> {
  const { conversa, estado, tel } = o;
  const inicio = Date.now();
  const anotar = (mudanca: Partial<EstadoDaEscola>) => registrarNaJornada(supabase, conversa.telefone, (j) => ({ ...j, escola: { ...estado, ...estadoDaEscola(j), modelo_id: estado.modelo_id, modelo_em: estado.modelo_em, ...mudanca } }));
  // Marcado antes de enviar: o segundo toque, que chega enquanto o link sai, já encontra a marca.
  await anotar({ link_em: new Date(inicio).toISOString(), ...(o.msgId === undefined ? {} : { link_msg: o.msgId }) });
  const texto = falaDoLink(extrairPrimeiroNome(o.nome as string), o.link);
  // Imagem com botão (cartaoDoLink.ts); recusado, o texto com o link.
  const cartao = cartaoDoLink(texto);
  let envio = await mandar(conversa, cartao ?? { tipo: 'text', conteudo: texto });
  if (cartao && !envio.ok && /^HTTP 4\d\d$/.test(envio.erro ?? '')) envio = await mandar(conversa, { tipo: 'text', conteudo: texto });
  tel.registrar('escola_link', { enviado: envio.ok, clique: o.porque === 'toque' }, Date.now() - inicio, envio.erro);
  if (!envio.ok) {
    await anotar({ link_em: estado.link_em, link_msg: estado.link_msg }); // sem a marca, a próxima mensagem dele tenta de novo
    return false;
  }
  await gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: texto } as Msg);
  return true;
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
    const continuo = await chaveDeEnsaioLigada(supabase, CHAVE_FLUXO_CONTINUO, telefone);
    const boasVindas = await ultimaBoasVindas(supabase, telefone);
    if (continuo && ehOutroNumero(boasVindas, payload.wa_account_id)) return;
    const salvar = (e: EstadoDaEscola | undefined) => registrarNaJornada(supabase, telefone, (j) => ({ ...j, escola: e }));
    if (boasVindas?.nome !== MODELO_DO_LINK) {
      if (antes) await salvar(undefined);
      return;
    }
    const mesma = antes?.modelo_id === boasVindas.id;
    const estado = mesma ? antes! : comABoasVindas(continuo ? antes : null, boasVindas);
    if (!(continuo ? cabeOLink : cabeOLinkAntes)(estado, { msgId: payload.id, fala, agora })) {
      if (!mesma) await salvar(estado);
      return;
    }
    if (!mesma) await salvar(estado);
    await enviarOLink(supabase, {
      conversa: { telefone, waAccountId: payload.wa_account_id ?? null, leadId: payload.lead_id ?? null, oportunidadeId: payload.oportunidade_id ?? null },
      remotejid: String(lead?.remotejid ?? payload.remotejid), nome: lead?.nome, estado, tel, porque: ehBotaoDoLink(fala) ? 'toque' : 'escreveu',
      msgId: String(payload.id ?? ''), link: continuo ? LINK_DA_ESCOLA : LINK_ANTES,
    }, mandar);
  } catch (e) {
    tel.registrar('erro', { onde: 'escola_link' }, undefined, (e as Error)?.message ?? String(e));
  }
}
