// Indicado de embaixador que JÁ era contato com consultor (03/12/2026): o card novo vai para quem já
// atende a pessoa, em vez de entrar no rodízio da ficha da pós. Só vale para o cadastro da página do
// embaixador; os demais leads seguem a regra de distribuição de cada ficha.

const RODIZIOS = new Set(["setor_equipe", "time_do_produto", "sequencial", "menos_oportunidades", "aleatorio"]);

export const veioDePaginaDeEmbaixador = (payload: Record<string, unknown>): boolean =>
  payload.utm_source === "embaixador" && payload.utm_medium === "pagina-embaixador";

export async function donoDoIndicado(args: {
  // deno-lint-ignore no-explicit-any
  admin: any;
  payload: Record<string, unknown>;
  contatoJaExistia: boolean;
  leadId: string | null;
  estrategia: string;
}): Promise<string | null> {
  const { admin, payload, contatoJaExistia, leadId, estrategia } = args;
  if (!leadId || !contatoJaExistia || !RODIZIOS.has(estrategia) || !veioDePaginaDeEmbaixador(payload)) return null;
  const { data: lead } = await admin.from("leads").select("vendedor_atribuido").eq("id", leadId).maybeSingle();
  const dono = lead?.vendedor_atribuido as string | null | undefined;
  if (!dono) return null;
  const { data: perfil } = await admin.from("profiles").select("ativo").eq("id", dono).maybeSingle();
  return perfil?.ativo === true ? dono : null;
}
