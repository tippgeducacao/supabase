// Edge Function: email-track-click
// Redirecionador de cliques — registra e devolve 302 para o destino real.
//
// Par do `email-track-open` (pixel de abertura). O envio embrulha cada link
// navegável em `…/email-track-click?e=<emails_enviados.id>&t=<hmac>&u=<destino>`.
//
// ⚠️ A ASSINATURA NÃO É OPCIONAL. Sem ela isto é um open redirect com o nosso
// domínio: `?u=https://site-de-golpe` viraria link de phishing saindo da nossa
// reputação, e o e-mail legítimo iria junto para o spam. Destino sem assinatura
// válida NÃO redireciona — devolve 400 e não registra nada.
//
// O que o clique alimenta (tudo já existia e estava zerado por falta desta ponta):
//   emails_enviados.clicado_count / clicado_em / status  → relatório de e-mail
//   email_campanhas_envios.clicado_em                   → detalhe da campanha
//   email_campanhas.clicados                             → card e teste A/B
//   email_cliques                                        → QUAL link foi clicado
// Desde 24/12/2026 a escrita é a RPC `email_registrar_clique` (clique de robô marcado, não somado).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { conferirCliqueEmail } from "../_shared/envioComum.ts";
import { candidatosDeDestino } from "./destino.ts";
import { semCodigoDaVaga } from "../_shared/vagaDaAula.ts";
import { ehElementoClique, limparRotuloClique } from "../_shared/emailBuilder/links.ts";

const HTML_ERRO = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">`
  + `<title>Link inválido</title><body style="font-family:Arial,Helvetica,sans-serif;padding:32px;color:#1f2937">`
  + `<h1 style="font-size:18px">Link inválido</h1>`
  + `<p style="font-size:14px;color:#4b5563">Este endereço não confere com o e-mail que o gerou. `
  + `Abra o link direto da mensagem que você recebeu.</p></body></html>`;

const erro = (status: number) => new Response(HTML_ERRO, {
  status,
  headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
});

/** Só http(s). Bloqueia `javascript:`, `data:` e afins mesmo que assinados. */
function destinoValido(bruto: string): string | null {
  try {
    const url = new URL(bruto);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? bruto : null;
  } catch { return null; }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const envioId = url.searchParams.get("e") ?? "";
  const token = url.searchParams.get("t") ?? "";
  const destinoBruto = url.searchParams.get("u") ?? "";
  // Que elemento foi clicado (botão, link, imagem, vídeo) e o rótulo dele. Fora da assinatura:
  // link antigo não os tem e segue valendo; valor inválido vira null, nunca erro.
  const elementoBruto = url.searchParams.get("k");
  const elemento = ehElementoClique(elementoBruto) ? elementoBruto : null;
  const rotulo = limparRotuloClique(url.searchParams.get("r") ?? "") || null;

  const ordem = Number(url.searchParams.get("n"));

  if (!envioId || !token) return erro(400);
  // Links enviados de 22 a 28/09/2026 chegam com lixo depois do destino (ver destino.ts).
  let destino: string | null = null;
  for (const candidato of candidatosDeDestino(destinoBruto)) {
    const valido = destinoValido(candidato);
    if (valido && await conferirCliqueEmail(envioId, valido, token)) { destino = valido; break; }
  }
  if (!destino) return erro(400);

  // Redireciona ANTES de qualquer escrita falhar: quem clicou não pode ficar numa
  // tela de erro porque o banco piscou. O registro é o efeito colateral, não o fim.
  const resposta = Response.redirect(destino, 302);
  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    // Tudo numa função do banco, atômica por envio (24/12/2026): a varredura de antivírus abre
    // todos os links em paralelo e o clique de robô (até 60 s do envio ou 3+ em menos de 2 s)
    // fica guardado em `email_cliques.robo`, fora de `clicado_*`, da campanha e do score.
    const { error } = await supabase.rpc("email_registrar_clique", {
      p_envio: envioId, p_url: semCodigoDaVaga(destino), p_elemento: elemento, p_rotulo: rotulo,
      p_posicao: Number.isInteger(ordem) && ordem > 0 && ordem < 100 ? ordem : null,
    });
    if (error) console.warn("[email-track-click] clique não registrado", { envio: envioId, motivo: error.message });
  } catch { /* o clique já está a caminho do destino; registro é o que se perde */ }

  return resposta;
});
