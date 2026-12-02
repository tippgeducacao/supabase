// mkt-newsletter-blog — newsletter semanal do blog (pedido do usuário, 02/12/2026).
// O cron de segunda às 8h (São Paulo) chama esta função com o segredo do cron do Marketing. Ela:
//   1. lê a edição em https://blog.ppgvet.com.br/newsletter-semana.json (5 mais lidos da semana,
//      completando com os mais novos, e a pós de cada categoria);
//   2. copia os inscritos do segmento do CRM "NewsLetter PPGVET" (onde o formulário do blog põe o lead)
//      para o segmento estático de e-mail "Newsletter Blog PPGVET (automático)";
//   3. cria um modelo novo da semana (uso marketing) e agenda a campanha para agora.
// Daí o email-campaign-dispatcher (a cada minuto) envia com supressão, descadastro, UTM e cota.
// `{"teste_para":"<email>"}` manda a mesma edição só para esse endereço (segmento "(teste)").
// Mapa: docs/E-mail e Caixas.md → "Newsletter do blog".
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { normalizarContatosSegmentoEmail } from "../_shared/emailSegmentos.ts";
import { assuntoDaEdicao, htmlDaEdicao, nomeDaEdicao, postsDoBlog, textoDaEdicao } from "./edicao.ts";

const EDICAO_URL = "https://blog.ppgvet.com.br/newsletter-semana.json";
const SEGMENTO_CRM = "NewsLetter PPGVET";
// Domínio próprio da newsletter (02/12/2026): o email.ppgeducacao.com tem reputação baixa no Gmail.
const REMETENTE = "blog@news.ppgvet.com.br";
const SEGMENTO_EMAIL = "Newsletter Blog PPGVET (automático)";
const SEGMENTO_TESTE = "Newsletter Blog PPGVET (teste)";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, erro: "Método não permitido" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  let quem: string | null = null;
  const segredoCron = req.headers.get("x-mkt-grupos-cron");
  if (segredoCron) {
    const { data, error } = await admin.rpc("mkt_grupos_validar_cron", { p_segredo: segredoCron });
    if (error || data !== true) return json({ ok: false, erro: "Não autorizado" }, 401);
  } else {
    try {
      const c = await exigirAcesso(req, { usuario: true, rpcPermissao: "is_marketing_user" });
      quem = c.tipo === "usuario" ? c.usuarioId : null;
    } catch (e) {
      return respostaAcessoNegado(e, corsHeaders);
    }
  }

  const corpo = await req.json().catch(() => ({})) as { teste_para?: unknown };
  const testePara = typeof corpo.teste_para === "string" ? corpo.teste_para.trim().toLowerCase() : null;
  if (testePara !== null && !EMAIL.test(testePara)) return json({ ok: false, erro: "E-mail de teste inválido" }, 400);

  try {
    // 1) A edição da semana.
    const r = await fetch(EDICAO_URL, { signal: AbortSignal.timeout(30000), headers: { "user-agent": "PPGVET-newsletter-bot" } });
    if (!r.ok) throw new Error(`O blog não entregou a edição (HTTP ${r.status}).`);
    const posts = postsDoBlog(await r.json());
    if (!posts.length) throw new Error("A edição da semana veio sem posts; nada foi agendado.");

    // 2) Destinatários.
    let contatos: { email: string; nome: string | null }[];
    if (testePara) {
      contatos = [{ email: testePara, nome: null }];
    } else {
      const { data: seg, error: e1 } = await admin.from("crm_segmentos").select("id").eq("nome", SEGMENTO_CRM).maybeSingle();
      if (e1 || !seg) throw new Error(`Segmento do CRM "${SEGMENTO_CRM}" não encontrado.`);
      // O PostgREST entrega no máximo 1.000 linhas por resposta: página a página, pela chave.
      const brutos: unknown[] = [];
      for (let inicio = 0; ; inicio += 1000) {
        const { data: linhas, error: e2 } = await admin.from("crm_lead_segmentos")
          .select("lead_id,leads(email,nome)").eq("segmento_id", seg.id)
          .order("lead_id", { ascending: true }).range(inicio, inicio + 999);
        if (e2 || !Array.isArray(linhas)) throw new Error("Não foi possível ler os inscritos da newsletter.");
        brutos.push(...linhas.map((l: { leads: unknown }) => l.leads).filter(Boolean));
        if (linhas.length < 1000) break;
      }
      contatos = normalizarContatosSegmentoEmail(brutos).map(({ email, nome }) => ({ email, nome }));
      if (!contatos.length) throw new Error("A newsletter não tem inscritos; nada foi agendado.");
    }

    const nomeSegmento = testePara ? SEGMENTO_TESTE : SEGMENTO_EMAIL;
    const { data: existente } = await admin.from("email_segmentos").select("id").eq("nome", nomeSegmento).maybeSingle();
    const dadosSegmento = {
      nome: nomeSegmento,
      descricao: "Inscritos da newsletter do blog (segmento do CRM \"NewsLetter PPGVET\"), atualizado pela edge mkt-newsletter-blog a cada envio.",
      tipo: "estatico",
      contatos_estaticos: contatos,
      contagem_atual: contatos.length,
    };
    const { data: segmento, error: e3 } = existente
      ? await admin.from("email_segmentos").update(dadosSegmento).eq("id", existente.id).select("id").single()
      : await admin.from("email_segmentos").insert({ ...dadosSegmento, criado_por: quem }).select("id").single();
    if (e3 || !segmento) throw new Error("Não foi possível atualizar o segmento de e-mail da newsletter.");

    // 3) Modelo da semana e campanha.
    const { data: rem, error: e4 } = await admin.from("email_remetentes").select("id")
      .eq("email_completo", REMETENTE).eq("ativo", true).maybeSingle();
    if (e4 || !rem) throw new Error(`Remetente ${REMETENTE} não encontrado ou inativo.`);
    const nome = nomeDaEdicao(new Date()) + (testePara ? " (teste)" : "");
    const { data: modelo, error: e5 } = await admin.from("email_templates").insert({
      nome,
      // Teste com a hora no assunto: com o mesmo assunto o Gmail junta na conversa dos testes antigos.
      assunto: testePara
        ? `[Teste ${new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date())}] ${assuntoDaEdicao(posts)}`
        : assuntoDaEdicao(posts), corpo_html: htmlDaEdicao(posts), corpo_texto: textoDaEdicao(posts),
      remetente_id: rem.id, uso: "marketing", ativo: true,
    }).select("id").single();
    if (e5 || !modelo) throw new Error("Não foi possível criar o modelo da semana.");
    const { data: campanha, error: e6 } = await admin.from("email_campanhas").insert({
      nome, segmento_id: segmento.id, template_id: modelo.id, remetente_id: rem.id,
      status: "agendada", agendada_para: new Date().toISOString(), total_destinatarios: contatos.length, criada_por: quem,
    }).select("id").single();
    if (e6 || !campanha) throw new Error("Não foi possível agendar a campanha da semana.");

    return json({ ok: true, campanha_id: campanha.id, destinatarios: contatos.length, posts: posts.length, teste: !!testePara });
  } catch (e) {
    return json({ ok: false, erro: e instanceof Error ? e.message : String(e) }, 500);
  }
});
