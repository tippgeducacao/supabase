import { describe, expect, it } from 'vitest';
import { equipeEmConversa, esperaDoFollowup, equipeFalouDesdeEm, ultimasMensagens, vendedorRespondeuOLead } from './vendedorNaConversa';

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

// ── A vez da equipe (04/12/2026): prazo, marca na conversa e retomada ─────────────────────────────
import {
  conferirVezDaEquipe, MARCADOR_IA_AGUARDANDO, MARCADOR_IA_RETOMOU, regraDaVezDaEquipe, textoDaEspera, textoDaRetomada, vezDaEquipe,
} from './vendedorNaConversa';
import { avaliarFimDoHistorico, comEntradaAposAtendente, MARCADOR_ENTRADA_PENDENTE } from './historico';

/** Banco de mentira: a configuração, as mensagens do telefone e a fila de marcadores da conversa. */
function bancoDaVez(o: { config?: Record<string, unknown> | null; mensagens?: unknown[]; marcadores?: { tipo: string; criado_em: string }[]; falhaAoMarcar?: boolean }) {
  const marcadores = [...(o.marcadores ?? [])];
  const inseridos: Record<string, unknown>[] = [];
  const cadeia = (resultado: () => unknown) => {
    const c: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'in', 'gte', 'order', 'limit']) c[m] = () => c;
    c.maybeSingle = async () => resultado();
    c.then = (ok: (v: unknown) => unknown) => Promise.resolve(resultado()).then(ok);
    return c;
  };
  return {
    inseridos,
    from: (tabela: string) => {
      if (tabela === 'crm_agente_sdr_config') return cadeia(() => ({ data: o.config ?? null, error: null }));
      if (tabela === 'crm_whatsapp_messages') return cadeia(() => ({ data: o.mensagens ?? [], error: null }));
      return {
        ...cadeia(() => ({ data: [...marcadores].sort((a, b) => b.criado_em.localeCompare(a.criado_em)).slice(0, 1), error: null })),
        insert: async (linha: Record<string, unknown>) => {
          if (o.falhaAoMarcar) return { error: { message: 'fila fora do ar' } };
          inseridos.push(linha);
          marcadores.push({ tipo: String(linha.tipo), criado_em: new Date().toISOString() });
          return { error: null };
        },
      };
    },
  };
}

describe('a vez da equipe: prazo de 10 min desde a última resposta dela', () => {
  // O caso que originou a regra: lead "só à noite" 15:25:30, atendente manda um PDF 15:26:14 (horário de Brasília).
  const casoDoPdf = [equipe('2026-12-04T18:26:14Z'), lead('2026-12-04T18:25:30Z'), ia('2026-12-04T18:25:10Z')];

  it('dentro do prazo a vez é da equipe; vencido o prazo, não é mais', () => {
    const noComeco = vezDaEquipe(casoDoPdf, Date.parse('2026-12-04T18:26:17Z'));
    expect(noComeco).toMatchObject({ minutos: 10, desde: Date.parse('2026-12-04T18:26:14Z'), ate: Date.parse('2026-12-04T18:36:14Z') });
    expect(vezDaEquipe(casoDoPdf, Date.parse('2026-12-04T18:36:14Z'))).not.toBeNull();
    expect(vezDaEquipe(casoDoPdf, Date.parse('2026-12-04T18:36:15Z'))).toBeNull();
  });

  it('a equipe fala de novo: o prazo recomeça da última mensagem dela', () => {
    const continuou = [equipe('2026-12-04T18:34:00Z'), ...casoDoPdf];
    expect(vezDaEquipe(continuou, Date.parse('2026-12-04T18:40:00Z'))?.ate).toBe(Date.parse('2026-12-04T18:44:00Z'));
  });

  it('o lead respondeu de volta à atendente: a vez continua dela até o prazo (duas vozes, parte 2)', () => {
    const blz = [lead('2026-12-04T18:27:00Z'), ...casoDoPdf];
    expect(vezDaEquipe(blz, Date.parse('2026-12-04T18:27:45Z'))).not.toBeNull();
  });

  it('disparo em massa (sem mensagem do lead antes), falha de envio, automação e IA não dão a vez à equipe', () => {
    const agora = Date.parse('2026-12-04T18:27:00Z');
    expect(vezDaEquipe([lead('2026-12-04T18:26:30Z'), equipe('2026-12-04T18:20:00Z')], agora)).toBeNull();
    expect(vezDaEquipe([equipe('2026-12-04T18:26:14Z', 'failed'), lead('2026-12-04T18:25:30Z')], agora)).toBeNull();
    expect(vezDaEquipe([auto('2026-12-04T18:26:14Z'), ia('2026-12-04T18:26:20Z'), lead('2026-12-04T18:25:30Z')], agora)).toBeNull();
  });

  it('o prazo vem da configuração', () => {
    expect(vezDaEquipe(casoDoPdf, Date.parse('2026-12-04T18:32:00Z'), 5)).toBeNull();
    expect(vezDaEquipe(casoDoPdf, Date.parse('2026-12-04T18:32:00Z'), 15)).not.toBeNull();
  });
});

