// mkt-construtor — Construtor de trilhas (Portal Marketing › Landing Pages › Construtor, 02/12/2026).
//
// A pessoa manda o original (PDF, Word, texto) num chat e a IA monta a trilha no formato do site
// trilhas.ppgvet.com.br (repo tippgeducacao/trilhas-ppgvet, `src/trilhas/<slug>/`). O rascunho vive
// no branch `construtor/<slug>`: a Vercel faz a prévia dele, e o build do rascunho gera a capa e
// roda o typecheck e o teste das trilhas. "Publicar" junta o branch na main (squash) e a Vercel publica.
//
// Ações (POST { acao, ... }):
//   contexto  → formato (áreas, pós) e rascunhos abertos
//   roteiro   → IA lê o original e devolve meta + partes (sem texto)
//   parte     → IA escreve os blocos de UM pedaço de uma parte (ou o fim: glossário, referências)
//   editar    → IA muda a trilha a pedido (só o que muda volta, `mesclar` junta)
//   salvar    → confere (`problemas`) e grava no branch
//   versoes   → commits do rascunho (o histórico é o do GitHub)
//   voltar    → grava como versão nova o conteúdo de uma versão antiga (nada se perde)
//   abrir · situacao · publicar · descartar
//
// Cada chamada à IA fica abaixo de 80 s: o Cloudflare corta perto de 100 s (docs/Pedagógico.md).
// Por isso a trilha é escrita em pedaços, e quem orquestra é a tela.
// Segredos (app_secrets): GITHUB_TOKEN_SITES (fine-grained, só os repos dos sites, nunca o do sistema: Contents RW, Pull
// requests RW, Deployments R) e VERCEL_BYPASS_TRILHAS (prévia protegida da Vercel).
// Quem chama: Marketing logado (is_marketing_user), o mesmo da aba Landing Pages.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import JSON5 from "https://esm.sh/json5@2.2.3?no-dts";
import * as prettier from "https://esm.sh/prettier@3.8.3/standalone?target=es2022";
import * as prettierTs from "https://esm.sh/prettier@3.8.3/plugins/typescript?target=es2022";
import * as prettierEstree from "https://esm.sh/prettier@3.8.3/plugins/estree?target=es2022";
import { corsHeaders } from "../_shared/cors.ts";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { getSegredo } from "../_shared/segredos.ts";
import {
  arquivos, completarMeta, imagensDa, jsonDaResposta, lerArquivo, mensagemDaVersao, mesclar, posDoRegistro, problemas,
  valoresDoTipo, versaoDoCommit,
  SLUG, TIPOS_DE_BLOCO, type Formato, type Json, type Trilha,
} from "./trilha.ts";

const REPO = "tippgeducacao/trilhas-ppgvet";
const SITE = "https://trilhas.ppgvet.com.br";
const PREFIXO = "construtor/";
const MODELO = Deno.env.get("MKT_CONSTRUTOR_MODEL") ?? "claude-sonnet-5-5";
const TEMPO_IA_MS = 80_000;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}
/** Erro que a pessoa lê. 4xx/503 passam pelo Cloudflare com CORS; 502/504 não. */
class Aviso extends Error {
  constructor(msg: string, public status = 422) { super(msg); }
}

let tokenVence: string | null = null;

// ── GitHub ────────────────────────────────────────────────────────────────────────────────────
async function gh(token: string, caminho: string, init: RequestInit = {}): Promise<Json> {
  const r = await fetch(`https://api.github.com/repos/${REPO}${caminho}`, {
    ...init,
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "sistema-construtor",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  // O GitHub manda o vencimento do token em toda resposta: a aba avisa 30 dias antes.
  // https://github.blog/changelog/2021-07-26-expiration-options-for-personal-access-tokens/
  tokenVence = r.headers.get("github-authentication-token-expiration") ?? tokenVence;
  if (r.status === 204) return {};
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Aviso(`GitHub ${r.status}: ${(corpo as Json).message ?? "erro"}`, r.status === 404 ? 404 : 503);
    throw e;
  }
  return corpo as Json;
}

const deBase64 = (b64: string) =>
  new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, "")), (c) => c.charCodeAt(0)));

