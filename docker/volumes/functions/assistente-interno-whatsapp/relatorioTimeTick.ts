// Tick do Relatório do time comercial (cron `assistente-relatorio-time-tick`, a cada 5 min,
// `?cron=relatorio_time`). A régua mora em relatorioTime.ts; aqui só banco, IA, PDF e envio.
// Desenho refeito depois de DUAS revisões adversariais em 28/11/2026 (docs/Gestão Comercial.md).
//
// Cada rodada, para cada relatório do dia (janelasDoDia):
//   · antes da janela: nada.
//   · depois do fim da janela: fecha o que ficou pendurado ("enviando" vira incerto) e avisa o
//     TI do que não saiu (relatório não gerado, envio que falhou). Dono ligado depois da janela
//     não gera aviso: ele simplesmente começa a receber no próximo relatório.
//   · dentro da janela:
//       1. garante a linha em comercial_relatorios_time (UNIQUE tipo + período);
//       2. linha mexida ANTES da janela de hoje (um &gerar de véspera, o semanal gerado de manhã)
//          volta a pendente com as tentativas zeradas: foto velha não sai e tentativa velha não conta;
//       3. pendente / erro / gerando vencido → GERA e para por aqui. A rodada que gera NÃO envia:
//          o worker da edge é reciclado a cada ~5 min e o Kong corta o pedido em ~60 s;
//          4 tentativas → desiste e avisa o TI;
//       4. gerado / enviado e no horário de envio → envia a cada dono que ainda não recebeu.
//   Envio por dono (comercial_relatorio_time_envios), UMA mensagem (o PDF com o resumo na
//   legenda), direto na Uazapi e SEM repetição automática dentro do pedido:
//     2xx → ok;
//     4xx ou rede que nem conectou → falhou (não saiu): tenta de novo a cada rodada até o fim da
//       janela; na 3ª falha avisa o TI;
//     5xx, tempo esgotado, rede depois de conectar, ou "enviando" com mais de 3 min (a rodada caiu
//       no meio) → incerto: PODE ter saído, nunca repete sozinho, avisa o TI.
//   Aviso ao TI (comercial_relatorio_time_alertas): um por relatório E problema, pela linha do
//   assistente e, se ela não entregar a ninguém, pela linha do TI; não chegou a ninguém → tenta
//   de novo na próxima rodada.
//
// Manual (mesmo segredo do cron):
//   &gerar=1&tipo=…&de=…&ate=…[&refazer=1]  gera e guarda. Dentro da janela do dia, a foto vale e
//                                            sai pelo cron. &refazer recusa se o envio já começou.
//   &teste=1&id=<relatório>&para=<canon>      manda só para esse dono, marcado TESTE, sem registro.
//   &reenviar=1&id=<relatório>&para=<canon>   reenvio OFICIAL a um dono (depois de conferir que um
//                                            "incerto"/"falhou" não chegou), fora da janela inclusive.
//   &previa=1[&hoje=AAAA-MM-DD&minuto=N]       janelas, devidos e quem recebe (hoje/minuto SÓ aqui).
import { toPublicUrl } from "../_shared/waMediaInbound.ts";
import { carregarLinha, carregarLinhaDe, enviarDocumento, enviarTexto, type LinhaWa } from "./wa.ts";
import { logMensagem } from "./db.ts";
import { destinatarios as destinatariosDoTi } from "./alertaIaTick.ts";
import { juntarDestinatarios } from "./relatorioTimeDestinatarios.ts";
import {
  classificarEnvio, criadoEmDasMetas, hhmm, janelasDoDia, montarQuadro, montarSnapshot, nomeArquivoPdf, periodoAnterior, periodoValido, relatoriosDevidos, textoAlerta,
  textoWhatsapp, URL_APP_RELATORIO, type JanelaRelatorio, type PeriodoRelatorio, type ResultadoEnvio,
  type SnapshotRelatorio, type TextosIa, type TipoRelatorio,
} from "./relatorioTime.ts";
import { renderRelatorioPdf } from "./relatorioTimePdf.ts";
import { escreverTextos } from "./relatorioTimeIa.ts";

const BUCKET = "relatorio-time-comercial";
const TABELA = "comercial_relatorios_time";
const ENVIOS = "comercial_relatorio_time_envios";
const ALERTAS = "comercial_relatorio_time_alertas";
const MAX_TENTATIVAS = 4;
/** Na 3ª falha seguida o TI é avisado; o envio continua tentando até o fim da janela. */
const AVISA_NA_FALHA = 3;
/** Rodada presa em "gerando" (worker reciclado no meio) é retomada depois disto. */
const GERANDO_VENCE_MS = 10 * 60 * 1000;
/** "enviando" mais velho que isto = a rodada caiu no meio do envio: incerto. */
const ENVIANDO_VENCE_MS = 3 * 60 * 1000;
/** O link do PDF: a Uazapi baixa na hora do envio. Uma hora basta (o documento é nominal). */
const LINK_PDF_SEGUNDOS = 3600;
/** Teto do envio do PDF (a Uazapi baixa o arquivo e responde; o padrão do adapter é 20 s). */
const ENVIO_TIMEOUT_MS = 25_000;

