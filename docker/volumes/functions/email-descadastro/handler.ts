/**
 * Miolo do descadastro. Fora do `Deno.serve` para ser testável — ver o mesmo padrão
 * em `webhooks-ses-events/handler.ts`.
 */
import { conferirDescadastro } from "../_shared/envioComum.ts";
import { escaparHtml } from "../_shared/escaparHtml.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const CABECALHOS_HTML = { ...corsHeaders, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };

/** Toda página daqui: logo, cartão e o mesmo CSS. */
function moldura(titulo: string, cartao: string, rodape = ""): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><meta name="theme-color" content="#F2ECF1">
<title>${titulo} | PPGVET</title>
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700&display=swap">
<style>${CSS}</style></head>
<body><main>
<img class="logo" src="${MARCA}/ppgvet-cor.png" alt="PPGVET" width="232" height="46">
<div class="cartao">
${cartao}
</div>
${rodape}</main></body></html>`;
}

const recado = (titulo: string, mensagem: string, acao = "") =>
  `<div class="topo${acao ? "" : " so"}"><h1>${titulo}</h1><p>${mensagem}</p></div>${acao ? `<div class="recado">${acao}</div>` : ""}`;

export function pagina(titulo: string, mensagem: string, sucesso: boolean, acao = ""): Response {
  return new Response(moldura(titulo, recado(titulo, mensagem, acao)), { status: sucesso ? 200 : 400, headers: CABECALHOS_HTML });
}

/** Reabre o mesmo link (GET): serve para quando a gravação falhou. */
export const TENTAR_DE_NOVO = '<a class="botao" href="">Tentar de novo</a>';

/**
 * Página do clique no link (GET): só PERGUNTA. Antivírus e prévia de link abrem o GET sozinhos;
 * descadastrar ali tirava da lista quem nunca pediu (24/12/2026). O botão manda POST para a
 * mesma URL (com `e` e `t`), que é quem descadastra.
 */
export function paginaConfirmar(email: string): Response {
  return new Response(
    moldura("Confirmar descadastro", recado(
      "Quer parar de receber nossos e-mails?",
      `Você deixa de receber as nossas novidades e os nossos convites em <span class="email">${escaparHtml(email)}</span>. ` +
        "Avisos sobre o que você já tem em andamento com a gente continuam chegando.",
      `<form method="post">
<button type="submit" name="confirmar" value="1">Confirmar descadastro</button>
</form>
<p class="nota">Mudou de ideia? É só fechar esta página.</p>`,
    )),
    { status: 200, headers: CABECALHOS_HTML },
  );
}

// ---------------------------------------------------------------- preferências (28/12/2026)

const MARCA = "https://midia.ppgvet.com.br/images/marca/v1";
/** Ícones do Lucide (24 px, traço): calendar-days, graduation-cap, message-circle, circle-check, circle-alert. */
const icone = (tracos: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${tracos}</svg>`;
const AGENDA = icone('<path d="M8 2v4M16 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/><rect width="18" height="18" x="3" y="4" rx="2"/>');
const FORMATURA = icone('<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0zM22 10v6M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>');
const CONVERSA = icone('<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>');
const CERTO = icone('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>');
const ALERTA = icone('<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>');

/** Os tipos do banco (`email_preferencias.tipo`) e o que a pessoa lê. `logo`: podcast, com a altura da arte em 60 px de largura. */
const TIPOS: Record<string, { nome: string; apoio: string; logo?: number; icone?: string }> = {
  maisrumen: { nome: "Mais Rúmen", apoio: "Pecuária", logo: 34 },
  oaviario: { nome: "O Aviário", apoio: "Avicultura", logo: 37 },
  suinocast: { nome: "SuinoCast", apoio: "Suinocultura", logo: 31 },
  petfood: { nome: "Mundo Pet", apoio: "Universo pet", logo: 37 },
  aulas: { nome: "Aulas e eventos gratuitos", apoio: "Convites para as aulas ao vivo", icone: AGENDA },
  novidades: { nome: "Novidades das pós", apoio: "Turmas novas, condições e a Escola de Especialização", icone: FORMATURA },
  consultor: { nome: "Contato do consultor", apoio: "Sobre a pós que você pediu para conhecer", icone: CONVERSA },
};

