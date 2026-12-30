// Google Calendar sync: fetches events for active integrations and upserts into calendar_events_cache
// Body: { integration_id?: string }  -> if omitted, syncs all active integrations with tokens
// Quem pode chamar (chave de serviço, segredo do cron ou usuário logado): ver ./portao.ts

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { atualizacaoAgendaDescoberta } from '../_shared/atualizacaoAgendaDescoberta.ts';
import { erroDeTokenDaAgenda, type ErroDeTokenAgenda } from './erroDeToken.ts';
import { quemChama } from './portao.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const CLIENT_ID = Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID')!;
const CLIENT_SECRET = Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET')!;
const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

interface Integration {
  id: string;
  external_calendar_id: string | null;
  oauth_access_token: string | null;
  oauth_refresh_token: string | null;
  oauth_token_expires_at: string | null;
  account_email?: string | null;
  owner_user_id?: string | null;
  scope?: string | null;
  scopes?: string | null;
  is_primary?: boolean | null;
  calendar_token_error?: string | null;
}

// Colunas que o sync lê (tokens incluídos: só service role chega aqui).
const COLUNAS_SYNC =
  'id, external_calendar_id, oauth_access_token, oauth_refresh_token, oauth_token_expires_at, account_email, owner_user_id, scope, scopes, is_primary, calendar_token_error';

// Janela lida do Google. Até 30/12/2026 eram 180 dias à frente: o planejamento do ano seguinte
// (aberturas do 2º semestre na agenda "Aberturas e Módulos Práticos") não chegava ao Calendário.
const DIAS_PARA_TRAS = 30;
const DIAS_PARA_FRENTE = 365;
const TAMANHO_DO_LOTE = 500;

/**
 * Grava o erro de TOKEN na linha (ver erroDeToken.ts) — só quando ele MUDA. Cada escrita mexe
 * no `updated_at`, e o polling da reconexão (`use-reconectar-google`) lê "escrita nova na
 * linha" como "a pessoa autorizou": regravar a cada 15 min a linha que está sendo reconectada
 * podia encerrar a reconexão antes da hora. Falha aqui não derruba o sync das outras agendas.
 */
async function marcarErroDeToken(
  admin: ReturnType<typeof createClient>,
  integ: Integration,
  codigo: ErroDeTokenAgenda,
) {
  if (integ.calendar_token_error === codigo) return;
  try {
    const { error } = await admin
      .from('calendar_integrations')
      .update({ calendar_token_error: codigo })
      .eq('id', integ.id);
    if (error) console.error('[calendar] falha ao gravar calendar_token_error', integ.id, error);
  } catch (e) {
    console.error('[calendar] falha ao gravar calendar_token_error', integ.id, e);
  }
}

async function upsertCalendarIntegrations(
  admin: ReturnType<typeof createClient>,
  rows: Array<Record<string, unknown>>,
) {
  for (const row of rows) {
    const ownerUserId = (row.owner_user_id as string | null | undefined) ?? null;
    const accountEmail = row.account_email as string | undefined;
    const externalCalendarId = row.external_calendar_id as string | undefined;

    if (!accountEmail || !externalCalendarId) continue;

    let lookup = admin
      .from('calendar_integrations')
      .select('id')
      .eq('account_email', accountEmail)
      .eq('external_calendar_id', externalCalendarId)
      .limit(1);

    lookup = ownerUserId
      ? lookup.eq('owner_user_id', ownerUserId)
      : lookup.is('owner_user_id', null);

    const { data: existing, error: lookupError } = await lookup;
    if (lookupError) throw lookupError;

    if (existing?.[0]?.id) {
      // Linha que uma CAIXA DE E-MAIL usa: NUNCA sobrescrever o token dela aqui.
      // O grant do Calendar normalmente não tem escopo Gmail — gravá-lo por cima
      // derrubava envio e sync da caixa em silêncio (o `scopes` continuava
      // dizendo gmail.send, então nada acusava o problema).
      // Incidente: bruno@wisenetix.com.br, 19-20/08/2026.
      const { data: caixaRef } = await admin
        .from('email_caixas_conectadas')
        .select('id')
        .eq('calendar_integration_id', existing[0].id)
        .eq('ativo', true)
        .limit(1);

      const patch = atualizacaoAgendaDescoberta(row, Boolean(caixaRef?.[0]?.id));
      if (caixaRef?.[0]?.id) {
        console.warn('[calendar] token preservado (linha usada por caixa de e-mail)', existing[0].id);
      }

      const { error: updateError } = await admin
        .from('calendar_integrations')
        .update(patch)
        .eq('id', existing[0].id);
      if (updateError) throw updateError;
    } else {
      const { error: insertError } = await admin
        .from('calendar_integrations')
        .insert(row);
      if (insertError) throw insertError;
    }
  }
}

