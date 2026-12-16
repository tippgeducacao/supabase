// central-videos — a porta do robô de vídeos da Central de Ideias (scripts/central-videos, GitHub Actions).
//
// Mesma senha do robô da Central (app_secrets('central_ideias_senha')) no cabeçalho `x-central-ideias-senha`:
//   contexto → vídeos do Drive por espécie, o que já saiu, os títulos recentes e a pesquisa mais nova da Central
//   miniaturas → a capa de até 40 vídeos, para escolher sem baixar
//   baixar   → uma parte de um vídeo do Drive
//   preparar → endereço assinado para o robô subir o vídeo pronto e os dois sem texto em ig-media
//   criar    → guarda o vídeo e o arquivo de edição em central_ideias_pecas (nada de tarefa nem card)
// Stories dos podcasts (scripts/central-videos/podcasts.py):
//   episodios     → episódios completos dos últimos 10 dias no YouTube (ou só o `video` pedido) e os já feitos
//   assistir      → o Gemini assiste a um trecho do episódio (a chave fica aqui, no banco)
//   preparar_arte → endereço assinado para subir uma arte (ou a capa) em ig-media
//   criar_stories → guarda as artes e o plano dia a dia em central_ideias_pecas
// Doc: docs/Marketing — Portal e Conteúdo.md › Central de Ideias › Vídeos automáticos.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corrigir, glossario } from "../_shared/dicionarioVet.ts";
import { miniaturasDoDrive, parteDoVideo, tokenDeAcesso, type Dependencias } from "../trafego-drive-pasta/handler.ts";
import { listarClipes, type Clipe } from "./clipes.ts";
import { caminhoDaParte, jaFeitos, PASTAS, validarPedido } from "./regras.ts";
import { caminhoDaArte, caminhoDaCapa, episodiosNovos, validarStories } from "./podcasts.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-central-ideias-senha",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// O SUPABASE_URL daqui é o endereço interno (kong), que não abre de fora.
const PUBLIC_SUPABASE_URL = Deno.env.get("PUBLIC_SUPABASE_URL") || "https://api.ppgeducacao.site";
// Até 15 min de episódio por chamada: o Cloudflare na frente da API corta em ~100 s.
const TRECHO_MAX_S = 900;
const PRAZO_GEMINI_MS = 85_000;
const PEDIDO_AO_GEMINI = `Você assiste a um trecho de um episódio de podcast de medicina veterinária e zootecnia da PPGVET.
Escreva, em português do Brasil, as anotações para a equipe criar stories do episódio:
- Quem fala (nome e cargo, como aparecem no vídeo ou como se apresentam).
- Os assuntos do trecho, em ordem, cada um com o minuto (MM:SS do vídeo inteiro).
- Cada número, dado, dose, prazo ou índice citado, exatamente como foi dito, com o minuto.
- As frases mais fortes, palavra por palavra, com o minuto.
- Mitos desmentidos, erros comuns e conselhos práticos citados.
- Patrocinador ou marca citada.
Não invente nada que não foi dito. Se o trecho não tiver fala (fim do vídeo, vinheta), responda só: SEM CONTEÚDO.`;

