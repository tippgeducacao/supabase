// O que o sistema completa ao publicar uma página nova do Construtor (fase 2, dono em 02 e 03/12/2026):
// - formulário novo (aula, trilha, evento, curso): ficha copiada do modelo da casa + rota na porta única dos
//   sites (`crm-lead-webhook?int=sites`), testada com lead de TESTE (só log) ANTES do merge;
//   falhou = desfaz o que criou e não publica. Receita: skill conectar-form-crm (passo 2) e
//   docs/CRM — Webhooks.md ("Roteador dos sites", aviso de regerar ids). Nome: `Aulas | <Tema> DD/MM`,
//   `Sites | Trilha | <Nome>`, `Sites | Evento | <Nome>`, `Sites | Curso | <Nome>`.
// - pós num site: só a rota, para a ficha que a pós já tem (pós nova de verdade: o Comercial monta antes o
//   segmento, o template do WhatsApp aprovado pela Meta e a ficha). Podcast: a rota é uma só; confere o segmento.
//   Curso e podcast usam o segmento que já existe no CRM (o sistema não cria segmento).
// - trilha nova: entra em mkt_trilhas (aba Grupos mostra; sem grupo próprio, usa o da pós).
// - teste A/B: cadastro em mkt_testes_ab (aba Testes A/B).
import type { Json } from "./github.ts";
import { escolherRota, type Etiqueta } from "../crm-lead-webhook/roteador.ts";

export type Ligacao = {
  tipo: "aula" | "trilha" | "evento" | "pos" | "curso" | "podcast";
  /** aula: `evento` da AulaConfig; trilha: slug; evento: a rota (/pos-<sigla>/<rota>); pós e curso: a sigla; podcast: o slug. */
  chave: string;
  /** aula: nome como na página; evento, curso e podcast: o nome; pós nova: o nome oficial (acha a ficha). */
  nome?: string;
  /** aula: tema curto (título do card e nome da ficha). */
  tema?: string;
  /** aula: DD/MM. */
  data?: string;
  /** aula: sigla da pós ligada. */
  pos?: string;
  /** evento: siglas das pós que têm a página. */
  siglas?: string[];
  /** trilha e curso: a pergunta do WhatsApp (o agente propõe, a pessoa aprova). */
  /** aula e curso: o nome exato do segmento do CRM quando o sistema não acha sozinho (a pessoa escolhe da lista). */
  segmento?: string;
  /** evento: o nome exato da tag do evento no CRM, ou "sem tag" (a pessoa decide) quando o sistema não acha sozinho. */
  tag?: string;
  pergunta?: string;
};

/** Qual site cria qual ligação. */
const SITE_DA_LIGACAO: Record<Ligacao["tipo"], string[]> = {
  aula: ["aulagratuitappgvet"], trilha: ["trilhas-ppgvet"], evento: ["paginappgvet"],
  pos: ["paginappgvet", "p-gina-ppg"], curso: ["paginappgvet"], podcast: ["paginappgvet"],
};
// Evento de pós (/pos-<sigla>/<rota>, lead de venda): uma ficha por pós, cópia da ficha da pós com "[EVENTO]" no card
// e a tag do evento (padrão das fichas "Feira Nordeste | Pós | …" e "Simpósio Brasil | Pós | …", 2026). Evento de outro
// tipo (RH, como o PPGVET Day; parceiros) fica com o time.
const TEMPLATE_DO_MODELO: Partial<Record<Ligacao["tipo"], string>> = { aula: "aula_inscricao_confirmada_utility", trilha: "prova_08_doc", curso: "prova_07" };
// Pelo id: o nome e o número do funil mudam (reorganização de 29/12/2026).
const FUNIL_LEAD_AULA = "a2c3c1cb-6a8d-47ce-9f76-ee024f7b5a8a", FUNIL_EBOOK = "a6a56dfa-6f8a-4e18-8eb7-0e12ce726b0f";
const FUNIL_DO_MODELO: Partial<Record<Ligacao["tipo"], string>> = { aula: FUNIL_LEAD_AULA, trilha: FUNIL_EBOOK, curso: FUNIL_LEAD_AULA };
const DOMINIO_TRILHAS = "https://trilhas.ppgvet.com.br";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SIGLA = /^[a-z]{2,6}$/;
const umaLinha = (v: unknown, min: number, max: number) => typeof v === "string" && v.trim().length >= min && v.length <= max && !/[\r\n]/.test(v);