async function lerDoRepo(token: string, caminho: string, ref: string): Promise<string> {
  const r = await gh(token, `/contents/${caminho}?ref=${encodeURIComponent(ref)}`);
  return deBase64(String(r.content ?? ""));
}

async function shaDoBranch(token: string, branch: string): Promise<string | null> {
  try {
    return String(((await gh(token, `/git/ref/heads/${branch}`)).object as Json).sha);
  } catch (e) {
    if (e instanceof Aviso && e.status === 404) return null;
    throw e;
  }
}

type Arquivo = { caminho: string; texto?: string; base64?: string; blob?: string };

/** Um commit com vários arquivos (texto ou base64) no branch; cria o branch a partir da main. */
async function gravar(
  token: string, branch: string, mensagem: string,
  lista: Arquivo[],
): Promise<string> {
  let pai = await shaDoBranch(token, branch);
  const novo = !pai;
  if (!pai) pai = await shaDoBranch(token, "main");
  const arvoreBase = ((await gh(token, `/git/commits/${pai}`)).tree as Json).sha;
  const itens = [];
  for (const a of lista) {
    if (a.blob) itens.push({ path: a.caminho, mode: "100644", type: "blob", sha: a.blob });
    else if (a.base64 !== undefined) {
      const blob = await gh(token, "/git/blobs", { method: "POST", body: JSON.stringify({ content: a.base64, encoding: "base64" }) });
      itens.push({ path: a.caminho, mode: "100644", type: "blob", sha: blob.sha });
    } else itens.push({ path: a.caminho, mode: "100644", type: "blob", content: a.texto });
  }
  const arvore = await gh(token, "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: arvoreBase, tree: itens }) });
  const commit = await gh(token, "/git/commits", {
    method: "POST", body: JSON.stringify({ message: mensagem, tree: arvore.sha, parents: [pai] }),
  });
  if (novo) await gh(token, "/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commit.sha }) });
  else await gh(token, `/git/refs/heads/${branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
  return String(commit.sha);
}

// Formato lido da main a cada 5 min: mudou o tipos.ts do site, o Construtor acompanha.
let cache: { em: number; formato: Formato; tipos: string } | null = null;
async function formatoDoSite(token: string): Promise<{ formato: Formato; tipos: string }> {
  if (cache && Date.now() - cache.em < 300_000) return cache;
  const [tipos, areas, pos, registro, pastas] = await Promise.all([
    lerDoRepo(token, "src/trilhas/tipos.ts", "main"),
    lerDoRepo(token, "src/config/areas.ts", "main"),
    lerDoRepo(token, "src/config/pos.ts", "main"),
    lerDoRepo(token, "src/config/registroPos.ts", "main"),
    gh(token, "/contents/src/trilhas?ref=main") as Promise<unknown>,
  ]);
  const formato: Formato = {
    areas: valoresDoTipo(areas, "AreaId"),
    pos: posDoRegistro(registro, valoresDoTipo(pos, "Sigla")),
    slugs: (pastas as Json[]).filter((p) => p.type === "dir").map((p) => String(p.name)),
  };
  cache = { em: Date.now(), formato, tipos };
  return cache;
}

/** O .prettierrc do trilhas-ppgvet: sem isso o lint do site reprova o arquivo. */
const formatar = (fonte: string) =>
  prettier.format(fonte, {
    parser: "typescript",
    plugins: [prettierTs, prettierEstree],
    printWidth: 100,
    semi: true,
    singleQuote: false,
    trailingComma: "all",
  });

const ler = (fonte: string) => lerArquivo(fonte, JSON5.parse);

// ── IA ────────────────────────────────────────────────────────────────────────────────────────
type Anexo = { nome: string; tipo: "pdf" | "texto"; dados: string };

function sistema(f: Formato, tipos: string): string {
  return `Você monta trilhas (materiais gratuitos) do site ${SITE} a partir do original que a equipe da PPGVET e da PPG Educação manda (PDF, Word, texto). Quem conversa com você é do Marketing ou do Pedagógico, não programador.

Regras que não mudam:
1. O texto da trilha é o do original, palavra por palavra. Não resuma, não reescreva, não complete, não invente número, nome, titulação nem fonte. Você só organiza o texto nos blocos do formato.
2. O que só você escreve (descrição para o Google, alt da capa, rótulo que o original não traz) sai do original: português do Brasil simples, sem travessão (—), nunca "MBA" (sempre "Pós-Graduação").
3. Pessoas: o nome como o original escreve, com o maior título que ele traz (Dr., Dra.), sem siglas depois do nome.
4. Marcas de texto, só: <b> <strong> <em> <i> <sup> <sub> <br> <a href="https://...">. Nenhuma outra tag, nada de markdown.
5. Blocos permitidos: ${TIPOS_DE_BLOCO.join(", ")}. Não crie bloco "figura" nem "pessoas" (imagem nova ainda não entra pelo Construtor); os que a trilha já tem ficam iguais, com o mesmo arquivo. Tabela do original vira bloco "tabela".
6. O que só a equipe sabe (pós ligada, área, público): escolha a mais provável pelo assunto e diga em "faltando" para a pessoa conferir.
7. Pedido fora do formato (cor, fonte, layout, outro site): não mude nada e explique em "resposta".
8. Responda SÓ com o JSON pedido, sem texto antes ou depois.

Formato do site (src/trilhas/tipos.ts):
\`\`\`ts
${tipos}
\`\`\`

Áreas (campo "area"): ${f.areas.join(", ")}.
Pós (campo "pos", sigla: nome, marca): ${f.pos.map((p) => `${p.sigla}: ${p.nome} (${p.marca === "ppg" ? "PPG Educação" : "PPGVET"})`).join("; ")}.
Endereços já usados (o "slug" novo não pode repetir): ${f.slugs.join(", ")}.`;
}

function conteudoDosAnexos(anexos: Anexo[]): Json[] {
  const blocos: Json[] = anexos.map((a) =>
    a.tipo === "pdf"
      ? { type: "document", title: a.nome, source: { type: "base64", media_type: "application/pdf", data: a.dados } }
      : { type: "document", title: a.nome, source: { type: "text", media_type: "text/plain", data: a.dados } }
  );
  // O original vai igual em todas as chamadas da trilha: cache de 5 min corta o custo dos pedaços.
  if (blocos.length) blocos[blocos.length - 1].cache_control = { type: "ephemeral" };
  return blocos;
}

/** O cliente que o getSegredo aceita (os tipos do supabase-js mudam entre as versões do esm.sh). */
type Db = Parameters<typeof getSegredo>[0];

async function chaveAnthropic(db: Db): Promise<string> {
  const { data } = await db.from("ai_api_keys").select("api_key").eq("provider", "anthropic").eq("is_active", true)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!data?.api_key) throw new Aviso("IA indisponível: nenhuma chave Anthropic ativa (/ia-config).", 503);
  return data.api_key as string;
}

/** Uma chamada que devolve JSON. Mesmo jeito da ped-apresentacao-gerar (reserva, recusa, corte). */
async function chamarIA(apiKey: string, sis: string, conteudo: Json[], maxTokens = 16000): Promise<Json> {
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
        max_tokens: maxTokens,
        ...(comReserva ? { fallbacks: "default" } : {}),
        output_config: { effort: "low" },
        system: [{ type: "text", text: sis, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: conteudo }],
      }),
    });
  let res: Response;
  try {
    res = await chamar(true);
    if (res.status === 400) {
      const txt = await res.clone().text();
      if (/fallback/i.test(txt)) res = await chamar(false);
    }
  } catch (e) {
    if ((e as Error).name === "TimeoutError" || (e as Error).name === "AbortError")
      throw new Aviso("A IA demorou demais neste pedaço. Tente de novo; se repetir, mande o original em partes menores.", 503);
    throw e;
  }
  if (!res.ok) {
    console.error("mkt-construtor IA", res.status, (await res.text()).slice(0, 400));
    throw new Aviso(`A IA não respondeu (erro ${res.status}). Tente de novo em instantes.`, 503);
  }
  const msg = await res.json();
  if (msg.stop_reason === "refusal") throw new Aviso("A IA recusou este material.");
  if (msg.stop_reason === "max_tokens") throw new Aviso("Este pedaço ficou grande demais para a IA. Tente de novo.");
  const texto = (msg.content ?? []).filter((b: Json) => b.type === "text").map((b: Json) => b.text).join("");
  try {
    return jsonDaResposta(texto);
  } catch {
    throw new Aviso("A resposta da IA veio fora do formato. Tente de novo.");
  }
}