export interface Preferencias {
  ativo: boolean;
  bloqueio?: string | null;
  tipos?: Array<{ tipo: string; recebe: boolean }> | null;
}

// "Falta salvar" sem script: `:default` é como a chave veio do servidor; diferente dela, a pessoa mexeu.
const CSS = `*{box-sizing:border-box}
:root{color-scheme:light;accent-color:#A8327F}::selection{background:#F6D9EC}
body{margin:0;background:#F2ECF1;color:#4A424E;font:400 16px/1.5 Montserrat,"Segoe UI",Arial,Helvetica,sans-serif;padding:36px 16px 48px}
main{max-width:560px;margin:0 auto}
.logo{display:block;width:232px;height:auto;margin:0 auto 28px}
.cartao{background:#fff;border-radius:20px;box-shadow:0 14px 40px rgba(43,17,41,.1)}
.topo{padding:32px 28px 0}
h1{margin:0;font-size:26px;line-height:1.2;font-weight:700;letter-spacing:-.015em;color:#241A26;text-wrap:balance}
p{margin:0}.topo p{margin-top:8px;font-size:15px}.email{font-weight:600;color:#241A26;overflow-wrap:anywhere}
.topo .aviso{display:flex;gap:10px;align-items:flex-start;margin-top:20px;padding:12px 14px;border-radius:12px;background:#E3F3F1;color:#004F49;font-weight:600}
.topo .aviso.alerta{background:#FFF1DA;color:#6B4300}
svg{display:block;flex:none;width:24px;height:24px}.aviso svg{width:22px;height:22px}
section{padding:28px 28px 0}
h2{margin:0;font-size:17px;line-height:1.35;font-weight:700;color:#241A26}
.sub{font-size:14px;color:#6A606E}
ul{list-style:none;margin:6px 0 0;padding:0}li+li{border-top:1px solid #EDE4EB}
label{display:flex;align-items:center;gap:16px;min-height:72px;padding:12px 0;cursor:pointer}
.arte{flex:none;color:#A8327F}.arte img{display:block;width:60px;height:auto}
.arte i{display:grid;place-items:center;width:44px;height:44px;border-radius:12px;background:#FAEEF6}
.texto{flex:1;min-width:0}.texto b{display:block;font-weight:600;line-height:1.35;color:#241A26}.texto small{display:block;margin-top:2px;font-size:14px;line-height:1.4;color:#6A606E}
input{appearance:none;-webkit-appearance:none;flex:none;margin:0;width:52px;height:32px;border-radius:16px;background:#85798B;position:relative;cursor:pointer;transition:background .18s ease-out}
input::after{content:"";position:absolute;top:4px;left:4px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(36,26,38,.3);transition:transform .18s cubic-bezier(.22,1,.36,1)}
input:checked{background:#A8327F}input:checked::after{transform:translateX(20px)}
label:hover input{background:#6F6375}label:hover input:checked{background:#8A2968}
:focus-visible{outline:3px solid #A8327F;outline-offset:3px}
.salvar{margin-top:12px;padding:16px 28px;background:#fff;border-top:1px solid #EDE4EB}
.falta{display:none;margin-bottom:10px;font-size:14px;font-weight:600;color:#8A2968;text-align:center}
form:has(input:checked:not(:default),input:default:not(:checked)) .falta{display:block}
form:has(input:checked:not(:default),input:default:not(:checked)) .salvar{position:sticky;bottom:0;padding-bottom:calc(16px + env(safe-area-inset-bottom,0px));box-shadow:0 -12px 24px -12px rgba(43,17,41,.18)}
.so{padding-bottom:32px}.recado{padding:24px 28px 32px}.nota{margin-top:12px;font-size:14px;color:#6A606E;text-align:center}
.botao{display:grid;place-items:center;text-decoration:none}
button,.botao{width:100%;min-height:52px;padding:12px 20px;border-radius:12px;font:600 16px/1.3 Montserrat,"Segoe UI",Arial,Helvetica,sans-serif;cursor:pointer;border:1px solid #00857C;background:#00857C;color:#fff;transition:background .15s ease-out}
button:hover,.botao:hover{background:#00726A}button:active,.botao:active{background:#005F58}
.sair{padding:12px 28px 32px;text-align:center}
.sair button{background:#fff;color:#4A424E;border-color:#B4A6B3}.sair button:hover{background:#F8F3F7}.sair button:active{background:#EFE6ED}
.sair p{margin-top:12px;font-size:14px;color:#6A606E;text-wrap:balance}
footer{padding:24px 20px 0;text-align:center;font-size:14px;color:#5E5563;text-wrap:balance}
footer span{display:inline-block}
footer a{color:#8A2968;font-weight:600;text-underline-offset:3px}footer a:hover{text-decoration-thickness:2px}
@media (max-width:420px){body{padding-top:24px}.logo{margin-bottom:20px}.topo,section,.salvar,.sair,.recado{padding-left:20px;padding-right:20px}.topo{padding-top:28px}label{gap:12px}h1{font-size:24px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
@media (forced-colors:active){input{border:2px solid ButtonText}input:checked{background:Highlight}input::after{background:ButtonText}}`;

