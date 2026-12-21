// WhatsApp da reunião para o embaixador (10/12/2026): convite (marcada/remarcada) e os mesmos
// lembretes que o indicado recebe. Lê emb_whatsapp_config, garante os modelos na Meta
// (cria se faltam; a reunião só sai com os dois dela APROVADOS) e manda pelo crm-whatsapp-send.
// Desde 14/12/2026 também garante o modelo do aviso de cadastro (emb_novo_indicado), que é enviado
// por cadastro.ts; a aprovação dele não segura os avisos de reunião, e vice-versa.
// Desde 15/12/2026, com wa_conexao_id na config, o aviso sai pela linha do WhatsApp Web (a do TI) como
// texto comum (linhaWeb.ts) e não espera modelo aprovado; os modelos continuam conferidos na Meta para
// a volta ao número oficial (wa_conexao_id = null).
// Desde 21/12/2026 avisa também o cancelamento (momento 'cancelada'), só pela linha Web.
// Ver docs/Embaixadores.md.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { type AvisoWhatsapp, mensagemDoAviso, modelosDoEmbaixador, modelosProntos, textoDoAviso } from "./avisoWhatsapp.ts";
import { modeloDoCadastro } from "./avisoCadastro.ts";
import { carregarLinhaWeb, enviarPelaLinha, type LinhaWeb } from "./linhaWeb.ts";

interface Config {
  ligado: boolean;
  wa_account_id: string;
  /** Linha do WhatsApp Web que envia (texto comum). Vazia/ausente = número oficial com modelo. */
  wa_conexao_id?: string | null;
  idioma: string;
  modelo_marcada: string;
  modelo_lembrete: string;
  /** Ausente enquanto a migration 20261214182121 não estiver aplicada: aí o modelo do cadastro fica de fora. */
  modelo_cadastro?: string | null;
  status_modelos: Record<string, string> | null;
  verificado_em: string | null;
}

const URL_BASE = () => Deno.env.get("SUPABASE_URL")!;
const CABECALHOS = () => ({
  Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
  "Content-Type": "application/json",
});
const MIN = 60_000;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- resposta livre das outras edges (crm-whatsapp-*, email-send)
export async function chamar(funcao: string, corpo: unknown): Promise<{ ok: boolean; status: number; dados: any }> {
  try {
    const r = await fetch(`${URL_BASE()}/functions/v1/${funcao}`, {
      method: "POST",
      headers: CABECALHOS(),
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(45000),
    });
    const dados = await r.json().catch(() => ({}));
    return { ok: r.ok, status: r.status, dados };
  } catch (e) {
    return { ok: false, status: 0, dados: { error: (e as Error)?.message ?? String(e) } };
  }
}

/** Todos os modelos do programa (reunião e, com a coluna no banco, o do cadastro). */
function modelosDaConfig(cfg: Config) {
  const reuniao = modelosDoEmbaixador({ marcada: cfg.modelo_marcada, lembrete: cfg.modelo_lembrete }, cfg.idioma);
  return cfg.modelo_cadastro ? [...reuniao, modeloDoCadastro(cfg.modelo_cadastro, cfg.idioma)] : reuniao;
}

/**
 * Confere os modelos na Meta (a cada 10 min até todos aprovarem; depois de 6 em 6 h) e cria o que
 * falta. Devolve o status de cada modelo: quem envia decide pelo(s) modelo(s) que usa.
 */
async function garantirModelos(admin: SupabaseClient, cfg: Config): Promise<Record<string, string>> {
  const atual = cfg.status_modelos ?? {};
  const modelos = modelosDaConfig(cfg);
  const todos = modelos.every((m) => atual[m.name] === "APPROVED");
  const idade = cfg.verificado_em ? Date.now() - new Date(cfg.verificado_em).getTime() : Infinity;
  if (idade < (todos ? 360 * MIN : 10 * MIN)) return atual;

  const lista = await chamar("crm-whatsapp-templates", { wa_account_id: cfg.wa_account_id, action: "list" });
  if (!lista.ok || !Array.isArray(lista.dados?.templates)) {
    console.error("[emb-avisos] modelos: lista falhou", lista.status, JSON.stringify(lista.dados).slice(0, 300));
    return atual;
  }
  const status: Record<string, string> = {};
  for (const m of modelos) {
    const achado = (lista.dados.templates as Array<{ name: string; language: string; status: string }>)
      .find((t) => t.name === m.name && t.language === m.language);
    if (achado) {
      status[m.name] = achado.status;
      continue;
    }
    const criado = await chamar("crm-whatsapp-templates", { wa_account_id: cfg.wa_account_id, action: "create", ...m });
    status[m.name] = criado.ok ? String(criado.dados?.status ?? "PENDING") : "ERRO_AO_CRIAR";
    if (criado.ok) console.log(`[emb-avisos] modelo ${m.name} enviado à Meta (${status[m.name]})`);
    else console.error(`[emb-avisos] modelo ${m.name} não criado`, criado.status, JSON.stringify(criado.dados).slice(0, 300));
  }
  const { error } = await admin.from("emb_whatsapp_config")
    .update({ status_modelos: status, verificado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() })
    .eq("id", 1);
  if (error) console.error("[emb-avisos] modelos: config não gravada", error.message);
  return status;
}

