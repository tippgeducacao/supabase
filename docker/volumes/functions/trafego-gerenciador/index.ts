// Tráfego Pago › Campanhas: os números da Meta ao vivo e o pausar/ativar. Regras e porquês em ./handler.ts.
//
// Quem chama: a aba Campanhas do Tráfego Pago (Portal Marketing), com a sessão de quem está logado.
//   { "acao": "metricas", "inicio": "2026-11-27", "fim": "2026-12-03", "contas": ["1187337038878748"] }
//   { "acao": "status", "conta": "1187337038878748", "nivel": "anuncio", "id": "1202…", "ativo": false }
//   { "acao": "orcamento", "conta": "1187337038878748", "nivel": "campanha", "id": "1202…", "tipo": "dia", "valor": 50 }
// Ver: trafego_pode_ver (Marketing e diretoria). Pausar, ativar e mudar o orçamento: trafego_pode_operar_meta
// (diretoria e o gestor de tráfego avisado na aprovação). Token: o de meta_accounts, que não sai do servidor.
// A chave de serviço só LÊ (conferência pelo próprio servidor): mexer na Meta pede a sessão de alguém.
// "forcar" (botão Atualizar): true ou a lista de contas a ler de novo, se a guardada passou de 2 min.
// A leitura guardada e a cota de cada conta: trafego_meta_leituras e trafego_meta_cota (só a service_role).
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import {
  atualizarLeiturasGuardadas, atualizarOrcamentoGuardado, contaSemPrefixo, ErroGerenciador, lerMetricas, mudarOrcamento,
  mudarStatus, validarPedidoOrcamento, validarPedidoStatus,
  type ContaMeta, type CotaGuardada, type Guarda, type LeituraGuardada,
} from "./handler.ts";

/** Quanto tempo a vez de ler uma conta fica presa se a leitura morrer no meio (o prazo é 50 s). */
const VEZ_EXPIRA_MS = 60_000;
/** Leitura guardada mais velha que isso é apagada (a tela reaproveita por no máximo 1 h). */
const LEITURA_APAGA_MS = 3 * 86_400_000;

const iso = (v: string | null | undefined) => (v ? new Date(v).toISOString() : null);

