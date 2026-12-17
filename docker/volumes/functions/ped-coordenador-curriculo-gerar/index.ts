// ped-coordenador-curriculo-gerar — a IA propõe o currículo do coordenador escrito para UMA pós (17/12/2026).
//
// Quem chama: alguém do Pedagógico, no quadro «Currículo do coordenador neste curso» (aba Dados do curso),
// botão «Gerar com IA». Pedido: { pos_id, orientacao? }.
//
// 1. confere a sessão e o Pedagógico (user_can_access_pedagogico, o mesmo gate do resto do módulo);
// 2. lê o cadastro do coordenador atual (ped_professores) e o material da pós (_shared/materialDaPos.ts:
//    cadastro, público, grade, aulas extras, ficha de venda — sem a lista de professores);
// 3. pede à IA { mini_bio, topicos, lacunas } em JSON e confere (normalizarCurriculo);
// 4. DEVOLVE a proposta e não grava nada. Quem grava é a tela, depois que o Pedagógico revisa e edita
//    (ped_pos_graduacoes.coordenador_curriculo). O cadastro do professor nunca é tocado.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { juntarMaterialDaPos } from "../_shared/materialDaPos.ts";
import {
  SCHEMA_CURRICULO, SISTEMA_COORDENADOR, cadastroSuficiente, normalizarCurriculo, pedidoDoCurriculo, textoDoProfessor,
  type ProfessorCadastro,
} from "../_shared/coordenadorCurriculo.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MODELO = Deno.env.get("PED_APRESENTACAO_MODEL") ?? "claude-opus-5-5";
/** Abaixo dos ~100 s em que o Cloudflare troca a resposta por uma página de erro sem CORS. */
const TEMPO_IA_MS = 80_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// deno-lint-ignore no-explicit-any
type Db = any;

async function chaveAnthropic(db: Db): Promise<string> {
  const { data, error } = await db
    .from("ai_api_keys")
    .select("api_key")
    .eq("provider", "anthropic")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("Erro ao ler a chave da Anthropic: " + error.message);
  if (!data?.api_key) throw new Error("Nenhuma chave Anthropic ativa em ai_api_keys (/ia-config).");
  return data.api_key as string;
}

/** Mesma chamada da ped-apresentacao-gerar: saída em JSON, com reserva do servidor quando a conta aceita. */
async function chamarIA(apiKey: string, pedido: string): Promise<unknown> {
  const signal = AbortSignal.timeout(TEMPO_IA_MS);
  const chamar = (comReserva: boolean) =>
    fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal,
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        ...(comReserva ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: MODELO,
        max_tokens: 8000,
        ...(comReserva ? { fallbacks: "default" } : {}),
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA_CURRICULO } },
        system: SISTEMA_COORDENADOR,
        messages: [{ role: "user", content: pedido }],
      }),
    });
  let res = await chamar(true);
  if (res.status === 400) {
    const txt = await res.clone().text();
    if (/fallback/i.test(txt)) res = await chamar(false);
  }
  if (!res.ok) throw new Error(`IA ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const msg = await res.json();
  if (msg.stop_reason === "refusal") throw new Error("A IA recusou o pedido.");
  if (msg.stop_reason === "max_tokens") throw new Error("A resposta da IA foi cortada (max_tokens).");
  const texto = (msg.content ?? [])
    .filter((b: { type: string }) => b.type === "text")
    .map((b: { text: string }) => b.text)
    .join("");
  return JSON.parse(texto);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  let usuarioId: string;
  try {
    const chamador = await exigirAcesso(req, { usuario: true });
    if (chamador.tipo !== "usuario") return json({ ok: false, error: "Acesso restrito ao Pedagógico." }, 403);
    usuarioId = chamador.usuarioId;
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const { data: pode } = await db.rpc("user_can_access_pedagogico", { _user_id: usuarioId });
  if (pode !== true) return json({ ok: false, error: "Sem permissão (pedagógico)." }, 403);

  const body = await req.json().catch(() => ({}));
  const posId = typeof body?.pos_id === "string" ? body.pos_id.trim() : "";
  const orientacao = typeof body?.orientacao === "string" ? body.orientacao : "";
  if (!/^[0-9a-f-]{36}$/i.test(posId)) return json({ ok: false, error: "pos_id inválido." }, 400);

  try {
    const material = await juntarMaterialDaPos(db, posId, { professores: false });
    if (!material) return json({ ok: false, error: "Pós não encontrada." }, 404);
    if (!material.coordenadorId) return json({ ok: false, error: "Escolha o coordenador do curso antes de gerar." }, 422);

    const { data: prof, error: eProf } = await db
      .from("ped_professores")
      .select("nome, titulacao, graduacao, cargo_atual, area_expertise, especialidades, anos_pratica, anos_docencia, descricao_ia, bio_gerada_ia, bio_curta, mini_curriculo, curriculo_topicos, historico_profissional, anotacoes_internas")
      .eq("id", material.coordenadorId)
      .maybeSingle();
    if (eProf) throw eProf;
    if (!prof) return json({ ok: false, error: "Coordenador não encontrado no cadastro de professores." }, 404);
    if (!cadastroSuficiente(prof as ProfessorCadastro)) {
      return json({
        ok: false,
        error: "O cadastro deste professor tem pouca informação (bio, titulação, histórico). Complete o cadastro em Professores, ou escreva a versão à mão.",
      }, 422);
    }

    const apiKey = await chaveAnthropic(db);
    const bruto = await chamarIA(
      apiKey,
      pedidoDoCurriculo(material.texto, textoDoProfessor(prof as ProfessorCadastro), material.nome, orientacao),
    );
    const curriculo = normalizarCurriculo(bruto);
    return json({ ok: true, professor_id: material.coordenadorId, ...curriculo, modelo: MODELO });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
    console.error("[ped-coordenador-curriculo-gerar]", posId, msg);
    return json({ ok: false, error: msg.slice(0, 400) }, 500);
  }
});
