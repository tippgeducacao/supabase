// financeiro-ler-comprovante
//
// Lê o comprovante anexado a um lançamento (despesa, no dia a dia) e grava os dados do
// pagamento em `fin_lancamento_comprovante`: ID Pix, linha digitável, nº do agendamento,
// nosso número, autenticação, data e valor pagos, favorecido e CPF/CNPJ. É o que o Exportar
// de Lançamentos leva para conciliar com o extrato (O.S. do Derick, 14/12/2026).
//
// Quem chama:
//   - o cron `fin-ler-comprovantes` (a cada minuto, só quando há fila), com o segredo
//     X-Cron-Token de `app_secrets` — a chave de serviço do banco é inválida nesta instância
//     (ver 20261013060000_tiktok_publish_cron_token.sql);
//   - a pessoa do Financeiro, pelo "Ler agora"/"Ler de novo" do clipe da despesa:
//     { lancamento_id, forcar? }.
//
// A fila nasce no banco: o gatilho `trg_fin_comprovante_marca_leitura` põe o lançamento como
// "pendente" sempre que `fin_lancamentos.comprovante_path` muda. Exportar NÃO relê nada.
//
// Deploy: git push (deploy-edges.yml), NUNCA o Deploy do Dokploy.
import { createClient } from "npm:@supabase/supabase-js@2";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { getSegredo } from "../_shared/segredos.ts";
import { lerComprovante, MODELOS_PADRAO, tipoDoArquivo, type ModelosLeitura } from "./leitura.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BUCKET = "documentos-vendas";
/** Por chamada do cron. Com 4 em paralelo, cabe folgado no minuto do cron. */
const LOTE_FILA = 8;
const PARALELO = 4;
const MAX_BYTES = 20 * 1024 * 1024;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function admin() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
}
type Admin = ReturnType<typeof admin>;

/** Chave do Google: `ai_api_keys` é a fonte de verdade (a env já veio inválida antes). */
async function chaveGoogle(sb: Admin): Promise<string | null> {
  try {
    const { data } = await sb
      .from("ai_api_keys")
      .select("api_key")
      .eq("provider", "google")
      .eq("is_active", true)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data?.api_key) return data.api_key as string;
  } catch { /* cai na env */ }
  return Deno.env.get("GOOGLE_API_KEY") || Deno.env.get("GEMINI_API_KEY") || null;
}

function modelos(): ModelosLeitura {
  return {
    leitura: Deno.env.get("FIN_COMPROVANTE_MODELO_LEITURA") || MODELOS_PADRAO.leitura,
    transcricao: Deno.env.get("FIN_COMPROVANTE_MODELO_TRANSCRICAO") || MODELOS_PADRAO.transcricao,
  };
}

interface ItemFila {
  lancamento_id: string;
  arquivo_path: string;
  tentativas: number;
}