/** A página do link do rodapé: uma chave por tipo, "Salvar escolhas" e "Parar de receber tudo". Sem script. */
export function paginaPreferencias(email: string, p: Preferencias, aviso?: "salvo" | "saiu"): Response {
  const tipos = (p.tipos ?? []).filter((t) => TIPOS[t.tipo]);
  const chave = ({ tipo, recebe }: { tipo: string; recebe: boolean }) => {
    const t = TIPOS[tipo];
    const arte = t.logo ? `<img src="${MARCA}/${tipo}.png" alt="" width="60" height="${t.logo}">` : `<i>${t.icone}</i>`;
    return `<li><label><span class="arte">${arte}</span><span class="texto"><b>${t.nome}</b><small>${t.apoio}</small></span>` +
      `<input type="checkbox" role="switch" name="recebe" value="${tipo}"${recebe ? " checked" : ""}></label></li>`;
  };
  const grupo = (titulo: string, sub: string, itens: typeof tipos) =>
    itens.length ? `<section role="group" aria-label="${titulo}"><h2>${titulo}</h2>${sub ? `<p class="sub">${sub}</p>` : ""}<ul>${itens.map(chave).join("")}</ul></section>` : "";
  const fora = p.bloqueio === "descadastro";
  const bloqueado = !!p.bloqueio && !fora;
  const texto = bloqueado
    ? "Os e-mails de novidades para este endereço estão pausados, porque uma mensagem voltou ou foi marcada como spam."
    : aviso === "saiu" || fora
    ? "Você não recebe mais as nossas novidades. Para voltar, ligue o que quiser e salve."
    : aviso === "salvo" ? "Pronto, suas escolhas foram salvas." : "";

  return new Response(
    moldura("Preferências de e-mail", `<div class="topo">
<h1>Escolha o que você quer receber</h1>
<p>E-mails da PPGVET para <span class="email">${escaparHtml(email)}</span></p>
${texto ? `<p class="aviso${bloqueado ? " alerta" : ""}" role="status">${bloqueado ? ALERTA : CERTO}<span>${texto}</span></p>` : ""}
</div>
<form method="post" autocomplete="off">
<input type="hidden" name="tipos" value="${tipos.map((t) => t.tipo).join(",")}">
${grupo("Podcasts", "Um e-mail a cada episódio novo.", tipos.filter((t) => TIPOS[t.tipo].logo))}
${grupo("Aulas e pós-graduação", "", tipos.filter((t) => !TIPOS[t.tipo].logo))}
<div class="salvar"><p class="falta">Falta salvar as mudanças.</p><button type="submit" name="acao" value="salvar">Salvar escolhas</button></div>
<div class="sair">${fora ? "" : '<button type="submit" name="acao" value="sair">Parar de receber tudo</button>'}
<p>Avisos da sua conta continuam chegando.</p></div>
</form>`,
      '<footer>Avisos de outras contas: <span><a href="https://centraldetalentos.ppgvet.com.br/plataforma?aba=config">Central de Talentos</a> · <a href="https://academy.ppgvet.com.br/conta?aba=notificacoes">Academy</a></span></footer>\n'),
    { status: 200, headers: CABECALHOS_HTML },
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteSupabase = any;

export interface DepsDescadastro {
  supabase: ClienteSupabase;
  /** Injetada nos testes; em produção confere o HMAC de verdade. */
  conferirToken?: (email: string, token: string) => Promise<boolean>;
}

/** Leitura que falha cai na página antiga: sair da lista nunca depende da página nova. */
async function lerPreferencias(deps: DepsDescadastro, email: string): Promise<Preferencias> {
  const { data, error } = await deps.supabase.rpc("email_preferencias_ler", { p_email: email });
  if (error) console.error("email-descadastro: preferências não lidas", error.message);
  return (error ? null : data as Preferencias | null) ?? { ativo: false };
}

export async function tratarDescadastro(req: Request, deps: DepsDescadastro): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const conferir = deps.conferirToken ?? conferirDescadastro;
  const url = new URL(req.url);
  let email = url.searchParams.get("e") ?? "";
  let token = url.searchParams.get("t") ?? "";

  // O one-click do Gmail manda POST; alguns clientes repetem os campos no corpo.
  let form: FormData | null = null;
  if (req.method === "POST") {
    try {
      form = await req.formData();
      email = email || String(form.get("e") ?? "");
      token = token || String(form.get("t") ?? "");
    } catch {
      // corpo vazio é o normal no one-click
    }
  }

  if (!email || !token) {
    return pagina("Este link não vale mais", "Ele veio incompleto. Abra pelo e-mail mais recente que você recebeu.", false);
  }
  if (!(await conferir(email, token))) {
    return pagina(
      "Este link não vale mais",
      "O link não confere. Abra pelo e-mail mais recente que você recebeu ou fale com a Secretaria.",
      false,
    );
  }

  // GET = clique humano (ou robô): só mostra o botão. POST = o botão da página ou o one-click
  // RFC 8058 (`List-Unsubscribe=One-Click`), que descadastram na hora.
  // Página de preferências ligada para este endereço (28/12/2026): mesma regra, com uma chave por tipo.
  const acao = String(form?.get("acao") ?? "");
  if (req.method !== "POST") {
    const p = await lerPreferencias(deps, email);
    return p.ativo ? paginaPreferencias(email, p) : paginaConfirmar(email);
  }
  if (acao === "salvar") {
    const ligados = new Set(form!.getAll("recebe").map(String));
    const escolhas = Object.fromEntries(
      String(form!.get("tipos") ?? "").split(",").filter((t) => TIPOS[t]).map((t) => [t, ligados.has(t)]),
    );
    const { data, error } = await deps.supabase.rpc("email_preferencias_salvar", { p_email: email, p_escolhas: escolhas });
    if (error) throw new Error(`preferências não salvas: ${error.message}`);
    const p = (data as Preferencias | null) ?? { ativo: false };
    return p.ativo ? paginaPreferencias(email, p, "salvo") : paginaConfirmar(email);
  }

  // "Cancelar inscrição" no Gmail ou Outlook: desliga só o tipo do e-mail em que clicou (dono, 29/12/2026). E-mail antigo, sem o tipo, sai de tudo.
  const tipo = url.searchParams.get("tipo") ?? "";
  if (form?.get("List-Unsubscribe") && Object.hasOwn(TIPOS, tipo)) {
    const { data, error } = await deps.supabase.rpc("email_preferencia_desligar", { p_email: email, p_tipo: tipo });
    if (error) throw new Error(`preferência não desligada: ${error.message}`);
    if (data === true) return new Response(null, { status: 200, headers: corsHeaders });
  }

  // Idempotente: clicar duas vezes não gera erro nem linha duplicada.
  const { error: erroSupressao } = await deps.supabase.from("email_supressoes").upsert(
    {
      email: email.toLowerCase().trim(),
      motivo: "descadastro",
      // Como a pessoa saiu, para a tela "Quem não recebe" (29/12/2026).
      detalhe: acao === "sair" ? "botão Parar de receber tudo da página de preferências"
        : form?.get("List-Unsubscribe") ? "botão Cancelar inscrição do programa de e-mail" : "clique no link de descadastro",
    },
    { onConflict: "email", ignoreDuplicates: true },
  );
  if (erroSupressao) throw new Error(`descadastro: ${erroSupressao.message}`);
  if (acao === "sair") {
    const p = await lerPreferencias(deps, email);
    if (p.ativo) return paginaPreferencias(email, p, "saiu");
  }

  return pagina(
    "Pronto, seu e-mail foi descadastrado",
    `Não enviaremos mais novidades nem convites para <span class="email">${escaparHtml(email)}</span>. ` +
      "Avisos sobre o que você já tem em andamento com a gente continuam chegando normalmente.",
    true,
  );
}
