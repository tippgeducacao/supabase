import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'

/** A mesma conta Workspace atende à agenda do SDR e ao contrato v1. */
export async function obterTokenGoogleSdr(banco: SupabaseClient): Promise<string> {
  const id = Deno.env.get('AGENTE_SDR_GCAL_INTEGRATION_ID')
  if (!id) throw new Error('Integração Google do SDR não configurada')
  const { data: integ, error } = await banco
    .from('calendar_integrations')
    .select('id, oauth_access_token, oauth_refresh_token, oauth_token_expires_at, is_active')
    .eq('id', id)
    .maybeSingle()
  if (error || !integ?.is_active) throw new Error('Integração Google do SDR indisponível')

  const expiraEm = Date.parse(integ.oauth_token_expires_at ?? '')
  if (integ.oauth_access_token && expiraEm - Date.now() > 60_000) return integ.oauth_access_token
  if (!integ.oauth_refresh_token) throw new Error('Integração Google do SDR sem renovação')

  const resposta = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CALENDAR_CLIENT_ID') ?? '',
      client_secret: Deno.env.get('GOOGLE_CALENDAR_CLIENT_SECRET') ?? '',
      refresh_token: integ.oauth_refresh_token,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10_000),
  })
  if (!resposta.ok) throw new Error(`Renovação da conta Google recusada (${resposta.status})`)
  const { access_token, expires_in } = await resposta.json()
  if (typeof access_token !== 'string' || !access_token || !Number.isFinite(expires_in)) {
    throw new Error('Resposta de renovação da conta Google inválida')
  }
  await banco.from('calendar_integrations').update({
    oauth_access_token: access_token,
    oauth_token_expires_at: new Date(Date.now() + expires_in * 1000).toISOString(),
  }).eq('id', integ.id)
  return access_token
}