async function discoverSubCalendars(admin: any, integ: Integration, accessToken: string) {
  if (!integ.account_email) return;
  const res = await fetch(
    'https://www.googleapis.com/calendar/v3/users/me/calendarList?minAccessRole=reader',
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  const json = await res.json();
  if (!res.ok) {
    console.error('calendarList failed', json);
    return;
  }
  const items: Array<{ id: string; summary: string; backgroundColor?: string; primary?: boolean }> =
    Array.isArray(json?.items) ? json.items : [];
  if (items.length === 0) return;

  const primaryItem = items.find(i => i.primary) ?? items[0];
  const primaryId = primaryItem?.id ?? 'primary';

  // Atualiza esta integração como primary se ainda não foi marcada
  if (!integ.is_primary || integ.external_calendar_id !== primaryId) {
    await admin
      .from('calendar_integrations')
      .update({
        is_primary: true,
        external_calendar_id: primaryId,
        display_name: primaryItem?.summary ?? 'Principal',
        color: primaryItem?.backgroundColor ?? undefined,
      })
      .eq('id', integ.id);
    integ.external_calendar_id = primaryId;
    integ.is_primary = true;
  }

  // Apenas sub-agendas novas começam desmarcadas; as existentes mantêm a seleção.
  const subs = items.filter(i => i.id !== primaryId).map(i => ({
    owner_user_id: integ.owner_user_id,
    scope: integ.scope ?? 'personal',
    provider: 'google',
    account_email: integ.account_email,
    external_calendar_id: i.id,
    display_name: i.summary || i.id,
    color: i.backgroundColor || '#7C3AED',
    oauth_access_token: accessToken,
    oauth_refresh_token: integ.oauth_refresh_token,
    oauth_token_expires_at: integ.oauth_token_expires_at,
    scopes: integ.scopes,
    is_primary: false,
    selected: false,
    is_active: true,
  }));

  if (subs.length > 0) {
    try {
      await upsertCalendarIntegrations(admin, subs);
    } catch (error) {
      console.error('upsert sub-calendars failed', error);
    }
  }
}

async function refreshAccessToken(refreshToken: string) {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`refresh_failed: ${JSON.stringify(json)}`);
  return {
    access_token: json.access_token as string,
    expires_in: json.expires_in as number,
  };
}

async function ensureToken(admin: any, integ: Integration) {
  const expiresAt = integ.oauth_token_expires_at ? new Date(integ.oauth_token_expires_at).getTime() : 0;
  const now = Date.now();
  if (integ.oauth_access_token && expiresAt - now > 60_000) {
    return integ.oauth_access_token;
  }
  if (!integ.oauth_refresh_token) throw new Error('no_refresh_token');
  const fresh = await refreshAccessToken(integ.oauth_refresh_token);
  const newExpiresAt = new Date(Date.now() + fresh.expires_in * 1000).toISOString();
  await admin
    .from('calendar_integrations')
    .update({ oauth_access_token: fresh.access_token, oauth_token_expires_at: newExpiresAt })
    .eq('id', integ.id);
  return fresh.access_token;
}

