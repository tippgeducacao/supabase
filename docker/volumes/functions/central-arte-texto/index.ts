// central-arte-texto — aba Artes da Central de Ideias: a ideia vira o texto da arte (rótulo, título e apoio).
// Só quem está logado. Segue o dicionário vet. Doc: docs/Marketing — Portal e Conteúdo.md › Central de Ideias › Artes.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corrigir, glossario } from "../_shared/dicionarioVet.ts";
import { tirarTravessao } from "../_shared/limparSaidaIA.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MODELO = "claude-sonnet-5-5";
const PRAZO_MS = 60_000;
// Os mesmos LIMITES de src/lib/marketing/artesDaMarca.ts.
const LIMITES = { kicker: 28, titulo: 90, sub: 140 };
const ESQUEMA = {
  type: "object", additionalProperties: false, required: ["opcoes"],
  properties: {
    opcoes: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["kicker", "titulo", "sub"],
        properties: { kicker: { type: "string" }, titulo: { type: "string" }, sub: { type: "string" } },
      },
    },
  },
};

const SISTEMA = `Você escreve o texto de artes de Instagram da PPGVET (pós-graduação em medicina veterinária e zootecnia) e da PPG Educação (gestão e cooperativismo).
Recebe a ideia, o perfil e o formato, e devolve 3 opções diferentes de texto para a arte, cada uma com:
- kicker: rótulo curto da pílula, até ${LIMITES.kicker} caracteres (ex.: "Dica de campo", "Depoimento").
- titulo: a frase principal, até ${LIMITES.titulo} caracteres. Concreta, que faça parar de rolar.
- sub: uma linha de apoio, até ${LIMITES.sub} caracteres. Pode ficar vazia.
Regras:
- Use só o que está na ideia. Número, dose, prazo e nome: só se vierem na ideia, do jeito que vieram.
- Sem travessão (— ou –), sem tom de coach, sem frase motivacional vazia. Nunca escreva "MBA".
- Sem link, @ ou hashtag na arte.

DICIONÁRIO VET (nomes das marcas, termos técnicos e erros que não podem sair):
${glossario()}`;

const limpar = (t: unknown, max: number) => corrigir(tirarTravessao(String(t ?? ""))).trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);
  try {
    await exigirAcesso(req, { usuario: true });
  } catch (e) {
    return respostaAcessoNegado(e, cors);
  }

  const corpo = await req.json().catch(() => ({})) as Record<string, unknown>;
  const ideia = String(corpo.ideia ?? "").trim();
  if (ideia.length < 10 || ideia.length > 3000) return json({ error: "Escreva a ideia (de 10 a 3.000 caracteres)." }, 400);
  const perfil = String(corpo.perfil ?? "").slice(0, 80);
  const tipo = String(corpo.tipo ?? "ideia").slice(0, 40);
  const formato = corpo.formato === "feed" ? "post de feed" : "story";

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: chave } = await admin.from("ai_api_keys").select("api_key").eq("provider", "anthropic").eq("is_active", true).limit(1).maybeSingle();
  if (!chave) return json({ error: "Chave da Anthropic não configurada." }, 500);

  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), PRAZO_MS);
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: controle.signal,
      headers: {
        "Content-Type": "application/json", "x-api-key": chave.api_key, "anthropic-version": "2023-06-01",
        "anthropic-beta": "server-side-fallback-2026-07-01",
      },
      body: JSON.stringify({
        model: MODELO, max_tokens: 2000, fallbacks: "default",
        system: SISTEMA,
        output_config: { effort: "low", format: { type: "json_schema", schema: ESQUEMA } },
        messages: [{ role: "user", content: `PERFIL: ${perfil || "PPGVET"}\nFORMATO: ${formato}\nTIPO DE ARTE: ${tipo}\nIDEIA:\n${ideia}` }],
      }),
    });
    if (!r.ok) return json({ error: `A IA não respondeu (${r.status}). Tente de novo.` }, 502);
    const resposta = await r.json();
    if (resposta?.stop_reason === "refusal") return json({ error: "A IA recusou este tema. Reescreva a ideia de forma mais técnica." }, 422);
    const texto = (resposta?.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
    const opcoes = (JSON.parse(texto).opcoes ?? []).slice(0, 3).map((o: Record<string, unknown>) => ({
      kicker: limpar(o.kicker, LIMITES.kicker), titulo: limpar(o.titulo, LIMITES.titulo), sub: limpar(o.sub, LIMITES.sub),
    })).filter((o: { titulo: string }) => o.titulo);
    if (!opcoes.length) return json({ error: "A IA não devolveu texto. Tente de novo." }, 502);
    return json({ opcoes });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") return json({ error: "A IA passou do tempo. Tente de novo." }, 504);
    console.error("[central-arte-texto]", e instanceof Error ? e.message : e);
    return json({ error: "Não consegui escrever o texto agora. Tente de novo." }, 500);
  } finally {
    clearTimeout(timer);
  }
});