const pedidoRoteiro = (pedido: string) => `Pedido da pessoa: ${pedido || "(só o arquivo)"}

Leia o original anexado e devolva o ROTEIRO da trilha, ainda sem o texto:
{
  "resposta": "frase curta para a pessoa: o que você entendeu do material",
  "faltando": ["o que a pessoa precisa conferir ou mandar"],
  "meta": { "slug", "tipo", "titulo", "subtitulo", "descricao" (120 a 155 caracteres), "area", "pos", "capa": { "alt" (descreve a capa: título do material e o assunto) }, "ficha": { "leitura"?, "publico"? (só se o original diz) } },
  "abertura": { "titulo"?, "subtitulo"?, "onde": "onde está no original" } ou null (quando o original começa direto na primeira parte),
  "partes": [ { "id" (minúsculo-com-hífen, único; nunca abertura, glossario, referencias), "rotulo" ("Camada 1", "Capítulo 3", como o original numera), "titulo", "subtitulo"?, "pedacos": ["onde começa e onde termina no original"] } ],
  "fim": { "glossario": true/false, "referencias": true/false, "autoria": "como o original assina" ou null }
}
Cada pedaço tem no máximo umas 1.500 palavras do original: parte maior ganha 2 ou mais pedaços em "pedacos", em ordem, sem mudar a parte.`;

