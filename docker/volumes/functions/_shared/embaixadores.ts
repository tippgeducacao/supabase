// Peças compartilhadas do Programa de Embaixadores (23/11/2026) — usadas por emb-acessos (a PPGVET
// convida e cria links) e emb-cadastro-publico (o embaixador se cadastra, confirma o e-mail e cria a
// senha). Token, hash e origem são os mesmos do Portal da IES (iesPortal.ts). Ver docs/Embaixadores.md.
export { emailValido, hashToken, novoToken, origemDoPortal } from "./iesPortal.ts";
import { emailDoPagamento } from "./embNotaFiscal.ts";
import { emailCurtoNaMoldura } from "./emailBuilder/naMoldura.ts";

/** Convite pessoal 7 dias; nova senha 1 hora; confirmar e-mail 7 dias. */
export const VALIDADE_CONVITE_MS = 7 * 24 * 60 * 60 * 1000;
export const VALIDADE_NOVA_SENHA_MS = 60 * 60 * 1000;
export const VALIDADE_CONFIRMAR_EMAIL_MS = 7 * 24 * 60 * 60 * 1000;

export type MotivoEmail = "convite" | "nova_senha" | "confirmar_email";

export const CAMINHO_DO_LINK: Record<MotivoEmail | "cadastro", string> = {
  cadastro: "/embaixador/cadastro",
  convite: "/embaixador/cadastro",
  nova_senha: "/embaixador/criar-senha",
  confirmar_email: "/embaixador/confirmar-email",
};

export const linkDoToken = (origem: string, motivo: MotivoEmail | "cadastro", token: string) =>
  `${origem}${CAMINHO_DO_LINK[motivo]}?c=${encodeURIComponent(token)}`;

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function emailDoEmbaixador(p: { nome: string; link: string; motivo: MotivoEmail }) {
  // Texto revisado e moldura A em 24/12/2026 (assunto até ~50 caracteres, sem travessão).
  const textos: Record<MotivoEmail, { assunto: string; titulo: string; corpo: string; botao: string; validade: string; motivo: string }> = {
    convite: {
      assunto: "Seu convite para o Programa de Embaixadores PPGVET",
      titulo: "Seu convite para o Programa de Embaixadores",
      corpo: "A PPGVET Educação convidou você para o <strong>Programa de Embaixadores</strong>. Pelo link abaixo, você preenche o seu cadastro, com a foto e a história que vão para a sua página, e cria a senha do seu painel.",
      botao: "Fazer meu cadastro",
      validade: "O link vale por 7 dias.",
      motivo: "Você recebeu porque a PPGVET convidou você para o Programa de Embaixadores.",
    },
    nova_senha: {
      assunto: "Crie uma nova senha do Painel do Embaixador",
      titulo: "Crie uma nova senha",
      corpo: "Recebemos um pedido para criar uma nova senha do Painel do Embaixador PPGVET.",
      botao: "Criar nova senha",
      validade: "O link vale por 1 hora.",
      motivo: "Você recebeu porque pediram uma nova senha do Painel do Embaixador para este e-mail.",
    },
    confirmar_email: {
      assunto: "Confirme o seu e-mail de embaixador PPGVET",
      titulo: "Confirme o seu e-mail",
      corpo: "Recebemos o seu cadastro no <strong>Programa de Embaixadores PPGVET</strong>. Confirme o seu e-mail pelo link abaixo. Depois disso, a equipe do programa segue com o contrato e a sua página.",
      botao: "Confirmar meu e-mail",
      validade: "O link vale por 7 dias.",
      motivo: "Você recebeu porque se cadastrou no Programa de Embaixadores PPGVET.",
    },
  };
  const t = textos[p.motivo];
  const { html, texto } = emailCurtoNaMoldura({
    nome: t.assunto, preheader: t.validade, motivo: t.motivo,
    rotulo: "Programa de Embaixadores", titulo: t.titulo,
    paragrafos: [`Olá, ${esc(p.nome)}.`, t.corpo],
    botao: { texto: t.botao, href: p.link },
    nota: `${t.validade} Se não foi você, ignore este e-mail.`,
  });
  return { assunto: t.assunto, html, texto };
}

/** Remetente: `EMB_REMETENTE_ID` (secret) → `avisos@contas.ppgvet.com.br` (avisos, conhecimento/email.md) → `comercial@` → `secretaria@` → o primeiro ativo. */
// deno-lint-ignore no-explicit-any
export async function remetenteDoPrograma(admin: any): Promise<string | null> {
  const fixo = Deno.env.get("EMB_REMETENTE_ID");
  if (fixo) return fixo;
  const { data } = await admin.from("email_remetentes").select("id, email_completo, criado_em")
    .eq("ativo", true).order("criado_em", { ascending: true });
  const lista = (data ?? []) as Array<{ id: string; email_completo: string | null }>;
  const comeca = (p: string) => lista.find((r) => (r.email_completo ?? "").toLowerCase().startsWith(p));
  const avisos = lista.find((r) => (r.email_completo ?? "").toLowerCase() === "avisos@contas.ppgvet.com.br");
  return (avisos ?? comeca("comercial@") ?? comeca("secretaria@") ?? lista[0])?.id ?? null;
}

/** Manda o e-mail pelo email-send (chave de serviço). Devolve se foi aceito; nunca lança. */
// deno-lint-ignore no-explicit-any
export async function enviarEmailDoEmbaixador(admin: any, p: {
  para: string; nome: string; link: string; motivo: MotivoEmail; chave: string;
}): Promise<boolean> {
  return await enviarEmailDoPrograma(admin, {
    para: p.para, nome: p.nome, ...emailDoEmbaixador(p), contexto: "emb_link", chave: p.chave,
  });
}

/** Aviso de pagamento ao embaixador (10/12/2026): nota recusada ou pagamento feito. Nunca lança. */
// deno-lint-ignore no-explicit-any
export async function enviarEmailDoPagamento(admin: any, p: {
  para: string; nome: string; mes: string; valor: number | string; situacao: "pago" | "recusada";
  motivo?: string | null; pagoEm?: string | null; origem: string; chave: string;
}): Promise<boolean> {
  const conteudo = emailDoPagamento({ ...p, link: `${p.origem}/embaixador/painel/financeiro` });
  return await enviarEmailDoPrograma(admin, { para: p.para, nome: p.nome, ...conteudo, contexto: "emb_pagamento", chave: p.chave });
}

// deno-lint-ignore no-explicit-any
async function enviarEmailDoPrograma(admin: any, p: {
  para: string; nome: string; assunto: string; html: string; texto: string; contexto: string; chave: string;
}): Promise<boolean> {
  try {
    const remetente = await remetenteDoPrograma(admin);
    if (!remetente) return false;
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/email-send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        remetente_id: remetente,
        destinatario_email: p.para,
        destinatario_nome: p.nome,
        assunto: p.assunto,
        corpo_html: p.html,
        corpo_texto: p.texto,
        contexto_tipo: p.contexto,
        idempotencia_key: `${p.contexto}:${p.chave}`,
      }),
    });
    if (!r.ok) console.error("[embaixadores] email-send", r.status, await r.text());
    return r.ok;
  } catch (e) {
    console.error("[embaixadores] email-send falhou", e);
    return false;
  }
}

/** IP de quem chamou (aceite do termo e da LGPD). Cloudflare na frente: cf-connecting-ip primeiro. */
export function ipDoPedido(req: Request): string | null {
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim();
  return /^[0-9a-f.:]{3,45}$/i.test(ip) ? ip : null;
}