async function syncIntegration(admin: any, integ: Integration) {
  const accessToken = await ensureToken(admin, integ);

  // Se esta integração for a primary (ou ainda não diferenciada), descobre sub-agendas
  if (integ.is_primary || !integ.external_calendar_id || integ.external_calendar_id === 'primary') {
    try {
      await discoverSubCalendars(admin, integ, accessToken);
    } catch (e) {
      console.error('discoverSubCalendars error', e);
    }
  }

  const calendarId = integ.external_calendar_id || 'primary';

  const timeMin = new Date(Date.now() - DIAS_PARA_TRAS * 86400_000).toISOString();
  const timeMax = new Date(Date.now() + DIAS_PARA_FRENTE * 86400_000).toISOString();

  const events: any[] = [];
  let pageToken: string | undefined = undefined;

  do {
    const u = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
    u.searchParams.set('timeMin', timeMin);
    u.searchParams.set('timeMax', timeMax);
    u.searchParams.set('singleEvents', 'true');
    u.searchParams.set('orderBy', 'startTime');
    u.searchParams.set('maxResults', '250');
    if (pageToken) u.searchParams.set('pageToken', pageToken);

    const res = await fetch(u.toString(), { headers: { Authorization: `Bearer ${accessToken}` } });
    const json = await res.json();
    if (!res.ok) throw new Error(`events_fetch_failed: ${JSON.stringify(json)}`);
    events.push(...(json.items || []));
    pageToken = json.nextPageToken;
  } while (pageToken);

  // Linhas do cache, iguais para todas as cópias desta agenda (só o integration_id muda).
  // Por id: a mesma resposta não pode levar o evento duas vezes ao mesmo lote do upsert.
  const porEvento = new Map<string, Record<string, unknown>>();
  for (const ev of events) {
    if (ev.status === 'cancelled' || !ev.id) continue;
    const allDay = !!ev.start?.date;
    const startsAt = allDay
      ? new Date(`${ev.start.date}T00:00:00`).toISOString()
      : new Date(ev.start.dateTime).toISOString();
    const endsAt = allDay
      ? new Date(`${ev.end.date}T00:00:00`).toISOString()
      : new Date(ev.end.dateTime).toISOString();

    porEvento.set(ev.id, {
      external_event_id: ev.id,
      title: ev.summary || '(sem título)',
      description: ev.description ?? null,
      location: ev.location ?? null,
      starts_at: startsAt,
      ends_at: endsAt,
      all_day: allDay,
      attendees: ev.attendees ?? null,
      meeting_link: ev.hangoutLink || ev.conferenceData?.entryPoints?.[0]?.uri || null,
      raw: ev,
    });
  }
  const linhas = [...porEvento.values()];
  const vistos = [...porEvento.keys()];

  const upserted = await gravarEventos(admin, integ.id, linhas);
  const removidos = await reconciliar(admin, integ.id, vistos, timeMin, timeMax);

  // Mark synced — e limpa o erro de token: se chegou aqui, o token renovou e leu a agenda.
  const agora = new Date().toISOString();
  await admin
    .from('calendar_integrations')
    .update({ last_synced_at: agora, calendar_token_error: null })
    .eq('id', integ.id);

  // CÓPIAS (30/12/2026): a mesma agenda Google conectada mais de uma vez pela MESMA conta
  // (reconexões, global + pessoal). O Calendário junta as cópias num item só do "Exibir agendas"
  // e mostra os eventos de todas — a cópia que ninguém sincronizava seguia exibindo evento
  // apagado ou remarcado desde a última vez que rodou (as da conta do programa estavam paradas
  // em maio e agosto). Mesma conta = mesmo acesso, então os eventos lidos agora valem para elas.
  // O carimbo vai, a marca de erro de token NÃO: o token da cópia não foi testado aqui.
  const copias = await copiasDaAgenda(admin, integ, calendarId);
  for (const copia of copias) {
    try {
      await gravarEventos(admin, copia.id, linhas);
      await reconciliar(admin, copia.id, vistos, timeMin, timeMax);
      await admin.from('calendar_integrations').update({ last_synced_at: agora }).eq('id', copia.id);
    } catch (e) {
      console.error('[calendar] cópia não atualizada', copia.id, e);
    }
  }

  return { events: events.length, upserted, removidos, copias: copias.map((c) => c.id) };
}

