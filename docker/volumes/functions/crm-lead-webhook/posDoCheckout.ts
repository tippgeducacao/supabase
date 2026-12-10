// Pós do checkout da matrícula (10/12/2026, opt-in `posPelaPagina` na ação Criar oportunidade).
//
// O checkout da academy é UM só para todas as pós ("Matrícula Pós-Graduação PPGVET"): o payload
// não diz de qual pós a pessoa veio. Até aqui o card caía num funil à parte (2.1 CHECKOUT), longe
// do atendimento. Agora ele vive no 1.1 VENDEDORES e precisa saber a pós para, depois das etapas do
// checkout, seguir a cadência DAQUELA pós (escolhida por `crm_oportunidades.segmento_ids`).
//
// De onde vem a pós, na ordem de confiança:
//   1. `pos_interesse` que o site manda (no corpo ou na URL do checkout, antes do `#dados=`)
//   2. `utm_content = pos-<sigla>` (link do próprio site)
//   3. o nome do anúncio em `utm_content` (`ad12045_PC_v01_…`, padrão do Tráfego Pago)
//   4. sem nada disso, o banco usa o card aberto do contato no funil (fonte "card")
// Quem valida a sigla é o banco (`crm_checkout_pos`, rotas `site='ppgvet', formulario='pos'`):
// sigla desconhecida vira "sem pós", nunca uma pós errada.

import { corpoParaFicha } from "./roteador.ts";

export const SITE_PPGVET = "https://site.ppgvet.com.br";

/** Sigla do nome do anúncio (`trafego_pos.sigla`) → sigla do site (`crm_webhook_rotas.pos`). */
export const SIGLA_DO_ANUNCIO: Record<string, string> = {
  ALIA: "gia",
  CBEA: "cbea",
  CCV: "crcv",
  CM: "cmmv",
  CMCB: "cmcb",
  COOP: "gcc",
  DESV: "gpdca",
  GPL: "gpl",
  MI: "mifv",
  MV: "mva",
  NGB: "ngb",
  PC: "pc",
  PPT: "ppt",
  QUALI: "qsaoa",
  RNGB: "rngb",
  SA: "sa",
  SPS: "ps",
  SUZ: "suz",
};

export type FontePos = "pagina" | "utm" | "anuncio";
type Dados = Record<string, unknown>;

const SIGLA = /^[a-z0-9]{2,12}$/;

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function paramDaUrl(url: unknown, nome: string): string {
  const s = texto(url);
  if (!s) return "";
  try {
    return texto(new URL(s).searchParams.get(nome));
  } catch {
    return ""; // URL quebrada no payload: só não serve de pista
  }
}

/** "pos-mifv", "MIFV", "/pos-mifv/" → "mifv"; lixo → "". */
export function normalizarSigla(v: unknown): string {
  const s = texto(v).toLowerCase().replace(/^\/+|\/+$/g, "").replace(/^pos-/, "");
  return SIGLA.test(s) ? s : "";
}

/** A sigla candidata da pós e de onde ela saiu; `null` sem pista nenhuma. */
export function siglaDoCheckout(dados: Dados): { sigla: string; fonte: FontePos } | null {
  const daPagina = normalizarSigla(dados.pos_interesse) || normalizarSigla(paramDaUrl(dados.url, "pos_interesse"));
  if (daPagina) return { sigla: daPagina, fonte: "pagina" };

  const conteudo = texto(dados.utm_content);
  const doSite = /^pos-([a-z0-9]{2,12})$/i.exec(conteudo);
  if (doSite) return { sigla: doSite[1].toLowerCase(), fonte: "utm" };

  const doAnuncio = /^ad\d+_([A-Za-z0-9]+)_/.exec(conteudo);
  if (doAnuncio) {
    const sigla = SIGLA_DO_ANUNCIO[doAnuncio[1].toUpperCase()] ?? normalizarSigla(doAnuncio[1]);
    if (sigla) return { sigla, fonte: "anuncio" };
  }
  return null;
}

/**
 * A página do site de onde a pessoa foi ao checkout (`pagina_origem` no corpo ou `pagina` na URL).
 * Caminho solto ganha o domínio do site. Só fica endereço da PPGVET (o resto é lixo ou ataque).
 */
export function paginaDoCheckout(dados: Dados): string | null {
  const bruto = texto(dados.pagina_origem) || paramDaUrl(dados.url, "pagina");
  if (!bruto) return null;
  const completo = bruto.startsWith("/") ? SITE_PPGVET + bruto : bruto;
  try {
    const u = new URL(completo);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.hostname !== "ppgvet.com.br" && !u.hostname.endsWith(".ppgvet.com.br")) return null;
    return u.href.slice(0, 500);
  } catch {
    return null;
  }
}

/** O que o banco devolve em `crm_checkout_pos`. */
export interface PosResolvida {
  sigla: string | null;
  curso: string | null;
  ficha_id: string | null;
  ficha_slug: string | null;
  segmento_ids: string[] | null;
  fonte: "sigla" | "card" | null;
  card_da_pos: string | null;
}

export interface PosDoCheckout {
  curso: string | null;
  segmentoIds: string[];
  paginaUrl: string | null;
  cardDaPos: string | null;
  /** De onde saiu a pós: pagina | utm | anuncio | card; `null` = não deu para saber. */
  fonte: FontePos | "card" | null;
  fichaChamada: boolean;
}

