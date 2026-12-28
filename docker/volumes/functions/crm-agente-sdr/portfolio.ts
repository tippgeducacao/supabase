// Portfólio da PPGVET pelo WhatsApp — aula MVP, sem pós relacionada (28/09/2026).
//
// O roteiro da aula sempre mandou chamar envia_informacoes com conteudo="portfolio", mas o
// executor real não tinha esse conteúdo (só o simulador fingia o envio) e o enum da tool nem
// aceitava o valor. Agora o PDF sai de verdade, pela conta da conversa, como documento — o
// MESMO arquivo que o Instagram já manda (_shared/materialPortfolio.ts). A formação é confirmada
// antes (regra do Gustavo): no canário pela trava da ficha, como o cronograma; no Claude pelo
// roteiro ("a troca" da seção CRONOGRAMA).

import { IG_PORTFOLIO_ARQUIVO } from '../_shared/igWhatsapp.ts';
import { urlDoPortfolio } from '../_shared/materialPortfolio.ts';
import type { CtxConversa } from './tools.ts';
import { FALA_DEPOIS_DO_PORTFOLIO_CADASTRO, FALA_DEPOIS_DO_PORTFOLIO_INDICACAO } from './indicacaoPortfolio.ts';
import { falaComQuemIndicou } from './quemIndicou.ts';
import { FALA_DEPOIS_DO_PORTFOLIO_ESCOLA } from './cadastroNaEscola.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SEND_URL = (Deno.env.get('AGENTE_SDR_SEND_URL') ?? `${SUPABASE_URL}/functions/v1/crm-whatsapp-send`).replace(/\/$/, '');

export const LEGENDA_PORTFOLIO = 'Portfólio das pós-graduações da PPGVET 📄';
/** A frase exata depois do envio (a Luna segue o retorno da tool ao pé da letra). */
export const FALA_DEPOIS_DO_PORTFOLIO = 'te enviei o portfólio por aqui. qual área chamou mais a sua atenção?';

export type EnvioPortfolio = { ok: boolean; erro?: string };

/** A fala depois do portfólio para o lead sem pós: cadastro próprio (Linktree) ou indicação (com quem indicou). */
export function falaDepoisDoPortfolioSemPos(ctx: Pick<CtxConversa, 'cadastroProprio' | 'quemIndicou' | 'leadDaEscola'>): string {
  if (ctx.leadDaEscola) return FALA_DEPOIS_DO_PORTFOLIO_ESCOLA;
  return ctx.cadastroProprio ? FALA_DEPOIS_DO_PORTFOLIO_CADASTRO : falaComQuemIndicou(FALA_DEPOIS_DO_PORTFOLIO_INDICACAO, ctx.quemIndicou ?? '');
}

/** O modelo às vezes troca os campos (conteudo="cronograma", curso_escolhido="portfolio"). */
export function pedidoDePortfolio(input: Record<string, unknown> | null | undefined): boolean {
  const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  return norm(input?.conteudo) === 'portfolio' || norm(input?.curso_escolhido) === 'portfolio';
}

/**
 * Retorno de atualizar_dados_lead numa aula SEM pós, com a formação registrada. No simulador
 * (28/09) o Claude e a Luna registraram a graduação e NÃO mandaram o portfólio que o lead
 * aceitou (um trocou os campos, a outra listou as pós em texto). Frase exata no ponto de uso.
 */
export function passoAulaSemPos(input: Record<string, unknown> | null | undefined): string {
  const concluida = String(input?.graduacao_concluida ?? '').trim().toLowerCase();
  if (concluida === 'nao' || (!String(input?.formacao ?? '').trim() && !concluida && !String(input?.tempo_formacao ?? '').trim())) return '';
  return 'PRÓXIMO PASSO (aula sem pós relacionada): se ele aceitou receber o catálogo, chame AGORA envia_informacoes com '
    + 'conteudo="portfolio" e curso_escolhido="portfolio", antes de qualquer outra pergunta, e não liste as pós em texto. '
    + 'A compatibilidade é checada depois, quando ele escolher a pós.';
}

/** O retorno da tool — o mesmo texto no executor real e no simulador. */
export function resultadoPortfolio(id: string, envio: EnvioPortfolio, fala: string | null = FALA_DEPOIS_DO_PORTFOLIO): Record<string, unknown> {
  // Lead da Escola que já tem uma pós e pediu o portfólio (23/12/2026): é um material a mais, a conversa não recomeça.
  if (envio.ok && !fala) {
    return {
      id, portfolio_enviado: true,
      resultado: 'O portfólio (PDF com todas as pós e MBAs da PPGVET) foi enviado ao lead. Diga em uma frase que ele está aqui na conversa '
        + 'e siga de onde a conversa estava, com a mesma pós, a não ser que ele escolha outra.',
    };
  }
  if (envio.ok) {
    return {
      id, portfolio_enviado: true,
      resultado: 'O portfólio (PDF com todas as pós e MBAs da PPGVET) foi enviado ao lead. '
        + `Diga exatamente: "${fala}". Quando ele disser a pós ou a área, chame consulta_pos_disponiveis `
        + 'com trocar_para = o que ele disse e siga o fluxo com a pós encontrada.',
    };
  }
  return {
    id, portfolio_enviado: false, status: 'falhou',
    resultado: 'O portfólio NÃO foi enviado (falha no envio). Não diga que enviou. Diga que o arquivo não saiu agora '
      + 'e pergunte em qual área ele gostaria de se especializar.',
  };
}

export async function enviarPortfolio(supabase: any, ctx: CtxConversa, id: string, enviar: typeof fetch = fetch): Promise<Record<string, unknown>> {
  if (ctx.canal === 'webchat') {
    return { id, portfolio_enviado: false, resultado: 'O portfólio em PDF só sai pelo WhatsApp. Pergunte em qual área ele gostaria de se especializar.' };
  }
  let envio: EnvioPortfolio;
  try {
    const anexoUrl = await urlDoPortfolio(supabase);
    const res = await enviar(SEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${SERVICE_ROLE}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telefone: ctx.telefone,
        tipo: 'document',
        origem: 'ia',
        anexo_url: anexoUrl,
        filename: IG_PORTFOLIO_ARQUIVO,
        mime_type: 'application/pdf',
        conteudo: LEGENDA_PORTFOLIO,
        wa_account_id: ctx.waAccountId,
        lead_id: ctx.leadId,
        oportunidade_id: ctx.oportunidadeId,
      }),
    });
    const corpo = await res.json().catch(() => null);
    envio = res.ok && corpo?.success === true ? { ok: true } : { ok: false, erro: `HTTP ${res.status}` };
    if (!envio.ok) console.error(`[crm-agente-sdr] portfólio não saiu para ${ctx.telefone}: ${envio.erro}`);
  } catch (e) {
    envio = { ok: false, erro: (e as Error)?.message ?? String(e) };
    console.error(`[crm-agente-sdr] portfólio não saiu para ${ctx.telefone}: ${envio.erro}`);
  }
  return resultadoPortfolio(id, envio, ctx.semPosDefinida ? falaDepoisDoPortfolioSemPos(ctx) : ctx.leadDaEscola ? null : FALA_DEPOIS_DO_PORTFOLIO);
}
