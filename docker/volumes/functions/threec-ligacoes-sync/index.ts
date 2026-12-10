// Espelha as ligações do 3C, uma linha por chamada, para a Jornada do Lead (10/12/2026).
// Regra e medidas em ./ligacoes.ts e em docs/Telefonia (3C).md → "Ligações por lead".
//
// Quem chama: só o banco (pg_cron, com a chave de serviço).
//   POST ?modo=recente   cron threec-ligacoes-recente, de 10 em 10 min
//   POST ?modo=retro     cron threec-ligacoes-retro, de minuto em minuto, até chegar ao piso
//
// A resposta nunca traz telefone, URL nem token: só contagens e o cursor.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { exigirAcesso, respostaAcessoNegado } from '../_shared/acesso.ts'
import {
  type Estado, FalhaLeitura, lerJanela, type Linha, type Orcamento,
  RELEITURA_CURTA_MS, RELEITURA_LONGA_MS, sincronizarRecente, sincronizarRetro,
} from './ligacoes.ts'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const THREEC_BASE = Deno.env.get('THREEC_BASE_URL') ?? 'https://app.3c.plus/api/v1'
const THREEC_TOKEN =
  Deno.env.get('3C_TOKEN_API') ??
  Deno.env.get('THREEC_API_TOKEN') ??
  Deno.env.get('THREEC_TOKEN') ??
  ''

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })

// Orçamento por rodada (ver o porquê em ./ligacoes.ts): páginas de 500 chamadas e segundos de relógio.
const ORCAMENTO = { recente: { paginas: 40, segundos: 40 }, retro: { paginas: 20, segundos: 25 } }
const LOTE = 500

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  try { await exigirAcesso(req, { servico: true }) } catch (e) { return respostaAcessoNegado(e, corsHeaders) }
  if (!THREEC_TOKEN) return json({ error: '3C_TOKEN_API nao configurado' }, 500)

  const modo = new URL(req.url).searchParams.get('modo') === 'retro' ? 'retro' : 'recente'
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  try {
    const lido = await supabase.from('threec_ligacoes_sync')
      .select('cursor_em, retro_ate, retro_piso, retro_concluida_em').eq('id', true).maybeSingle()
    if (lido.error || !lido.data) return json({ ok: false, erro: 'ESTADO_LEITURA' }, 500)
    const estado = lido.data as Estado

    const agoraMs = () => Date.now()
    const orcamento: Orcamento = { paginas: ORCAMENTO[modo].paginas, ateMs: agoraMs() + ORCAMENTO[modo].segundos * 1000 }
    const dependencias = {
      estado, agoraMs, orcamento,
      // A primeira rodada de cada hora relê 2 h (ligação longa e qualificação tardia); as outras, 15 min.
      releituraMs: new Date().getUTCMinutes() < 10 ? RELEITURA_LONGA_MS : RELEITURA_CURTA_MS,
      ler: (deMs: number, ateMs: number) => lerJanela({
        base: THREEC_BASE, token: THREEC_TOKEN, deMs, ateMs, orcamento, agoraMs,
        buscar: (url, init) => fetch(url, init),
      }),
      gravar: async (linhas: Linha[]) => {
        let total = 0
        for (let i = 0; i < linhas.length; i += LOTE) {
          const r = await supabase.rpc('threec_ligacoes_gravar', { p_itens: linhas.slice(i, i + LOTE) })
          if (r.error) throw new FalhaLeitura('GRAVACAO')
          total += Number(r.data ?? 0)
        }
        return total
      },
      checkpoint: async (campo: 'cursor' | 'retro', ate: string) => {
        const r = await supabase.rpc('threec_ligacoes_checkpoint', campo === 'cursor' ? { p_cursor: ate } : { p_retro_ate: ate })
        if (r.error) throw new FalhaLeitura('CHECKPOINT')
      },
    }
    const resultado = modo === 'retro' ? await sincronizarRetro(dependencias) : await sincronizarRecente(dependencias)
    return json({ ok: true, ...resultado })
  } catch (erro) {
    // Só o código nosso sai na resposta e no log: erro de fetch ou do PostgREST pode trazer token ou telefone.
    const codigo = erro instanceof FalhaLeitura ? erro.codigo : 'OPERACAO_INCOMPLETA'
    console.error('[threec-ligacoes-sync]', modo, codigo)
    return json({ ok: false, modo, erro: codigo }, 502)
  }
})
