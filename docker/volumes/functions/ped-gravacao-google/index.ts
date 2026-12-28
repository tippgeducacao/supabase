// ped-gravacao-google: a gravação EAD no Google (24/12/2026, aguardando a aprovação do Rafael e da
// Nicoli antes de ir ao ar).
//
// O banco diz o que DEVERIA existir (migration 20261228115219); esta edge só leva ao Google o que
// mudou e devolve o resultado ao banco, que comenta na tarefa e refaz o corpo:
//  · EVENTOS na agenda "Gravações" do programappgvet (`ped_configuracoes.gravacao_agenda_integracao_id`),
//    um por dia de gravação, com sala do Meet quando é remoto. Sem convidados: o convite do Google
//    deixaria o professor propor outro horário, e a data é travada. O link vai pelas mensagens.
//  · PASTA da gravação no Drive da secretaria (`ped_gravacao_drive_conexao`): GRAVAÇÕES CURSOS
//    (`gravacao_drive_pasta_raiz`) › <curso> › <professor>. Acha a pasta pelo nome antes de criar.
//  · TRANSCRIÇÃO: o Meet salva o documento no Drive de quem organizou a reunião (a conta do
//    programa, conexão `trafego_drive_conexao`), com o título do evento no nome. O título leva o
//    código GVxxxxxx; a busca é por ele. Achou: libera "qualquer pessoa com o link" para leitura
//    (o professor recebe o link) e grava na tarefa.
//
// A transcrição AUTOMÁTICA (sem ninguém clicar em Transcrever) depende da API do Meet e de um plano
// do Google que tenha transcrição. A conta do programa é Gmail pessoal: a edge tenta só se o token
// tiver o escopo meetings.space.settings e, sem ele, registra "não disponível".
//
// Portas: cron de 10 em 10 min (X-Cron-Token) e a tela (usuário do Pedagógico, só um convite).
// Modo DESLIGADO (`gravacao_google_mode` = 'off', o padrão): devolve o que FARIA e não chama o Google.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { exigirAcesso, respostaAcessoNegado } from "../_shared/acesso.ts";
import { getSegredo } from "../_shared/segredos.ts";
import {
  type ArquivoDrive, corpoDoEvento, escolherTranscricao, type EventoPendente, idDoEvento, normalizarNome, textoDaBusca,
} from "./regras.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const CLIENT_ID = Deno.env.get("GOOGLE_CALENDAR_CLIENT_ID") ?? "";
const CLIENT_SECRET = Deno.env.get("GOOGLE_CALENDAR_CLIENT_SECRET") ?? "";
const CAL = "https://www.googleapis.com/calendar/v3";
const DRIVE = "https://www.googleapis.com/drive/v3";
const MEET = "https://meet.googleapis.com/v2";
const PASTA = "application/vnd.google-apps.folder";
const DOC = "application/vnd.google-apps.document";
const ESCOPO_MEET = "https://www.googleapis.com/auth/meetings.space.settings";

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

class ErroGoogle extends Error {
  constructor(readonly status: number, mensagem: string) {
    super(mensagem);
  }
}

async function trocarToken(refresh: string): Promise<{ token: string; expira: number }> {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const j = await r.json().catch(() => ({} as any));
  if (r.ok && j.access_token) return { token: j.access_token, expira: Number(j.expires_in ?? 3600) };
  throw new ErroGoogle(r.status, j.error === "invalid_grant" ? "a conexão com o Google caiu: conecte a conta de novo" : `token ${r.status}`);
}