const mensagem = (e: unknown) =>
  (e as { message?: string } | null)?.message ?? (e as { mensagem?: string } | null)?.mensagem ?? "Erro inesperado";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: segredo } = await admin.from("app_secrets").select("valor")
    .eq("chave", "central_ideias_senha").maybeSingle();
  try {
    await exigirAcesso(req, { segredo: { cabecalho: "x-central-ideias-senha", valor: segredo?.valor } });
  } catch (e) {
    return respostaAcessoNegado(e, cors);
  }

  const deps: Dependencias = {
    fetch,
    clientId: Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID") ?? "",
    clientSecret: Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET") ?? "",
    lerConexao: async () => {
      const { data, error } = await admin.from("trafego_drive_conexao").select("conta_email, refresh_token").eq("id", 1).maybeSingle();
      if (error) throw error;
      return data;
    },
    registrarUso: async (erro) => {
      await admin.from("trafego_drive_conexao").update({ ultimo_uso_em: new Date().toISOString(), ultimo_erro: erro }).eq("id", 1);
    },
  };

  /** Cards com vídeo do robô nos últimos 180 dias: evita repetir clipe e semana. */
  const cardsDoRobo = async () => {
    const desde = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await admin.from("marketing_posts").select("title, asset_urls")
      .gte("day_date", desde).not("asset_urls", "is", null).order("day_date", { ascending: false }).limit(1000);
    if (error) throw error;
    return (data ?? []).filter((p) => (p.asset_urls ?? []).some((u: string) => u.includes("/robo-videos/")));
  };

  /** Peças dos robôs (180 dias). Descartada também conta: senão o robô faria a mesma de novo no dia seguinte. */
  const pecas = async (tipo: "video" | "stories") => {
    const desde = new Date(Date.now() - 180 * 86_400_000).toISOString().slice(0, 10);
    const { data, error } = await admin.from("central_ideias_pecas").select("chave, titulo, conteudo")
      .eq("tipo", tipo).gte("dia", desde).order("dia", { ascending: false }).limit(1000);
    if (error) throw error;
    return (data ?? []) as { chave: string; titulo: string; conteudo: { clipes?: string[] } }[];
  };
  const urlPublica = (c: string) => `${PUBLIC_SUPABASE_URL}/storage/v1/object/public/ig-media/${c}`;
  const chegou = async (caminhos: string[]) => {
    for (const c of caminhos) {
      const { error } = await admin.storage.from("ig-media").createSignedUrl(c, 60);
      if (error) return c;
    }
    return null;
  };
  /** Refazer (mesma chave) atualiza a peça: os arquivos no armazenamento já foram trocados. Descarte e tarefa ficam. */
  const guardarPeca = async (linha: Record<string, unknown>) => {
    const { data, error } = await admin.from("central_ideias_pecas")
      .upsert({ ...linha, original: linha.conteudo, updated_at: new Date().toISOString() }, { onConflict: "tipo,chave" })
      .select("id").single();
    if (error) throw error;
    return json({ ok: true, peca: data.id });
  };

  try {
    const corpo = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    if (corpo.acao === "contexto") {
      const conexao = await deps.lerConexao();
      if (!conexao) return json({ error: "O Google Drive não está conectado ao sistema." }, 412);
      const [token, cards, feitas, pesquisa] = await Promise.all([
        tokenDeAcesso(deps, conexao.refresh_token), cardsDoRobo(), pecas("video"),
        admin.from("central_ideias_dias").select("conteudo->tendencias, conteudo->ideias").order("dia", { ascending: false }).limit(1).maybeSingle(),
      ]);
      // Referência, não ordem (pedido do usuário, 16/12/2026): ganchos de Instagram/TikTok e tendências do dia.
      const ultimo = (pesquisa.data ?? {}) as { tendencias?: Record<string, unknown>[]; ideias?: Record<string, unknown>[] };
      const referencias = {
        tendencias: (ultimo.tendencias ?? []).slice(0, 8).map((t) => ({ titulo: t.titulo, acao: t.acao })),
        ideias: (ultimo.ideias ?? []).filter((i) => i.canal === "instagram" || i.canal === "tiktok").slice(0, 12)
          .map((i) => ({ titulo: i.titulo, gancho: i.gancho, formato: i.formato, por_que: i.por_que })),
      };
      const clipes: Record<string, (Clipe & { pasta: string })[]> = {};
      const erros: string[] = [];
      // Uma pasta sem acesso não derruba as outras: o robô recebe o erro e segue.
      await Promise.all(Object.entries(PASTAS).map(async ([especie, pastas]) => {
        const listas = await Promise.all(pastas.map(async ([nome, id]) => {
          try {
            const achados = await listarClipes([id], deps, token);
            if (!achados.length) erros.push(`${especie}: a pasta "${nome}" está sem vídeo`);
            return achados.map((c) => ({ ...c, pasta: nome }));
          } catch (e) {
            erros.push(`${especie}: a pasta "${nome}" não abriu (${mensagem(e)})`);
            return [];
          }
        }));
        clipes[especie] = [...new Map(listas.flat().map((c) => [c.id, c])).values()];
      }));
      const feitos = jaFeitos(cards.flatMap((c) => c.asset_urls ?? []));
      return json({
        dicionario: glossario(), clipes, erros,
        ja_feitos: [...feitos.chaves, ...feitas.map((p) => p.chave)],
        clipes_usados: [...feitos.clipes, ...feitas.flatMap((p) => p.conteudo.clipes ?? [])],
        titulos_recentes: [...feitas.map((p) => p.titulo), ...cards.map((c) => c.title)].slice(0, 40),
        referencias,
      });
    }

    if (corpo.acao === "miniaturas") {
      return json({ miniaturas: await miniaturasDoDrive(Array.isArray(corpo.ids) ? corpo.ids : [], deps, {}, 320) });
    }

    if (corpo.acao === "baixar") {
      const parte = await parteDoVideo(corpo.id, corpo.inicio ?? 0, deps);
      return new Response(parte.body, { headers: { ...cors, "Content-Type": "application/octet-stream" } });
    }

    if (corpo.acao === "preparar") {
      const caminho = caminhoDaParte(corpo.chave, corpo.clipes, corpo.parte ?? "video");
      if (!caminho) return json({ error: "chave, clipes ou parte inválidos" }, 400);
      const { data, error } = await admin.storage.from("ig-media").createSignedUploadUrl(caminho, { upsert: true });
      if (error) throw error;
      // Só o token: o endereço interno do Supabase não abre de fora, então o robô monta o dele.
      return json({ caminho, token: data.token, base: PUBLIC_SUPABASE_URL });
    }

    if (corpo.acao === "criar") {
      const p = validarPedido(corpo);
      if (typeof p === "string") return json({ error: p }, 400);
      const chave = String(corpo.chave);
      const clipes = corpo.clipes as string[];
      const partes = p.edicao.estilo === "emocional" ? ["cheia"] : ["caixa", "cheia"];
      const caminhos = Object.fromEntries(["video", ...partes].map((x) => [x, caminhoDaParte(chave, clipes, x)!]));
      const falta = await chegou(Object.values(caminhos));
      if (falta) return json({ error: `o arquivo ${falta} não chegou ao armazenamento` }, 409);
      const base = Object.fromEntries(partes.map((x) => [x, urlPublica(caminhos[x])]));
      return await guardarPeca({
        tipo: "video", chave, perfil: p.perfil, dia: p.dia, titulo: corrigir(p.titulo), legenda: corrigir(p.legenda),
        conteudo: { ...p.edicao, video: urlPublica(caminhos.video), base, clipes, collabs: p.collabs, aviso: p.aviso },
      });
    }

    if (corpo.acao === "episodios") {
      // Um episódio pedido pelo id (refazer um antigo) vem mesmo fora dos 10 dias.
      const pedido = corpo.video === undefined ? null : String(corpo.video);
      if (pedido !== null && !caminhoDaArte(pedido, 1)) return json({ error: "video inválido" }, 400);
      let consulta = admin.from("pod_youtube_videos").select("video_id, titulo, publicado_em, resultado, ped_podcasts(nome)")
        .neq("resultado", "sem_nome").order("publicado_em").limit(200);
      consulta = pedido ? consulta.eq("video_id", pedido) : consulta.gte("publicado_em", new Date(Date.now() - 10 * 86_400_000).toISOString());
      // Só a aba Stories conta como feito: os cards antigos (antes de 14/12/2026) são refeitos lá.
      const [{ data: videos, error }, feitas] = await Promise.all([consulta, pecas("stories")]);
      if (error) throw error;
      const lista = (videos ?? []).map((v: Record<string, any>) => ({ ...v, podcast: v.ped_podcasts?.nome ?? "" }));
      return json({ dicionario: glossario(), episodios: episodiosNovos(lista as any), ja_feitos: feitas.map((p) => p.chave) });
    }

    if (corpo.acao === "assistir") {
      const id = String(corpo.video_id ?? "");
      const inicio = Number(corpo.inicio_s), fim = Number(corpo.fim_s);
      if (!caminhoDaArte(id, 1)) return json({ error: "video_id inválido" }, 400);
      if (!Number.isInteger(inicio) || !Number.isInteger(fim) || inicio < 0 || fim <= inicio || fim - inicio > TRECHO_MAX_S) {
        return json({ error: `trecho inválido (até ${TRECHO_MAX_S} s)` }, 400);
      }
      const { data: chave } = await admin.from("ai_api_keys").select("api_key").eq("provider", "google").eq("is_active", true).limit(1).maybeSingle();
      if (!chave) return json({ error: "Chave do Google (Gemini) não configurada." }, 500);
      const controle = new AbortController();
      const timer = setTimeout(() => controle.abort(), PRAZO_GEMINI_MS);
      try {
        const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
          method: "POST", signal: controle.signal,
          headers: { "Content-Type": "application/json", "x-goog-api-key": chave.api_key },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [
              { fileData: { fileUri: `https://www.youtube.com/watch?v=${id}` }, videoMetadata: { startOffset: `${inicio}s`, endOffset: `${fim}s`, fps: 0.2 } },
              { text: PEDIDO_AO_GEMINI },
            ] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 4096, mediaResolution: "MEDIA_RESOLUTION_LOW", thinkingConfig: { thinkingBudget: 0 } },
          }),
        });
        const corpoGemini = await r.json().catch(() => ({}));
        // 400 aqui costuma ser trecho depois do fim do vídeo: o robô para de pedir.
        if (!r.ok) return json({ error: `Gemini ${r.status}: ${String(corpoGemini?.error?.message ?? "").slice(0, 300)}` }, r.status === 400 ? 422 : 502);
        const notas = (corpoGemini?.candidates?.[0]?.content?.parts ?? []).map((x: { text?: string }) => x.text ?? "").join("").trim();
        return json({ notas, uso: corpoGemini?.usageMetadata ?? null });
      } catch (e) {
        if (e instanceof Error && e.name === "AbortError") return json({ error: "O Gemini passou do tempo. Peça um trecho menor." }, 504);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    }

    if (corpo.acao === "preparar_arte") {
      const caminho = corpo.capa ? caminhoDaCapa(corpo.video_id) : caminhoDaArte(corpo.video_id, corpo.n);
      if (!caminho) return json({ error: "video_id ou n inválidos" }, 400);
      const { data, error } = await admin.storage.from("ig-media").createSignedUploadUrl(caminho, { upsert: true });
      if (error) throw error;
      return json({ caminho, token: data.token, base: PUBLIC_SUPABASE_URL });
    }

    if (corpo.acao === "criar_stories") {
      const p = validarStories(corpo);
      if (typeof p === "string") return json({ error: p }, 400);
      const capa = caminhoDaCapa(p.videoId)!;
      const falta = await chegou([capa, ...p.caminhos]);
      if (falta) return json({ error: `o arquivo ${falta} não chegou ao armazenamento` }, 409);
      // o texto da arte fica como está desenhado no PNG; só o que vai para a tarefa passa pelo dicionário
      const artes = p.plano.map((l, i) => ({ ...l, instrucao: corrigir(l.instrucao), figurinha: corrigir(l.figurinha), url: urlPublica(p.caminhos[i]) }));
      return await guardarPeca({
        tipo: "stories", chave: p.videoId, perfil: p.perfil, dia: p.dia, titulo: corrigir(p.titulo), legenda: corrigir(p.resumo),
        conteudo: { videoId: p.videoId, capa: urlPublica(capa), artes },
      });
    }

    return json({ error: "acao inválida (contexto, miniaturas, baixar, preparar, criar, episodios, assistir, preparar_arte, criar_stories)." }, 400);
  } catch (e) {
    const status = Number((e as { status?: number })?.status);
    console.error("[central-videos]", mensagem(e));
    return json({ error: mensagem(e) }, status >= 400 && status < 600 ? status : 500);
  }
});
