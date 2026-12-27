// Ideias comprovadas: o relatório da semana para o líder comercial · 27/12/2026, pedido do usuário.
//
// Toda segunda às 7h30 (Brasília) o cron (migration 20261227130100) chama esta edge com a chave de serviço.
// Ela lê a semana fechada e a anterior pela MESMA RPC do painel (`ideias_por_contexto`), soma com o MESMO
// código da tela (`_shared/ideiasContexto.ts`), pede à IA o texto (o que deu certo, o que não deu, o que
// não trouxe resultado, o que repetir, o que testar), grava em `ideias_relatorio_semanal` e avisa no sino
// quem está em `ideias_relatorio_destinatarios` (`ideias_relatorio_avisar`, uma vez por semana).
// Desde 27/12 o relatório também lê a semana por TEMPO DO LEAD (`ideias_por_faixa`), os motivos de
// agendamento lidos nas conversas (`ideias_gatilhos`) e o que o relatório anterior recomendou, para a IA
// dizer o que funciona em cada fase e se a recomendação da semana passada se sustentou.
// Quem vê o painel pode gerar pelo botão (corpo { semana_inicio?, refazer?, avisar? }); pelo botão o aviso
// só sai se `avisar` vier true.
// Ver docs/Dashboard Comercial.md → "Ideias comprovadas".

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { chaveAnthropic, pedirJson } from "../_shared/ideiasIa.ts";
import type { LinhaFaixa, LinhaGatilho, LinhaIdeia } from "../_shared/ideiasContexto.ts";
import {
  SCHEMA, SISTEMA, lerTexto, montarDados, montarPedido, semanaAnterior, semanaFechadaAntes, semanaQueComeca,
  type TextoRelatorio,
} from "./relatorio.ts";

const MODELO = Deno.env.get("IDEIAS_RELATORIO_MODEL") ?? "claude-opus-5-5";

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const hojeEmSp = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  let quem;
  try {
    // Cron (chave de serviço) ou quem vê o painel. IA paga: nunca sem login.
    quem = await exigirAcesso(req, { servico: true, usuario: true, rpcPermissao: "disp_atrib_pode_ver" });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const corpo = await req.json().catch(() => ({}));
  const semana = corpo?.semana_inicio ? semanaQueComeca(String(corpo.semana_inicio)) : semanaFechadaAntes(hojeEmSp());
  if (!semana) return json({ erro: "semana_inicio precisa ser uma segunda-feira (AAAA-MM-DD)." }, 400);
  const pessoa = quem.tipo === "usuario" ? quem.usuarioId : null;
  const avisar = pessoa ? corpo?.avisar === true : corpo?.avisar !== false;

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  try {
    const { data: existente, error: e0 } = await admin
      .from("ideias_relatorio_semanal").select("semana_inicio").eq("semana_inicio", semana.inicio).maybeSingle();
    if (e0) throw new Error(e0.message);
    if (existente && corpo?.refazer !== true) {
      if (avisar) await avisarSino(admin, semana.inicio);
      return json({ semana: semana.inicio, gerado: false, motivo: "já existe" });
    }

    const ant = semanaAnterior(semana);
    const [a, b, f, g, r] = await Promise.all([
      admin.rpc("ideias_por_contexto", { p_de: semana.inicio, p_ate: semana.fim }),
      admin.rpc("ideias_por_contexto", { p_de: ant.inicio, p_ate: ant.fim }),
      admin.rpc("ideias_por_faixa", { p_de: semana.inicio, p_ate: semana.fim }),
      admin.rpc("ideias_gatilhos", { p_de: semana.inicio, p_ate: semana.fim }),
      admin.from("ideias_relatorio_semanal").select("texto").eq("semana_inicio", ant.inicio).maybeSingle(),
    ]);
    if (a.error) throw new Error(a.error.message);
    if (b.error) throw new Error(b.error.message);
    // Tempo do lead, motivos e a semana anterior enriquecem; se falharem, o relatório sai sem eles.
    if (f.error) console.error("ideias-relatorio-semanal: por faixa", f.error.message);
    if (g.error) console.error("ideias-relatorio-semanal: gatilhos", g.error.message);
    if (r.error) console.error("ideias-relatorio-semanal: relatório anterior", r.error.message);
    const dados = montarDados(semana, (a.data ?? []) as LinhaIdeia[], (b.data ?? []) as LinhaIdeia[], {
      faixas: f.error ? [] : (f.data ?? []) as LinhaFaixa[],
      gatilhos: g.error ? [] : (g.data ?? []) as LinhaGatilho[],
      textoAnterior: r.error ? undefined : ((r.data as { texto?: TextoRelatorio } | null)?.texto ?? null),
    });
    if (dados.total.leads === 0) return json({ semana: semana.inicio, gerado: false, motivo: "semana sem disparo" });

    const apiKey = await chaveAnthropic(admin);
    const bruto = await pedirJson<Record<string, unknown>>({
      apiKey, modelo: MODELO, sistema: SISTEMA, pedido: montarPedido(dados), schema: SCHEMA,
      maxTokens: 6000, esforco: "medium", timeoutMs: 85_000,
    });
    const texto = lerTexto(bruto);

    const { error: e1 } = await admin.from("ideias_relatorio_semanal").upsert({
      semana_inicio: semana.inicio, semana_fim: semana.fim, dados, texto, modelo: MODELO,
      gerado_em: new Date().toISOString(), gerado_por: pessoa,
      // Refeito: o aviso já dado continua dado (não manda de novo no sino).
      ...(existente ? {} : { avisado_em: null }),
    }, { onConflict: "semana_inicio" });
    if (e1) throw new Error(e1.message);

    const avisados = avisar ? await avisarSino(admin, semana.inicio, texto.titulo, texto.resumo) : 0;
    return json({ semana: semana.inicio, gerado: true, avisados });
  } catch (e) {
    console.error("ideias-relatorio-semanal:", (e as Error).message);
    return json({ erro: "Não deu para gerar o relatório agora." }, 422);
  }
});

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function avisarSino(admin: any, semana: string, titulo?: string, resumo?: string): Promise<number> {
  let t = titulo, r = resumo;
  if (!t) {
    const { data } = await admin.from("ideias_relatorio_semanal").select("texto").eq("semana_inicio", semana).maybeSingle();
    const texto = (data as { texto?: { titulo?: string; resumo?: string } } | null)?.texto;
    t = texto?.titulo ?? "Relatório da semana";
    r = texto?.resumo ?? "";
  }
  const { data, error } = await admin.rpc("ideias_relatorio_avisar", {
    p_semana: semana, p_titulo: `Ideias comprovadas: ${t}`, p_corpo: r || "O relatório da semana está pronto.",
  });
  if (error) {
    console.error("ideias-relatorio-semanal: aviso", error.message);
    return 0;
  }
  return Number(data ?? 0);
}