const pedidoParte = (roteiro: Json, alvo: string, onde: string) => `Roteiro da trilha (já definido):
${JSON.stringify(roteiro)}

Escreva agora os blocos de "${alvo}", só o trecho do original: ${onde}.
Texto palavra por palavra, sem repetir o título nem o rótulo da parte. Devolva: { "blocos": [ ... ] }`;

const pedidoFim = (roteiro: Json) => `Roteiro da trilha (já definido):
${JSON.stringify(roteiro)}

Escreva agora o FIM da trilha, só o que o original traz, palavra por palavra:
{ "glossario"?: [{ "termo", "definicao" }], "referencias"?: [ ... ], "introGlossario"?, "introReferencias"?, "tituloGlossario"?, "tituloReferencias"?, "autoria"? }`;

type Versao = { sha: string; quando: string; rotulo: string };

const pedidoEdicao = (t: Trilha, conversa: { papel: string; texto: string }[], pedido: string, lista: Versao[]) => `Trilha atual (JSON):
${JSON.stringify(t)}

Conversa até aqui:
${conversa.map((m) => `${m.papel === "ia" ? "Você" : "Pessoa"}: ${m.texto}`).join("\n") || "(nenhuma)"}

Pedido novo: ${pedido}

Devolva { "resposta": "o que você mudou, curto e claro", "mudanca": { ... } }. Em "mudanca", só o que muda:
"meta": só os campos que mudam (nunca o "slug"); "partes": as partes inteiras que mudam ou entram (parte nova com "depoisDe": id da parte anterior); "remover": ids de partes que saem; "abertura", "glossario", "referencias", "autoria" e afins: inteiros, só se mudarem. Nada a mudar: "mudanca": {}.

Versões gravadas (a 1ª é a atual):
${lista.map((v) => `${v.sha} · ${v.quando} · ${v.rotulo}`).join("\n") || "(nenhuma)"}
Se a pessoa pedir para voltar ou desfazer ("volta como estava", "desfaz o título"), não mude nada: devolva { "resposta": "para qual versão você voltou e por quê", "voltarPara": "<sha da versão da lista>" }.`;

