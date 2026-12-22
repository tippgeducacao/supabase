// mkt-grupos-whatsapp-conferir — ocupação e "funciona / quebrado" dos grupos de WhatsApp dos sites
// (Landing Pages › Grupos de WhatsApp, 01/12/2026).
//
// Lê cada convite pela Uazapi `POST /group/inviteInfo`, que mostra o grupo SEM entrar nele e sem mandar
// nada, pela linha Web SDRs (decisão do usuário, 01/12/2026); com ela fora (desligada em 15/12/2026), pela
// primeira linha do WhatsApp Web conectada (`escolherLinha`, 22/12/2026). Quem chama:
//   - o cron mkt-grupos-whatsapp-diario (todo dia de manhã), com o segredo do cofre no cabeçalho
//     x-mkt-grupos-cron: confere até 40 grupos não conferidos nas últimas 20 horas por chamada;
//   - o botão "Conferir" da tela (Marketing logado), com { ids: [...] } (até 40).
// Cada link é lido uma vez e o resultado vai para todas as linhas com ele (o mesmo grupo em vários lugares).
// Mapa: docs/Marketing — Portal e Conteúdo.md.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { escolherLinha, lerInviteInfo, type LinhaDeConsulta } from "./regras.ts";

/** Linha preferida: Web SDRs (wa_conexoes, instancia_nome "SDR"). Só consulta: não entra nem envia. */
const LINHA_CONSULTA = "95106a87-ef41-45bd-8ae5-d4421c66943b";
const MAX_POR_CHAMADA = 40;
const INTERVALO_MS = 1500;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const segredoCron = req.headers.get("x-mkt-grupos-cron");
  if (segredoCron) {
    const { data, error } = await admin.rpc("mkt_grupos_validar_cron", { p_segredo: segredoCron });
    if (error || data !== true) return json({ ok: false, erro: "Não autorizado" }, 401);
  } else {
    try {
      await exigirAcesso(req, { usuario: true, rpcPermissao: "is_marketing_user" });
    } catch (e) {
      return respostaAcessoNegado(e, corsHeaders);
    }
  }

  let ids: string[] = [];
  try {
    const corpo = await req.json();
    if (Array.isArray(corpo?.ids)) ids = corpo.ids.filter((x: unknown) => typeof x === "string").slice(0, MAX_POR_CHAMADA);
  } catch { /* corpo vazio = lote do cron */ }

  let consulta = admin.from("mkt_grupos_whatsapp").select("id, url");
  consulta = ids.length
    ? consulta.in("id", ids)
    : consulta
        .eq("ativo", true)
        .or(`conferido_em.is.null,conferido_em.lt.${new Date(Date.now() - 20 * 3600000).toISOString()}`)
        .order("conferido_em", { ascending: true, nullsFirst: true })
        .limit(MAX_POR_CHAMADA);
  const { data: grupos, error: erroGrupos } = await consulta;
  if (erroGrupos) return json({ ok: false, erro: erroGrupos.message }, 500);
  if (!grupos?.length) return json({ ok: true, conferidos: 0, funcionam: 0, quebrados: 0, falhas: 0 });

  // A preferida e as conectadas, da confirmação de status mais recente para a mais antiga.
  const { data: linhas } = await admin
    .from("wa_conexoes")
    .select("id, numero_display, server_url, status_conexao, ativo, ultimo_status_em, wa_conexoes_secrets(token)")
    .eq("provider", "uazapi")
    .or(`id.eq.${LINHA_CONSULTA},status_conexao.eq.conectado`)
    .order("ultimo_status_em", { ascending: false, nullsFirst: false });
  type Segredo = { token?: string | null };
  const linha = escolherLinha(
    ((linhas ?? []) as (Omit<LinhaDeConsulta, "token"> & { wa_conexoes_secrets?: Segredo | Segredo[] | null })[]).map((l) => {
      const s = l.wa_conexoes_secrets;
      return { ...l, token: (Array.isArray(s) ? s[0]?.token : s?.token) ?? null };
    }),
    LINHA_CONSULTA,
  );
  if (!linha) {
    return json({ ok: false, erro: "Nenhuma linha do WhatsApp Web está conectada para conferir os grupos. Conecte uma em WhatsApp Web e confira de novo." }, 503);
  }
  const token = linha.token!;
  console.log(`[mkt-grupos-whatsapp-conferir] linha=${linha.numero_display ?? linha.id}`);

  // Um link em vários lugares (Novo grupo, 02/12/2026) é lido uma vez só e o resultado vale para todas
  // as linhas dele.
  const links = [...new Set(grupos.map((g) => g.url as string))];
  let ok = 0, quebrados = 0, falhas = 0;
  for (const [i, url] of links.entries()) {
    if (i > 0) await esperar(INTERVALO_MS);
    let status = 0, corpo: unknown = null;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const r = await fetch(`${String(linha.server_url).replace(/\/+$/, "")}/group/inviteInfo`, {
        method: "POST",
        headers: { Accept: "application/json", "Content-Type": "application/json", token },
        body: JSON.stringify({ invitecode: url }),
        signal: ctrl.signal,
      }).finally(() => clearTimeout(timer));
      status = r.status;
      corpo = await r.json().catch(() => ({}));
    } catch (e) {
      corpo = { error: e instanceof Error ? e.message : String(e) };
    }
    const c = lerInviteInfo(status, corpo);
    const agora = new Date().toISOString();
    const mudanca = c.situacao === "ok"
      ? { situacao: "ok", nome_grupo: c.nome, participantes: c.participantes, erro: null, conferido_em: agora }
      : c.situacao === "quebrado"
        ? { situacao: "quebrado", participantes: null, erro: c.erro, conferido_em: agora }
        // Falhou: guarda o motivo e NÃO marca conferido, para o próximo lote do cron tentar de novo.
        : { erro: c.erro };
    // Grava pelo link lido, em todos os lugares dele: se alguém trocou o link no meio, o resultado velho não entra.
    await admin.from("mkt_grupos_whatsapp").update(mudanca).eq("url", url);
    if (c.situacao === "ok") ok++;
    else if (c.situacao === "quebrado") quebrados++;
    else falhas++;
    // Três falhas seguidas no começo = a linha ou a Uazapi está com problema: para e tenta no próximo lote.
    if (falhas >= 3 && ok + quebrados === 0) break;
  }
  console.log(`[mkt-grupos-whatsapp-conferir] ok=${ok} quebrados=${quebrados} falhas=${falhas}`);
  return json({ ok: true, conferidos: ok + quebrados, funcionam: ok, quebrados, falhas });
});
