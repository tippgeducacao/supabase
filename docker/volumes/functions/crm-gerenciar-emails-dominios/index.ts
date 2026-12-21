// crm-gerenciar-emails-dominios — Gerenciar CRM › E-mails (21/12/2026, pedido do José).
//
// A aba mostra todos os domínios de e-mail da PPG. Os números (envios, abertura, devolução) vêm do
// banco; aqui entra o que o banco não sabe:
//   1. os domínios cadastrados na conta do Resend, inclusive os que o sistema ainda não usa (ppgvet.com)
//      e os da Central de Talentos (vagas. e contas.ppgvet.com.br), com a situação da verificação;
//   2. se cada domínio está na lista negra da Spamhaus (DBL), que pegou o ppgeducacao.com em 16/12/2026.
// Só lê: não muda nada no Resend. Nenhuma chave nem registro de DNS volta para a tela.
//
// Acesso: colaborador logado que gerencia o CRM (`crm_gerenciar_pode`: diretor, admin e o líder do comercial).
import { corsHeaders } from "../_shared/cors.ts";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { listarDominiosResend } from "../_shared/emailProviders/resend.ts";
import { ErroEnvio } from "../_shared/emailProviders/types.ts";
import { conferirListaNegra, dominiosValidos, paraConferir, resumirDominiosResend, type DominioConta } from "./dominiosConta.ts";

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  try {
    await exigirAcesso(req, { usuario: true, rpcPermissao: "crm_gerenciar_pode" });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const pedido = await req.json().catch(() => ({}));
  const pedidos = dominiosValidos((pedido as { dominios?: unknown })?.dominios);

  let resend: { ok: boolean; dominios: DominioConta[]; erro?: string };
  try {
    const lista = await listarDominiosResend({ apiKey: Deno.env.get("RESEND_API_KEY"), timeoutMs: 10_000 });
    resend = { ok: true, dominios: resumirDominiosResend(lista) };
  } catch (e) {
    console.error("[crm-gerenciar-emails-dominios] Resend", e instanceof ErroEnvio ? e.codigo ?? e.message : "falha");
    resend = { ok: false, dominios: [], erro: "Não foi possível consultar a conta do Resend agora." };
  }

  // Os da tela + os do Resend, com o domínio-pai de cada um, sem repetir (o teto fica em dominiosValidos).
  const consultar = paraConferir(pedidos, resend.dominios.map((d) => d.nome));
  const listaNegra = await conferirListaNegra(consultar, async (nome) => (await Deno.resolveDns(nome, "A")) as string[]);

  return json({ resend, lista_negra: listaNegra, conferido_em: new Date().toISOString() });
});
