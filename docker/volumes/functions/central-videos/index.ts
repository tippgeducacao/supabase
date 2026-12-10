// central-videos — a porta do robô de vídeos da Central de Ideias (scripts/central-videos, GitHub Actions).
//
// Mesma senha do robô da Central (app_secrets('central_ideias_senha')) no cabeçalho `x-central-ideias-senha`:
//   contexto → vídeos do Drive por espécie, o que já saiu e os títulos recentes
//   miniaturas → a capa de até 40 vídeos, para escolher sem baixar
//   baixar   → uma parte de um vídeo do Drive
//   preparar → endereço assinado para o robô subir o vídeo pronto em ig-media
//   criar    → card no Planner + tarefa em Aprovação inicial (nada é publicado)
// Doc: docs/Marketing — Portal e Conteúdo.md › Central de Ideias › Vídeos automáticos.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corrigir, glossario } from "../_shared/dicionarioVet.ts";
import { miniaturasDoDrive, parteDoVideo, tokenDeAcesso, type Dependencias } from "../trafego-drive-pasta/handler.ts";
import { listarClipes, type Clipe } from "./clipes.ts";
import { caminhoDoVideo, descricaoDaTarefa, jaFeitos, PASTAS, validarPedido } from "./regras.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-central-ideias-senha",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// O SUPABASE_URL daqui é o endereço interno (kong), que não abre de fora.
const PUBLIC_SUPABASE_URL = Deno.env.get("PUBLIC_SUPABASE_URL") || "https://api.ppgeducacao.site";
const LISTA_DEMANDAS_MARKETING = "3de5f2b1-17ba-40d7-b026-2bd4cca9b8b8";
const STATUS_APROVACAO_INICIAL = "c828b838-dea1-4ffa-942a-e2eaec6fd649";
// É por estas tags que o gatilho do banco cria o card como Reels.
const TAGS = ["Instagram", "Reels"];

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

  try {
    const corpo = (await req.json().catch(() => ({}))) as Record<string, unknown>;

    if (corpo.acao === "contexto") {
      const conexao = await deps.lerConexao();
      if (!conexao) return json({ error: "O Google Drive não está conectado ao sistema." }, 412);
      const [token, cards] = await Promise.all([tokenDeAcesso(deps, conexao.refresh_token), cardsDoRobo()]);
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
      return json({ dicionario: glossario(), clipes, erros, ja_feitos: feitos.chaves, clipes_usados: feitos.clipes, titulos_recentes: cards.map((c) => c.title).slice(0, 40) });
    }

    if (corpo.acao === "miniaturas") {
      return json({ miniaturas: await miniaturasDoDrive(Array.isArray(corpo.ids) ? corpo.ids : [], deps, {}, 320) });
    }

    if (corpo.acao === "baixar") {
      const parte = await parteDoVideo(corpo.id, corpo.inicio ?? 0, deps);
      return new Response(parte.body, { headers: { ...cors, "Content-Type": "application/octet-stream" } });
    }

    if (corpo.acao === "preparar") {
      const caminho = caminhoDoVideo(corpo.chave, corpo.clipes);
      if (!caminho) return json({ error: "chave ou clipes inválidos" }, 400);
      const { data, error } = await admin.storage.from("ig-media").createSignedUploadUrl(caminho, { upsert: true });
      if (error) throw error;
      // Só o token: o endereço interno do Supabase não abre de fora, então o robô monta o dele.
      return json({ caminho, token: data.token, base: PUBLIC_SUPABASE_URL });
    }

    if (corpo.acao === "criar") {
      const p = validarPedido(corpo);
      if (typeof p === "string") return json({ error: p }, 400);
      p.titulo = corrigir(p.titulo);
      p.legenda = corrigir(p.legenda);
      const feitos = jaFeitos((await cardsDoRobo()).flatMap((c) => c.asset_urls ?? []));
      if (feitos.chaves.includes(String(corpo.chave))) return json({ ok: true, repetido: true });

      const { error: semArquivo } = await admin.storage.from("ig-media").createSignedUrl(p.caminho, 60);
      if (semArquivo) return json({ error: "o vídeo não chegou ao armazenamento" }, 409);
      const url = `${PUBLIC_SUPABASE_URL}/storage/v1/object/public/ig-media/${p.caminho}`;

      const contas = p.collabs.length
        ? await admin.from("collab_contas").select("id, handle").in("handle", p.collabs).eq("ativo", true)
        : { data: [], error: null };
      if (contas.error) throw contas.error;

      const { data: tarefa, error: erroTarefa } = await admin.from("gt_tasks").insert({
        title: p.titulo, description: descricaoDaTarefa(p, url), list_id: LISTA_DEMANDAS_MARKETING,
        status_id: STATUS_APROVACAO_INICIAL, due_date: p.dia, tags: TAGS, content_type: "reels",
      }).select("id").single();
      if (erroTarefa) throw erroTarefa;

      // O gatilho `sync_post_from_task` acabou de criar o card: falta o que só o robô sabe.
      const { data: card, error: erroCard } = await admin.from("marketing_posts").update({
        copy: p.legenda, sugestao: null, asset_urls: [url], asset_pronto: true, profile_key: p.perfil, tags: TAGS,
        sem_collab: p.collabs.length === 0,
      }).eq("gt_task_id", tarefa.id).select("id").single();
      if (erroCard) {
        // Sem o card completo a tarefa ficaria solta e a próxima rodada criaria outra igual.
        await admin.from("gt_tasks").delete().eq("id", tarefa.id);
        throw erroCard;
      }
      let aviso: string | null = null;
      if (contas.data?.length) {
        const { error } = await admin.from("post_collabs").insert(contas.data.map((c) => ({ post_id: card.id, conta_id: c.id, status: "pendente" })));
        if (error) aviso = `collabs: ${error.message}`;
      }
      return json({ ok: true, tarefa: tarefa.id, card: card.id, aviso });
    }

    return json({ error: "acao deve ser 'contexto', 'miniaturas', 'baixar', 'preparar' ou 'criar'." }, 400);
  } catch (e) {
    const status = Number((e as { status?: number })?.status);
    console.error("[central-videos]", mensagem(e));
    return json({ error: mensagem(e) }, status >= 400 && status < 600 ? status : 500);
  }
});
