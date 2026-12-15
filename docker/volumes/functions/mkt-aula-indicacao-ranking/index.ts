// mkt-aula-indicacao-ranking — ranking da indicação das aulas gratuitas (Landing Pages › Indicação,
// 01/12/2026). Os dados moram no site da aula (aulas.ppgvet.com.br, banco do blog); esta edge só
// repassa o `GET /api/indicacoes` de lá com a chave da equipe (`app_secrets`
// AULA_INDICACOES_CHAVE, a mesma do INDICACOES_ADMIN_CHAVE da Vercel). Quem chama: a tela, Marketing
// logado. Junta a cada pessoa o que o CRM tem dela (lead, empresa, card), pelo e-mail.
// Mapa: docs/Marketing — Portal e Conteúdo.md.
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { getSegredo } from "../_shared/segredos.ts";
import { cruzarComCrm, type CardCrm, type LeadCrm, type NoCrm } from "./regras.ts";

const SITE_DA_AULA = "https://aulas.ppgvet.com.br";
const LOTE = 100; // e-mails por consulta (o filtro vai na URL)

interface Linha { email: string; indicados: { email: string }[] }

const lotes = <T>(xs: T[]) => Array.from({ length: Math.ceil(xs.length / LOTE) }, (_, i) => xs.slice(i * LOTE, (i + 1) * LOTE));

/** O que o CRM tem de cada e-mail do ranking (quem indicou e indicados). */
async function doCrm(admin: SupabaseClient, ranking: Linha[]): Promise<Record<string, NoCrm>> {
  const emails = [...new Set(ranking.flatMap((l) => [l.email, ...l.indicados.map((i) => i.email)]))];
  const leads: LeadCrm[] = [];
  for (const lote of lotes(emails)) {
    // ilike sem curinga = igual sem diferenciar maiúsculas (índice trigram); `_` sobra como curinga, a regra confere exato.
    const lista = `{${lote.map((e) => `"${e.replace(/["\\%]/g, "")}"`).join(",")}}`;
    const { data, error } = await admin.from("leads")
      .select("id, email, whatsapp, profissao, cargo, empresa_id, mesclado_para, arquivado, created_at")
      .filter("email", "ilike(any)", lista);
    if (error) throw error;
    leads.push(...(data as LeadCrm[]));
  }
  const leadIds = leads.map((l) => l.id);
  const empresaIds = [...new Set(leads.map((l) => l.empresa_id).filter((x): x is string => !!x))];
  const cards: CardCrm[] = [];
  const empresas = new Map<string, string>();
  for (const [coluna, ids] of [["lead_id", leadIds], ["empresa_id", empresaIds]] as const) {
    for (const lote of lotes(ids)) {
      const { data, error } = await admin.from("crm_oportunidades")
        // Caminho nomeado: há também uma ligação muitos-para-muitos com as etapas, e sem o nome a API recusa (PGRST201).
        .select("id, lead_id, empresa_id, status, criada_em, responsavel_id, crm_funis_etapas!crm_oportunidades_etapa_id_fkey(nome)")
        .in(coluna, lote).not("arquivada", "is", true);
      if (error) throw error;
      for (const c of data ?? []) {
        cards.push({ ...c, etapa: (c.crm_funis_etapas as { nome?: string } | null)?.nome ?? null, vendedor: c.responsavel_id });
      }
    }
  }
  for (const lote of lotes(empresaIds)) {
    const { data } = await admin.from("crm_empresas").select("id, nome").in("id", lote);
    for (const e of data ?? []) empresas.set(e.id, e.nome);
  }
  const vendedores = [...new Set(cards.map((c) => c.vendedor).filter((x): x is string => !!x))];
  const nomes = new Map<string, string>();
  for (const lote of lotes(vendedores)) {
    const { data } = await admin.from("profiles").select("id, name").in("id", lote);
    for (const p of data ?? []) nomes.set(p.id, p.name);
  }
  for (const c of cards) c.vendedor = c.vendedor ? nomes.get(c.vendedor) ?? null : null;
  return cruzarComCrm(emails, leads, cards, empresas);
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);
  try {
    await exigirAcesso(req, { usuario: true, rpcPermissao: "is_marketing_user" });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const corpo = await req.json().catch(() => ({})) as { evento?: unknown };
  // Só a etiqueta da aula (letras, números e hífen): vai na URL de um site fixo.
  const evento = typeof corpo.evento === "string" && /^[a-z0-9-]{1,120}$/.test(corpo.evento) ? corpo.evento : "";

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const chave = await getSegredo(admin, "AULA_INDICACOES_CHAVE");
  if (!chave) return json({ erro: "Falta a chave do site da aula (AULA_INDICACOES_CHAVE). Avise o responsável pelos sites." }, 503);

  try {
    const r = await fetch(`${SITE_DA_AULA}/api/indicacoes${evento ? `?evento=${evento}` : ""}`, {
      headers: { Authorization: `Bearer ${chave}` },
      signal: AbortSignal.timeout(15000),
    });
    const dados = await r.json().catch(() => null);
    if (!r.ok) {
      const erro = r.status === 401
        ? "O site da aula recusou a chave. Avise o responsável pelos sites."
        : (dados?.erro as string | undefined) || "O site da aula não respondeu. Tente de novo em alguns minutos.";
      return json({ erro }, 502);
    }
    // Sem o CRM a aba ainda mostra o ranking (crm = null avisa na tela).
    const crm = await doCrm(admin, (dados?.ranking ?? []) as Linha[]).catch((e) => {
      console.error("CRM falhou:", e);
      return null;
    });
    return json({ ...dados, crm });
  } catch {
    return json({ erro: "O site da aula não respondeu. Tente de novo em alguns minutos." }, 502);
  }
});
