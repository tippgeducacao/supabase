// Boas-vindas da Escola: uma por conversa (24/12/2026, pedido do Gustavo, caso 0346).
//
// Quem se cadastra de novo com a conversa da Escola aberta não recebe outra boas-vindas: a que ele já tem continua valendo
// e a IA segue de onde parou. O resto do cadastro acontece igual (curso, segmento, card, linha do tempo).
import { CHAVE_FLUXO_CONTINUO, conversaDaEscolaAberta, ehBoasVindasDaEscola } from "../_shared/boasVindasDaEscola.ts";
import { chaveDeEnsaioLigada } from "../_shared/chaveDeEnsaio.ts";

export const TITULO_DA_BOAS_VINDAS_NAO_REPETIDA = "Nova inscrição na Escola com a conversa aberta: a boas-vindas não foi enviada de novo";

/** Este modelo é a boas-vindas da Escola e a pessoa já está na conversa dela? Leitura falhou = não, e o envio sai como sempre. */
export async function repeteABoasVindas(admin: any, templateName: string, telefone: string): Promise<boolean> {
  if (!ehBoasVindasDaEscola(templateName)) return false;
  try {
    return await chaveDeEnsaioLigada(admin, CHAVE_FLUXO_CONTINUO, telefone)
      && await conversaDaEscolaAberta(admin, telefone, Date.now());
  } catch (e: any) {
    console.error("[crm-lead-webhook] conversa da Escola não lida (envia a boas-vindas):", e?.message);
    return false;
  }
}
