import { describe, expect, it } from 'vitest';
import { equipeEmConversa, equipeFalouDesdeEm, ultimasMensagens, vendedorRespondeuOLead } from './vendedorNaConversa';

const lead = (t: string) => ({ direcao: 'inbound', metadata: null, created_at: t });
const equipe = (t: string, status = 'delivered') => ({ direcao: 'outbound', metadata: { origem: 'humano' }, status_entrega: status, created_at: t });
const ia = (t: string) => ({ direcao: 'outbound', metadata: { origem: 'ia' }, created_at: t });
const auto = (t: string) => ({ direcao: 'outbound', metadata: { origem: 'automacao' }, created_at: t });

describe('duas vozes: vendedor na conversa pelo horário (01/12/2026)', () => {
  it('caso final 4599: a vendedora respondeu depois da última mensagem do lead → IA quieta', () => {
    expect(vendedorRespondeuOLead([equipe('2026-11-30T19:10:18Z'), lead('2026-11-30T19:09:50Z'), ia('2026-11-30T19:05:00Z')])).toBe(true);
  });
  it('disparo em massa do vendedor ANTES da resposta do lead não cala a IA (caso Welinton)', () => {
    expect(vendedorRespondeuOLead([lead('2026-10-16T16:00:00Z'), equipe('2026-10-16T15:58:00Z')])).toBe(false);
  });
  it('documento/figurinha da equipe contam; falha de envio, automação e IA não', () => {
    expect(vendedorRespondeuOLead([equipe('2026-12-01T12:52:00Z'), lead('2026-12-01T12:51:00Z')])).toBe(true);
    expect(vendedorRespondeuOLead([equipe('2026-12-01T12:52:00Z', 'failed'), lead('2026-12-01T12:51:00Z')])).toBe(false);
    expect(vendedorRespondeuOLead([auto('2026-12-01T12:52:00Z'), ia('2026-12-01T12:52:30Z'), lead('2026-12-01T12:51:00Z')])).toBe(false);
    expect(vendedorRespondeuOLead([equipe('2026-12-01T12:52:00Z')])).toBe(false);
  });
  it('corrida (caso 1443): a equipe falou depois do início da rodada → a fala da IA não sai', () => {
    const inicio = Date.parse('2026-11-27T11:31:38Z');
    expect(equipeFalouDesdeEm([equipe('2026-11-27T11:32:05Z'), lead('2026-11-27T11:30:50Z')], inicio)).toBe(true);
    expect(equipeFalouDesdeEm([lead('2026-11-27T11:30:50Z'), equipe('2026-11-27T11:20:00Z')], inicio)).toBe(false);
  });
  it('falha na consulta não trava a IA', async () => {
    const quebrado = { from: () => { throw new Error('fora do ar'); } };
    expect(await ultimasMensagens(quebrado, '5546988166051')).toEqual([]);
  });
});

describe('duas vozes, parte 2: equipe em conversa (01/12/2026)', () => {
  const agora = Date.parse('2026-12-01T19:10:00Z');
  it('caso 3120: vendedora mandou áudio respondendo o lead, lead disse "então blz" → IA espera', () => {
    expect(equipeEmConversa([lead('2026-12-01T19:09:55Z'), equipe('2026-12-01T18:58:00Z'), lead('2026-12-01T18:55:00Z')], agora)).toBe(true);
  });
  it('disparo em massa (sem mensagem do lead antes) não conta', () => {
    expect(equipeEmConversa([lead('2026-12-01T19:09:00Z'), equipe('2026-12-01T19:00:00Z')], agora)).toBe(false);
  });
  it('fala da equipe há mais de 15 min não segura a IA', () => {
    expect(equipeEmConversa([lead('2026-12-01T19:09:00Z'), equipe('2026-12-01T18:50:00Z'), lead('2026-12-01T18:45:00Z')], agora)).toBe(false);
  });
});