/** Campos do evento do checkout que não fazem sentido no cadastro da ficha da pós. */
const SO_DO_CHECKOUT = ["evento", "valor", "itens", "checkout", "tipo", "ambiente", "versao", "dados_completos", "teste"];

/** O corpo com que a ficha da pós recebe a pessoa do checkout (como se viesse do site). */
export function corpoDaFichaPeloCheckout(payload: Dados, sigla: string, curso: string | null, paginaUrl: string | null, slug: string): Dados {
  const limpo: Dados = {};
  for (const [k, v] of Object.entries(payload)) if (!SO_DO_CHECKOUT.includes(k)) limpo[k] = v;
  const idEnvio = texto(payload.id_envio) || texto((payload.dados_completos as Dados | undefined)?.id);
  return corpoParaFicha(
    {
      ...limpo,
      site: "ppgvet",
      formulario: "pos",
      pos: sigla,
      // id próprio: a trava de reenvio da ficha não confunde com outro envio; o mesmo checkout
      // repetido não cadastra duas vezes.
      ...(idEnvio ? { id_envio: `checkout-${idEnvio}` } : {}),
      ...(paginaUrl ? { url: paginaUrl } : {}),
    },
    { curso },
    slug,
  );
}

// deno-lint-ignore no-explicit-any
type Admin = any;

async function perguntarAoBanco(admin: Admin, sigla: string | null, leadId: string, funilId: string): Promise<PosResolvida | null> {
  try {
    const { data, error } = await admin.rpc("crm_checkout_pos", { p_sigla: sigla, p_lead: leadId, p_funil: funilId });
    if (error) throw error;
    return (data ?? null) as PosResolvida | null;
  } catch (e) {
    // Sem a resposta do banco o card nasce genérico, como antes: o checkout não pode se perder.
    console.error("[crm-lead-webhook] crm_checkout_pos:", (e as Error)?.message);
    return null;
  }
}

/**
 * Descobre a pós do checkout, grava as pistas em `dados` (`pos_sigla`, `pos_curso`, `pagina_url`,
 * para o título `{webhook=pos_curso|padrao=…}`) e, com `criarCard`, cadastra a pessoa na ficha da
 * pós quando ela ainda não tem card dessa pós no funil — é a ficha que manda a 1ª mensagem (T1)
 * e cria o card em "Novo lead Venda"; a ação do checkout o traz logo em seguida para a etapa dela.
 * Falha aqui nunca derruba o checkout: sem pós, o card nasce genérico, como antes.
 */
export async function prepararPosDoCheckout(args: {
  admin: Admin;
  dados: Dados;
  payload: Dados;
  leadId: string;
  funilId: string;
  criarCard: boolean;
  reqUrl: string;
  ipOrigem: string | null;
  receber: (req: Request) => Promise<Response>;
}): Promise<PosDoCheckout> {
  const { admin, dados, payload, leadId, funilId, criarCard, reqUrl, ipOrigem, receber } = args;
  const candidata = siglaDoCheckout(dados);
  const paginaUrl = paginaDoCheckout(dados);
  let fichaChamada = false;

  let pos = await perguntarAoBanco(admin, candidata?.sigla ?? null, leadId, funilId);

  if (criarCard && candidata && pos?.fonte === "sigla" && pos.ficha_id && pos.ficha_slug && !pos.card_da_pos) {
    try {
      const { data: ficha } = await admin
        .from("crm_webhook_integrations").select("secret").eq("id", pos.ficha_id).eq("ativa", true).maybeSingle();
      if (ficha?.secret) {
        const url = new URL(reqUrl);
        url.search = "";
        url.searchParams.set("int", pos.ficha_slug);
        const resp = await receber(new Request(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-webhook-secret": ficha.secret,
            ...(ipOrigem ? { "x-forwarded-for": ipOrigem } : {}),
          },
          body: JSON.stringify(corpoDaFichaPeloCheckout(payload, pos.sigla ?? candidata.sigla, pos.curso, paginaUrl, pos.ficha_slug)),
        }));
        fichaChamada = resp.ok;
        if (!resp.ok) console.error(`[crm-lead-webhook] ficha ${pos.ficha_slug} pelo checkout: HTTP ${resp.status}`);
        // O card que a ficha acabou de criar é o que a ação do checkout vai trazer.
        if (fichaChamada) pos = (await perguntarAoBanco(admin, pos.sigla, leadId, funilId)) ?? pos;
      }
    } catch (e) {
      console.error("[crm-lead-webhook] ficha da pós pelo checkout falhou:", (e as Error)?.message);
    }
  }

  const fonte: PosDoCheckout["fonte"] = pos?.fonte === "sigla" ? candidata?.fonte ?? null : pos?.fonte === "card" ? "card" : null;
  if (pos?.sigla) dados.pos_sigla = pos.sigla;
  if (pos?.curso) dados.pos_curso = pos.curso;
  if (paginaUrl) dados.pagina_url = paginaUrl;
  return {
    curso: pos?.curso ?? null,
    segmentoIds: Array.isArray(pos?.segmento_ids) ? pos!.segmento_ids : [],
    paginaUrl,
    cardDaPos: pos?.card_da_pos ?? null,
    fonte,
    fichaChamada,
  };
}