describe('a vez da equipe: chave, marca na conversa e retomada', () => {
  const TEL = '5524999990000';
  const ligada = { vez_da_equipe: true, vez_da_equipe_telefones: [], vez_da_equipe_minutos: 10 };
  const casoDoPdf = [equipe('2026-12-04T18:26:14Z'), lead('2026-12-04T18:25:30Z')];
  const noPrazo = Date.parse('2026-12-04T18:26:17Z');
  const vencido = Date.parse('2026-12-04T18:37:00Z');

  it('chave desligada, telefone fora da lista ou leitura com erro: valem as regras antigas', async () => {
    expect(await regraDaVezDaEquipe(bancoDaVez({ config: { ...ligada, vez_da_equipe: false } }), TEL)).toBeNull();
    expect(await regraDaVezDaEquipe(bancoDaVez({ config: null }), TEL)).toBeNull();
    expect(await regraDaVezDaEquipe({ from: () => { throw new Error('fora do ar'); } }, TEL)).toBeNull();
    expect(await conferirVezDaEquipe(bancoDaVez({ config: { ...ligada, vez_da_equipe: false }, mensagens: casoDoPdf }), TEL, noPrazo)).toEqual({ regra: 'antiga' });
  });

  it('liga só no telefone de ensaio (com ou sem o 9º dígito) e lê o prazo; prazo inválido vira 10', async () => {
    const soNoTeste = { vez_da_equipe: false, vez_da_equipe_telefones: ['552499990000'], vez_da_equipe_minutos: 15 };
    expect(await regraDaVezDaEquipe(bancoDaVez({ config: soNoTeste }), TEL)).toEqual({ minutos: 15 });
    expect(await regraDaVezDaEquipe(bancoDaVez({ config: soNoTeste }), '5546988887777')).toBeNull();
    expect(await regraDaVezDaEquipe(bancoDaVez({ config: { ...ligada, vez_da_equipe_minutos: 0 } }), TEL)).toEqual({ minutos: 10 });
  });

  it('a IA cede a vez e a conversa ganha a marca, uma vez por resposta da equipe', async () => {
    const banco = bancoDaVez({ config: ligada, mensagens: casoDoPdf });
    const primeira = await conferirVezDaEquipe(banco, TEL, noPrazo);
    expect(primeira).toMatchObject({ regra: 'nova', marcou: true, retomou: false });
    expect(banco.inseridos).toEqual([{ telefone_sub8: '99990000', tipo: MARCADOR_IA_AGUARDANDO, ator_nome: 'João (IA)',
      descricao: 'A equipe respondeu o lead às 15:26. A IA volta a responder se a equipe ficar 10 min sem falar.' }]);
    // O lead manda outra mensagem dentro do prazo: a IA cede de novo, sem repetir a marca.
    const segunda = await conferirVezDaEquipe(banco, TEL, noPrazo + 60_000);
    expect(segunda).toMatchObject({ regra: 'nova', marcou: false });
    expect((segunda as { vez: unknown }).vez).not.toBeNull();
    expect(banco.inseridos).toHaveLength(1);
  });

  it('vencido o prazo a IA segue e marca a retomada; sem espera antes, não marca nada', async () => {
    const esperando = bancoDaVez({ config: ligada, mensagens: casoDoPdf, marcadores: [{ tipo: MARCADOR_IA_AGUARDANDO, criado_em: '2026-12-04T18:26:17.000Z' }] });
    expect(await conferirVezDaEquipe(esperando, TEL, vencido)).toEqual({ regra: 'nova', vez: null, marcou: false, retomou: true });
    expect(esperando.inseridos).toEqual([{ telefone_sub8: '99990000', tipo: MARCADOR_IA_RETOMOU, ator_nome: 'João (IA)',
      descricao: 'A equipe ficou 10 min sem falar com o lead.' }]);
    // Rodada seguinte: a última marca já é a retomada, não marca de novo.
    expect(await conferirVezDaEquipe(esperando, TEL, vencido + 60_000)).toMatchObject({ retomou: false });
    const semEspera = bancoDaVez({ config: ligada, mensagens: [lead('2026-12-04T18:25:30Z')] });
    expect(await conferirVezDaEquipe(semEspera, TEL, vencido)).toEqual({ regra: 'nova', vez: null, marcou: false, retomou: false });
    expect(semEspera.inseridos).toEqual([]);
  });

  it('falha ao gravar a marca não muda a decisão: a IA cede a vez e o erro aparece', async () => {
    const banco = bancoDaVez({ config: ligada, mensagens: casoDoPdf, falhaAoMarcar: true });
    const r = await conferirVezDaEquipe(banco, TEL, noPrazo);
    expect(r).toMatchObject({ regra: 'nova', marcou: false, erro: 'fila fora do ar' });
    expect((r as { vez: unknown }).vez).not.toBeNull();
  });

  it('o follow-up só lê: não marca nada na conversa', async () => {
    const banco = bancoDaVez({ config: ligada, mensagens: casoDoPdf, marcadores: [{ tipo: MARCADOR_IA_AGUARDANDO, criado_em: '2026-12-04T18:26:17.000Z' }] });
    expect(await conferirVezDaEquipe(banco, TEL, noPrazo, false)).toMatchObject({ regra: 'nova', marcou: false, retomou: false });
    expect(await conferirVezDaEquipe(banco, TEL, vencido, false)).toEqual({ regra: 'nova', vez: null, marcou: false, retomou: false });
    expect(banco.inseridos).toEqual([]);
  });

  it('os textos da marca dizem o horário de Brasília e o prazo', () => {
    expect(textoDaEspera({ desde: Date.parse('2026-12-05T02:05:00Z'), ate: 0, minutos: 15 }))
      .toBe('A equipe respondeu o lead às 23:05. A IA volta a responder se a equipe ficar 15 min sem falar.');
    expect(textoDaRetomada(10)).toBe('A equipe ficou 10 min sem falar com o lead.');
  });
});