async function nomeDe(admin: Db, usuarioId: string): Promise<string> {
  const { data: u } = await (admin as unknown as ReturnType<typeof createClient>).auth.admin.getUserById(usuarioId);
  return String(u?.user?.user_metadata?.name ?? u?.user?.email ?? usuarioId);
}

/** A trilha como está agora: do rascunho, se existe; senão a do site no ar (main). */
async function trilhaAtual(token: string, slug: string): Promise<{ trilha: Trilha; rascunho: boolean } | null> {
  const rascunho = !!(await shaDoBranch(token, PREFIXO + slug));
  const ref = rascunho ? PREFIXO + slug : "main";
  try {
    const [meta, conteudo] = await Promise.all([
      lerDoRepo(token, `src/trilhas/${slug}/index.ts`, ref),
      lerDoRepo(token, `src/trilhas/${slug}/conteudo.ts`, ref),
    ]);
    return { trilha: { meta: ler(meta), conteudo: ler(conteudo) }, rascunho };
  } catch (e) {
    if (e instanceof Aviso && e.status === 404) return null;
    if (e instanceof Error && /edite pelo código/.test(e.message)) throw new Aviso("Esta trilha tem um formato que o Construtor ainda não lê. Peça ao time de sites.", 409);
    throw e;
  }
}

// Títulos das trilhas no ar para o seletor (um arquivo por trilha: guarda 5 min).
let titulos: { em: number; lista: { slug: string; titulo: string }[] } | null = null;
async function trilhasNoAr(token: string, slugs: string[]) {
  if (titulos && Date.now() - titulos.em < 300_000) return titulos.lista;
  const lista = await Promise.all(slugs.map(async (slug) => {
    const fonte = await lerDoRepo(token, `src/trilhas/${slug}/index.ts`, "main").catch(() => "");
    return { slug, titulo: fonte.match(/titulo:\s*"([^"]+)"/)?.[1] ?? slug };
  }));
  lista.sort((a, b) => a.titulo.localeCompare(b.titulo, "pt-BR"));
  titulos = { em: Date.now(), lista };
  return lista;
}

/** Versões do rascunho = commits do branch que mexem na pasta da trilha, da mais nova para a mais velha. */
async function versoes(token: string, slug: string) {
  if (!(await shaDoBranch(token, PREFIXO + slug))) return [];
  const lista = (await gh(
    token,
    `/commits?sha=${encodeURIComponent(PREFIXO + slug)}&path=${encodeURIComponent(`src/trilhas/${slug}`)}&per_page=50`,
  )) as unknown as Json[];
  return lista.map((c) => {
    const commit = c.commit as Json;
    return { sha: String(c.sha), quando: String((commit.author as Json).date), ...versaoDoCommit(String(commit.message)) };
  });
}

// ── Ações ─────────────────────────────────────────────────────────────────────────────────────
function slugDe(v: unknown): string {
  const s = String(v ?? "");
  if (!SLUG.test(s)) throw new Aviso("Rascunho inválido.", 400);
  return s;
}

