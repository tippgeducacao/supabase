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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ClienteSupabase = any;

export interface DepsDescadastro {
  supabase: ClienteSupabase;
  /** Injetada nos testes; em produção confere o HMAC de verdade. */
  conferirToken?: (email: string, token: string) => Promise<boolean>;
}

export async function tratarDescadastro(req: Request, deps: DepsDescadastro): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const conferir = deps.conferirToken ?? conferirDescadastro;
  const url = new URL(req.url);
  let email = url.searchParams.get("e") ?? "";
  let token = url.searchParams.get("t") ?? "";

  // O one-click do Gmail manda POST; alguns clientes repetem os campos no corpo.
  if (req.method === "POST" && (!email || !token)) {
    try {
      const form = await req.formData();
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
  if (req.method !== "POST") return paginaConfirmar(email);

  // Idempotente: clicar duas vezes não gera erro nem linha duplicada.
  await deps.supabase.from("email_supressoes").upsert(
    {
      email: email.toLowerCase().trim(),
      motivo: "descadastro",
      detalhe: "clique no link de descadastro",
    },
    { onConflict: "email", ignoreDuplicates: true },
  );

  return pagina(
    "Pronto, você foi descadastrado",
    `Não enviaremos mais novidades nem convites para <strong>${escaparHtml(email)}</strong>. ` +
      "Avisos sobre o que você já tem em andamento com a gente continuam chegando normalmente.",
    true,
  );
}