async function processar(sb: Admin, chave: string, item: ItemFila): Promise<{ id: string; status: string; erro?: string }> {
  try {
    const { data: blob, error } = await sb.storage.from(BUCKET).download(item.arquivo_path);
    if (error || !blob) throw new Error(`não foi possível baixar o arquivo: ${error?.message ?? "vazio"}`);
    if (blob.size > MAX_BYTES) throw new Error(`arquivo grande demais (${Math.round(blob.size / 1024 / 1024)} MB)`);

    const mime = tipoDoArquivo(item.arquivo_path, blob.type);
    if (!mime) {
      // XML de nota, planilha etc.: não é comprovante legível. Não adianta tentar de novo.
      await sb.rpc("fin_comprovante_gravar_leitura", {
        p_lancamento_id: item.lancamento_id,
        p_arquivo_path: item.arquivo_path,
        p_status: "nao_e_comprovante",
        p_leitura: null,
        p_tipo_documento: "outro",
        p_dados: {},
        p_bruto: { motivo: `tipo de arquivo não suportado (${blob.type || "desconhecido"})` },
      });
      return { id: item.lancamento_id, status: "nao_e_comprovante" };
    }

    const bytes = new Uint8Array(await blob.arrayBuffer());
    const r = await lerComprovante(bytes, mime, chave, modelos());
    const { error: e2 } = await sb.rpc("fin_comprovante_gravar_leitura", {
      p_lancamento_id: item.lancamento_id,
      p_arquivo_path: item.arquivo_path,
      p_status: r.status,
      p_leitura: r.leitura,
      p_tipo_documento: r.tipo_documento,
      p_dados: r.dados,
      p_bruto: r.bruto,
    });
    if (e2) throw new Error(`gravar: ${e2.message}`);
    return { id: item.lancamento_id, status: r.status };
  } catch (e) {
    const msg = (e as Error)?.message || String(e);
    console.error("financeiro-ler-comprovante", item.lancamento_id, msg);
    await sb.rpc("fin_comprovante_falhou", {
      p_lancamento_id: item.lancamento_id,
      p_arquivo_path: item.arquivo_path,
      p_erro: msg.slice(0, 500),
    });
    return { id: item.lancamento_id, status: "erro", erro: msg };
  }
}

async function emParalelo<T, R>(itens: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  const trabalhadores = Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (i < itens.length) {
      const idx = i++;
      out[idx] = await fn(itens[idx]);
    }
  });
  await Promise.all(trabalhadores);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);

  const sb = admin();
  let chamador;
  try {
    const tokenCron = await getSegredo(sb, "FIN_COMPROVANTE_CRON_TOKEN");
    chamador = await exigirAcesso(req, {
      usuario: true,
      rpcPermissao: "is_financial_user",
      segredo: { cabecalho: "x-cron-token", valor: tokenCron },
    });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  try {
    const body = (await req.json().catch(() => ({}))) as { lancamento_id?: string; forcar?: boolean };
    const chave = await chaveGoogle(sb);
    if (!chave) return json({ ok: false, error: "Chave do Google (Gemini) não configurada em ai_api_keys." }, 500);

    // Pessoa do Financeiro: um lançamento, agora.
    if (chamador.tipo === "usuario") {
      const id = String(body.lancamento_id ?? "");
      if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ ok: false, error: "Informe o lancamento_id." }, 400);
      const { error: eFila } = await sb.rpc("fin_comprovante_enfileirar", { p_lancamento_id: id, p_forcar: !!body.forcar });
      if (eFila) return json({ ok: false, error: eFila.message }, 422);
      const { data: reservados, error: eRes } = await sb.rpc("fin_comprovante_reservar", { p_qtd: 1, p_lancamento_id: id });
      if (eRes) return json({ ok: false, error: eRes.message }, 422);
      const item = (reservados as ItemFila[] | null)?.[0];
      // Nada reservado = já lido (e não pediu para reler) ou o cron está lendo neste instante.
      const resultado = item ? await processar(sb, chave, item) : null;
      const { data: linha } = await sb.from("fin_lancamento_comprovante").select("*").eq("lancamento_id", id).maybeSingle();
      return json({ ok: true, processado: resultado, comprovante: linha });
    }

    // Cron: um lote da fila.
    const { data: reservados, error } = await sb.rpc("fin_comprovante_reservar", { p_qtd: LOTE_FILA, p_lancamento_id: null });
    if (error) return json({ ok: false, error: error.message }, 422);
    const itens = (reservados as ItemFila[] | null) ?? [];
    const resultados = await emParalelo(itens, PARALELO, (it) => processar(sb, chave, it));
    return json({ ok: true, lidos: resultados.length, resultados });
  } catch (e) {
    const msg = (e as Error)?.message || "Erro desconhecido";
    console.error("financeiro-ler-comprovante", msg);
    // 422, nunca 502/504: o Cloudflare engole 5xx da origem sem os cabeçalhos de CORS.
    return json({ ok: false, error: msg }, 422);
  }
});