/** Prévia: a URL do deploy que a Vercel avisou ao GitHub para este commit, com o bypass da proteção. */
async function previaDoCommit(token: string, sha: string, bypass: string | null, caminho: string) {
  const deps = (await gh(token, `/deployments?sha=${sha}&per_page=5`)) as unknown as Json[];
  for (const d of deps) {
    const [st] = (await gh(token, `/deployments/${d.id}/statuses?per_page=1`)) as unknown as Json[];
    if (!st) continue;
    const base = String(st.environment_url ?? "");
    // O bypass abre a prévia protegida da Vercel dentro do sistema (iframe: cookie samesitenone).
    // https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/protection-bypass-automation
    const url = base && bypass
      ? `${base}${caminho}?x-vercel-protection-bypass=${encodeURIComponent(bypass)}&x-vercel-set-bypass-cookie=samesitenone`
      : base ? `${base}${caminho}` : null;
    return { estado: String(st.state), url, base: base || null };
  }
  return { estado: "esperando", url: null, base: null };
}

/**
 * Rascunho pronto = o deploy da Vercel deste commit deu certo. O build dos rascunhos já roda a
 * conferência (scripts/conferir-construtor.mjs do site: typecheck + teste das trilhas) e a capa:
 * reprovou, o deploy sai com erro.
 */
