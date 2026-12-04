// Avisos dos testes A/B no sino (aba Principal) · 19/11/2026, pedido do usuário.
//
// O cron das 8h (Brasília) chama esta edge. Ela busca os números como a aba Testes A/B (GA4 pela
// mesma consulta da `mkt-ga4-relatorio`, CRM pela RPC `mkt_analytics_crm`), monta o detalhe com a
// MESMA conta da tela (`_shared/testeAbDetalhe.ts`) e manda para `mkt_testes_ab_avisar`, que grava
// só o que ainda não avisou e entrega a quem está em `mkt_testes_ab_aviso_destinatarios`.
// Corpo opcional `{ "resumo": true }`: manda o resumo fora da segunda (aviso de exemplo, conferência).
// Teste sem `plano` (03/12/2026): grava o plano uma vez, com pessoas e leads das páginas do teste nos 28 dias antes
// do início (mesma tabela de páginas do Analytics); página sem esse dado usa o próprio teste depois de 7 dias.
// Foto do teste encerrado (04/12/2026): no 1º dia depois do encerramento grava `mkt_testes_ab.foto` (as linhas do teste
// no GA4 e no CRM); até 30 dias depois do fim renova só reunião e matrícula; depois ninguém mexe. A aba lê a foto.
// Só lê GA4 e CRM e grava `plano` onde está vazio e a `foto`; não muda nenhum número ao vivo.
// Ver docs/Marketing — Analytics.md → "Avisos no sino".

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { tokenDaContaDeServico } from "../_shared/googleContaServico.ts";
import { juntarPaginas, type RespostaCrm, type RespostaGa4 } from "../_shared/mktAnalytics.ts";
import { planoDoTeste } from "../_shared/testeAb.ts";
import { dadoDasPaginas, diasDoTeste, fotoDoTeste, montarDetalhe, oQueFazerComAFoto, renovarFoto, type DetalheAb, type TesteAb } from "../_shared/testeAbDetalhe.ts";
import { consultarGa4, ESCOPO_GA4, validarPedido } from "../mkt-ga4-relatorio/ga4.ts";
import { guardadoNoBanco } from "../mkt-ga4-relatorio/guardado.ts";
import { avisosDoDia } from "./aviso.ts";

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const diaAntes = (dia: string, n: number) => new Date(Date.parse(`${dia}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);

/** Página nova (sem 28 dias de dado): o plano sai do próprio teste, com 7 dias ou mais. */
function planoDoProprio(t: TesteAb, d: DetalheAb, hoje: string) {
  const dias = diasDoTeste(t, hoje);
  if (dias < 7) return null;
  const pessoas = d.versoes.reduce((s, v) => s + v.pessoas, 0), leads = d.versoes.reduce((s, v) => s + v.leads, 0);
  return planoDoTeste(pessoas, leads, dias / 7, t.versoes.length);
}

/** Hoje e o dia da semana no fuso de Brasília (a tela usa a data local de quem abre). */
function hojeEmSp(): { hoje: string; segunda: boolean } {
  const agora = new Date();
  const hoje = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(agora);
  const dia = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short" }).format(agora);
  return { hoje, segunda: dia === "Mon" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ erro: "Método não permitido" }, 405);

  try {
    await exigirAcesso(req, { servico: true });
  } catch (e) {
    return respostaAcessoNegado(e, corsHeaders);
  }

  const corpo = await req.json().catch(() => ({}));
  const { hoje, segunda } = hojeEmSp();
  const resumo = segunda || corpo?.resumo === true;

  try {
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: testes, error: eTestes } = await supabase
      .from("mkt_testes_ab")
      .select("chave, nome, hipotese, situacao, versoes, paginas, inicio, fim, resultado, pesos, plano, foto, foto_em");
    if (eTestes) throw eTestes;
    const todos = (testes ?? []) as TesteAb[];
    const lista = todos.filter((t) => t.situacao === "rodando");
    const fotos = todos.filter((t) => oQueFazerComAFoto(t, hoje));
    if (!lista.length && !fotos.length) return json({ testes: 0, avisos: 0 });

    // Mesmo período da tela: do início do teste mais antigo (dos que rodam ou ainda mexem na foto) até hoje.
    const inicio = [...lista, ...fotos].reduce((m, t) => (t.inicio < m ? t.inicio : m), hoje);
    const { data: saTexto, error: eSa } = await supabase.rpc("_get_google_datamanager_sa");
    if (eSa) throw eSa;
    if (typeof saTexto !== "string" || !saTexto) return json({ erro: "Sem a chave do Google no vault" }, 503);
    const token = await tokenDaContaDeServico(JSON.parse(saTexto), ESCOPO_GA4);
    const ga4 = (await consultarGa4(token, validarPedido({ inicio, fim: hoje, site: null, detalhe: true }), guardadoNoBanco(supabase))) as unknown as RespostaGa4;
    const { data: crm, error: eCrm } = await supabase.rpc("mkt_analytics_crm", { p_inicio: inicio, p_fim: hoje, p_site: null });
    if (eCrm) throw eCrm;

    const detalhes = new Map(lista.map((t) => [t.chave, montarDetalhe(t, ga4, crm as RespostaCrm, hoje)]));

    const avisos = avisosDoDia(lista, detalhes, resumo, hoje);
    const { data: gravados, error: eAviso } = await supabase.rpc("mkt_testes_ab_avisar", { p_avisos: avisos });
    if (eAviso) throw eAviso;
    // Foto dos encerrados (depois dos avisos, que não podem esperar).
    const fotosGravadas: string[] = [];
    for (const t of fotos) {
      try {
        const foto = oQueFazerComAFoto(t, hoje) === "renovar" ? renovarFoto(t.foto!, crm as RespostaCrm) : fotoDoTeste(t.chave, ga4, crm as RespostaCrm);
        if (!foto) continue; // GA4 falhou ou teste sem ninguém: tenta amanhã, não congela vazio.
        const { error } = await supabase.from("mkt_testes_ab").update({ foto, foto_em: hoje }).eq("chave", t.chave).eq("situacao", "encerrado");
        if (error) throw error;
        fotosGravadas.push(t.chave);
      } catch (e) {
        console.error(`mkt-testes-ab-aviso: foto de ${t.chave}:`, (e as Error).message);
      }
    }
    // Plano de quem não tem (depois dos avisos, que não podem esperar): um teste por dia, porque a simulação pesa
    // na CPU da edge. 28 dias antes do início; sem dado, o próprio teste (7 dias ou mais).
    // Um por dia, revezando: um teste que ainda não tem dado não trava os outros.
    const semPlanos = lista.filter((x) => !x.plano);
    const semPlano = semPlanos.length ? semPlanos[Number(hoje.slice(8, 10)) % semPlanos.length] : undefined;
    let plano: TesteAb["plano"] = null;
    if (semPlano) {
      try {
        plano = await planoAntes(semPlano) ?? planoDoProprio(semPlano, detalhes.get(semPlano.chave)!, hoje);
        if (plano) {
          const { error } = await supabase.from("mkt_testes_ab").update({ plano }).eq("chave", semPlano.chave).is("plano", null);
          if (error) throw error;
        }
      } catch (e) {
        console.error(`mkt-testes-ab-aviso: plano de ${semPlano.chave}:`, (e as Error).message);
      }
    }
    async function planoAntes(t: TesteAb) {
      const fim = diaAntes(t.inicio, 1), inicioPre = diaAntes(t.inicio, 28);
      const g = (await consultarGa4(token, validarPedido({ inicio: inicioPre, fim, site: null, detalhe: false }), guardadoNoBanco(supabase))) as unknown as RespostaGa4;
      const { data: c, error } = await supabase.rpc("mkt_analytics_crm", { p_inicio: inicioPre, p_fim: fim, p_site: null });
      if (error) throw error;
      const d = dadoDasPaginas(t.paginas ?? [], juntarPaginas(g.por_pagina ?? [], (c as RespostaCrm)?.por_pagina ?? []));
      return planoDoTeste(d.pessoas, d.leads, 4, t.versoes.length);
    }
    return json({ testes: lista.length, avisos: avisos.length, novos: gravados, fotos: fotosGravadas, plano: semPlano ? { chave: semPlano.chave, gravado: !!plano } : null });
  } catch (e) {
    // O detalhe fica só no log: erro de JSON.parse da chave pode trazer um pedaço dela.
    console.error("mkt-testes-ab-aviso:", (e as Error).message);
    return json({ erro: "Não deu para conferir os testes agora." }, 502);
  }
});
