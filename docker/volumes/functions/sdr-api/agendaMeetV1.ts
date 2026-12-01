import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { obterTokenGoogleSdr } from '../_shared/googleSdrToken.ts'

export type MeetV1 =
  | { status: 'disponivel'; link: string }
  | { status: 'pendente'; link: null; motivo: 'agenda_sem_integracao' | 'link_em_geracao' | 'sincronizacao_indisponivel' }

export type ReuniaoGoogleV1 = {
  id: string
  sdr_id: string
  vendedor_id: string
  data_agendamento: string
  data_fim_agendamento: string
  link_reuniao: string | null
  google_event_id: string | null
  pos_graduacao_interesse: string
  vendedor: { name: string; id_calendar: string | null } | null
  lead: { nome: string } | null
}

type EventoGoogle = {
  id: string
  status?: string
  hangoutLink?: string | null
  conferenceData?: { entryPoints?: { entryPointType: string; uri: string }[] }
}

export async function sincronizarMeetV1(banco: SupabaseClient, reuniao: ReuniaoGoogleV1): Promise<MeetV1> {
  if (reuniao.link_reuniao) return { status: 'disponivel', link: reuniao.link_reuniao }
  const calendarId = reuniao.vendedor?.id_calendar
  if (!calendarId) return { status: 'pendente', link: null, motivo: 'agenda_sem_integracao' }

  try {
    const token = await obterTokenGoogleSdr(banco)
    const eventos = 'https://www.googleapis.com/calendar/v3/calendars/' + encodeURIComponent(calendarId) + '/events'
    // ID estável na agenda do Google recupera a criação mesmo se a resposta do POST se perder.
    const id = reuniao.google_event_id ?? 'ppgsdr' + reuniao.id.replaceAll('-', '').toLowerCase()
    const eventoUrl = eventos + '/' + encodeURIComponent(id)
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }
    const consultar = () => fetch(eventoUrl, { headers, signal: AbortSignal.timeout(10_000) })
    let resposta = await consultar()
    if (resposta.status === 404 && !reuniao.google_event_id) {
      resposta = await fetch(eventos + '?conferenceDataVersion=1&sendUpdates=none', {
        method: 'POST', headers, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          id,
          summary: 'Reunião PPG — ' + (reuniao.lead?.nome || 'Lead'),
          description: 'Agendamento: ' + reuniao.id + '\nCurso: ' + reuniao.pos_graduacao_interesse,
          start: { dateTime: reuniao.data_agendamento, timeZone: 'America/Sao_Paulo' },
          end: { dateTime: reuniao.data_fim_agendamento, timeZone: 'America/Sao_Paulo' },
          conferenceData: { createRequest: {
            requestId: id, conferenceSolutionKey: { type: 'hangoutsMeet' },
          } },
        }),
      })
      if (resposta.status === 409) resposta = await consultar()
    }
    if (!resposta.ok) throw new Error('Google Calendar respondeu ' + resposta.status)
    const evento: EventoGoogle = await resposta.json()
    if (evento.id !== id || evento.status === 'cancelled') throw new Error('Evento Google indisponível')
    const link = evento.hangoutLink || evento.conferenceData?.entryPoints
      ?.find((ponto) => ponto.entryPointType === 'video')?.uri || null

    // Se houve remarcação durante a chamada, o vínculo anterior fica fora do horário atual.
    const { data, error } = await banco.from('agendamentos')
      .update({ google_event_id: id, ...(link ? { link_reuniao: link } : {}) })
      .eq('id', reuniao.id)
      .eq('sdr_id', reuniao.sdr_id)
      .eq('vendedor_id', reuniao.vendedor_id)
      .eq('data_agendamento', reuniao.data_agendamento)
      .neq('status', 'cancelado')
      .select('link_reuniao')
      .maybeSingle()
    if (error || !data) throw new Error('Vínculo do evento Google indisponível')
    return data.link_reuniao
      ? { status: 'disponivel', link: data.link_reuniao }
      : { status: 'pendente', link: null, motivo: 'link_em_geracao' }
  } catch {
    console.warn('[sdr-api/v1] Meet pendente para reunião', reuniao.id)
    return { status: 'pendente', link: null, motivo: 'sincronizacao_indisponivel' }
  }
}
