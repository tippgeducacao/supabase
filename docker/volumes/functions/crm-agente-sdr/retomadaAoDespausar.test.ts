import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A IA retoma ao despausar (08/12/2026). A regra mora no banco (crm_agente_sdr_retomar_pausa, cron de 1 min);
// este teste trava o que a função confere, lendo a migration que a cria. Decisão do Gustavo: despausou e a
// última mensagem da conversa é do lead, sem nenhuma mensagem nossa depois, a IA volta e responde.
// A função em vigor é a da terceira migration: a janela virou parâmetro (cron segue em 30 min) e a mensagem é
// apresentada no número da conversa, não no número em que a despausa foi gravada (lead de final 5696).
const sql = readFileSync(new URL('../../migrations/20261208210000_sdr_retomar_pausa_numero_da_conversa.sql', import.meta.url), 'utf8');
const corpo = sql.slice(sql.indexOf('create or replace function'), sql.indexOf('comment on function'));
const semEspaco = (s: string) => s.replace(/\s+/g, ' ');

describe('retomada ao despausar: o que a função do banco confere', () => {
  it('parte de uma despausa registrada e recente, não do estado solto do lead', () => {
    expect(corpo).toContain('from public.crm_agente_sdr_pausa_eventos e');
    expect(corpo).toContain('e.pausada = false');
    expect(corpo).toContain('p_janela_minutos integer default 30');
    expect(corpo).toContain('e.criado_em > now() - make_interval(mins => greatest(coalesce(p_janela_minutos, 30), 1))');
  });

  it('a mensagem é a última do lead, recebida na pausa, antes da despausa e dentro da janela da Meta', () => {
    expect(corpo).toContain("mm.direcao = 'inbound'");
    expect(corpo).toContain("mm.created_at > now() - interval '23 hours 30 minutes'");
    expect(corpo).toContain('m.created_at <= d.criado_em');
    expect(corpo).toContain("m.estado = 'pausa'");
    expect(corpo).toContain('m.texto is not null');
  });

  it('não retoma se alguma mensagem nossa saiu depois da mensagem do lead (falha de envio não conta)', () => {
    expect(semEspaco(corpo)).toContain(
      "o.direcao = 'outbound' and coalesce(o.status_entrega, '') <> 'failed' and o.created_at > m.created_at",
    );
  });

  it('o lead precisa seguir atendível: sem pausa, com atendimento iniciado e não finalizado, num número com IA', () => {
    expect(corpo).toContain('coalesce(l.pausa_ia, false) = false');
    expect(corpo).toContain('coalesce(l.iniciar_atendimento, false) = true');
    expect(corpo).toContain('coalesce(l.atendimento_finalizado, false) = false');
    expect(corpo).toContain('a.agente_ia_ativo = true');
  });

  it('não entra em laço: rodada fechada depois da despausa encerra, e são até 3 tentativas com 5 min entre elas', () => {
    expect(corpo).toContain("f.tipo = 'rodada_fim' and f.criado_em > d.criado_em");
    expect(corpo).toContain("r.tentativas >= 3 or r.reconciliado_em > now() - interval '5 minutes'");
    expect(corpo).toContain("v_rec.wa_message_id || '#pausa'");
    expect(corpo).toContain('lk.bloqueado_ate > now()');
  });

  it("libera só a mensagem escolhida (pausa -> nova) e a apresenta pelo caminho do reconciliador", () => {
    expect(semEspaco(corpo)).toContain(
      "set sdr_historico_entrada_estado = 'nova' where id = v_rec.mensagem_id and sdr_historico_entrada_estado = 'pausa'",
    );
    expect(corpo).toContain("'reconciliado', true, 'retomada_da_pausa', true");
    expect(corpo).toContain("'retomada_da_pausa'");
    expect(corpo).toContain('rodada_id');
  });

  // Lead de final 5696 (08/12/2026): a despausa foi gravada numa linha gêmea do lead, com o número sem o 55.
  // A função apresentava a mensagem com esse número e a entrada do agente recusava (contato_invalido), sem evento.
  it('usa o número da conversa (o lead achado pelo telefone da mensagem) em tudo', () => {
    expect(corpo).toContain('cross join lateral (select public.crm_sdr_historico_remotejid(m.telefone) as alvo) c');
    expect(corpo).toContain('join public.cliente_ppg_leads_sdr l on l.remotejid = c.alvo');
    expect(corpo).not.toContain('l.remotejid = d.remotejid');
    expect(corpo).toContain("where f.remotejid = c.alvo and f.tipo = 'rodada_fim'");
    expect(corpo).toContain('where lk.remotejid = c.alvo and lk.bloqueado_ate > now()');
    expect(corpo).toContain('select c.alvo as remotejid, d.remotejid as despausa_remotejid');
    expect(corpo).toContain("'remotejid', v_rec.remotejid");
  });

  it('a despausa só vale para a conversa se o número dela for variante do telefone da mensagem, com ou sem o 55', () => {
    expect(semEspaco(corpo)).toContain(
      "exists (select 1 from unnest(public.sac_phone_variants(m.telefone)) v where v || '@s.whatsapp.net' = d.remotejid or (length(d.digitos) in (10, 11) and v = '55' || d.digitos))",
    );
  });

  it('duas despausas da mesma conversa (linha certa e gêmea) apresentam a mensagem uma vez só por chamada', () => {
    expect(corpo).toContain('if v_rec.remotejid = any(v_vistos) then continue; end if;');
    expect(corpo).toContain("'despausa_gravada_em_outro_numero', true");
  });

  it('nasce fechada para quem não é o serviço e roda a cada minuto', () => {
    expect(sql).toContain('revoke execute on function public.crm_agente_sdr_retomar_pausa(integer, integer) from anon, public, authenticated;');
    expect(sql).toContain('grant execute on function public.crm_agente_sdr_retomar_pausa(integer, integer) to service_role;');
    expect(semEspaco(sql)).toContain("'crm-agente-sdr-retomar-pausa', '* * * * *'");
    // O cron não passa janela: a de 30 min é o padrão. Janela maior só em chamada manual, com ok.
    expect(sql).toContain('select public.crm_agente_sdr_retomar_pausa(10); $cron$');
  });
});