/** O que falta ou está errado na ligação que o agente declarou (null = certa). */
export function erroDaLigacao(l: Ligacao, site: string): string | null {
  if (!SITE_DA_LIGACAO[l.tipo]) return `tipo "${l.tipo}" desconhecido (aula, trilha, pos, curso ou podcast)`;
  if (l.tipo === "evento") {
    if (!umaLinha(l.nome, 3, 80)) return "evento sem nome";
    if (!l.siglas?.length || l.siglas.length > 20 || !l.siglas.every((x) => SIGLA.test(x))) return "evento sem as siglas das pós";
    if (l.tag !== undefined && !umaLinha(l.tag, 3, 120)) return "tag inválida";
  }
  if (!SITE_DA_LIGACAO[l.tipo].includes(site)) return `${l.tipo} só se liga pelo site ${SITE_DA_LIGACAO[l.tipo].join(" ou ")}`;
  if (!SLUG.test(l.chave ?? "") || l.chave.length > 60) return `chave "${l.chave}" inválida (minúsculas, números e hífen)`;
  if (l.tipo === "aula") {
    if (!umaLinha(l.nome, 3, 120)) return "aula sem nome";
    if (!umaLinha(l.tema, 2, 60)) return "aula sem tema curto";
    if (!/^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])$/.test(l.data ?? "")) return "data da aula tem de ser DD/MM";
    if (!SIGLA.test(l.pos ?? "")) return "aula sem a sigla da pós ligada";
  }
  if ((l.tipo === "trilha" || l.tipo === "curso") && !umaLinha(l.pergunta, 10, 300)) return `${l.tipo} sem a pergunta do WhatsApp aprovada pela pessoa`;
  if ((l.tipo === "pos" || l.tipo === "curso") && !SIGLA.test(l.chave)) return `sigla "${l.chave}" inválida`;
  if ((l.tipo === "curso" || l.tipo === "podcast") && !umaLinha(l.nome, 3, 100)) return `${l.tipo} sem nome`;
  if (l.tipo === "pos" && l.nome !== undefined && !umaLinha(l.nome, 3, 120)) return "nome da pós inválido";
  if (l.segmento !== undefined && !umaLinha(l.segmento, 3, 120)) return "segmento inválido";
  return null;
}

/** As etiquetas que o site manda (payload v1) e que a rota tem de casar. */
export function etiquetasDa(l: Ligacao, site = "paginappgvet"): Etiqueta[] {
  if (l.tipo === "aula") return [{ site: "aula", formulario: "evento", pos: "", evento: l.chave }];
  if (l.tipo === "trilha") return [{ site: "trilhas", formulario: "trilha", pos: "", evento: l.chave }];
  if (l.tipo === "pos") return [{ site: site === "p-gina-ppg" ? "ppg" : "ppgvet", formulario: "pos", pos: l.chave, evento: "" }];
  if (l.tipo === "curso") return [{ site: "ppgvet", formulario: "curso", pos: l.chave, evento: "" }];
  // Podcast: a rota é a mesma de todos (ficha podcasts-ouvintes, 1.2 LEAD AULA); o segmento vai no payload.
  if (l.tipo === "podcast") return [{ site: "ppgvet", formulario: "newsletter", pos: "", evento: "" }];
  return (l.siglas ?? []).map((pos) => ({ site: "ppgvet", formulario: "evento", pos, evento: l.chave }));
}

export const paraSlug = (texto: string) =>
  texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

