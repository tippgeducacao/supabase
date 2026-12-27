// Tick dos Números do comercial (cron `assistente-numeros-dia-tick`, a cada 5 min, `?cron=numeros_dia`).
// A régua e os textos moram em numerosDia.ts; aqui só banco e envio.
//
// Para onde:
//   geral (dia e semana) → o grupo de assistente_relatorios_grupo.relatorio = 'comercial_numeros'
//                          (grupo_jid, wa_conexao_id nula = linha do assistente, ativo);
//   por pessoa           → privado de quem tem recebe_por_pessoa em assistente_relatorio_time_destinatarios.
// Trocar de grupo, desligar ou incluir alguém é UPDATE/INSERT, sem deploy.
//
// Trava "mandou uma vez" = PK de assistente_avisos, gravada ANTES de enviar e apagada se o envio
// falhar (o tick seguinte tenta). Chaves: numeros:geral:<hoje> · numeros:semana:<hoje> ·
// numeros:pessoas:<hoje>:<canon>.
//
//   &previa=1 [&hoje=AAAA-MM-DD] [&hora=8]  devolve os textos no JSON, sem enviar e sem travar.
//   &teste=1&para=<canon>                   manda os textos do dia JÁ só para esse telefone (precisa
//                                           estar na lista de quem recebe), marcados TESTE, sem travar.
import { hojeSP } from "./datas.ts";
import { carregarLinha, carregarLinhaDe, enviarTexto, type LinhaWa } from "./wa.ts";
import { lerNumeros, numerosDevidos, textoGeral, textoPorPessoa, type Periodo } from "./numerosDia.ts";
import { diretorDono } from "./relatorioTimeTick.ts";

const MARCA_TESTE = "🧪 *TESTE* — mensagem de teste do sistema; o envio de verdade segue o horário normal.\n\n";
const horaSP = () => new Date(Date.now() - 3 * 3600 * 1000).getUTCHours(); // Brasília = UTC-3, sem DST desde 2019

interface Grupo { grupo_jid: string | null; wa_conexao_id: string | null; ativo: boolean }
interface Pessoa { canon: string; nome: string }

async function grupoDosNumeros(admin: any): Promise<Grupo | null> {
  const { data, error } = await admin.from("assistente_relatorios_grupo")
    .select("grupo_jid, wa_conexao_id, ativo").eq("relatorio", "comercial_numeros").maybeSingle();
  if (error) throw new Error(`assistente_relatorios_grupo: ${error.message}`);
  return (data as Grupo) ?? null;
}

async function quemRecebePorPessoa(admin: any, para?: string | null): Promise<Pessoa[]> {
  let q = admin.from("assistente_relatorio_time_destinatarios").select("canon, nome")
    .eq("ativo", true).eq("recebe_por_pessoa", true);
  if (para) q = q.eq("canon", para);
  const { data, error } = await q;
  if (error) throw new Error(`assistente_relatorio_time_destinatarios: ${error.message}`);
  return (data ?? []) as Pessoa[];
}

async function numeros(admin: any, p: Periodo) {
  const como = await diretorDono(admin);
  const { data, error } = await admin.rpc("comercial_numeros_periodo", { p_como: como, p_de: p.ini, p_ate: p.fim });
  if (error) throw new Error(`comercial_numeros_periodo: ${error.message}`);
  return lerNumeros(data);
}

async function mandar(linha: LinhaWa, destino: string, texto: string): Promise<void> {
  const r = await enviarTexto(linha, destino, texto);
  // A Uazapi devolve { ok:false } SEM lançar em não-2xx.
  if (r && (r as any).ok === false) throw new Error("envio recusado pelo provider (ok:false)");
}

async function jaEnviado(admin: any, chave: string): Promise<boolean> {
  const { data, error } = await admin.from("assistente_avisos").select("chave").eq("chave", chave).maybeSingle();
  if (error) throw new Error(`assistente_avisos: ${error.message}`);
  return !!data;
}

/** Envia 1 vez por chave (trava gravada antes; envio falhou → apaga e o próximo tick tenta). */
async function mandarUmaVez(
  admin: any, linha: LinhaWa, destino: string, chave: string, canon: string, tipo: string, texto: string,
): Promise<boolean> {
  const { error } = await admin.from("assistente_avisos").insert({ chave, canon, tipo });
  if (error) {
    if (error.code === "23505") return false;
    throw new Error(`assistente_avisos: ${error.message}`);
  }
  try {
    await mandar(linha, destino, texto);
  } catch (e) {
    await admin.from("assistente_avisos").delete().eq("chave", chave);
    throw e;
  }
  return true;
}