export async function avisosPorWhatsapp(admin: SupabaseClient, urlDaAgenda: string) {
  // "*": a tabela só tem configuração (nenhum segredo) e assim a edge segue funcionando se subir
  // antes da migration que criou modelo_cadastro.
  const { data: cfgRow, error: erroCfg } = await admin.from("emb_whatsapp_config").select("*").eq("id", 1).maybeSingle();
  if (erroCfg) {
    console.error("[emb-avisos] whatsapp: config", erroCfg.message);
    return { whatsapp: "sem_config" };
  }
  const cfg = cfgRow as Config | null;
  if (!cfg?.ligado) return { whatsapp: "desligado" };
  const nomes = { marcada: cfg.modelo_marcada, lembrete: cfg.modelo_lembrete };
  const status = await garantirModelos(admin, cfg);
  const porLinha = !!cfg.wa_conexao_id;
  if (!porLinha && !modelosProntos(status, nomes)) return { whatsapp: "modelos_em_analise" };

  const { data, error } = await admin.rpc("emb_avisos_whatsapp_pendentes");
  if (error) {
    console.error("[emb-avisos] whatsapp: pendentes", error.message);
    return { whatsapp: "erro_pendentes" };
  }
  const pendentes = (data ?? []) as AvisoWhatsapp[];
  if (!pendentes.length) return { whatsapp_pendentes: 0 };
  let linha: LinhaWeb | null = null;
  if (porLinha) {
    linha = await carregarLinhaWeb(admin, cfg.wa_conexao_id!);
    // Linha desligada ou sem token: ninguém gasta tentativa, fica para a próxima rodada.
    if (!linha) {
      console.error("[emb-avisos] whatsapp: linha web indisponível", cfg.wa_conexao_id);
      return { whatsapp: "linha_indisponivel", whatsapp_pendentes: pendentes.length };
    }
  }
  let enviados = 0;
  for (const a of pendentes) {
    // Cancelamento não tem modelo na Meta: só sai pela linha Web.
    if (a.momento === "cancelada" && !linha) continue;
    const chave = { agendamento_id: a.agendamento_id, data_agendamento: a.data_agendamento, momento: a.momento };
    const { data: ja } = await admin.from("emb_avisos_whatsapp").select("tentativas").match(chave).maybeSingle();
    const tentativas = ((ja as { tentativas?: number } | null)?.tentativas ?? 0) + 1;
    // Conta a tentativa ANTES de enviar: se a função morrer no meio, não repete para sempre.
    const { error: erroMarca } = await admin.from("emb_avisos_whatsapp")
      .upsert({ ...chave, embaixador_id: a.embaixador_id, tentativas }, { onConflict: "agendamento_id,data_agendamento,momento" });
    if (erroMarca) { console.error("[emb-avisos] whatsapp: marcar", erroMarca.message); continue; }

    if (linha) {
      const erro = await enviarPelaLinha(linha, a.whatsapp, textoDoAviso(a, nomes, urlDaAgenda));
      if (erro) {
        console.error("[emb-avisos] whatsapp: envio", a.agendamento_id, a.momento, erro);
        await admin.from("emb_avisos_whatsapp").update({ erro }).match(chave);
        continue;
      }
      await admin.from("emb_avisos_whatsapp").update({ enviado_em: new Date().toISOString(), erro: null }).match(chave);
      enviados += 1;
      continue;
    }

    const { modelo, parametros } = mensagemDoAviso(a, nomes, urlDaAgenda);
    const envio = await chamar("crm-whatsapp-send", {
      telefone: a.whatsapp,
      tipo: "template",
      template_name: modelo,
      template_lang: cfg.idioma,
      template_components: [{ type: "body", parameters: parametros.map((text) => ({ type: "text", text })) }],
      wa_account_id: cfg.wa_account_id,
      // Aviso de reunião é UTILITY: não passa pela trava de 24 h de marketing (igual ao lembrete do lead).
      forcar_template: true,
    });
    if (!envio.ok || envio.dados?.success === false || envio.dados?.error) {
      const erro = `${envio.status} ${JSON.stringify(envio.dados).slice(0, 300)}`;
      console.error("[emb-avisos] whatsapp: envio", a.agendamento_id, a.momento, erro);
      await admin.from("emb_avisos_whatsapp").update({ erro }).match(chave);
      continue;
    }
    await admin.from("emb_avisos_whatsapp").update({ enviado_em: new Date().toISOString(), erro: null }).match(chave);
    enviados += 1;
  }
  return { whatsapp_pendentes: pendentes.length, whatsapp_enviados: enviados };
}