/**
 * Grava em LOTES (30/12/2026). Era um upsert por evento: com a agenda de 12 meses e as cópias,
 * a rodada passava de milhares de chamadas ao banco. Lote que falha cai para um a um, para que um
 * evento ruim não derrube os outros 499 (como era antes).
 */
async function gravarEventos(admin: any, integrationId: string, linhas: Array<Record<string, unknown>>) {
  let gravados = 0;
  for (let i = 0; i < linhas.length; i += TAMANHO_DO_LOTE) {
    const lote = linhas.slice(i, i + TAMANHO_DO_LOTE).map((l) => ({ ...l, integration_id: integrationId }));
    const { error } = await admin
      .from('calendar_events_cache')
      .upsert(lote, { onConflict: 'integration_id,external_event_id' });
    if (!error) { gravados += lote.length; continue; }
    console.error('[calendar] upsert do lote falhou, gravando um a um', integrationId, error);
    for (const row of lote) {
      const { error: erroLinha } = await admin
        .from('calendar_events_cache')
        .upsert(row, { onConflict: 'integration_id,external_event_id' });
      if (erroLinha) console.error('upsert failed', erroLinha, row.external_event_id);
      else gravados++;
    }
  }
  return gravados;
}

// RECONCILIA: evento apagado no Google some da resposta (o list não devolve
// cancelado), e o upsert sozinho nunca removia nada -> a cópia ficava no cache
// pra sempre e vazava pras telas que leem o espelho (ex.: "Aulas de abertura").
//
// Só apaga DENTRO da janela que acabamos de buscar: todo evento com starts_at
// entre timeMin e timeMax necessariamente termina depois de timeMin, então o
// Google o teria devolvido se ainda existisse -> não estar na resposta = foi
// apagado/cancelado. Fora da janela nada é tocado.
//
// Seguro contra falha de API: qualquer erro no fetch/paginação dá throw antes,
// então nunca se chega aqui com uma lista parcial.
// O diff é calculado aqui (e o delete vai por id, em lotes) de propósito: um
// `not.in.(<todos os ids>)` viraria uma URL de dezenas de KB numa agenda cheia
// (>1000 eventos na janela) e estouraria o limite do PostgREST/Kong.
async function reconciliar(admin: any, integrationId: string, vistos: string[], timeMin: string, timeMax: string) {
  let removidos = 0;
  try {
    const vivos = new Set(vistos);
    const orfaos: string[] = [];

    // Paginado: o PostgREST corta em 1000 linhas em silêncio, e agenda cheia passa
    // disso na janela -> sem paginar, a reconciliação só limparia parte.
    for (let from = 0; ; from += 1000) {
      const { data: pagina, error: selErr } = await admin
        .from('calendar_events_cache')
        .select('id, external_event_id')
        .eq('integration_id', integrationId)
        .gte('starts_at', timeMin)
        .lte('starts_at', timeMax)
        .order('id')
        .range(from, from + 999);
      if (selErr) throw selErr;
      if (!pagina || pagina.length === 0) break;

      for (const r of pagina as any[]) {
        if (!vivos.has(r.external_event_id)) orfaos.push(r.id);
      }
      if (pagina.length < 1000) break;
    }

    for (let i = 0; i < orfaos.length; i += 100) {
      const lote = orfaos.slice(i, i + 100);
      const { error } = await admin.from('calendar_events_cache').delete().in('id', lote);
      if (error) throw error;
      removidos += lote.length;
    }
  } catch (e) {
    // Reconciliação é best-effort: falhar aqui não pode derrubar o sync (que já
    // gravou os eventos atuais).
    console.error('reconcile failed', integrationId, e);
  }
  return removidos;
}