// deno-lint-ignore no-explicit-any
type Admin = any;

interface Linha {
  id: string;
  tipo: TipoRelatorio;
  periodo_de: string;
  periodo_ate: string;
  status: "pendente" | "gerando" | "gerado" | "enviado" | "erro";
  tentativas: number;
  reivindicado_em: string | null;
  dados: SnapshotRelatorio | null;
  ia: TextosIa | null;
  pdf_path: string | null;
  erro: string | null;
  gerado_em: string | null;
  atualizado_em: string;
}

interface Envio { canon: string; nome: string | null; estado: "enviando" | "ok" | "falhou" | "incerto"; tentativas: number; erro: string | null; atualizado_em: string }
interface Dono { canon: string; nome: string | null; profile_id: string | null }

const COLS = "id, tipo, periodo_de, periodo_ate, status, tentativas, reivindicado_em, dados, ia, pdf_path, erro, gerado_em, atualizado_em";

/** Data e minuto do dia em Brasília (UTC-3, sem horário de verão desde 2019). */
function agoraSP(ms: number): { hoje: string; minuto: number } {
  const d = new Date(ms - 3 * 3600 * 1000);
  return { hoje: d.toISOString().slice(0, 10), minuto: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
/** O instante de "hoje às HH:MM" em Brasília. */
function instanteSP(hoje: string, minuto: number): number {
  return Date.parse(`${hoje}T${hhmm(minuto)}:00-03:00`);
}
const msg = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 400);

async function garantirLinha(admin: Admin, p: PeriodoRelatorio): Promise<Linha> {
  const { error } = await admin.from(TABELA)
    .upsert({ tipo: p.tipo, periodo_de: p.de, periodo_ate: p.ate }, { onConflict: "tipo,periodo_de,periodo_ate", ignoreDuplicates: true });
  if (error) throw new Error(`${TABELA}: ${error.message}`);
  const { data, error: e2 } = await admin.from(TABELA).select(COLS)
    .eq("tipo", p.tipo).eq("periodo_de", p.de).eq("periodo_ate", p.ate).single();
  if (e2) throw new Error(`${TABELA}: ${e2.message}`);
  return data as Linha;
}

/** Reivindica a geração (UPDATE condicional): duas rodadas simultâneas não geram o mesmo relatório. */
async function reivindicar(admin: Admin, l: Linha): Promise<boolean> {
  const vence = new Date(Date.now() - GERANDO_VENCE_MS).toISOString();
  const { data, error } = await admin.from(TABELA)
    .update({ status: "gerando", reivindicado_em: new Date().toISOString(), tentativas: l.tentativas + 1, atualizado_em: new Date().toISOString() })
    .eq("id", l.id).eq("tentativas", l.tentativas)
    .or(`status.in.(pendente,erro),and(status.eq.gerando,reivindicado_em.lt.${vence})`)
    .select("id");
  if (error) throw new Error(`reivindicar: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Um diretor ativo entre os donos do assistente: é "como" quem as funções da planilha rodam. */
export async function diretorDono(admin: Admin): Promise<string> {
  const { data: donos, error } = await admin.from("assistente_donos").select("profile_id")
    .eq("ativo", true).not("profile_id", "is", null).order("criado_em");
  if (error) throw new Error(`assistente_donos: ${error.message}`);
  const ids = ((donos ?? []) as Array<{ profile_id: string }>).map((d) => d.profile_id);
  if (!ids.length) throw new Error("o assistente não tem dono com perfil vinculado");
  const { data: perfis, error: e2 } = await admin.from("profiles").select("id")
    .in("id", ids).eq("ativo", true).in("user_type", ["diretor", "admin"]);
  if (e2) throw new Error(`profiles: ${e2.message}`);
  const validos = new Set(((perfis ?? []) as Array<{ id: string }>).map((p) => p.id));
  const id = ids.find((x) => validos.has(x));
  if (!id) throw new Error("nenhum dono do assistente é diretor ativo (precisa para ler as métricas)");
  return id;
}

async function lerDados(admin: Admin, como: string, de: string, ate: string): Promise<unknown> {
  // O PostgREST corta em 8 s (o SET statement_timeout da função não rearma o relógio). A 1ª leitura
  // do dia pode vir de disco frio (12,3 s medidos em 28/11/2026, 1,5 s quente): a 2ª pega o cache.
  let ultimo: unknown = null;
  for (let i = 0; i < 2; i++) {
    const { data, error } = await admin.rpc("comercial_relatorio_time_dados", { p_como: como, p_de: de, p_ate: ate });
    if (!error) return data;
    ultimo = error;
  }
  throw new Error(`comercial_relatorio_time_dados: ${(ultimo as { message?: string })?.message ?? ultimo}`);
}

/**
 * jsPDF só é carregado aqui, na hora de gerar: importado no topo, um problema no pacote derrubaria
 * a edge inteira do assistente (o bot dos donos e todos os crons). Mesmo padrão de _shared/ses.ts.
 */
async function carregarPdf() {
  // deno-lint-ignore no-explicit-any
  const [mJs, mAuto]: any[] = await Promise.all([import("npm:jspdf@4.2.1"), import("npm:jspdf-autotable@5.0.8")]);
  return { jsPDF: mJs.jsPDF ?? mJs.default?.jsPDF ?? mJs.default, autoTable: mAuto.autoTable ?? mAuto.default };
}

/**
 * Números do quadro "Vendedor a vendedor" de um período (contas da aba Desempenho). Uma chamada por
 * período: a semana leva de 1,5 s a 5 s e as duas juntas passariam dos 8 s do PostgREST.
 */
async function lerComparativo(admin: Admin, como: string, de: string, ate: string): Promise<unknown> {
  // A semana mediu 5 a 6 s e teve pico de 10 s em 01/12 (revisão): até 3 tentativas, todas dentro
  // do tempo da IA, que roda em paralelo (20 a 35 s).
  let ultimo: unknown = null;
  for (let i = 0; i < 3; i++) {
    const { data, error } = await admin.rpc("comercial_relatorio_time_comparativo", { p_como: como, p_de: de, p_ate: ate });
    if (!error) return data;
    ultimo = error;
  }
  throw new Error(`comercial_relatorio_time_comparativo ${de}..${ate}: ${(ultimo as { message?: string })?.message ?? ultimo}`);
}

/** Vendas de cada vendedor na FOTO do diário daquele dia (a que foi enviada), para o "era" do diário. */
async function vendasDoDiario(admin: Admin, dia: string): Promise<Map<string, number> | null> {
  const { data, error } = await admin.from(TABELA).select("status, dados")
    .eq("tipo", "diario").eq("periodo_de", dia).eq("periodo_ate", dia).maybeSingle();
  const linhas = (data as { dados?: SnapshotRelatorio | null } | null)?.dados?.vendedores?.linhas;
  if (error || !data || !["gerado", "enviado"].includes((data as { status: string }).status) || !Array.isArray(linhas)) return null;
  return new Map(linhas.map((x) => [String(x.id), Number(x.matriculas) || 0]));
}

const QUADRO_ERRO = "quadro: ";

async function gerar(admin: Admin, l: Linha): Promise<Linha> {
  // Rodada anterior caiu só pelo quadro, com a IA pronta: reaproveita os textos (ela não lê o
  // quadro) em vez de pagar a IA de novo e arriscar sair sem eles (revisão de 01/12/2026).
  const iaGuardada = l.status === "erro" && l.erro?.startsWith(QUADRO_ERRO) ? l.ia : null;
  let ia: TextosIa | null = null;
  try {
    const como = await diretorDono(admin);
    const dados = await lerDados(admin, como, l.periodo_de, l.periodo_ate);
    const snap = montarSnapshot(dados, l.tipo);

    // O quadro corre junto com a IA (ela não lê o quadro). Esta promessa nunca rejeita: o erro vem
    // no resultado e é tratado depois da IA, dentro deste try.
    const ant = periodoAnterior(l.tipo, l.periodo_de, l.periodo_ate);
    const comparativo = Promise.all([
      lerComparativo(admin, como, l.periodo_de, l.periodo_ate),
      lerComparativo(admin, como, ant.de, ant.ate),
      l.tipo === "diario" ? vendasDoDiario(admin, ant.de) : Promise.resolve(null),
    ]).then(
      ([atual, anterior, vendasAntes]) => ({ atual, anterior, vendasAntes, erro: null as string | null }),
      (e) => ({ atual: null, anterior: null, vendasAntes: null, erro: msg(e) }),
    );

    let iaErro: string | null = null;
    if (iaGuardada) {
      ia = iaGuardada;
      console.log(`[relatorio-time] ${l.tipo} ${l.periodo_de}: textos da IA da rodada anterior`);
    } else {
      try {
        const r = await escreverTextos(admin, snap);
        ia = r.textos;
        console.log(`[relatorio-time] ${l.tipo} ${l.periodo_de}: textos pelo ${r.modelo}`);
      } catch (e) {
        iaErro = msg(e);
        // 1ª tentativa: tenta a IA de novo na próxima rodada, em vez de sair sem ela.
        if (l.tentativas + 1 < 2) throw new Error(`IA: ${iaErro}`);
      }
    }

    const cp = await comparativo;
    if (cp.erro) {
      // Na 1ª tentativa espera a próxima rodada (com a IA guardada); depois sai sem o quadro,
      // avisando no PDF e ao TI.
      if (l.tentativas + 1 < 2) throw new Error(`${QUADRO_ERRO}${cp.erro}`);
      console.error(`[relatorio-time] ${l.tipo} ${l.periodo_de}: quadro fora (${cp.erro})`);
      const tempo = /statement timeout|canceling statement|timeout/i.test(cp.erro);
      snap.avisos.push(tempo
        ? "O quadro Vendedor a vendedor ficou de fora deste envio: a consulta dos números não respondeu a tempo."
        : "O quadro Vendedor a vendedor ficou de fora deste envio por um erro na consulta dos números. O TI foi avisado.");
      await alertar(admin, l, { tipo: l.tipo, de: l.periodo_de, ate: l.periodo_ate }, "quadro",
        `O relatório saiu sem o quadro Vendedor a vendedor. Erro: ${cp.erro}`);
    } else {
      snap.quadro = montarQuadro(snap, cp.atual, cp.anterior, { criadoEm: criadoEmDasMetas(dados), vendasAntes: cp.vendasAntes });
    }

    const pdf = renderRelatorioPdf(await carregarPdf(), snap, ia, {
      geradoEm: new Date(Date.now() - 3 * 3600 * 1000),
      relatorioUrl: `${URL_APP_RELATORIO}/${l.id}`,
    });
    // Nome por versão: refazer nunca sobrescreve o arquivo de um envio em andamento.
    const caminho = `${l.tipo}/${l.periodo_de}_${l.periodo_ate}/${l.id}-${Date.now()}.pdf`;
    const { error: eUp } = await admin.storage.from(BUCKET).upload(caminho, pdf.bytes, { contentType: "application/pdf", upsert: false });
    if (eUp) throw new Error(`upload do PDF: ${eUp.message}`);

    const agora = new Date().toISOString();
    const { data, error } = await admin.from(TABELA).update({
      status: "gerado", dados: snap, ia, ia_erro: iaErro, pdf_path: caminho, erro: null,
      gerado_em: agora, atualizado_em: agora, reivindicado_em: null,
    }).eq("id", l.id).select(COLS).single();
    if (error) throw new Error(`gravar relatório: ${error.message}`);
    return data as Linha;
  } catch (e) {
    const erro = msg(e);
    await admin.from(TABELA)
      .update({
        status: "erro", erro, reivindicado_em: null, atualizado_em: new Date().toISOString(),
        // Caiu só pelo quadro: guarda os textos da IA para a próxima rodada.
        ...(erro.startsWith(QUADRO_ERRO) && ia ? { ia } : {}),
      })
      .eq("id", l.id);
    throw e;
  }
}

/**
 * Donos com recebe_relatorio_time + quem só recebe (assistente_relatorio_time_destinatarios).
 * Com `para`, só aquele telefone, esteja ele numa lista ou na outra (teste e reenvio).
 * Com `tipo`, quem só recebe é filtrado por recebe_diario / recebe_semanal (27/12/2026: há quem
 * receba só o semanal). O dono com recebe_relatorio_time recebe os dois.
 */
async function destinatarios(admin: Admin, para?: string | null, tipo?: TipoRelatorio | null): Promise<Dono[]> {
  let q = admin.from("assistente_donos").select("canon, nome, profile_id").eq("ativo", true);
  q = para ? q.eq("canon", para) : q.eq("recebe_relatorio_time", true);
  const { data, error } = await q;
  if (error) throw new Error(`assistente_donos: ${error.message}`);
  let q2 = admin.from("assistente_relatorio_time_destinatarios").select("canon, nome, profile_id").eq("ativo", true);
  if (para) q2 = q2.eq("canon", para);
  else if (tipo) q2 = q2.eq(tipo === "semanal" ? "recebe_semanal" : "recebe_diario", true);
  const { data: extras, error: e2 } = await q2;
  if (e2) throw new Error(`assistente_relatorio_time_destinatarios: ${e2.message}`);
  return juntarDestinatarios((data ?? []) as Dono[], (extras ?? []) as Dono[]);
}

async function linkPdf(admin: Admin, caminho: string): Promise<string> {
  const { data, error } = await admin.storage.from(BUCKET).createSignedUrl(caminho, LINK_PDF_SEGUNDOS);
  if (error || !data?.signedUrl) throw new Error(`assinar PDF: ${error?.message ?? "sem link"}`);
  return toPublicUrl(data.signedUrl);
}

// ── Aviso ao TI ──────────────────────────────────────────────────────────────────────────────

/** Manda o texto a cada telefone pela linha; devolve quantos a Uazapi aceitou. */
async function avisarPorLinha(linha: LinhaWa | null, telefones: string[], texto: string): Promise<number> {
  if (!linha) return 0;
  let aceitos = 0;
  for (const t of telefones) {
    try {
      const r = await enviarTexto(linha, t, texto);
      if (!(r && (r as { ok?: boolean }).ok === false)) aceitos++;
    } catch (e) {
      console.error("[relatorio-time] aviso falhou:", msg(e));
    }
  }
  return aceitos;
}

/** A linha do TI (a do relatório de feedback do TI no grupo): segunda via quando a do assistente cai. */
async function linhaDoTi(admin: Admin): Promise<LinhaWa | null> {
  const { data } = await admin.from("assistente_relatorios_grupo").select("wa_conexao_id")
    .eq("relatorio", "feedback_ti").eq("ativo", true).not("wa_conexao_id", "is", null).maybeSingle();
  if (!data?.wa_conexao_id) return null;
  return await carregarLinhaDe(admin, data.wa_conexao_id).catch(() => null);
}

/**
 * Avisa o TI (ia_alerta_destinatarios) uma vez por relatório E problema (`chave`). A linha em
 * comercial_relatorio_time_alertas é a trava; se ninguém recebeu (as duas linhas caídas), a trava
 * é desfeita e a próxima rodada tenta de novo.
 */
async function alertar(admin: Admin, l: Linha, p: PeriodoRelatorio, chave: string, motivo: string): Promise<void> {
  const { error } = await admin.from(ALERTAS).insert({ relatorio_id: l.id, chave, motivo });
  if (error) {
    if (error.code !== "23505") console.error("[relatorio-time] trava do aviso:", error.message);
    return; // 23505: já avisado deste problema
  }
  let aceitos = 0;
  try {
    const { telefones } = await destinatariosDoTi(admin);
    const texto = textoAlerta(p, motivo, l.id);
    aceitos = await avisarPorLinha(await carregarLinha(admin), telefones, texto);
    if (!aceitos) aceitos = await avisarPorLinha(await linhaDoTi(admin), telefones, texto);
  } catch (e) {
    console.error("[relatorio-time] aviso falhou:", msg(e));
  }
  if (!aceitos) {
    console.error(`[relatorio-time] aviso "${chave}" não chegou a ninguém; tenta de novo na próxima rodada`);
    await admin.from(ALERTAS).delete().eq("relatorio_id", l.id).eq("chave", chave);
  }
}

// ── Envio ────────────────────────────────────────────────────────────────────────────────────

/**
 * O PDF com a legenda, direto na Uazapi e SEM repetição: o adapter compartilhado repete uma vez
 * em erro de rede (e devolve só ok:true/false), o que pode duplicar quando a requisição já tinha
 * chegado. Aqui cada pedido sai uma vez e o resultado é classificado (classificarEnvio).
 */
async function enviarPdfUmaVez(linha: LinhaWa, numero: string, url: string, arquivo: string, legenda: string): Promise<ResultadoEnvio> {
  if ((linha.provider || "uazapi") !== "uazapi") {
    // Outro provedor: o adapter (com a classificação possível pelo ok).
    try {
      const r = await enviarDocumento(linha, numero, url, arquivo, legenda);
      return r && (r as { ok?: boolean }).ok === false ? "incerto" : "ok";
    } catch (e) {
      return classificarEnvio({ erro: { name: (e as Error)?.name, message: msg(e) } });
    }
  }
  const ctrl = new AbortController();
  const relogio = setTimeout(() => ctrl.abort(), ENVIO_TIMEOUT_MS);
  try {
    const res = await fetch(`${linha.server_url.replace(/\/+$/, "")}/send/media`, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", token: linha.token },
      body: JSON.stringify({ number: numero, type: "document", file: url, text: legenda, docName: arquivo }),
      signal: ctrl.signal,
    });
    await res.text().catch(() => "");
    return classificarEnvio({ status: res.status });
  } catch (e) {
    return classificarEnvio({ erro: { name: (e as Error)?.name, message: msg(e) } });
  } finally {
    clearTimeout(relogio);
  }
}

async function marcarEnvio(admin: Admin, relatorioId: string, canon: string, campos: Partial<Envio>): Promise<void> {
  await admin.from(ENVIOS).update({ ...campos, atualizado_em: new Date().toISOString() })
    .eq("relatorio_id", relatorioId).eq("canon", canon);
}

/** Reivindica o envio a um dono: linha nova, ou "falhou" de volta para "enviando" (condicional). */
async function reivindicarEnvio(admin: Admin, l: Linha, dono: Dono, atual: Envio | undefined, deEstados: Envio["estado"][] = ["falhou"]): Promise<boolean> {
  if (!atual) {
    const { error } = await admin.from(ENVIOS).insert({ relatorio_id: l.id, canon: dono.canon, nome: dono.nome, estado: "enviando", tentativas: 1 });
    if (error && error.code !== "23505") throw new Error(`${ENVIOS}: ${error.message}`);
    return !error;
  }
  const { data, error } = await admin.from(ENVIOS)
    .update({ estado: "enviando", tentativas: atual.tentativas + 1, erro: null, atualizado_em: new Date().toISOString() })
    .eq("relatorio_id", l.id).eq("canon", dono.canon).in("estado", deEstados).eq("tentativas", atual.tentativas)
    .select("canon");
  if (error) throw new Error(`${ENVIOS}: ${error.message}`);
  return (data ?? []).length > 0;
}

/** Um envio a um dono, já reivindicado. Devolve o resultado e grava o estado. */
async function enviarA(admin: Admin, l: Linha, dono: Dono, teste: boolean): Promise<{ resultado: ResultadoEnvio; erro?: string }> {
  if (!l.dados || !l.pdf_path) return { resultado: "falhou", erro: "relatório sem foto ou sem PDF" };
  const linha = await carregarLinha(admin);
  if (!linha) return { resultado: "falhou", erro: "sem linha WhatsApp ativa do assistente" };
  let url: string;
  try {
    url = await linkPdf(admin, l.pdf_path);
  } catch (e) {
    return { resultado: "falhou", erro: msg(e) };
  }
  const legenda = textoWhatsapp(l.dados, l.ia, l.id, teste);
  // canon = DDD + 8 dígitos = o id do WhatsApp dos donos (ver entrevistas.ts).
  const resultado = await enviarPdfUmaVez(linha, `55${dono.canon}`, url, nomeArquivoPdf(l.dados), legenda);
  if (resultado === "ok" && !teste) {
    // Mandado fora do webhook: entra no histórico, para o bot saber do que se trata se ele responder.
    await logMensagem(admin, dono.canon, "outbound", `${legenda}\n\n[PDF anexado: ${nomeArquivoPdf(l.dados)}]`, "texto").catch(() => {});
  }
  return resultado === "ok" ? { resultado } : { resultado, erro: resultado === "incerto" ? "sem confirmação da Uazapi (pode ter entregado)" : "a Uazapi recusou o envio" };
}

/** Envio de verdade: um por dono, com estado. */
async function enviar(admin: Admin, l: Linha, j: JanelaRelatorio): Promise<Record<string, unknown>> {
  const donos = await destinatarios(admin, null, l.tipo);
  if (!donos.length) return { aviso: "envio desligado (ninguém marcado para receber)" };
  const { data: envs, error } = await admin.from(ENVIOS).select("canon, nome, estado, tentativas, erro, atualizado_em").eq("relatorio_id", l.id);
  if (error) throw new Error(`${ENVIOS}: ${error.message}`);
  const mapa = new Map(((envs ?? []) as Envio[]).map((e) => [e.canon, e]));

  const enviados: string[] = [];
  const problemas: string[] = [];
  for (const dono of donos) {
    const nome = dono.nome ?? dono.canon;
    const atual = mapa.get(dono.canon);
    if (atual?.estado === "ok" || atual?.estado === "incerto") continue;
    if (atual?.estado === "enviando") {
      if (Date.now() - Date.parse(atual.atualizado_em) > ENVIANDO_VENCE_MS) {
        await marcarEnvio(admin, l.id, dono.canon, { estado: "incerto", erro: "a rodada caiu no meio do envio" });
        await alertar(admin, l, j, `incerto:${dono.canon}`, `O envio para ${nome} ficou incerto: a rodada caiu no meio e pode ter entregado. Confira com ${nome}; se não chegou, reenvie (&reenviar).`);
        problemas.push(`${nome}: incerto (rodada caiu)`);
      }
      continue;
    }
    if (!(await reivindicarEnvio(admin, l, dono, atual))) continue;
    const tentativa = (atual?.tentativas ?? 0) + 1;
    const r = await enviarA(admin, l, dono, false);
    await marcarEnvio(admin, l.id, dono.canon, { estado: r.resultado, erro: r.erro ?? null });
    if (r.resultado === "ok") { enviados.push(nome); continue; }
    problemas.push(`${nome}: ${r.resultado} (${r.erro})`);
    if (r.resultado === "incerto") {
      await alertar(admin, l, j, `incerto:${dono.canon}`, `O envio para ${nome} ficou incerto: ${r.erro}. Confira com ${nome}; se não chegou, reenvie (&reenviar). O sistema não repete sozinho para não duplicar.`);
    } else if (tentativa >= AVISA_NA_FALHA) {
      await alertar(admin, l, j, `falhou:${dono.canon}`, `O envio para ${nome} falhou ${tentativa} vezes (${r.erro}). O sistema segue tentando até ${hhmm(j.fim)}.`);
    }
  }

  // Fechado = todo dono que recebe tem envio final (ok ou incerto).
  const { data: finais } = await admin.from(ENVIOS).select("canon").eq("relatorio_id", l.id).in("estado", ["ok", "incerto"]);
  const feitos = new Set(((finais ?? []) as Array<{ canon: string }>).map((f) => f.canon));
  if (l.status !== "enviado" && donos.every((d) => feitos.has(d.canon))) {
    await admin.from(TABELA).update({ status: "enviado", enviado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() })
      .eq("id", l.id).eq("status", "gerado");
  }
  return { enviados, ...(problemas.length ? { problemas } : {}) };
}

/**
 * Depois do fim da janela: fecha o que ficou pendurado e avisa o que não saiu. Dono sem nenhuma
 * tentativa de envio (ligado depois da janela) não gera aviso.
 */
async function conferirFimDaJanela(admin: Admin, j: JanelaRelatorio): Promise<string | null> {
  const donos = await destinatarios(admin, null, j.tipo);
  if (!donos.length) return null; // envio desligado
  const { data: l } = await admin.from(TABELA).select(COLS)
    .eq("tipo", j.tipo).eq("periodo_de", j.de).eq("periodo_ate", j.ate).maybeSingle();
  if (!l) return null; // a edge não rodou na janela inteira: nada a fechar aqui
  const rel = l as Linha;
  if (rel.status !== "gerado" && rel.status !== "enviado") {
    await alertar(admin, rel, j, "atraso", `O relatório não foi gerado até ${hhmm(j.fim)} (situação: ${rel.status}${rel.erro ? `, ${rel.erro}` : ""}). Não saiu para ninguém.`);
    return "não gerado";
  }
  const { data: envs } = await admin.from(ENVIOS).select("canon, nome, estado, tentativas, erro, atualizado_em").eq("relatorio_id", rel.id);
  const faltas: string[] = [];
  for (const e of (envs ?? []) as Envio[]) {
    const nome = e.nome ?? e.canon;
    if (e.estado === "enviando" && Date.now() - Date.parse(e.atualizado_em) > ENVIANDO_VENCE_MS) {
      await marcarEnvio(admin, rel.id, e.canon, { estado: "incerto", erro: "a rodada caiu no meio do envio" });
      await alertar(admin, rel, j, `incerto:${e.canon}`, `O envio para ${nome} ficou incerto: a rodada caiu no meio e pode ter entregado. Confira com ${nome}; se não chegou, reenvie (&reenviar).`);
    }
    if (e.estado === "falhou") faltas.push(`${nome} (${e.tentativas} tentativas: ${e.erro ?? "sem detalhe"})`);
  }
  if (!faltas.length) return null;
  await alertar(admin, rel, j, "atraso", `Não saiu até ${hhmm(j.fim)} para ${faltas.join("; ")}. Se quiser mandar assim mesmo, reenvie (&reenviar).`);
  return `não saiu para ${faltas.length}`;
}

export async function processarRelatorioTime(
  admin: Admin,
  opts: {
    previa?: string | null; gerar?: string | null; teste?: string | null; reenviar?: string | null; refazer?: string | null;
    tipo?: string | null; de?: string | null; ate?: string | null; id?: string | null; para?: string | null;
    hoje?: string | null; minuto?: string | null;
  } = {},
): Promise<Record<string, unknown>> {
  const agora = agoraSP(Date.now());

  if (opts.previa) {
    const hoje = opts.hoje && /^\d{4}-\d{2}-\d{2}$/.test(opts.hoje) ? opts.hoje : agora.hoje;
    const minuto = opts.minuto != null && opts.minuto !== "" ? Number(opts.minuto) : agora.minuto;
    const [diario, semanal] = await Promise.all([destinatarios(admin, null, "diario"), destinatarios(admin, null, "semanal")]);
    return {
      hoje, agora: hhmm(minuto), janelas: janelasDoDia(hoje), devidos: relatoriosDevidos(hoje, minuto),
      recebem: diario.map((d) => d.nome ?? d.canon), recebem_semanal: semanal.map((d) => d.nome ?? d.canon),
    };
  }

  if (opts.teste || opts.reenviar) {
    if (!opts.id || !opts.para) return { erro: "pede &id=<relatório>&para=<canon de quem recebe>" };
    const { data: l, error } = await admin.from(TABELA).select(COLS).eq("id", opts.id).maybeSingle();
    if (error || !l) return { erro: "relatório não encontrado" };
    const donos = await destinatarios(admin, opts.para);
    if (!donos.length) return { erro: "o número não está entre quem recebe o relatório (dono ativo ou lista de quem só recebe)" };
    const rel = l as Linha;
    if (opts.teste) {
      const r = await enviarA(admin, rel, donos[0], true);
      return { teste: r.resultado, ...(r.erro ? { erro: r.erro } : {}), para: donos[0].nome ?? donos[0].canon };
    }
    // Reenvio oficial: só de relatório pronto; registra no envio do dono (vale como o envio dele).
    if (rel.status !== "gerado" && rel.status !== "enviado") return { erro: `relatório ainda não está pronto (${rel.status})` };
    const { data: envs } = await admin.from(ENVIOS).select("canon, nome, estado, tentativas, erro, atualizado_em").eq("relatorio_id", rel.id).eq("canon", donos[0].canon);
    const atual = ((envs ?? []) as Envio[])[0];
    if (!(await reivindicarEnvio(admin, rel, donos[0], atual, ["falhou", "incerto", "ok"]))) return { erro: "outra rodada está enviando para este dono agora" };
    const r = await enviarA(admin, rel, donos[0], false);
    await marcarEnvio(admin, rel.id, donos[0].canon, { estado: r.resultado, erro: r.erro ?? null });
    return { reenvio: r.resultado, ...(r.erro ? { erro: r.erro } : {}), para: donos[0].nome ?? donos[0].canon };
  }

  if (opts.gerar) {
    const p = { tipo: opts.tipo as TipoRelatorio, de: String(opts.de ?? ""), ate: String(opts.ate ?? "") };
    if ((p.tipo !== "diario" && p.tipo !== "semanal") || !periodoValido(p)) {
      return { erro: "gerar pede &tipo=diario|semanal&de&ate (diário = 1 dia; semanal = quarta a terça)" };
    }
    let l = await garantirLinha(admin, p);
    if (l.status === "enviado") return { id: l.id, status: l.status, aviso: "já enviado: a foto de um relatório que saiu não se refaz" };
    if (l.status === "gerado" && !opts.refazer) return { id: l.id, status: l.status };
    if (l.status === "gerado") {
      const { data: envs } = await admin.from(ENVIOS).select("canon").eq("relatorio_id", l.id).limit(1);
      if ((envs ?? []).length) return { id: l.id, status: l.status, aviso: "o envio já começou: não se refaz a foto" };
      await admin.from(TABELA).update({ status: "pendente" }).eq("id", l.id).eq("status", "gerado");
      l = { ...l, status: "pendente" };
    }
    if (!(await reivindicar(admin, l))) return { id: l.id, aviso: "outra rodada está gerando este relatório" };
    // À mão: se a IA falhar, sai sem os textos (não espera a próxima rodada).
    const g = await gerar(admin, { ...l, tentativas: Math.max(l.tentativas, 1) });
    return { id: g.id, status: g.status, pdf: g.pdf_path, pessoas: g.dados?.pessoas.length ?? 0, ia: !!g.ia };
  }

  // ── Rodada do cron ─────────────────────────────────────────────────────────────────────────
  const { hoje, minuto } = agora;
  const resultado: Record<string, unknown>[] = [];
  for (const j of janelasDoDia(hoje)) {
    const r: Record<string, unknown> = { tipo: j.tipo, de: j.de, ate: j.ate };
    resultado.push(r);
    try {
      if (minuto < j.geraDesde) { r.aviso = `antes da janela (${hhmm(j.geraDesde)})`; continue; }
      if (minuto >= j.fim) { r.fim = await conferirFimDaJanela(admin, j); continue; }

      let l = await garantirLinha(admin, j);
      r.id = l.id;
      // Linha mexida ANTES da janela de hoje (um &gerar de véspera, o semanal gerado de manhã antes
      // de a secretaria fechar as vendas): volta a pendente com tentativas zeradas. Foto velha não
      // sai e tentativa velha não conta. Enviado nunca volta.
      if (l.status !== "enviado" && Date.parse(l.atualizado_em) < instanteSP(hoje, j.geraDesde)) {
        await admin.from(TABELA).update({ status: "pendente", tentativas: 0, erro: null, reivindicado_em: null, atualizado_em: new Date().toISOString() })
          .eq("id", l.id).eq("atualizado_em", l.atualizado_em);
        l = { ...l, status: "pendente", tentativas: 0 };
        r.refeito = "linha anterior à janela";
      }
      if (l.status === "pendente" || l.status === "erro" || l.status === "gerando") {
        if (l.tentativas >= MAX_TENTATIVAS) {
          r.aviso = `desistiu depois de ${MAX_TENTATIVAS} tentativas`;
          await alertar(admin, l, j, "desistiu", `A geração falhou ${MAX_TENTATIVAS} vezes e o sistema desistiu. Último erro: ${l.erro ?? "sem detalhe"}`);
          continue;
        }
        if (!(await reivindicar(admin, l))) { r.aviso = "outra rodada está gerando"; continue; }
        l = await gerar(admin, l);
        r.status = l.status;
        continue; // a rodada que gera não envia
      }
      if (minuto >= j.enviaDesde) r.envio = await enviar(admin, l, j);
    } catch (e) {
      r.erro = msg(e);
    }
  }
  return { hoje, agora: hhmm(minuto), relatorios: resultado };
}
