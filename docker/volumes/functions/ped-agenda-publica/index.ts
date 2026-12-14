// acesso: publico — página /pedagogico do professor, sem login; a credencial é o token assinado (HMAC) ou o código da campanha no ar, toda regra mora em RPCs só de service_role e o marcar tem freio por IP
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { corsHeaders } from '../_shared/cors.ts';

/**
 * A agenda do PEDAGÓGICO, aberta ao PROFESSOR (14/12/2026).
 *
 * Pedido do Rafael para a Adri: a mesma lógica da agenda de entrevistas do RH
 * (`rh-agenda-publica`), para o Pedagógico marcar conversas com professores pelo número 0638.
 * Módulo próprio no banco (`ped_agenda_*`); ver docs/Pedagógico.md → "Agenda do Pedagógico".
 *
 * Dois links, a mesma edge:
 *  - PESSOAL (`/pedagogico/agendar/<token>`, corpo com `token`): o token é o id do lead + uma
 *    assinatura HMAC (56 hex), conferida no banco. Quem abre vê o primeiro nome e os horários
 *    DELE: os da campanha, se o card dele no Seletivo está numa etapa da campanha; senão, os
 *    próximos 3 dias com horário da agenda do dia a dia.
 *  - CAMPANHA (`/pedagogico/campanha/<código>`, corpo com `campanha`): um só, gerado quando a
 *    campanha é publicada. Mostra os horários livres da campanha; a pessoa diz nome e WhatsApp
 *    só ao confirmar. Quem não está no funil vira card na primeira etapa da campanha.
 *
 * Diferença de propósito em relação ao RH: a página NÃO remarca. Quem já tem conversa marcada
 * vê a conversa e é orientado a responder a mensagem no WhatsApp para trocar. Motivos:
 *  - apagar o evento antigo do Google exige sessão de gente (`google-calendar-update-event`);
 *    remarcar por aqui deixaria evento fantasma na agenda da Adri;
 *  - no link da campanha, quem digitasse o número de outro professor moveria a conversa dele.
 *
 * Por que uma edge, e não RPC direto do navegador: `anon` não pode ter nada aqui (as RPCs
 * `ped_agenda_publica_*` são só de service_role). A página nunca fala com o banco.
 *
 * Marcar é `ped_agenda_marcar__interno`, a mesma da equipe: a trava contra dois professores no
 * mesmo horário é a exclusão por sobreposição de `ped_agenda_entrevistas`; ler "está livre?"
 * antes de gravar não impede o INSERT concorrente. Conflito volta como CÓDIGO
 * ('acabou_de_ser_pego'), nunca errcode 40001 (o PostgREST repetiria em loop).
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

type Modalidade = 'presencial' | 'online';

interface Horario {
  inicio: string;
  fim: string;
  rotulo: string;
  /** Da faixa liberada: 'ambos' é o único caso em que o professor escolhe o formato. */
  modalidade: 'presencial' | 'online' | 'ambos';
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Quantos dias com horário o professor vê na agenda do dia a dia (a régua do RH). */
const DIAS_COM_HORARIO = 3;

// Freio de abuso para o MARCAR (por IP, em memória), a mesma régua das outras agendas públicas.
// Carregar não conta: abrir a página várias vezes não é abuso.
const tentativas = new Map<string, { n: number; ate: number }>();
const MAX_MARCAR = 8;
const JANELA_MS = 10 * 60_000;

function podeMarcar(ip: string): boolean {
  const agora = Date.now();
  const t = tentativas.get(ip);
  if (!t || agora > t.ate) {
    tentativas.set(ip, { n: 1, ate: agora + JANELA_MS });
    return true;
  }
  t.n += 1;
  return t.n <= MAX_MARCAR;
}