/** Campos da trilha no `src/trilhas/<slug>/index.ts` do rascunho (o que o site usa, não o que o agente diz). */
export function metaDaTrilha(fonte: string): { titulo: string; pos: string; pdf: string | null; fichaCrm: string | null } | null {
  const campo = (nome: string) => fonte.match(new RegExp(`\\b${nome}:\\s*"([^"]+)"`))?.[1] ?? null;
  const titulo = campo("titulo");
  const pos = campo("pos");
  if (!titulo || !pos) return null;
  return { titulo, pos, pdf: fonte.match(/pdf:\s*\{\s*href:\s*"([^"]+)"/)?.[1] ?? null, fichaCrm: campo("fichaCrm") };
}

/**
 * Cópia do config com ids novos em todo `"id": "<uuid>"` (ações e o que mais tiver id): com o id do
 * modelo, a ficha nova enxergaria os cards da antiga no "não criar repetidas" e dividiria o rodízio.
 */
export function regerarIds(config: unknown, novo: () => string = () => crypto.randomUUID()): Json {
  const trocas = new Map<string, string>();
  const texto = JSON.stringify(config ?? {}).replace(
    /"id":"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/gi,
    (_, id: string) => {
      if (!trocas.has(id)) trocas.set(id, novo());
      return `"id":"${trocas.get(id)}"`;
    },
  );
  return JSON.parse(texto) as Json;
}

type Item = { tipo?: string; params?: Json };
const itens = (config: Json) => (((config.acoes as Json | undefined)?.itens ?? []) as Item[]);
const doTipo = (config: Json, tipo: string) => itens(config).filter((i) => i?.tipo === tipo).map((i) => (i.params ??= {}));

/** O modelo serve: tem o card e, se o tipo pede, a mensagem do WhatsApp com o template da casa. */
export function modeloServe(tipo: Ligacao["tipo"], config: Json): boolean {
  const template = TEMPLATE_DO_MODELO[tipo];
  return doTipo(config, "criar_oportunidade").length === 1 &&
    (!template || doTipo(config, "enviar_mensagem_whatsapp").some((p) => p.template_id === template));
}

export type Dados = {
  aula?: { segmento: string; segmentoNome?: string; etapa: string | null };
  evento?: { nomeDaPos: string; tag: string | null };
  trilha?: { titulo: string; pdf: string };
  curso?: { segmento: string };
};

/** A ficha nova a partir do config do modelo (ids já regerados): nome, card, segmento e mensagem. */
export function montarFicha(l: Ligacao, config: Json, dados: Dados): { nome: string; base: string } {
  const card = doTipo(config, "criar_oportunidade")[0];
  const zap = doTipo(config, "enviar_mensagem_whatsapp");
  if (l.tipo === "aula") {
    card.titulo = l.tema!.trim().toLocaleUpperCase("pt-BR");
    if (dados.aula!.etapa) card.etapaId = dados.aula!.etapa;
    for (const s of doTipo(config, "modificar_segmentos")) s.adicionar = [dados.aula!.segmento];
    for (const z of zap) {
      const v = (z.variaveis as string[] | undefined) ?? [];
      z.variaveis = [v[0] ?? "{webhook=Nome}", `de ${l.nome!.trim()}`, l.data!];
    }
    return { nome: `Aulas | ${l.tema!.trim()} ${l.data}`, base: `aulas-${paraSlug(l.tema!)}-${l.data!.replace("/", "-")}` };
  }
  if (l.tipo === "trilha") {
    const t = dados.trilha!;
    for (const z of zap) {
      const v = [...((z.variaveis as string[] | undefined) ?? [])];
      v[1] = `Seu acesso à trilha está liberado: ${DOMINIO_TRILHAS}/trilha-${l.chave} ${l.pergunta!.trim()}`;
      z.variaveis = v;
      z.header_media_url = `${DOMINIO_TRILHAS}${t.pdf}`;
      z.header_media_format = "DOCUMENT";
    }
    return { nome: `Sites | Trilha | ${t.titulo}`, base: `sites-trilha-${l.chave}` };
  }
  if (l.tipo === "curso") {
    const nome = l.nome!.trim();
    card.titulo = nome.toLocaleUpperCase("pt-BR");
    for (const s of doTipo(config, "modificar_segmentos")) s.adicionar = [dados.curso!.segmento];
    // "Curso de interesse" fixo do modelo (sinal do rodízio de vendedor) passa a ser o deste curso.
    for (const c of (((config.criacaoAutomatica as Json | undefined)?.campos ?? []) as Json[])) {
      if (c.campo === "campo:curso_de_interesse" && !String(c.valor ?? "").startsWith("{webhook")) c.valor = `CURSO | ${nome.toLocaleUpperCase("pt-BR")}`;
    }
    for (const z of zap) {
      const v = (z.variaveis as string[] | undefined) ?? [];
      z.variaveis = [v[0] ?? "{webhook=Nome}", `Já estou com seu cadastro no nosso Curso de ${nome}.`, l.pergunta!.trim()];
    }
    return { nome: `Sites | Curso | ${nome}`, base: `sites-curso-${l.chave}` };
  }
  // Evento de pós: a ficha da pós com "[EVENTO]" na frente do card e a tag do evento.
  const nome = l.nome!.trim();
  const ev = dados.evento!;
  card.titulo = `[${nome.toLocaleUpperCase("pt-BR")}] ${String(card.titulo ?? "").replace(/^\[[^\]]*\]\s*/, "")}`.trim();
  if (ev.tag) for (const t of doTipo(config, "modificar_tags")) t.adicionar = [...new Set([...((t.adicionar as string[] | undefined) ?? []), ev.tag])];
  const sigla = l.siglas![0];
  return { nome: `Sites | Evento | ${nome} | ${ev.nomeDaPos}`, base: `sites-evento-${l.chave}-${sigla}` };
}

// ── Banco e porta do CRM ─────────────────────────────────────────────────────────────────────────
// Cliente da service role sem os tipos gerados (tabelas do CRM e mkt_trilhas).
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const COLUNAS_DA_FICHA = "id, nome, slug, field_mapping, descricao, metodo, corpo_esperado, codigo_status, forcar_status_erros, config, grupo_id, processador, regras_importacao, criada_em";

async function rotasDe(admin: Db, e: Etiqueta) {
  const { data, error } = await admin.from("crm_webhook_rotas")
    .select("id, site, formulario, pos, evento, curso, integration_id, crm_webhook_integrations!inner(ativa, slug)")
    .eq("ativa", true).eq("crm_webhook_integrations.ativa", true)
    .in("site", [e.site, "*"]).in("formulario", [e.formulario, "*"]).in("pos", [e.pos, "*"]).in("evento", [e.evento, "*"]);
  if (error) throw new Error(`rotas: ${error.message}`);
  return (data ?? []) as (Etiqueta & { id: string; integration_id: string })[];
}

const exata = (r: Etiqueta, e: Etiqueta) => r.site === e.site && r.formulario === e.formulario && r.pos === e.pos && r.evento === e.evento;

async function modeloDa(admin: Db, l: Ligacao, posDaTrilha: string | null) {
  let candidatas: Json[] = [];
  if (l.tipo === "evento") {
    const { data: rotas } = await admin.from("crm_webhook_rotas").select("integration_id")
      .in("site", ["ppgvet", "ppg"]).eq("formulario", "pos").eq("pos", l.siglas![0]).eq("ativa", true).limit(1);
    const id = (rotas?.[0] as Json | undefined)?.integration_id;
    if (!id) return null;
    const { data } = await admin.from("crm_webhook_integrations").select(COLUNAS_DA_FICHA).eq("id", id).eq("ativa", true);
    candidatas = data ?? [];
  } else if (l.tipo === "aula") {
    const { data } = await admin.from("crm_webhook_integrations").select(COLUNAS_DA_FICHA).ilike("nome", "Aulas |%")
      .not("nome", "ilike", "%sem rota%").order("criada_em", { ascending: false }).limit(30);
    candidatas = data ?? [];
  } else if (l.tipo === "curso") {
    // O curso livre mais recente (rota `ppgvet curso <sigla>`).
    const { data: rotas } = await admin.from("crm_webhook_rotas").select("integration_id").eq("site", "ppgvet").eq("formulario", "curso");
    const ids = [...new Set((rotas ?? []).map((r: Json) => String(r.integration_id)))];
    if (!ids.length) return null;
    const { data } = await admin.from("crm_webhook_integrations").select(COLUNAS_DA_FICHA).in("id", ids).eq("ativa", true)
      .order("criada_em", { ascending: false });
    candidatas = data ?? [];
  } else {
    // A trilha mais recente DA MESMA PÓS (funil, etapa e título do card de lá).
    const { data: irmas } = await admin.from("mkt_trilhas").select("slug").eq("pos", posDaTrilha).neq("slug", l.chave);
    const slugs = (irmas ?? []).map((t: Json) => String(t.slug));
    if (!slugs.length) return null;
    const { data: rotas } = await admin.from("crm_webhook_rotas").select("integration_id")
      .eq("site", "trilhas").eq("formulario", "trilha").in("evento", slugs);
    const ids = [...new Set((rotas ?? []).map((r: Json) => String(r.integration_id)))];
    if (!ids.length) return null;
    const { data } = await admin.from("crm_webhook_integrations").select(COLUNAS_DA_FICHA).in("id", ids).eq("ativa", true)
      .order("criada_em", { ascending: false });
    candidatas = data ?? [];
  }
  // Card no funil da casa: a NR 01 e o guia do Fórum (B2B) usam o mesmo template, mas outro funil.
  const funil = FUNIL_DO_MODELO[l.tipo];
  return candidatas.find((c) => {
    const config = (c.config ?? {}) as Json;
    return modeloServe(l.tipo, config) && (!funil || doTipo(config, "criar_oportunidade")[0]?.funilId === funil);
  }) ?? null;
}

async function slugLivre(admin: Db, base: string, preferido: string | null) {
  const livre = async (s: string) => !(await admin.from("crm_webhook_integrations").select("id").eq("slug", s).maybeSingle()).data;
  if (preferido && SLUG.test(preferido) && preferido.length <= 60 && await livre(preferido)) return preferido;
  const raiz = base.slice(0, 56).replace(/-+$/, "");
  for (let n = 1; n < 20; n++) {
    const s = n === 1 ? raiz : `${raiz}-${n}`;
    if (await livre(s)) return s;
  }
  throw new Error(`sem slug livre para ${base}`);
}

const secretNovo = () => [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Lead de TESTE na porta única: só responde e grava o log (nada de contato, card ou mensagem). */
async function testarNaPorta(admin: Db, e: Etiqueta, slugEsperado: string): Promise<string | null> {
  const { data: porta } = await admin.from("crm_webhook_integrations").select("secret").eq("slug", "sites").eq("processador", "roteador").maybeSingle();
  if (!porta?.secret) return "não achei a porta dos sites (Sites | Roteador)";
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/crm-lead-webhook?int=sites`, {
    method: "POST",
    signal: AbortSignal.timeout(20_000),
    headers: { "Content-Type": "application/json", "X-Webhook-Secret": porta.secret },
    body: JSON.stringify({
      versao: 1, teste: true, ...e, id_envio: crypto.randomUUID(), enviado_em: new Date().toISOString(),
      nome: "Teste do Construtor", email: "construtor@teste.ppgvet.com.br", whatsapp: "5511900000000", profissao: "Médico Veterinário(a)",
    }),
  }).catch((err) => ({ ok: false, status: 0, json: async () => ({ error: String(err) }) }));
  const corpo = (await r.json().catch(() => ({}))) as Json;
  if (!r.ok || corpo.ok !== true) return `a porta respondeu ${r.status} (${String(corpo.error ?? "sem detalhe")})`;
  if (corpo.sem_rota) return "o teste caiu em Sem rota";
  const destino = (corpo.destino ?? {}) as Json;
  if (destino.integracao !== slugEsperado) return `o teste foi para ${String(destino.integracao)}, não para ${slugEsperado}`;
  if ((corpo.faltando as string[] | undefined)?.length) return `faltou ${(corpo.faltando as string[]).join(", ")}`;
  return null;
}

export type Resultado = { ok: boolean; linhas: string[] };
export type Ligado = Resultado & {
  /** Apaga o que esta chamada criou (o publicar falhou depois): nunca o que já existia. */
  desfazer: () => Promise<void>;
  /** Trilhas para a aba Grupos: entram em mkt_trilhas só depois do merge. */
  trilhas: { slug: string; titulo: string; pos: string }[];
};
export type Rascunho = {
  /** Um arquivo do branch que vai ao ar (null = não existe). */
  ler: (caminho: string) => Promise<string | null>;
  /** Nomes dos arquivos de uma pasta do branch. */
  listar: (pasta: string) => Promise<string[]>;
};

const escaparLike = (t: string) => t.replace(/[\\%_]/g, (c) => `\\${c}`);
const junto = (t: string) => paraSlug(t).replace(/-/g, "");

/** O que o agente declarou bate com o código do rascunho? (a chave errada mandaria o lead real para "Sem rota") */
async function conferirNoRascunho(l: Ligacao, r: Rascunho): Promise<void> {
  if (l.tipo === "aula") {
    const nomes = (await r.listar("src/config/aulas")).filter((n) => n.endsWith(".ts") && !["index.ts", "exemplo.ts"].includes(n));
    for (const n of nomes) {
      const fonte = await r.ler(`src/config/aulas/${n}`);
      if (!fonte || !new RegExp(`\\bevento:\\s*["']${l.chave}["']`).test(fonte)) continue;
      const pos = fonte.match(/\bpos:\s*["']([a-z]+)["']/)?.[1];
      if (pos && pos !== l.pos) throw new Error(`a aula ${l.chave} está com pos "${pos}" no arquivo, não "${l.pos}"`);
      return;
    }
    throw new Error(`não achei a aula com evento "${l.chave}" em src/config/aulas`);
  }
  if (l.tipo === "evento") {
    const fonte = (await r.ler("src/lib/eventos.ts")) ?? "";
    const lista = fonte.match(/export const EVENTOS[^=]*=\s*\[([\s\S]*?)\n\];/)?.[1] ?? "";
    const inicio = lista.search(new RegExp(`\\brota:\\s*["']${l.chave}["']`));
    const siglas = inicio >= 0 ? (lista.slice(inicio).match(/siglas:\s*\[([^\]]*)\]/)?.[1] ?? "") : "";
    if (inicio < 0) throw new Error(`o evento "${l.chave}" não está em EVENTOS (src/lib/eventos.ts)`);
    const faltam = l.siglas!.filter((x) => !new RegExp(`["']${x}["']`).test(siglas));
    if (faltam.length) throw new Error(`as siglas ${faltam.join(", ")} não estão no evento "${l.chave}" em src/lib/eventos.ts`);
  }
  if (l.tipo === "pos" && !(await r.ler(`src/config/pos/${l.chave}.ts`))) throw new Error(`não achei src/config/pos/${l.chave}.ts no rascunho`);
  if (l.tipo === "curso" && !new RegExp(`["']${l.chave}["']`).test((await r.ler("src/config/cursosSiglas.ts")) ?? "")) {
    throw new Error(`a sigla "${l.chave}" não está em src/config/cursosSiglas.ts`);
  }
}

/** Segmento do podcast: o `segmentoId` do bloco dele em podcastsPaginas.ts, que tem de existir no CRM. */
async function segmentoDoPodcast(admin: Db, l: Ligacao, r: Rascunho): Promise<string> {
  const fonte = (await r.ler("src/config/podcastsPaginas.ts")) ?? "";
  const lista = fonte.match(/SLUGS_PODCAST\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "";
  if (!new RegExp(`["']${l.chave}["']`).test(lista)) throw new Error(`o podcast "${l.chave}" não está em SLUGS_PODCAST`);
  const inicio = fonte.search(new RegExp(`\\n\\s*["']?${l.chave}["']?\\s*:\\s*\\{`));
  const id = inicio >= 0 ? fonte.slice(inicio).match(/segmentoId:\s*["']([0-9a-f-]{36})["']/)?.[1] : undefined;
  if (!id) throw new Error(`o podcast "${l.chave}" não tem segmentoId em PAGINAS_PODCAST`);
  const { data } = await admin.from("crm_segmentos").select("nome").eq("id", id).maybeSingle();
  if (!data) throw new Error(`o segmentoId ${id} do podcast não existe no CRM: peça ao Marketing o segmento certo`);
  return `podcast ${l.chave} com o segmento "${data.nome}"`;
}

/**
 * Segmento que já existe no CRM (o sistema nunca cria segmento: mexe em grupos, e-mails e no mapa da Meta).
 * Com `explicito`, o nome exato; senão, o único cujo nome (sem o prefixo) bate com `alvo`. Nenhum ou vários: recusa
 * listando as opções, para o agente perguntar à pessoa e declarar `segmento`.
 */
async function segmentoDe(admin: Db, prefixos: string[], alvo: string, explicito: string | undefined): Promise<{ id: string; nome: string }> {
  const { data } = await admin.from("crm_segmentos").select("id, nome").or(prefixos.map((p) => `nome.ilike.${escaparLike(p)}*`).join(","));
  const todos = (data ?? []) as { id: string; nome: string }[];
  if (explicito) {
    const certo = todos.find((x) => x.nome === explicito.trim());
    if (certo) return certo;
    throw new Error(`o segmento "${explicito}" não existe. Opções: ${todos.map((x) => x.nome).join(" · ")}`);
  }
  const semPrefixo = (n: string) => junto(prefixos.reduce((t, p) => (t.startsWith(p) ? t.slice(p.length) : t), n));
  const a = junto(alvo);
  const achados = todos.filter((x) => { const c = semPrefixo(x.nome); return c.length > 3 && (c === a || a.includes(c) || c.includes(a)); });
  if (achados.length === 1) return achados[0];
  throw new Error(`não sei qual segmento usar para "${alvo}". Pergunte à pessoa qual destes e declare segmento: ${(achados.length ? achados : todos).map((x) => x.nome).join(" · ")}`);
}

/**
 * Liga cada formulário novo ao CRM e testa, ANTES do merge. Rota que já existe só é testada. Falhou: apaga só o que
 * criou agora e devolve ok=false (o chamador não publica). Deu certo: o chamador publica e, se o merge falhar,
 * chama `desfazer`.
 */
export async function ligarAoCrm(admin: Db, site: string, ligacoes: Ligacao[], r: Rascunho): Promise<Ligado> {
  const linhas: string[] = [];
  const trilhas: Ligado["trilhas"] = [];
  const criadas: { fichas: string[]; rotas: string[] } = { fichas: [], rotas: [] };
  const desfazer = async () => {
    // Rotas antes das fichas (a rota prende a ficha). Erro aqui não pode sumir: fica no log.
    if (criadas.rotas.length) {
      const { error } = await admin.from("crm_webhook_rotas").delete().in("id", criadas.rotas);
      if (error) console.error("mkt-construtor-agente desfazer rotas", criadas.rotas, error.message);
    }
    if (criadas.fichas.length) {
      const { error } = await admin.from("crm_webhook_integrations").delete().in("id", criadas.fichas);
      if (error) console.error("mkt-construtor-agente desfazer fichas", criadas.fichas, error.message);
    }
  };
  try {
    for (const l0 of ligacoes) {
      const erro = erroDaLigacao(l0, site);
      if (erro) throw new Error(erro);
      await conferirNoRascunho(l0, r);
      // Evento: uma ficha por pós (como "Feira Nordeste | Pós | Sanidade Avícola"); a tag é a mesma em todas.
      const tag = l0.tipo === "evento" ? await tagDoEvento(admin, l0) : null;
      if (tag) linhas.push(`CRM: evento ${l0.chave} com a tag "${tag.nome}"`);
      for (const l of l0.tipo === "evento" ? l0.siglas!.map((x) => ({ ...l0, siglas: [x] })) : [l0]) {
        let trilha: { titulo: string; pos: string; pdf: string | null; fichaCrm: string | null } | null = null;
        if (l.tipo === "trilha") {
          const fonte = await r.ler(`src/trilhas/${l.chave}/index.ts`);
          trilha = fonte ? metaDaTrilha(fonte) : null;
          if (!trilha) throw new Error(`não achei a trilha src/trilhas/${l.chave}/index.ts no rascunho`);
          if (!trilha.pdf) throw new Error("a trilha não tem PDF (pdf.href): a mensagem do WhatsApp manda o PDF");
        }
        if (l.tipo === "podcast") linhas.push(`CRM: ${await segmentoDoPodcast(admin, l, r)}`);
        const curso = l.tipo === "curso" ? await segmentoDe(admin, ["[Cursos] ", "Curso | "], l.nome!, l.segmento) : null;

        const etiquetas = etiquetasDa(l, site);
        const existentes = await Promise.all(etiquetas.map(async (e) => (await rotasDe(admin, e)).find((x) => exata(x, e)) ?? null));
        let fichaId = existentes.find(Boolean)?.integration_id ?? null;
        let fichaSlug = "";
        let cursoDaRota: string | null = null;
        if (fichaId) {
          fichaSlug = String((await admin.from("crm_webhook_integrations").select("slug").eq("id", fichaId).single()).data?.slug);
          linhas.push(`CRM: a rota de ${l.chave} já existia (ficha ${fichaSlug})`);
        } else if (l.tipo === "pos") {
          const ficha = await fichaDaPos(admin, l);
          fichaId = ficha.id;
          fichaSlug = ficha.slug;
          cursoDaRota = ficha.curso;
          linhas.push(`CRM: pós ${l.chave} neste site usa a ficha da pós "${ficha.nome}" (${ficha.slug})`);
        } else if (l.tipo === "podcast") {
          throw new Error("a rota dos podcasts (ppgvet newsletter) não existe mais: avise o Marketing");
        } else {
          const modelo = await modeloDa(admin, l, trilha?.pos ?? null);
          if (!modelo) throw new Error(l.tipo === "trilha" ? `não há ficha de trilha da pós ${trilha!.pos} para copiar` : `não achei a ficha modelo de ${l.tipo}`);
          const config = regerarIds(modelo.config);
          const dados: Dados = {};
          if (l.tipo === "aula") dados.aula = await dadosDaAula(admin, l, config);
          if (l.tipo === "trilha") dados.trilha = { titulo: trilha!.titulo, pdf: trilha!.pdf! };
          if (curso) dados.curso = { segmento: curso.id };
          if (l.tipo === "evento") {
            const { data: rp } = await admin.from("crm_webhook_rotas").select("curso").in("site", ["ppgvet", "ppg"]).eq("formulario", "pos").eq("pos", l.siglas![0]).limit(1);
            cursoDaRota = ((rp?.[0] as Json | undefined)?.curso as string | null) ?? null;
            dados.evento = { nomeDaPos: cursoDaRota ?? l.siglas![0].toUpperCase(), tag: tag?.id ?? null };
          }
          const { nome, base } = montarFicha(l, config, dados);
          fichaSlug = await slugLivre(admin, base, l.tipo === "trilha" ? trilha!.fichaCrm : null);
          const { data: nova, error } = await admin.from("crm_webhook_integrations").insert({
            slug: fichaSlug, nome, secret: secretNovo(), ativa: true, config,
            field_mapping: modelo.field_mapping, metodo: modelo.metodo, corpo_esperado: modelo.corpo_esperado,
            codigo_status: modelo.codigo_status, forcar_status_erros: modelo.forcar_status_erros, grupo_id: modelo.grupo_id,
            processador: modelo.processador, regras_importacao: modelo.regras_importacao,
            descricao: `Criada pelo Construtor ao publicar (${new Date().toISOString().slice(0, 10)}), copiada de "${modelo.nome}".`,
          }).select("id").single();
          if (error) throw new Error(`ficha: ${error.message}`);
          fichaId = String(nova.id);
          criadas.fichas.push(fichaId);
          const seg = dados.aula?.segmentoNome ?? curso?.nome;
          linhas.push(`CRM: ficha "${nome}" (${fichaSlug}) copiada de "${modelo.nome}"${seg ? `, segmento "${seg}"` : ""}`);
        }
        for (const [i, e] of etiquetas.entries()) {
          if (existentes[i]) continue;
          const { data: rota, error } = await admin.from("crm_webhook_rotas").insert({ ...e, integration_id: fichaId, ...(cursoDaRota ? { curso: cursoDaRota } : {}) }).select("id").single();
          if (error) throw new Error(`rota: ${error.message}`);
          criadas.rotas.push(String(rota.id));
          linhas.push(`CRM: rota ${e.site} ${e.formulario} ${e.pos || "''"} ${e.evento || "''"}`);
        }
        for (const e of etiquetas) {
          // A mesma conta do roteador, antes do teste de verdade na porta.
          const venceu = escolherRota(await rotasDe(admin, e), e);
          if (venceu?.integration_id !== fichaId) throw new Error(`a rota de ${e.evento || e.pos || e.formulario} perde para outra`);
          const falha = await testarNaPorta(admin, e, fichaSlug);
          if (falha) throw new Error(`teste do lead (${e.pos || e.site} ${e.evento}): ${falha}`);
        }
        linhas.push(`CRM: lead de teste de ${l.chave} chegou na ficha ${fichaSlug} (só log, sem contato nem card)`);
        if (trilha) trilhas.push({ slug: l.chave, titulo: trilha.titulo, pos: trilha.pos });
      }
    }
    return { ok: true, linhas, desfazer, trilhas };
  } catch (e) {
    await desfazer();
    return { ok: false, linhas: [...linhas, `CRM: ${e instanceof Error ? e.message : String(e)}`], desfazer: async () => {}, trilhas: [] };
  }
}

/** Tag do evento que já existe no CRM (o sistema não cria tag): a declarada, ou a única com o nome do evento. */
async function tagDoEvento(admin: Db, l: Ligacao): Promise<{ id: string; nome: string } | null> {
  if (l.tag && junto(l.tag) === "semtag") return null;
  const { data } = await admin.from("crm_tags").select("id, nome").ilike("nome", `%${escaparLike(l.nome!.trim().split(/\s+/)[0])}%`);
  const todos = (data ?? []) as { id: string; nome: string }[];
  if (l.tag) {
    const { data: exata } = await admin.from("crm_tags").select("id, nome").eq("nome", l.tag.trim()).maybeSingle();
    if (exata) return exata;
    throw new Error(`a tag "${l.tag}" não existe no CRM. Parecidas: ${todos.map((x) => x.nome).join(" · ") || "nenhuma"}`);
  }
  const achadas = todos.filter((x) => junto(x.nome).includes(junto(l.nome!)));
  if (achadas.length === 1) return achadas[0];
  throw new Error(`não sei qual tag do evento usar. Pergunte à pessoa: uma destas (${(achadas.length ? achadas : todos).map((x) => x.nome).join(" · ") || "nenhuma parecida"}), ` +
    `"sem tag", ou pedir ao Marketing criar a tag (padrão "<Evento> | <área>"); depois declare tag`);
}

/** Segmento "[Aulas] <área>" da pós da aula (como as fichas de aula de hoje) e a etapa comum das aulas. */
async function dadosDaAula(admin: Db, l: Ligacao, config: Json) {
  const { data: rotas } = await admin.from("crm_webhook_rotas").select("curso")
    .in("site", ["ppgvet", "ppg"]).eq("formulario", "pos").eq("pos", l.pos).eq("ativa", true).limit(1);
  const nomeDaPos = String((rotas?.[0] as Json | undefined)?.curso ?? "").replace(/^MBA (em )?/i, "");
  if (!nomeDaPos && !l.segmento) throw new Error(`não achei a pós ${l.pos} (rota ppgvet pos ${l.pos})`);
  const seg = await segmentoDe(admin, ["[Aulas] ", "Aulas | "], nomeDaPos, l.segmento);
  // Etapa própria de uma aula ("Aula | Piscicultura 01/12") não serve para outra: vai para a entrada do funil.
  const funil = doTipo(config, "criar_oportunidade")[0]?.funilId;
  const { data: etapa } = await admin.from("crm_funis_etapas").select("id").eq("funil_id", funil).in("nome", ["Novo lead", "Novo Lead Aula"]).limit(1).maybeSingle();
  return { segmento: seg.id, segmentoNome: seg.nome, etapa: etapa?.id ? String(etapa.id) : null };
}

/** A ficha que a pós já tem (rota da PPGVET ou da PPG; pós nova, pelo nome `… | Pós | <Nome>`). Nunca cria. */
async function fichaDaPos(admin: Db, l: Ligacao): Promise<{ id: string; slug: string; nome: string; curso: string | null }> {
  // O `curso` da rota vai à ficha como o nome da pós (a receita lê): o mesmo da rota do outro site.
  const { data: rotas } = await admin.from("crm_webhook_rotas").select("curso, crm_webhook_integrations!inner(id, slug, nome, ativa)")
    .in("site", ["ppgvet", "ppg"]).eq("formulario", "pos").eq("pos", l.chave).eq("ativa", true).limit(1);
  const rota = rotas?.[0] as Json | undefined;
  const daRota = rota?.crm_webhook_integrations as { id: string; slug: string; nome: string; ativa: boolean } | undefined;
  if (daRota?.ativa) return { ...daRota, curso: (rota?.curso as string | null) ?? null };
  if (l.nome) {
    const { data } = await admin.from("crm_webhook_integrations").select("id, slug, nome").eq("ativa", true)
      .ilike("nome", `% | Pós | ${escaparLike(l.nome.trim())}`).not("nome", "ilike", "%escola%");
    if (data?.length === 1) return { ...data[0], curso: l.nome.trim() };
  }
  throw new Error(`a pós ${l.chave} ainda não tem ficha no CRM. Pós nova: o Comercial cria antes o segmento "[Pós] <Nome>", ` +
    "o template do WhatsApp aprovado pela Meta e a ficha \"Sites | Pós | <Nome>\"; depois publique de novo");
}

// ── Teste A/B ────────────────────────────────────────────────────────────────────────────────────
export type TesteAb = { chave: string; nome: string; hipotese: string; versoes?: string[]; pesos?: Record<string, number>; paginas: string[] };

export function erroDoTesteAb(t: TesteAb, dominio: string): string | null {
  if (!SLUG.test(t.chave ?? "") || t.chave.length > 40) return `chave "${t.chave}" inválida`;
  if (!umaLinha(t.nome, 3, 120)) return "teste sem nome";
  if (typeof t.hipotese !== "string" || t.hipotese.trim().length < 10 || t.hipotese.length > 1000) return "teste sem a hipótese da pessoa (até 1000 letras)";
  if (!t.paginas?.length || t.paginas.length > 40 || !t.paginas.every((p) => p.startsWith(`https://${dominio}/`))) return `páginas do teste têm de ser de https://${dominio}/`;
  return null;
}

/** Versões e pesos do teste lidos do `experimentosDoSite.ts` (o que o site sorteia, não o que o agente diz). */
export function pesosDoRegistro(registro: string, chave: string): Record<string, number> | null {
  const m = registro.match(new RegExp(`^\\s*chave:\\s*["']${chave}["']`, "m"));
  if (!m || m.index === undefined) return null;
  const bloco = registro.slice(m.index, m.index + 2000).split(/^\s*chave:/m).slice(0, 2).join("chave:");
  const corpo = bloco.match(/pesos:\s*\{([^}]*)\}/)?.[1];
  if (!corpo) return null;
  const pesos = Object.fromEntries([...corpo.matchAll(/["']?([a-z])["']?\s*:\s*([\d.]+)/g)].map((x) => [x[1], Number(x[2])]));
  const soma = Object.values(pesos).reduce((a, b) => a + b, 0);
  return Object.keys(pesos).length >= 2 && Math.abs(soma - 1) < 0.001 ? pesos : null;
}

/**
 * Antes do merge: o teste está no registro do site, com pesos que somam 1, e a chave não é de teste encerrado.
 * Devolve o teste pronto para cadastrar (versões e pesos do arquivo).
 */
export async function conferirTesteAb(admin: Db, t: TesteAb, dominio: string, registro: string | null): Promise<{ erro: string } | { teste: TesteAb }> {
  const erro = erroDoTesteAb(t, dominio);
  if (erro) return { erro };
  const pesos = registro ? pesosDoRegistro(registro, t.chave) : null;
  if (!pesos) return { erro: `"${t.chave}" não está em src/lib/experimentosDoSite.ts com pesos que somam 1` };
  const { data: ja } = await admin.from("mkt_testes_ab").select("situacao").eq("chave", t.chave).maybeSingle();
  if (ja && ja.situacao !== "rodando") return { erro: `a chave "${t.chave}" é de um teste já encerrado: use uma chave nova` };
  return { teste: { ...t, versoes: Object.keys(pesos), pesos } };
}

/** Depois do merge: cadastra (rodando, início hoje) ou, se o mesmo teste já roda no outro site, junta as páginas. */
export async function cadastrarTesteAb(admin: Db, t: TesteAb): Promise<Resultado> {
  const { data: ja } = await admin.from("mkt_testes_ab").select("chave, paginas").eq("chave", t.chave).maybeSingle();
  if (ja) {
    const paginas = [...new Set([...((ja.paginas as string[] | null) ?? []), ...t.paginas])];
    const { error } = await admin.from("mkt_testes_ab").update({ paginas }).eq("chave", t.chave);
    if (error) return { ok: false, linhas: [`Teste A/B: ${error.message}`] };
    return { ok: true, linhas: [`Teste A/B: "${t.chave}" já estava cadastrado; páginas deste site juntadas`] };
  }
  const { error } = await admin.from("mkt_testes_ab").insert({
    chave: t.chave, nome: t.nome.trim(), hipotese: t.hipotese.trim(), situacao: "rodando", versoes: t.versoes, pesos: t.pesos, paginas: t.paginas,
    inicio: new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }),
  });
  if (error) return { ok: false, linhas: [`Teste A/B: ${error.message}`] };
  return { ok: true, linhas: [`Teste A/B: "${t.nome.trim()}" cadastrado (aba Testes A/B; o plano sai sozinho no aviso das 8h)`] };
}
