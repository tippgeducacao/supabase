// O que o sistema completa ao publicar uma página nova do Construtor (fase 2, dono em 02 e 03/12/2026):
// - formulário novo (aula, trilha, evento): ficha copiada do modelo da casa + rota na porta única dos
//   sites (`crm-lead-webhook?int=sites`), testada com lead de TESTE (só log) ANTES do merge;
//   falhou = desfaz o que criou e não publica. Receita: skill conectar-form-crm (passo 2) e
//   docs/CRM — Webhooks.md ("Roteador dos sites", aviso de regerar ids). Nome: `Aulas | <Tema> DD/MM`,
//   `Sites | Trilha | <Nome>`, `Sites | Evento | <Nome>`.
// - trilha nova: entra em mkt_trilhas (aba Grupos mostra; sem grupo próprio, usa o da pós).
// - teste A/B: cadastro em mkt_testes_ab (aba Testes A/B).
import type { Json } from "./github.ts";
import { escolherRota, type Etiqueta } from "../crm-lead-webhook/roteador.ts";

export type Ligacao = {
  tipo: "aula" | "trilha" | "evento";
  /** aula: `evento` da AulaConfig; trilha: slug; evento: a rota (/pos-<sigla>/<rota>). */
  chave: string;
  /** aula: nome como na página; evento: nome do evento. */
  nome?: string;
  /** aula: tema curto (título do card e nome da ficha). */
  tema?: string;
  /** aula: DD/MM. */
  data?: string;
  /** aula: sigla da pós ligada. */
  pos?: string;
  /** evento: siglas das pós que têm a página. */
  siglas?: string[];
  /** trilha: a pergunta do WhatsApp (o agente propõe, a pessoa aprova). */
  pergunta?: string;
};

/** Qual site cria qual ligação. */
const SITE_DA_LIGACAO: Record<Ligacao["tipo"], string> = { aula: "aulagratuitappgvet", trilha: "trilhas-ppgvet", evento: "paginappgvet" };
const TEMPLATE_DO_MODELO: Record<Ligacao["tipo"], string | null> = { aula: "aula_inscricao_confirmada_utility", trilha: "prova_08_doc", evento: null };
const MODELO_DO_EVENTO = "sites-evento-ppgvetday";
const FUNIL_DO_MODELO: Record<Ligacao["tipo"], string | null> = { aula: "1.2 LEAD AULA", trilha: "1.8 EBOOK", evento: null };
const DOMINIO_TRILHAS = "https://trilhas.ppgvet.com.br";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SIGLA = /^[a-z]{2,6}$/;
const umaLinha = (v: unknown, min: number, max: number) => typeof v === "string" && v.trim().length >= min && v.length <= max && !/[\r\n]/.test(v);

/** O que falta ou está errado na ligação que o agente declarou (null = certa). */
export function erroDaLigacao(l: Ligacao, site: string): string | null {
  if (!SITE_DA_LIGACAO[l.tipo]) return `tipo "${l.tipo}" desconhecido (aula, trilha ou evento)`;
  if (SITE_DA_LIGACAO[l.tipo] !== site) return `${l.tipo} só se liga pelo site ${SITE_DA_LIGACAO[l.tipo]}`;
  if (!SLUG.test(l.chave ?? "") || l.chave.length > 60) return `chave "${l.chave}" inválida (minúsculas, números e hífen)`;
  if (l.tipo === "aula") {
    if (!umaLinha(l.nome, 3, 120)) return "aula sem nome";
    if (!umaLinha(l.tema, 2, 60)) return "aula sem tema curto";
    if (!/^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])$/.test(l.data ?? "")) return "data da aula tem de ser DD/MM";
    if (!SIGLA.test(l.pos ?? "")) return "aula sem a sigla da pós ligada";
  }
  if (l.tipo === "trilha" && !umaLinha(l.pergunta, 10, 300)) return "trilha sem a pergunta do WhatsApp aprovada pela pessoa";
  if (l.tipo === "evento") {
    if (!umaLinha(l.nome, 3, 80)) return "evento sem nome";
    if (!l.siglas?.length || !l.siglas.every((s) => SIGLA.test(s))) return "evento sem as siglas das pós";
  }
  return null;
}

