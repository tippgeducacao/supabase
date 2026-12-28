// O endereço do portfólio (28/12/2026).
//
// Ele era fixo no código. Em 17/12 e em 24/12 o PDF foi trocado no bucket por um arquivo de outro nome: os números que
// tinham a cópia antiga guardada na Meta seguiram mandando o portfólio velho, e os outros recusaram o envio
// (`anexo_indisponivel`). Agora ele mora em crm_materiais_pos (tipo = 'portfolio'), a mesma tabela dos cronogramas:
// trocar o arquivo é atualizar a linha, sem subir código, e a IA do WhatsApp e a do Instagram leem o mesmo lugar.

// deno-lint-ignore no-explicit-any
export async function urlDoPortfolio(admin: any): Promise<string> {
  const { data, error } = await admin.from("crm_materiais_pos").select("url")
    .eq("tipo", "portfolio").eq("ativo", true)
    .order("updated_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error(`cadastro do portfólio não foi lido: ${error.message}`);
  const url = String(data?.url ?? "").trim();
  if (!url) throw new Error("não há portfólio ativo em crm_materiais_pos (tipo = 'portfolio')");
  return url;
}