describe('retomada: o atendente falou por último e a fala do lead volta como turno final', () => {
  const humano = { role: 'assistant' as const, content: '[ATENDIMENTO_HUMANO] Ana · 2026-12-04 18:26:14 UTC\n[documento] pos.pdf' };
  const historico = [
    { role: 'assistant' as const, content: 'consegue conversar ainda hoje?' },
    { role: 'user' as const, content: 'Só a noite' },
    humano,
  ];
  it('reapresenta a fala do lead depois da fala do atendente, só em memória', () => {
    const r = comEntradaAposAtendente(historico, 'Só a noite');
    expect(r).toHaveLength(4);
    expect(r[3].role).toBe('user');
    expect(String(r[3].content)).toContain(MARCADOR_ENTRADA_PENDENTE);
    expect(String(r[3].content)).toContain('um atendente falou');
    expect(String(r[3].content).endsWith('\nSó a noite')).toBe(true);
    expect(avaliarFimDoHistorico(r)).toBe('ok');
    expect(historico).toHaveLength(3);
  });
  it('sem texto do lead ou com o histórico já terminando no lead, não mexe', () => {
    expect(comEntradaAposAtendente(historico, '  ')).toHaveLength(3);
    expect(comEntradaAposAtendente([humano, { role: 'user', content: 'Só a noite' }], 'Só a noite')).toHaveLength(2);
  });
});

describe('espera do follow-up: a equipe falou por último (28/12/2026)', () => {
  // SDR oferece 18:30/19:30 às 14:36 (Brasília); o follow-up saiu às 14:49 com outro horário.
  const caso = [equipe('2026-12-28T17:36:00Z'), lead('2026-12-28T17:34:00Z'), ia('2026-12-28T17:32:00Z')];
  const fim = Date.parse('2026-12-28T19:36:00Z');

  it('segura o toque das 14:49 e libera 2 h depois da fala da equipe', () => {
    expect(esperaDoFollowup(caso, Date.parse('2026-12-28T17:49:00Z'))).toBe(fim);
    expect(esperaDoFollowup(caso, fim - 1)).toBe(fim);
    expect(esperaDoFollowup(caso, fim)).toBeNull();
  });
  it('fala nova da equipe recomeça a espera; fala da IA no meio não encerra', () => {
    const agora = Date.parse('2026-12-28T18:10:00Z');
    expect(esperaDoFollowup([ia('2026-12-28T18:05:00Z'), equipe('2026-12-28T18:00:00Z'), ...caso], agora)).toBe(Date.parse('2026-12-28T20:00:00Z'));
  });
  it('lead respondeu depois da equipe, ou só a IA falou: não espera', () => {
    const agora = Date.parse('2026-12-28T17:49:00Z');
    expect(esperaDoFollowup([lead('2026-12-28T17:40:00Z'), ...caso], agora)).toBeNull();
    expect(esperaDoFollowup(caso.slice(1), agora)).toBeNull();
    expect(esperaDoFollowup([], agora)).toBeNull();
  });
  it('lote, reação e envio que falhou não seguram', () => {
    const agora = Date.parse('2026-12-28T17:49:00Z');
    const t = '2026-12-28T17:36:00Z';
    expect(esperaDoFollowup([{ ...equipe(t), metadata: { origem: 'humano', em_lote: true } }, caso[1]], agora)).toBeNull();
    expect(esperaDoFollowup([{ ...equipe(t), tipo: 'reaction' }, caso[1]], agora)).toBeNull();
    expect(esperaDoFollowup([equipe(t, 'failed'), caso[1]], agora)).toBeNull();
  });
  it('a mensagem do lead fora da leitura não solta o toque', () => {
    expect(esperaDoFollowup([equipe('2026-12-28T17:36:00Z')], Date.parse('2026-12-28T19:35:00Z'))).toBe(fim);
  });
});