/** As etiquetas que o site manda (payload v1) e que a rota tem de casar. */
export function etiquetasDa(l: Ligacao): Etiqueta[] {
  if (l.tipo === "aula") return [{ site: "aula", formulario: "evento", pos: "", evento: l.chave }];
  if (l.tipo === "trilha") return [{ site: "trilhas", formulario: "trilha", pos: "", evento: l.chave }];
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
  aula?: { segmento: string; etapa: string | null };
  trilha?: { titulo: string; pdf: string };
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
  // Evento: o modelo (PPGVET Day) com o nome trocado, inclusive no "[NOME]" do título do card.
  const nome = l.nome!.trim();
  if (typeof card.titulo === "string") card.titulo = card.titulo.replace(/^\[[^\]]*\]/, `[${nome.toLocaleUpperCase("pt-BR")}]`);
  return { nome: `Sites | Evento | ${nome}`, base: `sites-evento-${l.chave}` };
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
    const { data } = await admin.from("crm_webhook_integrations").select(COLUNAS_DA_FICHA).eq("slug", MODELO_DO_EVENTO);
    candidatas = data ?? [];
  } else if (l.tipo === "aula") {
    const { data } = await admin.from("crm_webhook_integrations").select(COLUNAS_DA_FICHA).ilike("nome", "Aulas |%")
      .not("nome", "ilike", "%sem rota%").order("criada_em", { ascending: false }).limit(30);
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
  const { data: f } = funil ? await admin.from("crm_funis").select("id").eq("nome", funil).maybeSingle() : { data: null };
  return candidatas.find((c) => {
    const config = (c.config ?? {}) as Json;
    return modeloServe(l.tipo, config) && (!funil || (f && doTipo(config, "criar_oportunidade")[0]?.funilId === f.id));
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

/**
 * Liga cada formulário novo ao CRM e testa. Rota que já existe só é testada. Falhou: apaga só o que
 * criou agora e devolve ok=false (o chamador não publica).
 * `lerDoRascunho(caminho)` lê um arquivo do branch que vai ao ar.
 */
export async function ligarAoCrm(admin: Db, site: string, ligacoes: Ligacao[], lerDoRascunho: (caminho: string) => Promise<string | null>): Promise<Resultado> {
  const linhas: string[] = [];
  const criadas: { fichas: string[]; rotas: string[] } = { fichas: [], rotas: [] };
  const desfazer = async () => {
    if (criadas.rotas.length) await admin.from("crm_webhook_rotas").delete().in("id", criadas.rotas);
    if (criadas.fichas.length) await admin.from("crm_webhook_integrations").delete().in("id", criadas.fichas);
  };
  try {
    for (const l of ligacoes) {
      const erro = erroDaLigacao(l, site);
      if (erro) throw new Error(erro);
      let trilha: { titulo: string; pos: string; pdf: string | null; fichaCrm: string | null } | null = null;
      if (l.tipo === "trilha") {
        const fonte = await lerDoRascunho(`src/trilhas/${l.chave}/index.ts`);
        trilha = fonte ? metaDaTrilha(fonte) : null;
        if (!trilha) throw new Error(`não achei a trilha src/trilhas/${l.chave}/index.ts no rascunho`);
        if (!trilha.pdf) throw new Error("a trilha não tem PDF (pdf.href): a mensagem do WhatsApp manda o PDF");
      }

      const etiquetas = etiquetasDa(l);
      const existentes = await Promise.all(etiquetas.map(async (e) => (await rotasDe(admin, e)).find((r) => exata(r, e)) ?? null));
      let fichaId = existentes.find(Boolean)?.integration_id ?? null;
      let fichaSlug = "";
      if (fichaId) {
        fichaSlug = String((await admin.from("crm_webhook_integrations").select("slug").eq("id", fichaId).single()).data?.slug);
        linhas.push(`CRM: a rota de ${l.chave} já existia (ficha ${fichaSlug})`);
      } else {
        const modelo = await modeloDa(admin, l, trilha?.pos ?? null);
        if (!modelo) throw new Error(l.tipo === "trilha" ? `não há ficha de trilha da pós ${trilha!.pos} para copiar` : `não achei a ficha modelo de ${l.tipo}`);
        const config = regerarIds(modelo.config);
        const dados: Dados = {};
        if (l.tipo === "aula") dados.aula = await dadosDaAula(admin, l.pos!, config);
        if (l.tipo === "trilha") dados.trilha = { titulo: trilha!.titulo, pdf: trilha!.pdf! };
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
        linhas.push(`CRM: ficha "${nome}" (${fichaSlug}) copiada de "${modelo.nome}"`);
      }
      for (const [i, e] of etiquetas.entries()) {
        if (existentes[i]) continue;
        const { data: rota, error } = await admin.from("crm_webhook_rotas").insert({ ...e, integration_id: fichaId }).select("id").single();
        if (error) throw new Error(`rota: ${error.message}`);
        criadas.rotas.push(String(rota.id));
        linhas.push(`CRM: rota ${e.site} ${e.formulario} ${e.pos || "''"} ${e.evento}`);
      }
      for (const e of etiquetas) {
        // A mesma conta do roteador, antes do teste de verdade na porta.
        const venceu = escolherRota(await rotasDe(admin, e), e);
        if (venceu?.integration_id !== fichaId) throw new Error(`a rota de ${e.evento} perde para outra`);
        const falha = await testarNaPorta(admin, e, fichaSlug);
        if (falha) throw new Error(`teste do lead (${e.pos || e.site} ${e.evento}): ${falha}`);
      }
      linhas.push(`CRM: lead de teste de ${l.chave} chegou na ficha ${fichaSlug} (só log, sem contato nem card)`);
      if (trilha) {
        // Entra na aba Grupos (e serve de base para achar o modelo das próximas da mesma pós).
        const { error } = await admin.from("mkt_trilhas").upsert({ slug: l.chave, titulo: trilha.titulo, pos: trilha.pos }, { onConflict: "slug" });
        if (error) throw new Error(`mkt_trilhas: ${error.message}`);
        linhas.push(`Grupos: trilha ${l.chave} na aba Grupos (sem grupo próprio, usa o da pós ${trilha.pos})`);
      }
    }
    return { ok: true, linhas };
  } catch (e) {
    await desfazer().catch((err) => console.error("mkt-construtor-agente desfazer ligação", err));
    return { ok: false, linhas: [...linhas, `CRM: ${e instanceof Error ? e.message : String(e)}`] };
  }
}

/** Segmento da pós (pela ficha da pós na rota `ppgvet|ppg pos <sigla>`) e a etapa comum das aulas. */
async function dadosDaAula(admin: Db, sigla: string, config: Json) {
  const { data: rotas } = await admin.from("crm_webhook_rotas").select("integration_id, crm_webhook_integrations!inner(config)")
    .in("site", ["ppgvet", "ppg"]).eq("formulario", "pos").eq("pos", sigla).eq("ativa", true).limit(1);
  const cfg = ((rotas?.[0] as Json | undefined)?.crm_webhook_integrations as Json | undefined)?.config as Json | undefined;
  const segmento = cfg ? (doTipo(cfg, "modificar_segmentos")[0]?.adicionar as string[] | undefined)?.[0] : undefined;
  if (!segmento) throw new Error(`não achei o segmento da pós ${sigla} (rota ppgvet pos ${sigla})`);
  // Etapa própria de uma aula ("Aula | Piscicultura 01/12") não serve para outra: vai para "Novo Lead Aula".
  const funil = doTipo(config, "criar_oportunidade")[0]?.funilId;
  const { data: etapa } = await admin.from("crm_funis_etapas").select("id").eq("funil_id", funil).eq("nome", "Novo Lead Aula").maybeSingle();
  return { segmento, etapa: etapa?.id ? String(etapa.id) : null };
}

// ── Teste A/B ────────────────────────────────────────────────────────────────────────────────────
export type TesteAb = { chave: string; nome: string; hipotese: string; versoes?: string[]; pesos?: Record<string, number>; paginas: string[] };

export function erroDoTesteAb(t: TesteAb, dominio: string): string | null {
  if (!SLUG.test(t.chave ?? "") || t.chave.length > 40) return `chave "${t.chave}" inválida`;
  if (!umaLinha(t.nome, 3, 120)) return "teste sem nome";
  if (typeof t.hipotese !== "string" || t.hipotese.trim().length < 10) return "teste sem a hipótese da pessoa";
  const versoes = t.versoes ?? ["a", "b"];
  if (versoes.length < 2 || versoes.some((v) => !/^[a-z]$/.test(v))) return "versões são letras (a, b…)";
  const pesos = t.pesos ?? Object.fromEntries(versoes.map((v) => [v, 1 / versoes.length]));
  const soma = versoes.reduce((s, v) => s + Number(pesos[v] ?? NaN), 0);
  if (!(Math.abs(soma - 1) < 0.001)) return "os pesos das versões têm de somar 1";
  if (!t.paginas?.length || !t.paginas.every((p) => p.startsWith(`https://${dominio}/`))) return `páginas do teste têm de ser de https://${dominio}/`;
  return null;
}

/** Cadastra o teste (situação "rodando", início hoje). Chave que já existe não é sobrescrita. */
export async function cadastrarTesteAb(admin: Db, t: TesteAb, dominio: string, registro: string | null): Promise<Resultado> {
  const erro = erroDoTesteAb(t, dominio);
  if (erro) return { ok: false, linhas: [`Teste A/B: ${erro}`] };
  if (!registro || !new RegExp(`chave:\\s*["']${t.chave}["']`).test(registro)) return { ok: false, linhas: [`Teste A/B: "${t.chave}" não está em src/lib/experimentosDoSite.ts`] };
  const { data: ja } = await admin.from("mkt_testes_ab").select("chave, paginas").eq("chave", t.chave).maybeSingle();
  if (ja) {
    // O mesmo teste no outro site (outra conversa): junta as páginas, o resto fica como foi cadastrado.
    const paginas = [...new Set([...((ja.paginas as string[] | null) ?? []), ...t.paginas])];
    const { error } = await admin.from("mkt_testes_ab").update({ paginas }).eq("chave", t.chave);
    if (error) return { ok: false, linhas: [`Teste A/B: ${error.message}`] };
    return { ok: true, linhas: [`Teste A/B: "${t.chave}" já estava cadastrado; páginas deste site juntadas`] };
  }
  const versoes = t.versoes ?? ["a", "b"];
  const { error } = await admin.from("mkt_testes_ab").insert({
    chave: t.chave, nome: t.nome.trim(), hipotese: t.hipotese.trim(), situacao: "rodando", versoes,
    pesos: t.pesos ?? Object.fromEntries(versoes.map((v) => [v, 1 / versoes.length])), paginas: t.paginas,
    inicio: new Date().toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" }),
  });
  if (error) return { ok: false, linhas: [`Teste A/B: ${error.message}`] };
  return { ok: true, linhas: [`Teste A/B: "${t.nome.trim()}" cadastrado (aba Testes A/B)`] };
}
