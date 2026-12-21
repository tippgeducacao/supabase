// Remarcação/cancelamento e conta reserva dos lembretes de reunião (21/12/2026).
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contaComReserva, corpoDoModelo, MODELO_AVISO, rotasComReserva, TEXTO_AVISO, VARIAVEIS_AVISO,
} from './mudancas';

const raiz = resolve(__dirname, '../../..');
const ler = (p: string) => readFileSync(resolve(raiz, p), 'utf8').replace(/\r/g, '');

const IA = 'ia-sdr';
const RESERVA = 'bm02';
const reservas = new Map([[IA, RESERVA]]);

describe('conta bloqueada vai pela reserva', () => {
  it('troca a rota da conta bloqueada, inclusive a padrão, e não repete rota', () => {
    expect(rotasComReserva([
      { via: 'web', wa_conexao_id: 'linha' },
      { via: 'meta', wa_account_id: IA },
      { via: 'meta', wa_account_id: 'outra' },
      { via: 'meta', wa_account_id: null }, // padrão = IA SDR
    ], reservas, IA)).toEqual([
      { via: 'web', wa_conexao_id: 'linha' },
      { via: 'meta', wa_account_id: RESERVA },
      { via: 'meta', wa_account_id: 'outra' },
    ]);
  });

  it('sem bloqueio, nada muda; reserva também bloqueada não serve', () => {
    const rotas = [{ via: 'meta' as const, wa_account_id: IA }];
    expect(rotasComReserva(rotas, new Map(), IA)).toEqual(rotas);
    const ambas = new Map([[IA, RESERVA], [RESERVA, IA]]);
    expect(rotasComReserva(rotas, ambas, IA)).toEqual(rotas);
    expect(contaComReserva(IA, ambas)).toBe(IA);
  });

  it('a conta do lead também vira a reserva (decide quais toques valem)', () => {
    expect(contaComReserva(IA, reservas)).toBe(RESERVA);
    expect(contaComReserva('outra', reservas)).toBe('outra');
    expect(contaComReserva(null, reservas)).toBeNull();
  });
});

describe('aviso ao lead de reunião remarcada/cancelada', () => {
  it('texto aprovado, sem oferecer remarcar nem cancelar, e modelo que não termina em variável', () => {
    expect(TEXTO_AVISO.remarcada).toBe(
      'Olá, {nome}! Sua reunião com a PPGVET foi remarcada para {dia}, às {hora}.\n\nLink: {link}\n\nTe aguardamos no novo horário.',
    );
    expect(TEXTO_AVISO.cancelada).toBe('Olá, {nome}! Sua reunião com a PPGVET do dia {dia}, às {hora}, foi cancelada.');
    for (const t of ['remarcada', 'cancelada'] as const) {
      expect(TEXTO_AVISO[t]).not.toMatch(/remarcar|responda|responder/i);
      expect(corpoDoModelo(t)).not.toMatch(/\{\{\d+\}\}\s*$/);
      expect(corpoDoModelo(t)).not.toMatch(/\{(nome|dia|hora|link)\}/);
    }
    expect(corpoDoModelo('remarcada')).toBe(
      'Olá, {{1}}! Sua reunião com a PPGVET foi remarcada para {{2}}, às {{3}}.\n\nLink: {{4}}\n\nTe aguardamos no novo horário.',
    );
    expect(VARIAVEIS_AVISO.cancelada).toEqual(['nome', 'dia', 'hora']);
  });

  it('o script que cria os modelos na Meta usa o mesmo nome e o mesmo texto', () => {
    const py = ler('scripts/lembretes-reuniao-replicar-templates.py');
    for (const t of ['remarcada', 'cancelada'] as const) {
      expect(py).toContain(`"${MODELO_AVISO[t]}"`);
      expect(py).toContain(JSON.stringify(corpoDoModelo(t)).replace(/^"|"$/g, ''));
    }
  });

  it('a migration: remarcar apaga os envios; aviso só de pessoa, não B2B, sem resultado', () => {
    const nome = readdirSync(resolve(raiz, 'supabase/migrations')).find((n) => n.endsWith('_crm_reuniao_mudancas_lembretes.sql'))!;
    const sql = ler(`supabase/migrations/${nome}`);
    expect(sql).toContain('delete from public.crm_lembrete_envios where agendamento_id = new.id');
    expect(sql).toMatch(/v_quem is null or new\.resultado_reuniao is not null or public\.agendamento_eh_b2b\(new\)/);
    expect(sql).toContain("exception when others then");
    expect(sql).toMatch(/'131042'/);
    expect(sql).toMatch(/revoke execute on function public\.crm_reuniao_avisos_lead_pendentes\(\) from anon, authenticated, public/);
    expect(sql).toMatch(/revoke execute on function public\.crm_lembrete_reservas_ativas\(\) from anon, authenticated, public/);
  });
});