/** Outras conexões ATIVAS da mesma conta Google para a mesma agenda (ver "CÓPIAS" acima). */
async function copiasDaAgenda(admin: any, integ: Integration, calendarId: string) {
  const alvo = calendarId.trim().toLowerCase();
  if (!integ.account_email || !alvo || alvo === 'primary') return [] as Array<{ id: string }>;
  const { data, error } = await admin
    .from('calendar_integrations')
    .select('id, external_calendar_id')
    .eq('account_email', integ.account_email)
    .eq('is_active', true);
  if (error) {
    console.error('[calendar] falha ao procurar cópias da agenda', integ.id, error);
    return [] as Array<{ id: string }>;
  }
  return ((data ?? []) as Array<{ id: string; external_calendar_id: string | null }>)
    .filter((r) => r.id !== integ.id && (r.external_calendar_id ?? '').trim().toLowerCase() === alvo);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE);

  const chamador = await quemChama(req.headers, {
    chaveServico: SERVICE_ROLE,
    cronValido: async (segredo) =>
      (await admin.rpc('calendar_b2b_validar_cron', { p_secret: segredo })).data === true,
    usuarioValido: async (jwt) => {
      const { data, error } = await admin.auth.getUser(jwt);
      return !error && !!data?.user;
    },
  });
  if (!chamador) {
    return new Response(JSON.stringify({ error: 'Não autenticado.' }), {
      status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let integrationId: string | undefined;
  try {
    const body = await req.json().catch(() => ({}));
    integrationId = body.integration_id;
  } catch { /* ignore */ }

  if (!integrationId && chamador === 'usuario') {
    return new Response(JSON.stringify({ error: 'Informe a agenda (integration_id).' }), {
      status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  // Quando integration_id é informado, sincroniza ela + todas as sub-agendas
  // SELECTED da mesma conta (mesmo owner_user_id e account_email).
  let toSync: Integration[] = [];

  if (integrationId) {
    const { data: base, error: bErr } = await admin
      .from('calendar_integrations')
      .select(COLUNAS_SYNC)
      .eq('id', integrationId)
      .maybeSingle();
    if (bErr || !base) {
      return new Response(JSON.stringify({ error: bErr?.message || 'not_found' }), {
        status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    toSync.push(base as Integration);

    // Demais sub-agendas SELECTED da mesma conta
    const { data: siblings } = await admin
      .from('calendar_integrations')
      .select(COLUNAS_SYNC)
      .eq('is_active', true)
      .eq('selected', true)
      .eq('account_email', (base as any).account_email)
      .eq('owner_user_id', (base as any).owner_user_id)
      .neq('id', integrationId)
      .not('oauth_refresh_token', 'is', null);
    toSync.push(...((siblings ?? []) as Integration[]));
  } else {
    // Rodada completa = só as SELECIONADAS. As agendas que alguém vê no "Exibir agendas" vêm uma
    // a uma, pelo cron `calendar-sync-agendas-vistas` (função do banco
    // calendar_sincronizar_agendas_vistas, migration 20261231003000).
    const { data, error } = await admin
      .from('calendar_integrations')
      .select(COLUNAS_SYNC)
      .eq('is_active', true)
      .eq('selected', true)
      .not('oauth_refresh_token', 'is', null);
    if (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    toSync = (data ?? []) as Integration[];
  }

  const integrations = toSync;

  const results: any[] = [];
  for (const integ of (integrations ?? []) as Integration[]) {
    try {
      const r = await syncIntegration(admin, integ);
      results.push({ integration_id: integ.id, ok: true, ...r });
    } catch (e) {
      console.error('sync error', integ.id, e);
      // Erro de token vai para a LINHA (calendar_token_error), não só para esta resposta —
      // antes ele morria aqui e a agenda ficava parada sem ninguém saber. Transitório não grava.
      const codigo = erroDeTokenDaAgenda(e);
      if (codigo) await marcarErroDeToken(admin, integ, codigo);
      results.push({
        integration_id: integ.id,
        ok: false,
        error: (e as Error).message,
        ...(codigo ? { calendar_token_error: codigo } : {}),
      });
    }
  }

  return new Response(JSON.stringify({ results }), {
    status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