async function google<T>(token: string, metodo: string, url: string, corpo?: unknown): Promise<{ status: number; dados: T }> {
  const r = await fetch(url, {
    method: metodo,
    headers: { Authorization: `Bearer ${token}`, ...(corpo ? { "Content-Type": "application/json" } : {}) },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = (r.status === 204 ? {} : await r.json().catch(() => ({}))) as any;
  if (!r.ok && r.status !== 404 && r.status !== 409 && r.status !== 410) {
    throw new ErroGoogle(r.status, `${r.status} ${dados?.error?.message ?? "o Google recusou"}`.slice(0, 300));
  }
  return { status: r.status, dados };
}

const linkDoMeet = (ev: any): string | null =>
  ev?.hangoutLink ?? ev?.conferenceData?.entryPoints?.find((p: any) => p.entryPointType === "video")?.uri ?? null;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "");

  let chamador;
  try {
    chamador = await exigirAcesso(req, {
      usuario: true,
      servico: true,
      segredo: { cabecalho: "X-Cron-Token", valor: await getSegredo(admin as any, "PED_GRAVACAO_EAD_CRON_TOKEN") },
    });
  } catch (e) {
    return respostaAcessoNegado(e, cors);
  }
  const body = await req.json().catch(() => ({} as any));
  const soConvite: string | null = body?.convite_id ? String(body.convite_id) : null;
  if (chamador.tipo === "usuario") {
    const { data: pode } = await admin.rpc("user_can_access_pedagogico", { _user_id: chamador.usuarioId });
    if (pode !== true) return json({ ok: false, error: "sem permissão (pedagógico)" }, 403);
  }

  try {
    const { data: pend, error: pErr } = await admin.rpc("ped_gv_google_pendencias", { p_limite: 20 });
    if (pErr) throw new Error(`ped_gv_google_pendencias: ${pErr.message}`);
    let eventos = (pend?.eventos ?? []) as EventoPendente[];
    let pastas = (pend?.pastas ?? []) as Array<{ pos_graduacao_id: string; professor_id: string; curso: string; professor: string }>;
    let transcricoes = (pend?.transcricoes ?? []) as Array<{ id: string; codigo: string; titulo: string; data: string }>;
    if (soConvite) {
      eventos = eventos.filter((e) => e.convite_id === soConvite);
      const { data: c } = await admin.from("ped_convites_gravacao").select("professor_atual_id").eq("id", soConvite).maybeSingle();
      pastas = pastas.filter((p) => p.professor_id === c?.professor_atual_id);
      transcricoes = [];
    }

    if (pend?.modo !== "on") {
      return json({
        ok: true, modo: "off",
        faria: {
          eventos: eventos.map((e) => ({ dia: e.dia, data: e.data, acao: !e.ativo ? "apagar" : e.evento_id ? "atualizar" : "criar" })),
          pastas: pastas.map((p) => `${p.curso} › ${p.professor}`),
          transcricoes: transcricoes.length,
        },
      });
    }

    const r = { eventos: { criados: 0, atualizados: 0, apagados: 0, falhas: 0 }, pastas: { criadas: 0, falhas: 0, aviso: null as string | null },
                transcricoes: { achadas: 0, buscadas: 0, aviso: null as string | null } };

    // ---- pastas no Drive da secretaria (antes dos eventos: o link vai na descrição) ----
    if (pastas.length > 0) {
      const { data: con } = await admin.from("ped_gravacao_drive_conexao").select("refresh_token").eq("id", 1).maybeSingle();
      if (!pend.pasta_raiz) r.pastas.aviso = "falta o link da pasta GRAVAÇÕES CURSOS (Cronograma EAD › Google)";
      else if (!con?.refresh_token) r.pastas.aviso = "o Drive da secretaria não está conectado (Cronograma EAD › Google)";
      else {
        let token: string | null = null;
        try {
          token = (await trocarToken(con.refresh_token)).token;
          await admin.from("ped_gravacao_drive_conexao").update({ ultimo_uso_em: new Date().toISOString(), ultimo_erro: null }).eq("id", 1);
        } catch (e) {
          r.pastas.aviso = (e as Error).message;
          await admin.from("ped_gravacao_drive_conexao").update({ ultimo_erro: (e as Error).message }).eq("id", 1);
        }
        const cache = new Map<string, string>();
        const acharOuCriar = async (pai: string, nome: string): Promise<string> => {
          const chave = `${pai}/${normalizarNome(nome)}`;
          if (cache.has(chave)) return cache.get(chave)!;
          const q = `'${pai}' in parents and mimeType = '${PASTA}' and trashed = false`;
          const lista = await google<any>(token!, "GET",
            `${DRIVE}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true`);
          const achada = (lista.dados?.files ?? []).find((f: any) => normalizarNome(f.name) === normalizarNome(nome));
          let id = achada?.id as string | undefined;
          if (!id) {
            const nova = await google<any>(token!, "POST", `${DRIVE}/files?fields=id&supportsAllDrives=true`,
                                           { name: nome.trim(), mimeType: PASTA, parents: [pai] });
            id = nova.dados?.id;
            if (!id) throw new Error(`não consegui criar a pasta ${nome}`);
          }
          cache.set(chave, id);
          return id;
        };
        if (token) {
          for (const p of pastas) {
            try {
              const curso = await acharOuCriar(pend.pasta_raiz, p.curso);
              const prof = await acharOuCriar(curso, p.professor);
              await admin.rpc("ped_gv_google_pasta_ok", {
                p_pos: p.pos_graduacao_id, p_professor: p.professor_id, p_pasta_id: prof,
                p_link: `https://drive.google.com/drive/folders/${prof}`, p_nome: `${p.curso} › ${p.professor}`, p_curso_pasta_id: curso,
              });
              r.pastas.criadas++;
            } catch (err) {
              r.pastas.falhas++;
              await admin.rpc("ped_gv_google_falha_pasta", { p_pos: p.pos_graduacao_id, p_professor: p.professor_id, p_erro: String((err as Error).message ?? err) });
            }
          }
        }
      }
    }

    // A pasta nova entra na descrição do evento (ped_gv_google_pasta_ok refaz a agenda): relê os
    // eventos para o evento já nascer com o link da pasta, sem esperar a próxima rodada.
    if (r.pastas.criadas > 0) {
      const { data: de_novo } = await admin.rpc("ped_gv_google_pendencias", { p_limite: 20 });
      eventos = ((de_novo?.eventos ?? []) as EventoPendente[]).filter((e) => !soConvite || e.convite_id === soConvite);
    }

    // ---- eventos ----
    if (eventos.length > 0) {
      const { data: integ } = await admin.from("calendar_integrations")
        .select("id, external_calendar_id, oauth_access_token, oauth_refresh_token, oauth_token_expires_at, is_active, scopes")
        .eq("id", pend.integracao_id).maybeSingle();
      let token: string | null = null;
      let falhaAgenda: string | null = null;
      if (!integ?.is_active || !integ?.oauth_refresh_token) {
        falhaAgenda = "a agenda Gravações não está conectada no sistema";
      } else {
        const expira = integ.oauth_token_expires_at ? new Date(integ.oauth_token_expires_at).getTime() : 0;
        if (integ.oauth_access_token && expira - Date.now() > 60_000) token = integ.oauth_access_token;
        else {
          try {
            const t = await trocarToken(integ.oauth_refresh_token);
            token = t.token;
            await admin.from("calendar_integrations").update({
              oauth_access_token: t.token, oauth_token_expires_at: new Date(Date.now() + t.expira * 1000).toISOString(),
            }).eq("id", integ.id);
          } catch (e) {
            falhaAgenda = (e as Error).message;
          }
        }
      }
      const cal = `${CAL}/calendars/${encodeURIComponent(integ?.external_calendar_id || "primary")}/events`;
      const temMeetApi = String(integ?.scopes ?? "").split(/\s+/).includes(ESCOPO_MEET);

      for (const e of eventos) {
        try {
          if (falhaAgenda || !token) throw new Error(falhaAgenda ?? "sem token da agenda");
          if (!e.ativo) {
            if (e.evento_id) await google(token, "DELETE", `${cal}/${encodeURIComponent(e.evento_id)}?sendUpdates=none`);
            await admin.rpc("ped_gv_google_evento_removido", { p_agenda: e.id });
            r.eventos.apagados++;
            continue;
          }
          const id = e.evento_id ?? idDoEvento(e.id);
          let ev: any = null;
          if (!e.evento_id) {
            const ins = await google<any>(token, "POST", `${cal}?conferenceDataVersion=1&sendUpdates=none`, { id, ...corpoDoEvento(e, true) });
            if (ins.status === 409) ev = null; // já existe (tentativa anterior): atualiza abaixo
            else { ev = ins.dados; r.eventos.criados++; }
          }
          if (!ev) {
            const atual = await google<any>(token, "GET", `${cal}/${encodeURIComponent(id)}`);
            const semMeet = !linkDoMeet(atual.dados);
            // status "confirmed" no corpo também devolve à agenda um evento que alguém apagou à mão
            const up = await google<any>(token, "PATCH", `${cal}/${encodeURIComponent(id)}?conferenceDataVersion=1&sendUpdates=none`,
                                         corpoDoEvento(e, semMeet));
            if (up.status === 404 || up.status === 410) throw new Error("o evento sumiu da agenda e não voltou");
            ev = up.dados;
            if (e.evento_id) r.eventos.atualizados++; else r.eventos.criados++;
          }
          const meet = linkDoMeet(ev);
          const codigoMeet: string | null = ev?.conferenceData?.conferenceId ?? null;
          let auto: string | null = null;
          if (meet && codigoMeet) {
            if (!temMeetApi) auto = "não disponível: a conta da agenda não deu a permissão do Meet (ao abrir a sala, ligue em Atividades › Transcrições)";
            else {
              try {
                await google(token, "PATCH",
                  `${MEET}/spaces/${encodeURIComponent(codigoMeet)}?updateMask=config.artifactConfig.transcriptionConfig.autoTranscriptionGeneration`,
                  { config: { artifactConfig: { transcriptionConfig: { autoTranscriptionGeneration: "ON" } } } });
                auto = "ligada";
              } catch (me) {
                auto = `não disponível: ${(me as Error).message}`.slice(0, 200);
              }
            }
          }
          await admin.rpc("ped_gv_google_evento_ok", {
            p_agenda: e.id, p_ref: e.ref, p_evento_id: ev?.id ?? id, p_evento_link: ev?.htmlLink ?? null,
            p_meet_link: meet, p_meet_codigo: codigoMeet, p_transcricao_auto: auto,
          });
        } catch (err) {
          r.eventos.falhas++;
          console.error("[ped-gravacao-google] evento", e.id, String(err));
          await admin.rpc("ped_gv_google_falha_evento", { p_agenda: e.id, p_erro: String((err as Error).message ?? err) });
        }
      }
    }

    // ---- transcrições no Drive de quem organizou a reunião ----
    if (transcricoes.length > 0) {
      const tokens: string[] = [];
      for (const tabela of ["trafego_drive_conexao", "ped_gravacao_drive_conexao"]) {
        const { data: con } = await admin.from(tabela).select("refresh_token").eq("id", 1).maybeSingle();
        if (con?.refresh_token) {
          try { tokens.push((await trocarToken(con.refresh_token)).token); } catch { /* a outra conta ainda serve */ }
        }
      }
      if (tokens.length === 0) r.transcricoes.aviso = "nenhum Drive conectado para buscar a transcrição";
      for (const t of transcricoes) {
        if (tokens.length === 0) break;
        try {
          let achado: ArquivoDrive | null = null;
          let dono: string | null = null;
          for (const tk of tokens) {
            const q = `name contains '${textoDaBusca(t.codigo)}' and mimeType = '${DOC}' and trashed = false`;
            const lista = await google<any>(tk, "GET",
              `${DRIVE}/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink,createdTime,mimeType)&pageSize=20&supportsAllDrives=true&includeItemsFromAllDrives=true`);
            achado = escolherTranscricao(lista.dados?.files ?? [], t.codigo);
            if (achado) { dono = tk; break; }
          }
          r.transcricoes.buscadas++;
          if (!achado || !dono) { await admin.rpc("ped_gv_google_transcricao_buscou", { p_agenda: t.id }); continue; }
          // o professor recebe o link: leitura para quem tem o link (se a conta não deixar, segue)
          await google(dono, "POST", `${DRIVE}/files/${achado.id}/permissions?supportsAllDrives=true`, { role: "reader", type: "anyone" })
            .catch((pe) => console.warn("[ped-gravacao-google] compartilhar transcrição", String(pe)));
          await admin.rpc("ped_gv_google_transcricao_ok", {
            p_agenda: t.id, p_doc_id: achado.id,
            p_link: achado.webViewLink ?? `https://docs.google.com/document/d/${achado.id}/edit`, p_nome: achado.name,
          });
          r.transcricoes.achadas++;
        } catch (err) {
          console.error("[ped-gravacao-google] transcrição", t.id, String(err));
          await admin.rpc("ped_gv_google_transcricao_buscou", { p_agenda: t.id });
        }
      }
    }

    return json({ ok: true, modo: "on", ...r });
  } catch (e) {
    console.error("[ped-gravacao-google] fatal", String(e));
    return json({ ok: false, error: String(e) }, 500);
  }
});
