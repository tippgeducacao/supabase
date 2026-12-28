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

/** Moldura das páginas do descadastro, no visual da marca (magenta, botão teal, Montserrat/Arial). */
function moldura(titulo: string, miolo: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${titulo}</title></head>
<body style="margin:0;font-family:Montserrat,Arial,Helvetica,sans-serif;background:#f9fafb;color:#1f2937;
display:flex;align-items:center;justify-content:center;min-height:100vh;padding:16px;box-sizing:border-box">
<main style="background:#fff;border:1px solid #e5e7eb;border-top:4px solid #D24BA8;border-radius:12px;padding:32px 24px;
max-width:440px;width:100%;text-align:center;box-sizing:border-box">
${miolo}
</main></body></html>`;
}

export function pagina(titulo: string, mensagem: string, sucesso: boolean): Response {
  const cor = sucesso ? "#D24BA8" : "#b45309";
  return new Response(
    moldura(titulo, `<h1 style="margin:0 0 12px;font-size:20px;color:${cor}">${titulo}</h1>
<p style="margin:0;font-size:15px;color:#4b5563;line-height:1.5">${mensagem}</p>`),
    { status: sucesso ? 200 : 400, headers: CABECALHOS_HTML },
  );
}

/**
 * Página do clique no link (GET): só PERGUNTA. Antivírus e prévia de link abrem o GET sozinhos;
 * descadastrar ali tirava da lista quem nunca pediu (24/12/2026). O botão manda POST para a
 * mesma URL (com `e` e `t`), que é quem descadastra.
 */
export function paginaConfirmar(email: string): Response {
  return new Response(
    moldura("Confirmar descadastro", `<h1 style="margin:0 0 12px;font-size:20px;color:#D24BA8">Quer parar de receber nossos e-mails?</h1>
<p style="margin:0 0 24px;font-size:15px;color:#4b5563;line-height:1.5">Você deixa de receber as nossas novidades e os nossos convites em
<strong>${escaparHtml(email)}</strong>. Avisos sobre o que você já tem em andamento com a gente continuam chegando.</p>
<form method="post">
<button type="submit" name="confirmar" value="1" style="background:#00857C;color:#fff;border:0;border-radius:8px;
padding:14px 24px;font:600 16px Montserrat,Arial,Helvetica,sans-serif;cursor:pointer;width:100%;max-width:320px">Confirmar descadastro</button>
</form>
<p style="margin:16px 0 0;font-size:13px;color:#6b7280">Mudou de ideia? É só fechar esta página.</p>`),
    { status: 200, headers: CABECALHOS_HTML },
  );
}

// ---------------------------------------------------------------- preferências (28/12/2026)

/** Os tipos do banco (`email_preferencias.tipo`) e o que a pessoa lê. */
const TIPOS: Record<string, { nome: string; apoio: string; podcast?: true }> = {
  maisrumen: { nome: "Mais Rúmen", apoio: "O episódio novo, quando sai.", podcast: true },
  oaviario: { nome: "O Aviário", apoio: "O episódio novo, quando sai.", podcast: true },
  suinocast: { nome: "SuinoCast", apoio: "O episódio novo, quando sai.", podcast: true },
  petfood: { nome: "Pet Food", apoio: "O episódio novo, quando sai.", podcast: true },
  aulas: { nome: "Aulas e eventos gratuitos", apoio: "Convites para as aulas ao vivo." },
  novidades: { nome: "Novidades das pós", apoio: "Turmas novas, condições e a Escola de Especialização." },
  consultor: { nome: "Contato do consultor", apoio: "E-mails sobre a pós que você pediu para conhecer. Volta sozinho se você se cadastrar de novo." },
};

export interface Preferencias {
  ativo: boolean;
  bloqueio?: string | null;
  tipos?: Array<{ tipo: string; recebe: boolean }> | null;
}

const CSS_PREFERENCIAS = `*{box-sizing:border-box}
body{margin:0;background:#F2ECF1;color:#3D3541;font:400 16px/1.5 Montserrat,"Segoe UI",Arial,Helvetica,sans-serif;padding:28px 16px 40px}
main{max-width:520px;margin:0 auto}
.logo{display:block;width:172px;height:auto;margin:0 auto 22px}
.cartao{background:#fff;border-radius:22px;padding:26px 22px;box-shadow:0 14px 40px rgba(43,17,41,.1)}
h1{margin:0;font-size:24px;line-height:1.25;font-weight:700;color:#241A26;text-wrap:balance}
h2{margin:26px 0 2px;font-size:16px;font-weight:700;color:#241A26}
p{margin:8px 0 0;font-size:15px}.email{font-weight:600;overflow-wrap:anywhere}
.aviso{margin:16px 0 0;padding:12px 14px;border-radius:12px;background:#E3F3F1;color:#005049;font-weight:600}
.aviso.alerta{background:#FFF3DF;color:#6B4300}
ul{list-style:none;margin:0;padding:0}li{border-bottom:1px solid #ECE3EA}
label{display:flex;align-items:center;gap:16px;padding:14px 0;cursor:pointer}
label span{flex:1;min-width:0}label b{display:block;font-weight:600;color:#241A26}label small{display:block;font-size:14px;color:#5E5662}
input[type=checkbox]{appearance:none;-webkit-appearance:none;flex:none;margin:0;width:50px;height:30px;border-radius:15px;background:#8A8090;position:relative;cursor:pointer;transition:background .15s}
input[type=checkbox]::after{content:"";position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;transition:transform .15s}
input[type=checkbox]:checked{background:#00857C}input[type=checkbox]:checked::after{transform:translateX(20px)}
:focus-visible{outline:3px solid #D24BA8;outline-offset:3px}
button{display:block;width:100%;min-height:50px;margin:22px 0 0;border-radius:12px;font:600 16px Montserrat,"Segoe UI",Arial,Helvetica,sans-serif;cursor:pointer;border:0;background:#00857C;color:#fff}
button.sair{margin-top:12px;background:#fff;color:#3D3541;border:1px solid #B9ABB7}
a{color:#A8327F;font-weight:600;text-underline-offset:3px}.links li{padding:12px 0}.links li:last-child{border:0}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}`;

/** A página do link do rodapé: uma chave por tipo, "Salvar escolhas" e "Parar de receber tudo". Sem script. */
export function paginaPreferencias(email: string, p: Preferencias, aviso?: "salvo" | "saiu"): Response {
  const tipos = (p.tipos ?? []).filter((t) => TIPOS[t.tipo]);
  const chave = (t: { tipo: string; recebe: boolean }) =>
    `<li><label><span><b>${TIPOS[t.tipo].nome}</b><small>${TIPOS[t.tipo].apoio}</small></span>` +
    `<input type="checkbox" role="switch" name="recebe" value="${t.tipo}"${t.recebe ? " checked" : ""}></label></li>`;
  const lista = (titulo: string, itens: typeof tipos) =>
    itens.length ? `<h2>${titulo}</h2><ul>${itens.map(chave).join("")}</ul>` : "";
  const bloqueado = p.bloqueio && p.bloqueio !== "descadastro";
  const texto = bloqueado
    ? "Os e-mails de novidades para este endereço estão pausados, porque uma mensagem voltou ou foi marcada como spam."
    : aviso === "saiu" || (p.bloqueio === "descadastro")
    ? "Você não recebe mais as nossas novidades. Para voltar, ligue o que quiser e salve."
    : aviso === "salvo" ? "Pronto, suas escolhas foram salvas." : "";

  return new Response(
    `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">
<title>Preferências de e-mail | PPGVET</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700&display=swap">
<style>${CSS_PREFERENCIAS}</style></head>
<body><main>
<img class="logo" src="https://midia.ppgvet.com.br/images/marca/v1/ppgvet-cor.png" alt="PPGVET" width="172" height="34">
<div class="cartao">
<h1>Escolha o que você quer receber</h1>
<p>E-mails da PPGVET para <span class="email">${escaparHtml(email)}</span></p>
${texto ? `<p class="aviso${bloqueado ? " alerta" : ""}" role="status">${texto}</p>` : ""}
<form method="post">
<input type="hidden" name="tipos" value="${tipos.map((t) => t.tipo).join(",")}">
${lista("Podcasts", tipos.filter((t) => TIPOS[t.tipo].podcast))}
${lista("PPGVET", tipos.filter((t) => !TIPOS[t.tipo].podcast))}
<button type="submit" name="acao" value="salvar">Salvar escolhas</button>
<button type="submit" name="acao" value="sair" class="sair">Parar de receber tudo</button>
</form>
<p style="margin-top:18px">Avisos de conta, matrícula, pagamento e TCC continuam chegando.</p>
<h2>Em outros lugares</h2>
<ul class="links">
<li><a href="https://links.ppgvet.com.br/podcasts">Receber outro podcast</a></li>
<li><a href="https://centraldetalentos.ppgvet.com.br/plataforma?aba=config">Vagas da Central de Talentos</a></li>
<li><a href="https://academy.ppgvet.com.br/conta?aba=notificacoes">Avisos da PPGVET Academy</a></li>
</ul>
</div></main></body></html>`,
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
    return pagina("Link inválido", "Faltam dados no link de descadastro.", false);
  }
  if (!(await conferir(email, token))) {
    return pagina(
      "Link inválido",
      "Este link de descadastro não confere. Peça um novo e-mail ou fale com a Secretaria.",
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

  // Idempotente: clicar duas vezes não gera erro nem linha duplicada.
  const { error: erroSupressao } = await deps.supabase.from("email_supressoes").upsert(
    {
      email: email.toLowerCase().trim(),
      motivo: "descadastro",
      detalhe: "clique no link de descadastro",
    },
    { onConflict: "email", ignoreDuplicates: true },
  );
  if (erroSupressao) throw new Error(`descadastro: ${erroSupressao.message}`);
  if (acao === "sair") {
    const p = await lerPreferencias(deps, email);
    if (p.ativo) return paginaPreferencias(email, p, "saiu");
  }

  return pagina(
    "Pronto, você foi descadastrado",
    `Não enviaremos mais novidades nem convites para <strong>${escaparHtml(email)}</strong>. ` +
      "Avisos sobre o que você já tem em andamento com a gente continuam chegando normalmente.",
    true,
  );
}