function guardaNoBanco(admin: SupabaseClient): Guarda {
  const leituraDaLinha = (r: { conta: string; inicio: string; fim: string; lido_em: string; dados: LeituraGuardada["dados"] }): LeituraGuardada =>
    ({ conta: r.conta, inicio: r.inicio, fim: r.fim, lido_em: iso(r.lido_em)!, dados: r.dados });
  return {
    async leituras(contas, inicio, fim) {
      const { data, error } = await admin.from("trafego_meta_leituras")
        .select("conta, inicio, fim, lido_em, dados").in("conta", contas).eq("inicio", inicio).eq("fim", fim);
      if (error) throw new Error(error.message);
      return (data ?? []).map(leituraDaLinha);
    },
    async leiturasDaConta(conta) {
      const { data, error } = await admin.from("trafego_meta_leituras")
        .select("conta, inicio, fim, lido_em, dados").eq("conta", conta);
      if (error) throw new Error(error.message);
      return (data ?? []).map(leituraDaLinha);
    },
    async guardarLeitura(l) {
      const { error } = await admin.from("trafego_meta_leituras")
        .upsert({ conta: l.conta, inicio: l.inicio, fim: l.fim, lido_em: l.lido_em, dados: l.dados }, { onConflict: "conta,inicio,fim" });
      if (error) throw new Error(error.message);
      await admin.from("trafego_meta_leituras").delete().lt("lido_em", new Date(Date.now() - LEITURA_APAGA_MS).toISOString());
    },
    async cotas(contas) {
      const { data, error } = await admin.from("trafego_meta_cota").select("conta, bloqueada_ate").in("conta", contas);
      if (error) throw new Error(error.message);
      return ((data ?? []) as { conta: string; bloqueada_ate: string | null }[])
        .map((r): CotaGuardada => ({ conta: r.conta, bloqueada_ate: iso(r.bloqueada_ate) }));
    },
    async guardarCota(conta, c) {
      const { error } = await admin.from("trafego_meta_cota").upsert({
        conta,
        bloqueada_ate: c.bloqueada_ate,
        // sem número da Meta nesta leitura, fica o último que ela mandou
        ...(c.uso_pct !== null ? { uso_pct: c.uso_pct } : {}),
        ...(c.nivel_acesso ? { nivel_acesso: c.nivel_acesso } : {}),
        lendo_desde: null,
        atualizado_em: new Date().toISOString(),
      }, { onConflict: "conta" });
      if (error) throw new Error(error.message);
    },
    async pegarVez(conta, agora) {
      // a linha da conta precisa existir para a troca condicional abaixo
      await admin.from("trafego_meta_cota").upsert({ conta }, { onConflict: "conta", ignoreDuplicates: true });
      const expirou = new Date(agora.getTime() - VEZ_EXPIRA_MS).toISOString();
      const { data, error } = await admin.from("trafego_meta_cota")
        .update({ lendo_desde: agora.toISOString() })
        .eq("conta", conta)
        .or(`lendo_desde.is.null,lendo_desde.lt.${expirou}`)
        .select("conta");
      if (error) throw new Error(error.message);
      return (data ?? []).length > 0;
    },
  };
}

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método não permitido" }, 405);

  let chamador;
  try {
    chamador = await exigirAcesso(req, { usuario: true, rpcPermissao: "trafego_pode_ver", servico: true });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const guarda = guardaNoBanco(admin);
  const corpo = (await req.json().catch(() => ({}))) as Record<string, unknown>;

  const lerContas = async (): Promise<ContaMeta[]> => {
    const { data, error } = await admin
      .from("meta_accounts")
      .select("ad_account_id, account_name, access_token")
      .eq("is_active", true);
    if (error) throw new ErroGerenciador(500, error.message);
    return ((data ?? []) as { ad_account_id: string; account_name: string | null; access_token: string | null }[])
      .filter((c) => !!c.access_token)
      .map((c) => ({ id: contaSemPrefixo(c.ad_account_id), nome: c.account_name, token: c.access_token as string }));
  };

  try {
    if (corpo.acao === "metricas") {
      return json(await lerMetricas({ fetch, guarda }, await lerContas(), corpo));
    }

    // Pausar, ativar e mudar o orçamento é de quem opera o tráfego; a conferência roda com a sessão da pessoa.
    const podeOperar = async (): Promise<boolean> => {
      const sessao = chamador.tipo === "usuario" ? chamador.token : null;
      if (!sessao) return false;
      const r = await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/trafego_pode_operar_meta`, {
        method: "POST",
        headers: {
          apikey: Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
          Authorization: `Bearer ${sessao}`,
          "Content-Type": "application/json",
        },
        body: "{}",
      });
      return r.ok && (await r.json().catch(() => false)) === true;
    };

    if (corpo.acao === "status") {
      if (chamador.tipo !== "usuario") return json({ error: "Pausar e ativar pede a sessão de alguém da diretoria ou do tráfego." }, 403);
      if (!(await podeOperar())) {
        return json({ error: "Pausar e ativar na Meta é da diretoria e do gestor de tráfego." }, 403);
      }

      const pedido = validarPedidoStatus(corpo);
      const conta = (await lerContas()).find((c) => c.id === pedido.conta);
      const registrar = (extra: { objeto_nome?: string | null; status_depois?: string | null; erro?: string | null }) =>
        admin.from("trafego_meta_acoes").insert({
          ad_account_id: pedido.conta,
          nivel: pedido.nivel,
          objeto_id: pedido.id,
          acao: pedido.ativo ? "ativar" : "pausar",
          feito_por: chamador.tipo === "usuario" ? chamador.usuarioId : null,
          ...extra,
        });
      try {
        const feito = await mudarStatus({ fetch }, conta, pedido);
        await registrar({ objeto_nome: feito.nome, status_depois: feito.status_efetivo ?? feito.status });
        // a leitura guardada muda junto: quem abrir a aba agora já vê pausado (ou ativo)
        await atualizarLeiturasGuardadas(guarda, pedido, feito)
          .catch((e) => console.log(`[trafego-gerenciador] guarda (status): ${e instanceof Error ? e.message : String(e)}`));
        return json(feito);
      } catch (e) {
        await registrar({ erro: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    }

    if (corpo.acao === "orcamento") {
      if (chamador.tipo !== "usuario") return json({ error: "Mudar o orçamento pede a sessão de alguém da diretoria ou do tráfego." }, 403);
      if (!(await podeOperar())) {
        return json({ error: "Mudar o orçamento na Meta é da diretoria e do gestor de tráfego." }, 403);
      }

      const pedido = validarPedidoOrcamento(corpo);
      const conta = (await lerContas()).find((c) => c.id === pedido.conta);
      const registrar = (extra: { objeto_nome?: string | null; orcamento_antes?: number | null; orcamento_depois?: number | null; erro?: string | null }) =>
        admin.from("trafego_meta_acoes").insert({
          ad_account_id: pedido.conta,
          nivel: pedido.nivel,
          objeto_id: pedido.id,
          acao: "orcamento",
          orcamento_tipo: pedido.tipo,
          feito_por: chamador.tipo === "usuario" ? chamador.usuarioId : null,
          ...extra,
        });
      try {
        const feito = await mudarOrcamento({ fetch }, conta, pedido);
        await registrar({
          objeto_nome: feito.nome,
          orcamento_antes: feito.antes,
          orcamento_depois: (pedido.tipo === "dia" ? feito.orcamento_dia : feito.orcamento_total) ?? pedido.valor,
        });
        await atualizarOrcamentoGuardado(guarda, pedido, feito)
          .catch((e) => console.log(`[trafego-gerenciador] guarda (orçamento): ${e instanceof Error ? e.message : String(e)}`));
        return json(feito);
      } catch (e) {
        await registrar({ orcamento_depois: pedido.valor, erro: e instanceof Error ? e.message : String(e) });
        throw e;
      }
    }

    return json({ error: "Ação desconhecida." }, 400);
  } catch (e) {
    if (e instanceof ErroGerenciador) return json({ error: e.message, ...(e.limite ? { limite: true } : {}), ...(e.extra ?? {}) }, e.status);
    console.error("trafego-gerenciador", e);
    return json({ error: "Não deu para falar com a Meta agora. Tente de novo." }, 500);
  }
});
