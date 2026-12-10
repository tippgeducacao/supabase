import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { encode as base64Encode, decode as base64Decode } from "https://deno.land/std@0.168.0/encoding/base64.ts";
import { limparSaidaIA, tirarTravessao } from "../_shared/limparSaidaIA.ts";
import { exigirAcesso, respostaAcessoNegado, type Chamador } from "../_shared/acesso.ts";
import { corrigir, glossario } from "../_shared/dicionarioVet.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, cache-control, pragma, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

// Status transitórios das APIs de IA — vale a pena tentar de novo.
// 529 = Anthropic "Overloaded"; 429 = rate limit; 5xx = instabilidade momentânea.
const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Host INTERNO do storage (kong) visto de dentro do container. O navegador manda a
// URL PÚBLICA (api.ppgeducacao.site); baixar do host interno evita o hairpin do
// Cloudflare (443 travada nos IPs do CF) e é o caminho confiável para o edge.
const INTERNAL_SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
function internalizeStorageUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.pathname.startsWith("/storage/v1/") && INTERNAL_SUPABASE_URL) {
      const base = new URL(INTERNAL_SUPABASE_URL);
      u.protocol = base.protocol;
      u.host = base.host;
      return u.toString();
    }
  } catch { /* URL inválida → devolve como veio */ }
  return url;
}

// ===== Vídeo: limites e Files API do Gemini =====
// O inlineData tem teto de ~20 MB por REQUEST (com o base64 incluso) — vídeo acima
// de VIDEO_INLINE_MAX_BYTES sobe pra Files API (upload resumable + espera o
// processamento) e entra no generateContent por referência (fileData.fileUri).
// Teto do produto: 50 MB (pedido Laura 2026-07-24).
const VIDEO_MAX_BYTES = 50 * 1024 * 1024;
const VIDEO_INLINE_MAX_BYTES = 12 * 1024 * 1024;

