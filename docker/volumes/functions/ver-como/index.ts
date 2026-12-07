// "Ver como" (07/12/2026): o dono (só jose@ppgvet.com) abre o sistema como outra pessoa,
// em SOMENTE LEITURA, por 30 minutos, depois de digitar o código do autenticador (2FA
// próprio desta função, independente do login). Regras e travas em _shared/verComo.ts e
// docs/SECURITY.md → "Ver como".
//
// Rotas:
//   POST /ver-como            { acao: "estado" | "configurar" | "confirmar" | "liberar" | "iniciar", ... }
//                             → exige o login do DONO (exigirAcesso + id + e-mail).
//   POST /ver-como/encerrar   → chamada pela própria aba do "ver como", com o acesso emitido
//                             aqui: confere a assinatura (JWT_SECRET) e a claim ver_como_por,
//                             e revoga a sessão em seguranca_sessoes_revogadas.
//   Toda rota exige Origin de localhost (a função só existe no ambiente local).
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import QRCode from "npm:qrcode@1.5.4";
import { exigirAcesso, respostaAcessoNegado, tokenDoCabecalho } from "../_shared/acesso.ts";
import {
  assinarJwt, claimsVerComo, conferirCodigo, gerarSegredo, lerJwtAssinado, origemLocal, otpauthUri,
  VER_COMO_DONO_EMAIL, VER_COMO_DONO_ID, VER_COMO_JANELA_FALHAS_MIN, VER_COMO_LIBERACAO_SEG, VER_COMO_MAX_FALHAS,
} from "../_shared/verComo.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  // Só do ambiente local (pedido do usuário, 07/12/2026): no site publicado a função não existe.
  if (!origemLocal(req.headers.get("Origin"))) return json({ error: "Disponível só no ambiente local." }, 403);

  const url = (Deno.env.get("SUPABASE_URL") ?? "").replace(/\/$/, "");
  const segredoJwt = Deno.env.get("JWT_SECRET") ?? Deno.env.get("SUPABASE_JWT_SECRET") ?? "";
  if (!segredoJwt) return json({ error: "Servidor sem JWT_SECRET" }, 500);
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? null;
  const userAgent = req.headers.get("user-agent")?.slice(0, 300) ?? null;
  const registrar = (evento: string, extra: Record<string, unknown> = {}) =>
    admin.from("ver_como_eventos").insert({ quem_id: VER_COMO_DONO_ID, evento, ip, user_agent: userAgent, ...extra });

  // ── Encerrar: a aba do "ver como" não tem o login do dono, só o acesso emitido aqui.
  if (new URL(req.url).pathname.replace(/\/$/, "").endsWith("/encerrar")) {
    const claims = await lerJwtAssinado(tokenDoCabecalho(req.headers.get("Authorization")) ?? "", segredoJwt);
    const sid = typeof claims?.session_id === "string" ? claims.session_id : "";
    if (!claims || claims.ver_como_por !== VER_COMO_DONO_ID || !UUID.test(sid)) {
      return json({ error: "Acesso inválido" }, 401);
    }
    await admin.from("seguranca_sessoes_revogadas")
      .upsert({ session_id: sid, motivo: "ver_como_encerrado" }, { onConflict: "session_id", ignoreDuplicates: true });
    await registrar("encerrado", { alvo_id: claims.sub, session_id: sid });
    return json({ ok: true });
  }

  // ── Todo o resto: só o dono, logado de verdade (o acesso do "ver como" é recusado pelo GoTrue).
  let quemId: string;
  let tokenDono = "";
  try {
    const quem = await exigirAcesso(req, { usuario: true });
    if (quem.tipo !== "usuario") throw new Error("tipo");
    quemId = quem.usuarioId;
    tokenDono = quem.token;
  } catch (e) {
    if (e instanceof Error && e.message === "tipo") return json({ error: "Função indisponível para esta conta" }, 403);
    return respostaAcessoNegado(e, corsHeaders);
  }
  if (quemId !== VER_COMO_DONO_ID) return json({ error: "Função indisponível para esta conta" }, 403);
  const { data: dono } = await admin.auth.admin.getUserById(quemId);
  if ((dono?.user?.email ?? "").toLowerCase() !== VER_COMO_DONO_EMAIL) {
    return json({ error: "Função indisponível para esta conta" }, 403);
  }

  let corpo: Record<string, unknown> = {};
  try { corpo = await req.json(); } catch { /* corpo vazio = ação inválida logo abaixo */ }
  const acao = String(corpo.acao ?? "");

  const { data: fator } = await admin.from("ver_como_2fa")
    .select("segredo, confirmado_em, ultimo_passo, liberado_ate, liberado_sessao")
    .eq("user_id", VER_COMO_DONO_ID).maybeSingle();

  // Código digitado uma vez libera por 1 h, presa a ESTA sessão do dono (o login dele em outro
  // aparelho não herda a liberação). Pedido do usuário em 07/12/2026: um código por pessoa aberta
  // era demais para tirar os prints de vários líderes em sequência.
  const sessaoDono = (await lerJwtAssinado(tokenDono, segredoJwt))?.session_id;
  const liberado = !!fator?.confirmado_em && typeof sessaoDono === "string"
    && fator.liberado_sessao === sessaoDono && !!fator.liberado_ate && Date.parse(fator.liberado_ate) > Date.now();

  if (acao === "estado") {
    return json({ configurado: !!fator?.confirmado_em, liberado_ate: liberado ? fator!.liberado_ate : null });
  }

  if (acao === "configurar") {
    // Autenticador já ligado não se troca por aqui: quem pegasse a sessão do dono poderia
    // cadastrar o celular dele. Trocar = TI apaga a linha em ver_como_2fa (docs/SECURITY.md).
    if (fator?.confirmado_em) return json({ error: "O autenticador já está conectado." }, 409);
    const segredo = gerarSegredo();
    const { error } = await admin.from("ver_como_2fa").upsert({
      user_id: VER_COMO_DONO_ID, segredo, confirmado_em: null, ultimo_passo: 0,
    });
    if (error) return json({ error: "Não foi possível preparar o autenticador" }, 500);
    const uri = otpauthUri(segredo, VER_COMO_DONO_EMAIL);
    const qrSvg: string = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    return json({ segredo, uri, qr_svg: qrSvg });
  }

  if (acao !== "confirmar" && acao !== "liberar" && acao !== "iniciar") return json({ error: "Ação inválida" }, 400);
  if (!fator) return json({ error: "Conecte o autenticador primeiro." }, 409);
  if (acao !== "confirmar" && !fator.confirmado_em) return json({ error: "Conecte o autenticador primeiro." }, 409);
  if (acao === "confirmar" && fator.confirmado_em) return json({ error: "O autenticador já está conectado." }, 409);

  // Confere o código e libera 1 h nesta sessão. Devolve a Response de erro, ou null se passou.
  let liberadoAte: string | null = liberado ? fator.liberado_ate : null;
  const conferirELiberar = async (): Promise<Response | null> => {
    if (acao === "iniciar" && !String(corpo.codigo ?? "").trim()) {
      return json({ error: "Digite o código do autenticador.", precisa_codigo: true }, 401);
    }
    // Trava contra chute: 5 códigos errados em 15 min.
    const desde = new Date(Date.now() - VER_COMO_JANELA_FALHAS_MIN * 60_000).toISOString();
    const { count: falhas } = await admin.from("ver_como_eventos").select("id", { count: "exact", head: true })
      .eq("quem_id", VER_COMO_DONO_ID).eq("evento", "falha_codigo").gte("criado_em", desde);
    if ((falhas ?? 0) >= VER_COMO_MAX_FALHAS) {
      return json({ error: `Muitos códigos errados. Espere ${VER_COMO_JANELA_FALHAS_MIN} minutos.` }, 429);
    }
    const passo = await conferirCodigo(
      fator.segredo, String(corpo.codigo ?? ""), Math.floor(Date.now() / 1000), Number(fator.ultimo_passo ?? 0),
    );
    if (passo === null) {
      await registrar("falha_codigo", { alvo_id: UUID.test(String(corpo.alvo_id ?? "")) ? corpo.alvo_id : null });
      return json({ error: "Código incorreto ou já usado. Espere o próximo código e tente de novo." }, 401);
    }
    const sessao = typeof sessaoDono === "string" ? sessaoDono : null;
    liberadoAte = sessao ? new Date(Date.now() + VER_COMO_LIBERACAO_SEG * 1000).toISOString() : null;
    // Grava o passo só se ainda for maior (duas chamadas com o mesmo código: só uma passa).
    const { data: gravou } = await admin.from("ver_como_2fa")
      .update({
        ultimo_passo: passo,
        liberado_ate: liberadoAte,
        liberado_sessao: sessao,
        ...(acao === "confirmar" ? { confirmado_em: new Date().toISOString() } : {}),
      })
      .eq("user_id", VER_COMO_DONO_ID).lt("ultimo_passo", passo).select("user_id");
    if (!gravou?.length) return json({ error: "Código já usado. Espere o próximo código." }, 401);
    await registrar(acao === "confirmar" ? "configurado" : "liberado", { expira_em: liberadoAte });
    return null;
  };
  // Liberado nesta sessão: "iniciar" abre sem pedir o código de novo.
  if (!(acao === "iniciar" && liberado)) {
    const falhou = await conferirELiberar();
    if (falhou) return falhou;
  }

  if (acao === "confirmar") return json({ configurado: true, liberado_ate: liberadoAte });
  if (acao === "liberar") return json({ liberado_ate: liberadoAte });

  // ── iniciar
  const alvoId = String(corpo.alvo_id ?? "");
  if (!UUID.test(alvoId) || alvoId === VER_COMO_DONO_ID) return json({ error: "Escolha outra pessoa." }, 400);
  const { data: perfil } = await admin.from("profiles").select("name, ativo").eq("id", alvoId).maybeSingle();
  if (!perfil) return json({ error: "Pessoa não encontrada." }, 404);
  if (perfil.ativo === false) return json({ error: "Essa conta está desativada." }, 400);
  const { data: alvoAuth, error: erroAlvo } = await admin.auth.admin.getUserById(alvoId);
  if (erroAlvo || !alvoAuth?.user) return json({ error: "Essa pessoa não tem login no sistema." }, 404);

  const agoraSeg = Math.floor(Date.now() / 1000);
  const sessionId = crypto.randomUUID();
  const claims = claimsVerComo({
    alvo: {
      id: alvoId, email: alvoAuth.user.email ?? null,
      app_metadata: alvoAuth.user.app_metadata, user_metadata: alvoAuth.user.user_metadata,
    },
    quemId: VER_COMO_DONO_ID, sessionId, agoraSeg, urlSupabase: url,
  });
  const token = await assinarJwt(claims, segredoJwt);
  const expiraEm = new Date(Number(claims.exp) * 1000).toISOString();
  await registrar("inicio", { alvo_id: alvoId, session_id: sessionId, expira_em: expiraEm });

  return json({
    access_token: token,
    expires_at: claims.exp,
    expires_in: Number(claims.exp) - agoraSeg,
    user: alvoAuth.user,
    alvo_nome: perfil.name,
    liberado_ate: liberadoAte,
  });
});