// IP do cliente SEM confiar no que o cliente manda: o PRIMEIRO valor do x-forwarded-for é
// forjável; varre da direita (o que os NOSSOS proxies apuseram) e pega o primeiro IP público.
const IP_PRIVADO_RE = /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:)/i;
function ipDe(req: Request): string {
  const cf = req.headers.get('cf-connecting-ip');
  if (cf) return cf.trim();
  const partes = (req.headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  for (let i = partes.length - 1; i >= 0; i--) {
    if (!IP_PRIVADO_RE.test(partes[i])) return partes[i];
  }
  return partes[partes.length - 1] || 'desconhecido';
}

function primeiraLinha<T>(data: unknown): T | null {
  return ((Array.isArray(data) ? data[0] : data) ?? null) as T | null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  try {
    const body = await req.json().catch(() => ({}));
    const acao = String(body?.acao ?? 'carregar');
    const campanha = String(body?.campanha ?? '').trim().toLowerCase();
    const token = String(body?.token ?? '').trim().toLowerCase();
    const nome = String(body?.nome ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);

    if (!campanha && !token) return json({ ok: false, motivo: 'link_invalido' });
    if (acao === 'marcar' && !podeMarcar(ipDe(req))) {
      return json({ ok: false, motivo: 'muitas_tentativas' });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
    let leadId = '';
    let primeiroNome: string | null = null;
    let livres: Horario[] = [];
    let origem: 'link_pessoal' | 'link_campanha' = 'link_pessoal';

    if (campanha) {
      // ── Link da campanha: abre direto nos horários livres ─────────────────────
      if (!/^[0-9a-f]{12}$/.test(campanha)) return json({ ok: false, motivo: 'campanha_encerrada' });

      const { data: noAr, error: erroCampanha } = await admin.rpc('ped_agenda_publica_campanha', {
        p_codigo: campanha,
      });
      if (erroCampanha) throw erroCampanha;
      if (!primeiraLinha(noAr)) return json({ ok: false, motivo: 'campanha_encerrada' });

      const { data: daCampanha, error: erroHorarios } = await admin.rpc('ped_agenda_horarios_da_campanha');
      if (erroHorarios) throw erroHorarios;
      livres = (daCampanha ?? []) as Horario[];

      if (acao === 'carregar') return json({ ok: true, horarios: livres });
      if (acao !== 'marcar') return json({ ok: false, motivo: 'acao_invalida' }, 400);

      // Quem é, só agora: o WhatsApp e, se o número não achar ninguém no Seletivo, o nome exato.
      const whatsapp = String(body?.whatsapp ?? '').replace(/\D/g, '').slice(0, 15);
      if (nome.length < 2 || whatsapp.length < 10) return json({ ok: false, motivo: 'contato_incompleto' });

      const { data: achado, error: erroContato } = await admin.rpc('ped_agenda_publica_por_contato', {
        p_whatsapp: whatsapp,
        p_nome: nome,
      });
      if (erroContato) throw erroContato;
      const a = primeiraLinha<{ achados: number; lead_id: string | null }>(achado);

      if (a?.lead_id && (a.achados ?? 0) <= 1) {
        leadId = a.lead_id;
      } else {
        // Ninguém com esse número, nem exatamente uma pessoa com esse nome: marca do mesmo jeito.
        // O contato (achado pelo número em qualquer funil, ou novo) ganha card na 1ª etapa da campanha.
        const { data: novo, error: erroNovo } = await admin.rpc('ped_agenda_campanha_novo_professor', {
          p_nome: nome,
          p_whatsapp: whatsapp,
        });
        if (erroNovo) throw erroNovo;
        if (!novo) return json({ ok: false, motivo: 'contato_incompleto' });
        leadId = String(novo);
      }

      // Já tem conversa pela frente: não remarca por aqui (ver o cabeçalho) e não conta quando é.
      const { data: marcada, error: erroMarcada } = await admin.rpc('ped_agenda__conversa_marcada', {
        p_lead: leadId,
      });
      if (erroMarcada) throw erroMarcada;
      if (marcada) return json({ ok: false, motivo: 'ja_marcada' });

      origem = 'link_campanha';
      // O que volta para a página é o nome que a própria pessoa DIGITOU, nunca o do cadastro:
      // quem digita o número de outro não descobre de quem ele é.
      primeiroNome = nome.split(' ')[0];
    } else {
      // ── Link pessoal ──────────────────────────────────────────────────────────
      if (!/^[0-9a-f]{56}$/.test(token)) return json({ ok: false, motivo: 'link_invalido' });

      const { data: achado, error: erroToken } = await admin.rpc('ped_agenda_publica_por_token', {
        p_token: token,
      });
      if (erroToken) throw erroToken;
      const p = primeiraLinha<{
        lead_id: string | null;
        primeiro_nome: string | null;
        entrevista_id: string | null;
        entrevista_inicio: string | null;
        entrevista_fim: string | null;
        entrevista_rotulo: string | null;
        entrevista_modalidade: string | null;
        entrevista_link: string | null;
      }>(achado);
      // Mesma resposta para "token adulterado" e "contato que não existe mais".
      if (!p?.lead_id) return json({ ok: false, motivo: 'link_invalido' });
      leadId = p.lead_id;
      primeiroNome = p.primeiro_nome ?? null;

      if (p.entrevista_inicio) {
        const entrevista = {
          inicio: p.entrevista_inicio,
          fim: p.entrevista_fim,
          rotulo: p.entrevista_rotulo,
          modalidade: p.entrevista_modalidade ?? 'online',
          link: p.entrevista_link ?? null,
        };
        if (acao === 'carregar') return json({ ok: true, primeiro_nome: primeiroNome, horarios: [], entrevista });
        return json({ ok: false, motivo: 'ja_marcada', entrevista });
      }

      const { data: livresRaw, error: erroHorarios } = await admin.rpc('ped_agenda_horarios_do_professor', {
        p_lead: leadId,
        p_dias_com_horario: DIAS_COM_HORARIO,
      });
      if (erroHorarios) throw erroHorarios;
      livres = (livresRaw ?? []) as Horario[];

      if (acao === 'carregar') {
        return json({ ok: true, primeiro_nome: primeiroNome, horarios: livres, entrevista: null });
      }
      if (acao !== 'marcar') return json({ ok: false, motivo: 'acao_invalida' }, 400);
    }

    // ── Marcar ────────────────────────────────────────────────────────────────
    const inicio = String(body?.inicio ?? '');
    const slot = livres.find((h) => h.inicio === inicio);
    if (!slot) {
      // Some da lista quem foi pego enquanto a página estava aberta, e o que não é da agenda
      // desta pessoa.
      return json({ ok: false, motivo: 'horario_indisponivel' });
    }

    // O formato é da FAIXA; o professor só escolhe quando a casa abriu o horário para os dois.
    const pedida: Modalidade = body?.modalidade === 'presencial' ? 'presencial' : 'online';
    const modalidade: Modalidade = slot.modalidade === 'ambos' ? pedida : (slot.modalidade as Modalidade);

    const { data: marcado, error: erroMarcar } = await admin.rpc('ped_agenda_marcar__interno', {
      p_lead_id: leadId,
      p_inicio: inicio,
      p_por: 'professor',
      // Link da campanha: o horário é conferido contra a campanha, seja qual for a etapa do card.
      p_campanha: origem === 'link_campanha',
      p_forcar: false,
      p_modalidade: modalidade,
      p_link: null,
      p_origem: origem,
      p_fim: null,
    });
    if (erroMarcar) throw erroMarcar;

    const r = primeiraLinha<{
      ok: boolean;
      motivo: string | null;
      entrevista_id: string;
      inicio: string;
      fim: string;
      rotulo: string;
      modalidade: Modalidade;
      link_online: string | null;
    }>(marcado);
    if (!r?.ok) return json({ ok: false, motivo: r?.motivo ?? 'falhou' });

    // ── Evento na agenda do Google, e a sala do Meet quando é online ──────────
    //
    // Secundário de propósito: a conversa já está travada no banco, que é a fonte da verdade.
    // Se o Google falhar, o professor não pode ver erro depois de ter conseguido o horário (a
    // confirmação sai em 1 minuto dizendo que o link chega antes de começar).
    let link: string | null = r.link_online ?? null;
    try {
      const { data: cfg } = await admin
        .from('ped_agenda_config')
        .select('calendar_integration_id, local, link_online_padrao')
        .eq('id', true)
        .maybeSingle();

      const salaFixa = String(cfg?.link_online_padrao ?? '').trim() || null;
      const online = r.modalidade === 'online';
      const pedirMeet = online && !salaFixa;

      if (cfg?.calendar_integration_id) {
        const res = await fetch(`${SUPABASE_URL}/functions/v1/google-calendar-create-event`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${SERVICE_ROLE}` },
          body: JSON.stringify({
            integration_id: cfg.calendar_integration_id,
            // Só o primeiro nome: o evento cai no cache de agenda que todo usuário logado lê.
            // Nome completo e WhatsApp ficam na Agenda do Pedagógico, no sistema.
            title: `Pedagógico: conversa com ${primeiroNome || 'professor(a)'}`,
            description:
              `Conversa com professor(a), marcada pelo próprio professor na página de agendamento ` +
              `(${origem === 'link_campanha' ? 'link da campanha' : 'link pessoal'}).\n` +
              `Formato: ${online ? 'online' : 'presencial'}.\n\n` +
              `Nome completo e WhatsApp: Agenda do Pedagógico, no sistema (CRM > Seletivo Professores 2026 > Agenda).`,
            location: online ? (salaFixa ?? 'Online (Google Meet)') : (cfg?.local ?? 'PPG Educação, Ampére/PR'),
            starts_at: r.inicio,
            ends_at: r.fim,
            create_meet: pedirMeet,
            reminders: [
              { method: 'popup', minutes: 60 },
              { method: 'popup', minutes: 10 },
            ],
          }),
        });

        // Lida SEMPRE: é dela que sai o id do evento (sem ele, desmarcar não acha o que apagar).
        const j = await res.json().catch(() => null);
        const idEvento = typeof j?.event?.id === 'string' ? j.event.id : '';
        if (idEvento) {
          const { error: erroAnotar } = await admin.rpc('ped_agenda_anotar_evento', {
            p_entrevista_id: r.entrevista_id,
            p_google_event_id: idEvento,
          });
          if (erroAnotar) console.error('[ped-agenda-publica] evento não anotado', erroAnotar);
        } else {
          console.error('[ped-agenda-publica] Google não devolveu o evento', res.status, j?.error ?? null);
        }

        if (pedirMeet) {
          // A sala vem em `event.meetLink` (o RH leu na raiz até 11/09/2026 e ninguém recebeu).
          const bruto = j?.event?.meetLink ?? j?.meetLink;
          const meet = typeof bruto === 'string' ? bruto.trim() : '';
          if (meet) {
            // Gravar aqui solta a confirmação que estava esperando a sala.
            const { error: erroSala } = await admin.rpc('ped_agenda_definir_modalidade', {
              p_entrevista_id: r.entrevista_id,
              p_modalidade: 'online',
              p_link: meet,
            });
            if (erroSala) console.error('[ped-agenda-publica] sala não gravada', erroSala);
            else link = meet;
          }
        }
      }
    } catch (e) {
      console.error('[ped-agenda-publica] evento no Google falhou', e);
    }

    return json({
      ok: true,
      primeiro_nome: primeiroNome,
      entrevista: { inicio: r.inicio, fim: r.fim, rotulo: r.rotulo, modalidade: r.modalidade, link },
    });
  } catch (e) {
    console.error('[ped-agenda-publica]', e);
    return json({ ok: false, motivo: 'falhou' }, 500);
  }
});
