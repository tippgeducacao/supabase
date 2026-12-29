// A ficha única em texto, para a IA que ajuda o VENDEDOR: Mimosa (análise e chat) e copiloto de reunião (29/12/2026).
// Cada uma montava o seu "quem é o lead" lendo as colunas de `leads`, e a formação aparecia como "interesse" ou não aparecia.
// Quem vale entre duas fontes é a regra única (fichaDoLead.ts). Quem lê é o vendedor, então valor e proposta entram; só o
// copiloto de reunião fica sem dinheiro (decisão do Gustavo em 13/10/2026).
// A IA que fala com o lead monta a dela, sem preço: crm-agente-sdr/fichaDoLead.ts.
import { avisosDeAbordagem, dadosDaFicha, limpo, oQueQuer, oQueTrava, quemE, type FichaDoLead, type LinhaDeFato } from "./fichaDoLead.ts";

type Banco = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> };

const fatos = (f: FichaDoLead, agora: Date): LinhaDeFato[] => {
  const d = dadosDaFicha(f);
  return [...quemE(d, agora), ...oQueQuer(d, agora), ...oQueTrava(d, agora)].filter((l) => l.valor);
};

const DINHEIRO = ["Proposta feita", "Parcela que cabe"];

/** Uma linha por fato, com fonte e data; '' sem ficha. */
export function fichaEmTexto(f: FichaDoLead | null, agora: Date = new Date(), semDinheiro = false): string {
  if (!f) return "";
  return [
    ...avisosDeAbordagem(dadosDaFicha(f), agora).map((a) => `- ${a.aviso}: "${limpo(a.prova, 140)}" (${a.fonte})`),
    ...fatos(f, agora).filter((l) => !semDinheiro || !DINHEIRO.includes(l.campo)).map((l) => `- ${l.campo}: ${limpo(l.valor)}${l.fonte ? ` (${l.fonte})` : ""}`),
  ].join("\n");
}

/** O valor de um fato da ficha, pelo nome da linha ("Onde trabalha"). */
export const fatoDaFicha = (f: FichaDoLead | null, campo: string, agora: Date = new Date()): string =>
  (f && fatos(f, agora).find((l) => l.campo === campo)?.valor) || "";

/** Pelo acesso de quem chama: a RPC só devolve o lead que a pessoa pode ver. Falha = null, e quem chama segue com o cadastro. */
export async function lerFichaDoLead(banco: Banco, leadId: string | null | undefined): Promise<FichaDoLead | null> {
  if (!leadId) return null;
  try {
    const { data, error } = await banco.rpc("crm_ficha_contato", { p_lead_id: leadId });
    if (error) throw new Error(error.message);
    return (data ?? null) as FichaDoLead | null;
  } catch (e) {
    console.warn(`[ficha do lead] ${(e as Error)?.message ?? e}`);
    return null;
  }
}
