// mkt-bios-site-gerar — resume a bio do Pedagógico para o card do site (≤185 caracteres), com o
// Claude, só com fatos da bio (Landing Pages, pedido do usuário em 01/12/2026: "deixar claro quem é o
// professor e suas experiências, para criar autoridade"). Guarda em mkt_professores_bio_site com o
// hash da bio de origem: bio mudou no Pedagógico, o resumo é refeito no lote seguinte.
// Quem chama: cron mkt-lp-bios-diario (segredo no cabeçalho) ou o Marketing logado. Até 30 por chamada.
// Cada professor que passa pelo modelo deixa uma linha em mkt_bios_site_tentativas (deu certo ou não,
// o motivo de cada tentativa e o último texto), para conferir falha depois.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { bioSiteValida, bioUtil, LIMITE_BIO_SITE, pedidoDaBio } from "../_shared/landingPages.ts";

const MODELO = "claude-sonnet-5-5";
const POR_CHAMADA = 30;
const AO_MESMO_TEMPO = 4;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

// Por que o texto do modelo não serve: vai no log e no pedido de reescrita (antes dizia só o tamanho,
// e "ficou com 87 caracteres" não mostrava ao modelo o que errou).
function porQueNaoServe(bruto: string, parada: string | undefined): string {
  const t = bruto.replace(/\s+/g, " ").trim();
  if (!t) return `sem texto (parada: ${parada ?? "?"})`;
  if (t.length < 40) return `curto demais (${t.length} caracteres)`;
  if (t.length > LIMITE_BIO_SITE + 15) return `longo demais (${t.length} caracteres)`;
  if (/[—–]/.test(t)) return "tem travessão";
  return "não termina com ponto";
}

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

  const { data: chave } = await admin.from("ai_api_keys").select("api_key").eq("provider", "anthropic")
    .eq("is_active", true).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!chave?.api_key) return json({ ok: false, erro: "Chave da Anthropic não configurada em /ia-config." }, 503);

  const { data: pendentes, error } = await admin.rpc("mkt_bios_site_pendentes", { p_limite: POR_CHAMADA });
  if (error) return json({ ok: false, erro: error.message }, 500);
  // Recusa da IA do Pedagógico no lugar da bio não vira resumo (o professor fica fora do site).
  const fila = ((pendentes ?? []) as { professor_id: string; nome: string; bio: string; fonte_hash: string }[]).filter((p) => bioUtil(p.bio));

  let feitos = 0, falhas = 0;
  const motivos: Record<string, number> = {};
  const anotar = (m: string) => { motivos[m] = (motivos[m] ?? 0) + 1; };
  const gravar = async (p: (typeof fila)[number], texto: string, modelo: string) => {
    const { error: e } = await admin.from("mkt_professores_bio_site").upsert({
      professor_id: p.professor_id, fonte_hash: p.fonte_hash, bio_site: texto, modelo, gerada_em: new Date().toISOString(),
    });
    if (e) anotar(`gravar: ${e.message}`.slice(0, 80));
    return !e;
  };
  const resumir = async (p: (typeof fila)[number]) => {
    // Bio que já cabe no card vai como está, sem IA.
    const curta = bioSiteValida(p.bio);
    if (curta && curta.length <= LIMITE_BIO_SITE) {
      if (await gravar(p, curta, "original")) feitos++; else falhas++;
      return;
    }
    // Resumo longo demais volta para o modelo encurtar (ele às vezes ignora o limite na 1ª vez).
    const conversa: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: pedidoDaBio(p.nome, p.bio) }];
    const tentativas: string[] = [];
    let ultimo = "";
    const falhou = (m: string) => { anotar(m); tentativas.push(m); };
    const registrar = async (ok: boolean) => {
      const { error: e } = await admin.from("mkt_bios_site_tentativas").insert({
        professor_id: p.professor_id, fonte_hash: p.fonte_hash, ok, motivos: tentativas,
        ultimo_texto: ultimo.slice(0, 1000) || null, modelo: MODELO,
      });
      if (e) console.error("[mkt-bios-site-gerar] log:", e.message);
    };
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      try {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": chave.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          // O Sonnet 5.5 pensa por padrão (esforço "high"): com 1024 tokens o raciocínio gastava tudo e a
          // resposta vinha sem texto (08/12/2026). Resumo curto não precisa de raciocínio longo.
          body: JSON.stringify({ model: MODELO, max_tokens: 4096, output_config: { effort: "low" }, messages: conversa }),
          signal: AbortSignal.timeout(30000),
        });
        if (!r.ok) { falhou(`anthropic ${r.status}`); continue; }
        const corpo = await r.json();
        // Modelo novo pode mandar bloco de raciocínio antes: junta só os blocos de texto.
        const bruto = ((corpo?.content ?? []) as { type?: string; text?: string }[])
          .filter((b) => b.type === "text").map((b) => b.text ?? "").join(" ");
        if (bruto.trim()) ultimo = bruto.trim();
        const texto = bioSiteValida(bruto);
        if (!texto) {
          const motivo = porQueNaoServe(bruto, corpo?.stop_reason);
          falhou(motivo);
          // Sem texto não há o que reescrever: repete o pedido do zero.
          if (bruto.trim()) {
            conversa.push({ role: "assistant", content: bruto.trim() }, {
              role: "user",
              content: `Não serve: ${motivo}. Reescreva com 40 a ${LIMITE_BIO_SITE} caracteres contando espaços, uma ou duas frases terminando com ponto, sem travessão. Responda só com o resumo.`,
            });
          }
          continue;
        }
        ultimo = texto;
        if (await gravar(p, texto, MODELO)) { feitos++; await registrar(true); return; }
        tentativas.push("erro ao gravar");
      } catch (e) {
        falhou(`rede: ${e instanceof Error ? e.message : String(e)}`.slice(0, 80));
      }
    }
    falhas++; // fica pendente: o site usa a 1ª frase até o próximo lote
    await registrar(false);
  };
  for (let i = 0; i < fila.length; i += AO_MESMO_TEMPO) await Promise.all(fila.slice(i, i + AO_MESMO_TEMPO).map(resumir));

  console.log(`[mkt-bios-site-gerar] feitos=${feitos} falhas=${falhas}`, motivos);
  return json({ ok: true, feitos, falhas, motivos, restam: fila.length === POR_CHAMADA });
});