export async function processarNumerosDia(
  admin: any,
  opts: { previa?: string | null; teste?: string | null; para?: string | null; hoje?: string | null; hora?: string | null } = {},
): Promise<Record<string, unknown>> {
  const hoje = opts.hoje && /^\d{4}-\d{2}-\d{2}$/.test(opts.hoje) ? opts.hoje : hojeSP();
  const hora = opts.hora != null && opts.hora !== "" && Number.isInteger(Number(opts.hora)) ? Number(opts.hora) : horaSP();
  const devidos = numerosDevidos(hoje, hora);

  if (opts.previa) {
    const grupo = await grupoDosNumeros(admin);
    const pessoas = await quemRecebePorPessoa(admin);
    const dia = devidos.dia ? await numeros(admin, devidos.dia) : null;
    const semana = devidos.semana ? await numeros(admin, devidos.semana) : null;
    return {
      previa: true, hoje, hora, devidos,
      grupo_ligado: !!(grupo?.ativo && grupo.grupo_jid),
      recebem_por_pessoa: pessoas.map((p) => p.nome),
      geral: dia && devidos.dia ? textoGeral(devidos.dia, dia, "dia") : null,
      por_pessoa: dia && devidos.dia ? textoPorPessoa(devidos.dia, dia) : null,
      semana: semana && devidos.semana ? textoGeral(devidos.semana, semana, "semana") : null,
    };
  }

  if (opts.teste) {
    if (!opts.para) return { erro: "pede &para=<canon de quem recebe o por pessoa>" };
    const [alvo] = await quemRecebePorPessoa(admin, opts.para);
    if (!alvo) return { erro: "o número não está entre quem recebe o relatório por pessoa" };
    const p = devidos.dia ?? numerosDevidos(hoje, 8).dia;
    if (!p) return { erro: "não sai hoje (domingo)" };
    const d = await numeros(admin, p);
    const linha = await carregarLinha(admin);
    if (!linha) return { erro: "sem linha WhatsApp ativa do assistente" };
    await mandar(linha, `55${alvo.canon}`, MARCA_TESTE + textoGeral(p, d, "dia"));
    await mandar(linha, `55${alvo.canon}`, MARCA_TESTE + textoPorPessoa(p, d));
    return { teste: true, para: alvo.nome };
  }

  if (!devidos.dia && !devidos.semana) return { fora_da_janela: true };

  const enviados: string[] = [];
  const erros: string[] = [];
  const grupo = await grupoDosNumeros(admin);
  const grupoLigado = !!(grupo?.ativo && grupo.grupo_jid);

  if (devidos.dia) {
    const chaveGeral = `numeros:geral:${hoje}`;
    try {
      const pessoas = await quemRecebePorPessoa(admin);
      const faltaGrupo = grupoLigado && !(await jaEnviado(admin, chaveGeral));
      const faltam: Pessoa[] = [];
      for (const p of pessoas) if (!(await jaEnviado(admin, `numeros:pessoas:${hoje}:${p.canon}`))) faltam.push(p);
      if (faltaGrupo || faltam.length) {
        const d = await numeros(admin, devidos.dia);
        if (faltaGrupo) {
          const linha = await carregarLinhaDe(admin, grupo!.wa_conexao_id);
          if (await mandarUmaVez(admin, linha, grupo!.grupo_jid!, chaveGeral, "grupo", "numeros_geral", textoGeral(devidos.dia, d, "dia"))) {
            enviados.push("geral");
          }
        }
        if (faltam.length) {
          const linha = await carregarLinha(admin);
          if (!linha) throw new Error("sem linha WhatsApp ativa do assistente");
          const texto = textoPorPessoa(devidos.dia, d);
          for (const p of faltam) {
            try {
              if (await mandarUmaVez(admin, linha, `55${p.canon}`, `numeros:pessoas:${hoje}:${p.canon}`, p.canon, "numeros_pessoas", texto)) {
                enviados.push(`por_pessoa ${p.nome}`);
              }
            } catch (e) {
              erros.push(`por_pessoa ${p.nome}: ${(e as Error).message}`);
            }
          }
        }
      }
    } catch (e) {
      erros.push(`dia: ${(e as Error).message}`);
    }
  }

  if (devidos.semana && grupoLigado) {
    const chave = `numeros:semana:${hoje}`;
    try {
      if (!(await jaEnviado(admin, chave))) {
        const d = await numeros(admin, devidos.semana);
        const linha = await carregarLinhaDe(admin, grupo!.wa_conexao_id);
        if (await mandarUmaVez(admin, linha, grupo!.grupo_jid!, chave, "grupo", "numeros_semana", textoGeral(devidos.semana, d, "semana"))) {
          enviados.push("semana");
        }
      }
    } catch (e) {
      erros.push(`semana: ${(e as Error).message}`);
    }
  }

  return { enviados, ...(erros.length ? { erros } : {}) };
}