async function situacao(token: string, slug: string, bypass: string | null) {
  const sha = await shaDoBranch(token, PREFIXO + slug);
  // Trilha no ar sem rascunho aberto: o site no ar não aparece dentro do sistema (frame-ancestors).
  if (!sha) return { sha: null, etapa: "no-ar", previaUrl: null, caminho: `/trilha-${slug}`, pronto: false };
  const previa = await previaDoCommit(token, sha, bypass, `/trilha-${slug}`);
  // Estados do GitHub Deployments: pending, in_progress, queued, success, failure, error, inactive.
  const etapa = previa.estado === "success" ? "pronto"
    : ["failure", "error"].includes(previa.estado) ? "reprovado"
    : "montando";
  return { sha, etapa, previaUrl: previa.url, caminho: `/trilha-${slug}`, pronto: etapa === "pronto" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  let usuarioId = "";
  try {
    const c = await exigirAcesso(req, { usuario: true, rpcPermissao: "is_marketing_user" });
    usuarioId = c.tipo === "usuario" ? c.usuarioId : "";
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  }) as unknown as Db;

  try {
    const corpo = (await req.json()) as Json;
    const acao = String(corpo.acao ?? "");
    const token = await getSegredo(admin, "GITHUB_TOKEN_SITES");
    if (!token) throw new Aviso("O Construtor ainda não está ligado ao GitHub (falta GITHUB_TOKEN_SITES).", 503);
    const { formato, tipos } = await formatoDoSite(token);
    const anexos = ((corpo.anexos as Anexo[] | undefined) ?? []).filter((a) => a && (a.tipo === "pdf" || a.tipo === "texto"));

    if (acao === "contexto") {
      const refs = (await gh(token, `/git/matching-refs/heads/${PREFIXO}`)) as unknown as Json[];
      return json({
        formato: { areas: formato.areas, pos: formato.pos },
        rascunhos: refs.map((r) => String(r.ref).replace(`refs/heads/${PREFIXO}`, "")),
        publicadas: await trilhasNoAr(token, formato.slugs),
        tokenVence,
      });
    }

    if (acao === "abrir") {
      const slug = slugDe(corpo.slug);
      const atual = await trilhaAtual(token, slug);
      if (!atual) throw new Aviso("Essa trilha não existe mais.", 404);
      return json({ ...atual, publicada: formato.slugs.includes(slug) });
    }

    if (acao === "roteiro" || acao === "parte" || acao === "editar") {
      const apiKey = await chaveAnthropic(admin);
      const sis = sistema(formato, tipos);
      if (acao === "roteiro") {
        if (!anexos.length) throw new Aviso("Mande o original (PDF, Word ou texto) para montar a trilha.", 400);
        const r = await chamarIA(apiKey, sis, [...conteudoDosAnexos(anexos), { type: "text", text: pedidoRoteiro(String(corpo.pedido ?? "")) }], 8000);
        return json(r);
      }
      if (acao === "parte") {
        const roteiro = corpo.roteiro as Json;
        const texto = corpo.alvo === "fim"
          ? pedidoFim(roteiro)
          : pedidoParte(roteiro, String(corpo.alvo), String(corpo.onde ?? ""));
        const r = await chamarIA(apiKey, sis, [...conteudoDosAnexos(anexos), { type: "text", text: texto }]);
        return json(r);
      }
      const atual = corpo.trilha as Trilha;
      const r = await chamarIA(apiKey, sis, [
        ...conteudoDosAnexos(anexos),
        { type: "text", text: pedidoEdicao(atual, (corpo.conversa as { papel: string; texto: string }[]) ?? [], String(corpo.pedido ?? ""), (corpo.versoes as Versao[] | undefined) ?? []) },
      ]);
      const lista = (corpo.versoes as { sha: string }[] | undefined) ?? [];
      if (typeof r.voltarPara === "string" && lista.some((v) => v.sha === r.voltarPara))
        return json({ resposta: r.resposta ?? "", voltarPara: r.voltarPara, trilha: atual, mudou: false });
      const mudanca = (r.mudanca as Json) ?? {};
      if (mudanca.meta) delete (mudanca.meta as Json).slug;
      return json({ resposta: r.resposta ?? "", trilha: mesclar(atual, mudanca), mudou: Object.keys(mudanca).length > 0 });
    }

    if (acao === "salvar") {
      const t = corpo.trilha as Trilha;
      const nova = corpo.nova === true;
      const slug = slugDe(t?.meta?.slug);
      const foto = corpo.foto as { nome: string; base64: string } | undefined;
      const ext = foto ? (foto.nome.toLowerCase().match(/\.(jpe?g|png|webp)$/)?.[1] ?? null) : null;
      if (foto && !ext) throw new Aviso("A foto da capa precisa ser JPG, PNG ou WebP.", 400);
      const arquivoFoto = ext
        ? `capa-foto.${ext === "jpeg" ? "jpg" : ext}`
        : ((t.meta.capa as Json | undefined)?.gerada as Json | undefined)?.foto
        ? String((((t.meta.capa as Json).gerada as Json).foto as Json).arquivo)
        : null;
      const trilha: Trilha = { meta: completarMeta(t.meta, arquivoFoto), conteudo: t.conteudo };
      const antes = nova ? null : await trilhaAtual(token, slug);
      if (!nova && !antes) throw new Aviso("Essa trilha não existe mais.", 404);
      const erros = problemas(trilha, formato, nova, antes ? imagensDa(antes.trilha) : new Set());
      if (nova && (await shaDoBranch(token, PREFIXO + slug))) erros.push(`já existe um rascunho com o endereço "${slug}"`);
      if (erros.length) return json({ ok: false, erros }, 422);

      const quem = await nomeDe(admin, usuarioId);
      const origem = String(corpo.origem ?? "chat");
      const lista: Arquivo[] = [];
      for (const [caminho, texto] of Object.entries(arquivos(trilha, origem))) lista.push({ caminho, texto: await formatar(texto) });
      if (foto && arquivoFoto) lista.push({ caminho: `src/trilhas/${slug}/${arquivoFoto}`, base64: foto.base64 });
      const sha = await gravar(token, PREFIXO + slug, mensagemDaVersao(nova, String(corpo.resumo ?? ""), String(trilha.meta.titulo), quem), lista);
      return json({ ok: true, sha, trilha });
    }

    if (acao === "versoes") {
      return json({ versoes: await versoes(token, slugDe(corpo.slug)) });
    }

    if (acao === "voltar") {
      // Volta = versão NOVA com o conteúdo da antiga: o histórico nunca perde nada (dá para desfazer a volta).
      const slug = slugDe(corpo.slug);
      const lista = await versoes(token, slug);
      const alvo = lista.find((v) => v.sha === corpo.sha);
      if (!alvo) throw new Aviso("Essa versão não é deste rascunho.", 400);
      if (alvo.sha === lista[0]?.sha) throw new Aviso("Essa já é a versão atual.", 409);
      const dir = `src/trilhas/${slug}`;
      const [meta, conteudo] = await Promise.all([lerDoRepo(token, `${dir}/index.ts`, alvo.sha), lerDoRepo(token, `${dir}/conteudo.ts`, alvo.sha)]);
      const arquivosDaVolta: Arquivo[] = [{ caminho: `${dir}/index.ts`, texto: meta }, { caminho: `${dir}/conteudo.ts`, texto: conteudo }];
      const trilha: Trilha = { meta: ler(meta), conteudo: ler(conteudo) };
      const foto = (((trilha.meta.capa as Json | undefined)?.gerada as Json | undefined)?.foto as Json | undefined)?.arquivo;
      if (foto) {
        const f = await gh(token, `/contents/${dir}/${foto}?ref=${alvo.sha}`);
        arquivosDaVolta.push({ caminho: `${dir}/${foto}`, blob: String(f.sha) });
      }
      const hora = new Date(alvo.quando).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
      const sha = await gravar(token, PREFIXO + slug, mensagemDaVersao(false, `Volta para a versão de ${hora}: ${alvo.rotulo}`, "", await nomeDe(admin, usuarioId)), arquivosDaVolta);
      return json({ ok: true, sha, trilha });
    }

    if (acao === "situacao") {
      const bypass = await getSegredo(admin, "VERCEL_BYPASS_TRILHAS");
      return json(await situacao(token, slugDe(corpo.slug), bypass));
    }

    if (acao === "publicar") {
      const slug = slugDe(corpo.slug);
      const s = await situacao(token, slug, null);
      if (!s.pronto) throw new Aviso("A prévia ainda não está pronta e conferida. Espere ela aparecer ao lado.", 409);
      const noAr = formato.slugs.includes(slug);
      const meta = ler(await lerDoRepo(token, `src/trilhas/${slug}/index.ts`, PREFIXO + slug));
      const pr = await gh(token, "/pulls", {
        method: "POST",
        body: JSON.stringify({
          title: `${noAr ? "fix" : "feat"}(trilhas): ${meta.titulo} (Construtor${noAr ? ", atualização" : ""})`,
          head: PREFIXO + slug,
          base: "main",
          body: `Trilha ${noAr ? "atualizada" : "criada"} pelo Construtor do sistema (Portal Marketing › Landing Pages). Conferência e prévia aprovadas na tela.`,
        }),
      });
      await gh(token, `/pulls/${pr.number}/merge`, {
        method: "PUT",
        body: JSON.stringify({ merge_method: "squash", sha: s.sha }),
      });
      await gh(token, `/git/refs/heads/${PREFIXO}${slug}`, { method: "DELETE" });
      cache = null;
      titulos = null;
      return json({ ok: true, endereco: `${SITE}/trilha-${slug}`, atualizada: noAr });
    }

    if (acao === "descartar") {
      await gh(token, `/git/refs/heads/${PREFIXO}${slugDe(corpo.slug)}`, { method: "DELETE" });
      return json({ ok: true });
    }

    return json({ erro: "Ação desconhecida." }, 400);
  } catch (e) {
    if (e instanceof Aviso) return json({ erro: e.message }, e.status === 404 ? 404 : e.status);
    console.error("mkt-construtor", e);
    return json({ erro: "Algo deu errado no Construtor. Tente de novo; se repetir, avise o time de sites." }, 500);
  }
});