async function uploadVideoToGeminiFiles(bytes: Uint8Array, mime: string, apiKey: string): Promise<string> {
  const start = await fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files?key=${apiKey}`, {
    method: "POST",
    headers: {
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(bytes.byteLength),
      "X-Goog-Upload-Header-Content-Type": mime,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ file: { display_name: `caption-video-${Date.now()}` } }),
  });
  if (!start.ok) {
    throw new Error(`Gemini Files API recusou o upload (HTTP ${start.status}): ${(await start.text()).slice(0, 300)}`);
  }
  const uploadUrl = start.headers.get("x-goog-upload-url");
  if (!uploadUrl) throw new Error("Gemini Files API não devolveu a URL de upload.");

  const up = await fetch(uploadUrl, {
    method: "POST",
    headers: { "X-Goog-Upload-Command": "upload, finalize", "X-Goog-Upload-Offset": "0" },
    body: bytes,
  });
  if (!up.ok) throw new Error(`Falha ao subir o vídeo pra Gemini Files API (HTTP ${up.status}).`);
  const uj = await up.json();
  const fileName: string | undefined = uj?.file?.name; // ex.: "files/abc123"
  let fileUri: string | undefined = uj?.file?.uri;
  let state: string | undefined = uj?.file?.state;
  if (!fileUri || !fileName) throw new Error("Gemini Files API não devolveu o arquivo enviado.");

  // Vídeo passa por processamento no Google antes de poder ser referenciado.
  const deadline = Date.now() + 90_000;
  while (state === "PROCESSING" && Date.now() < deadline) {
    await sleep(2000);
    const st = await fetch(`https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${apiKey}`);
    if (!st.ok) break;
    const sj = await st.json();
    state = sj?.state;
    fileUri = sj?.uri || fileUri;
  }
  if (state !== "ACTIVE") {
    throw new Error(`O Gemini não terminou de processar o vídeo (estado: ${state || "desconhecido"}). Tente de novo em instantes.`);
  }
  return fileUri;
}

// media_type aceito pela Claude Vision (jpeg/png/gif/webp). Deriva do content-type e,
// na falta, da extensão da URL. HEIC/AVIF/BMP não são suportados pela Claude.
const IMG_MIME_OK = /^image\/(jpeg|png|gif|webp)$/;
function guessImageMime(url: string, contentType?: string | null): string {
  const ct = (contentType || "").split(";")[0].trim().toLowerCase();
  if (IMG_MIME_OK.test(ct)) return ct;
  if (ct === "image/jpg") return "image/jpeg";
  const u = url.toLowerCase();
  if (/\.jpe?g(\?|$)/.test(u)) return "image/jpeg";
  if (/\.png(\?|$)/.test(u)) return "image/png";
  if (/\.gif(\?|$)/.test(u)) return "image/gif";
  if (/\.webp(\?|$)/.test(u)) return "image/webp";
  return "image/jpeg";
}

// Baixa uma imagem (por URL) SERVER-SIDE e devolve o bloco de imagem base64 da Claude.
// Tenta o host interno primeiro e cai na URL pública; 2 tentativas cada, com backoff.
// Assim a legenda não depende do fetch/FileReader do navegador (onde vinha falhando).
async function fetchImageBlock(url: string): Promise<any> {
  const candidates = [internalizeStorageUrl(url), url].filter((v, i, a) => a.indexOf(v) === i);
  let lastErr: unknown = null;
  for (const cand of candidates) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await fetch(cand);
        if (!r.ok) {
          lastErr = new Error(`HTTP ${r.status}`);
          if (attempt < 2) { await sleep(300 * attempt); continue; }
          break;
        }
        const buf = new Uint8Array(await r.arrayBuffer());
        if (buf.byteLength > 4.5 * 1024 * 1024) {
          throw new Error("imagem muito grande para análise (máx. ~4,5 MB).");
        }
        return {
          type: "image",
          source: { type: "base64", media_type: guessImageMime(url, r.headers.get("content-type")), data: base64Encode(buf) },
        };
      } catch (e) {
        lastErr = e;
        if (attempt < 2) { await sleep(300 * attempt); continue; }
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("falha ao baixar a imagem.");
}

/**
 * fetch com retry + backoff exponencial para chamadas de IA. Em sucesso retorna a
 * Response SEM consumir o corpo (o chamador lê o JSON). Em erro transitório (ou
 * "overloaded"/"rate limit" no corpo) espera e tenta de novo; esgotando as
 * tentativas, lança o erro com o corpo. Conserta o toast "Claude API error 529".
 */
async function fetchAIWithRetry(
  url: string,
  init: RequestInit,
  label: string,
  maxAttempts = 4,
): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, init);
      if (res.ok) return res;
      const text = await res.text();
      const transient = RETRYABLE_STATUS.has(res.status) || /overloaded|rate.?limit/i.test(text);
      if (transient && attempt < maxAttempts) {
        const backoff = Math.min(8000, 600 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 400);
        console.warn(`${label}: ${res.status} (transitório), retry ${attempt}/${maxAttempts - 1} em ${backoff}ms`);
        await sleep(backoff);
        lastErr = new Error(`${label} ${res.status}: ${text.slice(0, 200)}`);
        continue;
      }
      throw new Error(`${label} ${res.status}: ${text.slice(0, 300)}`);
    } catch (e) {
      // Erro de rede (sem Response) também é transitório.
      const isNetwork = e instanceof TypeError;
      if (isNetwork && attempt < maxAttempts) {
        lastErr = e;
        await sleep(Math.min(8000, 600 * 2 ** (attempt - 1)));
        continue;
      }
      throw e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`${label}: falhou após ${maxAttempts} tentativas`);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  let chamador: Chamador;
  try { chamador = await exigirAcesso(req, { usuario: true }); }
  catch (e) { return respostaAcessoNegado(e, corsHeaders); }

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    const { user_id: _userIdCorpo, brand_profile_id, context, tom_de_voz, post_type, original_caption, image_description, reference_images, reference_image_urls, operator_name, video_url, video_data, video_mime, ig_handle, pilar_chave } = await req.json();
    // O custo e a geração ficam em nome de quem está no token, nunca do user_id do corpo.
    const user_id = chamador.tipo === "usuario" ? chamador.usuarioId : _userIdCorpo;
    if (!user_id) {
      return new Response(JSON.stringify({ error: "user_id is required" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // 1. Fetch API key
    const { data: keyRow } = await supabase
      .from("ai_api_keys").select("api_key")
      .eq("provider", "anthropic").eq("is_active", true).limit(1).maybeSingle();

    if (!keyRow) {
      return new Response(JSON.stringify({ error: "Anthropic API key not configured" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    // 2. Resolver o BRAND PROFILE (inteligência de público-alvo) — SEMPRE carrega um.
    //    Prioridade: id explícito → casa pelo @ do perfil (ig_handle) → perfil-mestre
    //    PPGVET → 1º ativo. Assim a legenda nunca sai sem o público-alvo.
    let bp: any = null;
    if (brand_profile_id) {
      const { data } = await supabase.from("brand_profiles").select("*").eq("id", brand_profile_id).maybeSingle();
      bp = data;
    }
    if (!bp) {
      const { data: allBp } = await supabase.from("brand_profiles").select("*").eq("is_active", true);
      const norm = (s: any) => (s ?? "").toString().replace(/^@/, "").trim().toLowerCase();
      if (ig_handle) {
        const h = norm(ig_handle);
        const matches = (allBp || []).filter((b: any) => norm(b.instagram_handle) === h);
        // entre perfis do mesmo @ (ex.: ppgvet_oficial tem vários cursos), prefere o MESTRE da conta
        bp = matches.find((b: any) => norm(b.account_name) === norm(b.brand_name) && (b.brand_name || "").length <= 12)
          || matches[0] || null;
      }
      if (!bp) {
        bp = (allBp || []).find((b: any) => norm(b.brand_name) === "ppgvet")
          || (allBp || [])[0] || null;
      }
    }

    // 2.5 PILAR da peça (Banco de Conteúdos). É ele que dosa o CTA.
    //     A reclamação de origem era legenda sempre puxada para venda: a causa
    //     era o CTA ser obrigatório e vir como primeira regra, sem teto. Agora o
    //     peso vem do objetivo da peça, e o padrão (sem pilar) já é contido.
    let pilar: any = null;
    if (pilar_chave) {
      const { data } = await supabase
        .from("marketing_pilares")
        .select("chave, rotulo, descricao, peso_cta")
        .eq("chave", pilar_chave)
        .maybeSingle();
      pilar = data;
    }
    const pesoCta: string = pilar?.peso_cta || "leve";
    const REGRA_CTA: Record<string, string> = {
      nenhum:
        "Esta peça NÃO leva chamada de venda. Ela termina no conteúdo. É PROIBIDO escrever \"clique no link\", \"garanta sua vaga\", \"chame no direct\", \"inscrições abertas\" ou qualquer variação. No máximo, um convite a comentar ou salvar, e só se couber naturalmente.",
      leve:
        "No máximo UMA linha de chamada no final, e ela nunca é o assunto da legenda. Pode convidar a comentar, salvar ou seguir para saber mais do tema. NÃO transforme a legenda em anúncio do curso: o conteúdo é o que sustenta a peça.",
      forte:
        "Aqui a matrícula É o assunto: pode falar de turma, prazo e condição com clareza, e fechar com uma chamada direta. Ainda assim, entregue pelo menos uma informação de valor real sobre o conteúdo do curso.",
    };
    const regraCta = REGRA_CTA[pesoCta] ?? REGRA_CTA.leve;

    // 3. Build system prompt
    const tomFinal = tom_de_voz || bp?.tom_de_voz || "Direto e Forte";
    // O travessão não vem só do modelo: os `brand_profiles` usam "—" no próprio
    // tom_descricao, nas frases de exemplo e nas regras de estilo. Injetar isso no prompt
    // é ENSINAR o cacoete que a regra 5 proíbe — então o exemplo entra já sem travessão.
    const semTravessao = (v: any) => (v === null || v === undefined ? "" : tirarTravessao(String(v)));
    const systemPrompt = `Você é um copywriter especialista em redes sociais com foco em conteúdo TÉCNICO e APLICÁVEL. Gere uma legenda para Instagram seguindo RIGOROSAMENTE estas diretrizes:

${bp?.brand_name || bp?.account_name ? `MARCA/CONTA: ${bp.brand_name || bp.account_name}${bp?.instagram_handle ? ` (@${String(bp.instagram_handle).replace(/^@/, "")})` : ""}` : ""}
TOM DE VOZ: ${tomFinal}
${bp?.tom_descricao ? `DESCRIÇÃO DO TOM: ${semTravessao(bp.tom_descricao)}` : ""}

${bp?.vocabulario_chave ? `VOCABULÁRIO E PALAVRAS-CHAVE: ${semTravessao(bp.vocabulario_chave)}` : ""}
${bp?.metaforas_estrategicas ? `METÁFORAS ESTRATÉGICAS: ${semTravessao(bp.metaforas_estrategicas)}` : ""}

${bp?.estrutura_visual ? `ESTRUTURA VISUAL:\n${semTravessao(bp.estrutura_visual)}` : ""}

${bp?.alertas_nao_usar ? `ALERTAS - NÃO UTILIZAR DE FORMA ALGUMA:\n${semTravessao(bp.alertas_nao_usar)}` : ""}

${bp?.frases_exemplo ? `EXEMPLOS DE FRASES QUE REPRESENTAM O TOM:\n${semTravessao(bp.frases_exemplo)}` : ""}

=== PÚBLICO-ALVO (escreva FALANDO DIRETAMENTE para esta pessoa) ===
${bp?.publico_alvo ? `QUEM É: ${semTravessao(bp.publico_alvo)}` : ""}
${bp?.persona_perfil_demografico ? `PERFIL DEMOGRÁFICO: ${semTravessao(bp.persona_perfil_demografico)}` : ""}
${bp?.segmento ? `SEGMENTO/NICHO: ${semTravessao(bp.segmento)}` : ""}
${bp ? `- Dores: ${semTravessao(bp.persona_dores)}
- Desejos: ${semTravessao(bp.persona_desejos)}` : ""}
${bp && pesoCta === "forte" ? `- Objeções (só porque ESTA peça é de oferta): ${semTravessao(bp.persona_objecoes)}` : ""}

${bp?.termos_obrigatorios ? `TERMOS OBRIGATÓRIOS (use com naturalidade quando couber): ${semTravessao(bp.termos_obrigatorios)}` : ""}
${bp?.termos_proibidos ? `TERMOS PROIBIDOS (NUNCA use): ${semTravessao(bp.termos_proibidos)}` : ""}
${bp?.regras_estilo ? `REGRAS DE ESTILO:\n${semTravessao(bp.regras_estilo)}` : ""}

=== REGRAS OBRIGATÓRIAS DA LEGENDA ===

0. **OBJETIVO DESTA PEÇA**${pilar ? `: ${pilar.rotulo}. ${semTravessao(pilar.descricao)}` : ": conteúdo de valor para o público, não anúncio."}

1. **CHAMADA (CTA)**: ${regraCta}

2. **5 HASHTAGS PRINCIPAIS**: Ao final da legenda, inclua exatamente 5 hashtags altamente relevantes para o assunto abordado. Escolha hashtags que o público-alvo realmente pesquisa.

3. **TOM TÉCNICO E PRÁTICO**: A legenda deve ser técnica, com informações aplicáveis na prática. O leitor precisa conseguir implementar o que está sendo dito. Dê passos, dados concretos, exemplos reais ou instruções claras.

4. **CONEXÃO COM O PÚBLICO**: Crie identificação com quem lê. Use linguagem que mostra que você entende a realidade do público. Fale DE IGUAL PARA IGUAL.

5. **SEM TRAVESSÃO**: NUNCA escreva travessão (— ou –) na legenda. É a marca registrada de texto de IA e o leitor percebe na hora. No lugar dele use ponto final, vírgula ou dois-pontos, refazendo a frase se precisar. Em item de lista, abra com emoji ou hífen simples (-); em intervalo de horário ou período, use hífen simples ("19h-20h").

6. **PROIBIDO**:
   - NÃO use travessão (— ou –) em hipótese alguma, nem para separar ideia, nem para abrir item de lista
   - NÃO use tom de coach (frases motivacionais vazias, "acredite em você", "mindset", etc.)
   - NÃO use tom consultivo/corporativo distante ("nossa empresa oferece", "entre em contato para saber mais")
   - NÃO use clichês genéricos ou frases que poderiam servir para qualquer nicho
   - NÃO seja vago: toda frase deve agregar valor real

7. **DICIONÁRIO VET** (nomes das marcas, termos técnicos e erros que não podem sair):
${glossario()}

Gere APENAS a legenda, sem explicações adicionais. A legenda deve estar pronta para ser usada diretamente no Instagram.`;

    // 4. Build user message
    const userParts: string[] = [];
    if (context) userParts.push(`Contexto do post: ${context}`);
    if (post_type) userParts.push(`Tipo de post: ${post_type}`);
    if (image_description) userParts.push(`Descrição da imagem/vídeo: ${image_description}`);
    if (original_caption) userParts.push(`Legenda original para referência: ${original_caption}`);
    const userMessage = userParts.length ? userParts.join("\n\n") : "Gere uma legenda criativa para um post de Instagram.";

    // ===== VÍDEO → análise NATIVA via Gemini (sem STT/Whisper) =====
    // Quando há vídeo (e nenhuma imagem), o Gemini analisa o vídeo diretamente,
    // usando o MESMO system prompt (modelos aprovados + persona/tom do brand_profile).
    const hasImages =
      (Array.isArray(reference_images) && reference_images.length > 0) ||
      (Array.isArray(reference_image_urls) && reference_image_urls.length > 0);
    if (!hasImages && (video_url || video_data)) {
      // Chave do Google (Gemini): prioriza a de `ai_api_keys` provider `google` — a MESMA
      // do Gerador de Imagens, gerenciável na UI (Chaves de API IA) e rotacionável sem
      // Dokploy —, com fallback na env `GEMINI_API_KEY` (legado). A env estava inválida
      // ("API key not valid") e quebrava a legenda de TODO vídeo; a do banco é a fonte única.
      const { data: gKeyRow } = await supabase
        .from("ai_api_keys").select("api_key")
        .eq("provider", "google").eq("is_active", true).limit(1).maybeSingle();
      const GEMINI_API_KEY = gKeyRow?.api_key || Deno.env.get("GEMINI_API_KEY");
      if (!GEMINI_API_KEY) {
        return new Response(JSON.stringify({ error: "Chave do Google (Gemini) não configurada em ai_api_keys (provider google) nem na env GEMINI_API_KEY." }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      // Obter bytes + mime do vídeo (de dataURL local ou baixando a URL).
      let bytes: Uint8Array = new Uint8Array(0);
      let mime = video_mime || "video/mp4";
      try {
        if (video_data) {
          const m = String(video_data).match(/^data:(video\/[\w.+-]+);base64,(.+)$/);
          if (!m) throw new Error("video_data inválido (esperado dataURL base64 de vídeo).");
          mime = m[1];
          bytes = base64Decode(m[2]);
        } else {
          const vr = await fetch(internalizeStorageUrl(String(video_url)));
          if (!vr.ok) throw new Error(`Não consegui baixar o vídeo (HTTP ${vr.status}).`);
          const ct = vr.headers.get("content-type");
          if (ct && ct.startsWith("video/")) mime = ct.split(";")[0];
          bytes = new Uint8Array(await vr.arrayBuffer());
        }
        if (bytes.byteLength > VIDEO_MAX_BYTES) {
          throw new Error("Vídeo muito grande para análise (máx. 50 MB). Reduza o vídeo ou gere a legenda a partir de uma imagem.");
        }
      } catch (ve) {
        return new Response(JSON.stringify({ error: ve instanceof Error ? ve.message : "Falha ao ler o vídeo." }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }

      const startTimeV = Date.now();
      const { data: genV } = await supabase.from("ai_generations").insert({
        user_id,
        brand_profile_id: brand_profile_id || null,
        generation_type: "caption",
        source_type: original_caption ? "organic" : "manual",
        prompt_used: userMessage,
        tom_de_voz_usado: tomFinal,
        model_used: "gemini-2.5-flash",
        provider: "google",
        status: "processing",
        operator_name: operator_name || null,
      }).select("id").single();
      const genVId = genV?.id;

      try {
        // Pequeno vai inline; grande (12–50 MB) sobe pra Files API e entra por
        // referência — o inlineData estoura o teto de ~20 MB por request.
        const videoPart = bytes.byteLength > VIDEO_INLINE_MAX_BYTES
          ? { fileData: { mimeType: mime, fileUri: await uploadVideoToGeminiFiles(bytes, mime, GEMINI_API_KEY) } }
          : { inlineData: { mimeType: mime, data: base64Encode(bytes) } };
        const gemRes = await fetchAIWithRetry(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${GEMINI_API_KEY}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [
              videoPart,
              { text: userMessage },
            ] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 1024 },
          }),
        }, "Gemini");
        const gj = await gemRes.json();
        // Mesma trava determinística do disparo (`generate-dispatch`): instruir o modelo
        // resolve quase sempre, e "quase" não serve para texto que vai colado no Instagram.
        const caption = corrigir(limparSaidaIA((gj?.candidates?.[0]?.content?.parts || []).map((p: any) => p.text || "").join("")));
        if (genVId) {
          await supabase.from("ai_generations").update({
            caption_generated: caption,
            status: "completed",
            generation_time_seconds: Math.round((Date.now() - startTimeV) / 1000),
            completed_at: new Date().toISOString(),
          }).eq("id", genVId);
        }
        return new Response(JSON.stringify({ success: true, generation_id: genVId, caption }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      } catch (gerr) {
        const msg = gerr instanceof Error ? gerr.message : "Erro Gemini";
        if (genVId) await supabase.from("ai_generations").update({ status: "failed", error_message: msg }).eq("id", genVId);
        return new Response(JSON.stringify({ error: msg }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
      }
    }

    // Build Claude messages with optional image references
    const contentBlocks: any[] = [];
    if (reference_images && Array.isArray(reference_images)) {
      for (const dataUrl of reference_images) {
        const match = dataUrl.match(/^data:(image\/\w+);base64,(.+)$/);
        if (match) {
          contentBlocks.push({
            type: "image",
            source: { type: "base64", media_type: match[1], data: match[2] },
          });
        }
      }
    }
    // Imagens por URL (prefill do Agendar Post): o EDGE baixa server-side — evita o
    // fetch/FileReader do navegador, que é onde a geração vinha falhando.
    if (Array.isArray(reference_image_urls) && reference_image_urls.length > 0) {
      const antes = contentBlocks.length;
      let ultimoErro = "";
      for (const url of reference_image_urls.slice(0, 4)) {
        try {
          contentBlocks.push(await fetchImageBlock(String(url)));
        } catch (e) {
          ultimoErro = e instanceof Error ? e.message : String(e);
          console.warn(`generate-caption: falha ao baixar imagem ${url}: ${ultimoErro}`);
        }
      }
      // Só pediram URLs e NENHUMA baixou → erro claro (não gera legenda "no escuro").
      if (contentBlocks.length === antes && !(reference_images?.length)) {
        return new Response(
          JSON.stringify({ error: `Não consegui baixar a mídia para análise${ultimoErro ? ` (${ultimoErro})` : ""}. Tente novamente.` }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }
    contentBlocks.push({ type: "text", text: userMessage });

    // 5. Create generation record
    const startTime = Date.now();
    const { data: gen, error: genErr } = await supabase.from("ai_generations").insert({
      user_id,
      brand_profile_id: brand_profile_id || null,
      generation_type: "caption",
      source_type: original_caption ? "organic" : "manual",
      prompt_used: userMessage,
      tom_de_voz_usado: tomFinal,
      model_used: "claude-sonnet-4-6",
      provider: "anthropic",
      status: "processing",
      operator_name: operator_name || null,
    }).select("id").single();

    if (genErr || !gen) {
      return new Response(JSON.stringify({ error: "Failed to create generation record" }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }

    const generationId = gen.id;

    try {
      // 6. Call Claude API (com retry/backoff p/ 529 Overloaded e afins)
      const claudeRes = await fetchAIWithRetry("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": keyRow.api_key,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: "claude-sonnet-4-6",
          max_tokens: 1024,
          system: systemPrompt,
          messages: [{ role: "user", content: contentBlocks }],
        }),
      }, "Claude API error");

      const result = await claudeRes.json();
      const caption = corrigir(limparSaidaIA(result?.content?.[0]?.text || ""));
      const elapsedSec = Math.round((Date.now() - startTime) / 1000);

      const inputTokens = result?.usage?.input_tokens || 500;
      const outputTokens = result?.usage?.output_tokens || 200;
      const costUsd = (inputTokens * 3 + outputTokens * 15) / 1_000_000;

      // 7. Update generation
      await supabase.from("ai_generations").update({
        caption_generated: caption,
        status: "completed",
        cost_usd: costUsd,
        cost_brl: costUsd * 5.5,
        generation_time_seconds: elapsedSec,
        completed_at: new Date().toISOString(),
      }).eq("id", generationId);

      // 8. Upsert cost tracking
      const monthStr = new Date().toISOString().slice(0, 7) + "-01";
      const { data: existing } = await supabase.from("ai_cost_tracking")
        .select("*").eq("user_id", user_id).eq("month", monthStr).eq("provider", "anthropic").maybeSingle();

      if (existing) {
        await supabase.from("ai_cost_tracking").update({
          total_generations: (existing.total_generations || 0) + 1,
          captions_generated: (existing.captions_generated || 0) + 1,
          total_cost_usd: (existing.total_cost_usd || 0) + costUsd,
          total_cost_brl: (existing.total_cost_brl || 0) + costUsd * 5.5,
        }).eq("id", existing.id);
      } else {
        await supabase.from("ai_cost_tracking").insert({
          user_id, month: monthStr, provider: "anthropic",
          model: "claude-sonnet-4-6", total_generations: 1, captions_generated: 1,
          total_cost_usd: costUsd, total_cost_brl: costUsd * 5.5,
        });
      }

      return new Response(JSON.stringify({ success: true, generation_id: generationId, caption }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    } catch (apiError) {
      const msg = apiError instanceof Error ? apiError.message : "Unknown API error";
      await supabase.from("ai_generations").update({ status: "failed", error_message: msg }).eq("id", generationId);
      return new Response(JSON.stringify({ error: msg }), { headers: { ...corsHeaders, "Content-Type": "application/json" } });
    }
  } catch (e) {
    console.error("generate-caption error:", e);
    return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Unknown error" }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
