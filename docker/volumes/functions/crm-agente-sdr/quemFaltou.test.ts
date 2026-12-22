// Trava (22/12/2026): a IA sabe que o lead faltou pela agenda e pelo card no 1.7, sem depender de alguém marcar
// `modo_recontato`. Caso real: "ocorreu um imprevisto, pode ser amanhã umas 11h" recebeu o áudio de abertura.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { montarDossieRecontato } from './prompts-recontato';
import { CHAVE_FALTA_PELO_FUNIL, dossieDaFalta, FUNIL_NAO_COMPARECIDOS, reuniaoQueFaltou } from './quemFaltou';
import type { ReuniaoDoLead } from './reunioesDoLead';

const AGORA = new Date('2026-12-22T14:08:00Z');
const r = (p: Partial<ReuniaoDoLead>): ReuniaoDoLead => ({ id: 'a1', status: 'realizado', resultado_reuniao: 'nao_compareceu',
  data_agendamento: '2026-12-22T12:30:00Z', monitor: null, origem: null, mudou_em: null, mudou_por: null, ...p });

describe('quem faltou, pela agenda', () => {
  it('a última reunião é uma falta', () => {
    expect(reuniaoQueFaltou([r({})], AGORA)?.id).toBe('a1');
    expect(reuniaoQueFaltou([r({ id: 'nova', status: 'cancelado', resultado_reuniao: null, data_agendamento: '2026-12-23T12:30:00Z' }), r({})], AGORA)?.id).toBe('a1');
  });
  it('remarcou, compareceu depois ou nunca faltou: não vale', () => {
    expect(reuniaoQueFaltou([r({ id: 'nova', status: 'agendado', resultado_reuniao: null, data_agendamento: '2026-12-23T14:00:00Z' }), r({})], AGORA)).toBeNull();
    expect(reuniaoQueFaltou([r({ status: 'remarcado', resultado_reuniao: null, data_agendamento: '2026-12-23T14:00:00Z' })], AGORA)).toBeNull();
    expect(reuniaoQueFaltou([r({ id: 'nova', resultado_reuniao: 'compareceu_nao_comprou' }), r({ data_agendamento: '2026-12-10T12:30:00Z' })], AGORA)).toBeNull();
    expect(reuniaoQueFaltou([], AGORA)).toBeNull();
    expect(reuniaoQueFaltou(null, AGORA)).toBeNull();
  });
  it('vale por 30 dias; falta mais antiga é atendida como os demais', () => {
    expect(reuniaoQueFaltou([r({ data_agendamento: '2026-11-23T12:30:00Z' })], AGORA)?.id).toBe('a1');
    expect(reuniaoQueFaltou([r({ data_agendamento: '2026-11-21T12:30:00Z' })], AGORA)).toBeNull();
    expect(reuniaoQueFaltou([r({ data_agendamento: null })], AGORA)).toBeNull();
  });
  it('inscrição na Escola ou na aula depois da falta é conversa nova; antes da falta, não muda nada', () => {
    expect(reuniaoQueFaltou([r({})], AGORA, '2026-12-22T13:00:00Z')).toBeNull();
    expect(reuniaoQueFaltou([r({})], AGORA, '2026-12-20T13:00:00Z')?.id).toBe('a1');
  });
});

function banco(card: unknown[], filtros: string[] = [], erro: string | null = null) {
  const consulta = (tabela: string) => {
    const q: any = { select: () => q, eq: (c: string, v: unknown) => { filtros.push(`${tabela}.${c}=${v}`); return q; },
      not: (c: string, op: string, v: unknown) => { filtros.push(`${tabela}.${c} not ${op} ${v}`); return q; },
      maybeSingle: async () => ({ data: { lead_id: 'L1', pos_graduacao_interesse: 'PÓS | SAÚDE ÚNICA', observacoes: ' ', principal_dor_objetivo: 'mudar de área', local_trabalho: null }, error: null }),
      limit: async () => ({ data: erro ? null : card, error: erro ? { message: erro } : null }) };
    return q;
  };
  return { from: consulta };
}

describe('quem faltou, pelo card no 1.7', () => {
  it('card aberto: devolve o dossiê da reunião, que entra no contexto', async () => {
    const filtros: string[] = [];
    const d = await dossieDaFalta(banco([{ id: 'c1' }], filtros), r({}));
    expect(d).toMatchObject({ curso: 'PÓS | SAÚDE ÚNICA', data_reuniao: '22/12/2026', dor: 'mudar de área' });
    expect(filtros).toEqual(expect.arrayContaining([`crm_oportunidades.funil_id=${FUNIL_NAO_COMPARECIDOS}`,
      'crm_oportunidades.origem=reuniao_nao_compareceu', 'crm_oportunidades.status=aberta', 'crm_oportunidades.arquivada not is true']));
    expect(montarDossieRecontato(d)).toContain('NÃO compareceu: 22/12/2026');
  });
  it('voltou para o 1.1 (card arquivado) ou nunca entrou: atendimento normal', async () => {
    expect(await dossieDaFalta(banco([]), r({}))).toBeNull();
  });
  it('falha de leitura não vira "não faltou" em silêncio', async () => {
    await expect(dossieDaFalta(banco([], [], 'caiu'), r({}))).rejects.toThrow('caiu');
  });
});

describe('quem faltou: a ligação no motor', () => {
  const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  it('a falta entra pelo mesmo caminho do recontato por etapa, que fica fora do áudio de abertura', () => {
    expect(fonte).toContain('if ((lead?.modo_recontato === true || falta) && conjuntoPrompt');
    expect(fonte).toContain('montarDossieRecontato(pre.falta ?? lead?.contexto_recontato)');
    expect(fonte).toContain('&& !foraPorRecontato && !preparo.recontatoPorEtapa && lead?.modo_recontato !== true');
  });
  it('a chave nasce desligada', () => {
    const sql = readFileSync(new URL('../../migrations/20261222210000_sdr_falta_pelo_funil.sql', import.meta.url), 'utf8');
    expect(sql).toContain(`${CHAVE_FALTA_PELO_FUNIL} boolean not null default false`);
  });
});
