import { describe, expect, it } from 'vitest';
import {
  classificarErroIa, decidirAcao, duracao, falhaDaFicha, falhasDaMimosa, falhasDeAgente, falhasDoChat, horaSP, LIMIAR_FALHAS, LIMIAR_SOBRECARGA, resumirFalhas,
  telefoneParaEnvio,
  textoAlerta, textoVoltou, type ResumoFalhas,
} from './alertaIa';

// Texto real gravado em crm_agente_sdr_eventos.erro no apagão de 22/09/2026.
const CREDITO = 'Anthropic: HTTP 400: {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}';

describe('classificarErroIa', () => {
  it('reconhece o crédito zerado da Anthropic', () => {
    expect(classificarErroIa(CREDITO)).toEqual({ provedor: 'anthropic', motivo: 'sem_credito' });
  });
  it('reconhece quota esgotada da OpenAI (429 insufficient_quota)', () => {
    expect(classificarErroIa('OpenAI: HTTP 429: {"error":{"message":"You exceeded your current quota","type":"insufficient_quota"}}'))
      .toEqual({ provedor: 'openai', motivo: 'sem_credito' });
  });
  it('reconhece saldo do DeepSeek (402)', () => {
    expect(classificarErroIa('deepseek: HTTP 402: {"error":{"message":"Insufficient Balance"}}'))
      .toEqual({ provedor: 'deepseek', motivo: 'sem_credito' });
  });
  it('reconhece chave inválida', () => {
    expect(classificarErroIa('Anthropic: HTTP 401: {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}'))
      .toEqual({ provedor: 'anthropic', motivo: 'chave_invalida' });
    expect(classificarErroIa('OpenAI: HTTP 401: {"error":{"code":"invalid_api_key"}}'))
      .toEqual({ provedor: 'openai', motivo: 'chave_invalida' });
  });
  it('reconhece conta bloqueada (403)', () => {
    expect(classificarErroIa('Anthropic: HTTP 403: {"error":{"type":"permission_error","message":"x"}}'))
      .toEqual({ provedor: 'anthropic', motivo: 'conta_bloqueada' });
  });
  it('sobrecarga e rate limit comum viram "sobrecarga" (só alertam em rajada)', () => {
    expect(classificarErroIa('Anthropic: HTTP 529: {"error":{"type":"overloaded_error"}}')).toEqual({ provedor: 'anthropic', motivo: 'sobrecarga' });
    expect(classificarErroIa('OpenAI: HTTP 429: {"error":{"type":"rate_limit_exceeded"}}')).toEqual({ provedor: 'openai', motivo: 'sobrecarga' });
    // Texto real do apagão de 25/11/2026 (151 rodadas).
    expect(classificarErroIa('OpenAI: HTTP 429: {"error":{}}')).toEqual({ provedor: 'openai', motivo: 'sobrecarga' });
    expect(classificarErroIa('OpenAI: HTTP 503: upstream')).toEqual({ provedor: 'openai', motivo: 'sobrecarga' });
  });
  it('ignora 400 de pedido e erro do Meta', () => {
    expect(classificarErroIa('Anthropic: HTTP 400: {"error":{"message":"messages: text content blocks must be non-empty"}}')).toBeNull();
    expect(classificarErroIa('HTTP 422: {"error":"(#130429) Rate limit hit"}')).toBeNull();
    expect(classificarErroIa(null)).toBeNull();
  });
});

describe('resumirFalhas', () => {
  it('agrupa por provedor, conta rodadas e leads distintos e acha primeira/última', () => {
    const r = resumirFalhas([
      { erro: CREDITO, remotejid: 'a', criado_em: '2026-09-22T13:05:00Z' },
      { erro: CREDITO, remotejid: 'a', criado_em: '2026-09-22T13:04:00Z' },
      { erro: CREDITO, remotejid: 'b', criado_em: '2026-09-22T13:09:00Z' },
      { erro: 'Anthropic: HTTP 529: overloaded', remotejid: 'c', criado_em: '2026-09-22T13:09:30Z' },
    ]);
    expect([...r.keys()]).toEqual(['anthropic']);
    // A grave tem prioridade: a 529 do lead "c" não entra na conta (igual a antes).
    expect(r.get('anthropic')).toEqual({
      provedor: 'anthropic', motivo: 'sem_credito', n: 3, leads: 2,
      primeira: '2026-09-22T13:04:00Z', ultima: '2026-09-22T13:09:00Z', origens: ['João (Agente SDR)'],
    });
  });
  it('só sobrecarga: o resumo é da sobrecarga', () => {
    const r = resumirFalhas([
      { erro: 'OpenAI: HTTP 429: {"error":{}}', remotejid: 'a', criado_em: '2026-11-25T12:00:00Z' },
      { erro: 'OpenAI: HTTP 429: {"error":{}}', remotejid: 'b', criado_em: '2026-11-25T12:01:00Z' },
    ]);
    expect(r.get('openai')).toMatchObject({ motivo: 'sobrecarga', n: 2, leads: 2 });
  });
});

describe('falhasDaMimosa', () => {
  // Formato real de mimosa_vendas_uso.erro (16/11/2026): erro do SDK sem o nome do provedor.
  const linhas = [
    { erro: '400 {"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API."}}', modelo: 'claude-sonnet-5-5', conversa_id: 'c1', iniciado_em: '2026-11-16T13:59:00Z' },
    { erro: '400 {"type":"error","error":{"message":"Your credit balance is too low"}}', modelo: 'claude-opus-5', conversa_id: 'c2', iniciado_em: '2026-11-16T13:58:00Z' },
    { erro: 'cancelado', modelo: 'claude-sonnet-5-5', conversa_id: 'c3', iniciado_em: '2026-11-16T13:57:00Z' },
    { erro: null, modelo: 'claude-sonnet-5-5', conversa_id: 'c4', iniciado_em: '2026-11-16T13:56:00Z' },
  ];
  it('crédito zerado da Mimosa vira falha grave da Anthropic e dispara', () => {
    const r = resumirFalhas(falhasDaMimosa(linhas)).get('anthropic')!;
    expect(r).toMatchObject({ motivo: 'sem_credito', n: 2, leads: 2, origens: ['Mimosa'] });
    expect(decidirAcao({ falhas: r, estado: undefined, ultimoSucesso: null, agora: Date.parse('2026-11-16T14:00:00Z') })).toBe('alertar');
  });
  it('"cancelado" e linha sem erro não contam', () => {
    expect(falhasDaMimosa(linhas.slice(2))).toEqual([{ erro: 'Anthropic: HTTP cancelado', remotejid: 'mimosa:c3', criado_em: '2026-11-16T13:57:00Z' }]);
    expect(resumirFalhas(falhasDaMimosa(linhas.slice(2))).size).toBe(0);
  });
});

const AGORA = Date.parse('2026-09-22T14:00:00Z');
const falhas = (n: number): ResumoFalhas => ({
  provedor: 'anthropic', motivo: 'sem_credito', n, leads: n,
  primeira: '2026-09-22T13:52:00Z', ultima: '2026-09-22T13:59:00Z', origens: ['João (Agente SDR)'],
});
const sobrecarga = (n: number): ResumoFalhas => ({ ...falhas(n), provedor: 'openai', motivo: 'sobrecarga' });

describe('falhasDoChat (chat do site)', () => {
  // Formato real de webchat_sessoes.falhas (jsonb_build_object com timestamptz).
  const sessoes = [
    { id: 's1', falhas: [
      { em: '2026-11-16T15:00:00.123456+00:00', erro: CREDITO, msgs: 3 },
      { em: '2026-11-16T14:00:00+00:00', erro: CREDITO, msgs: 1 },
    ] },
    { id: 's2', falhas: [{ em: '2026-11-16T15:05:00+00:00', erro: CREDITO }] },
    { id: 's3', falhas: null },
  ];

  it('só entra falha dentro da janela, uma sessão vira um lead', () => {
    const eventos = falhasDoChat(sessoes, '2026-11-16T14:55:00.000Z');
    expect(eventos.map((e) => e.remotejid)).toEqual(['webchat:s1', 'webchat:s2']);
    const r = resumirFalhas(eventos).get('anthropic');
    expect(r).toMatchObject({ motivo: 'sem_credito', n: 2, leads: 2, ultima: '2026-11-16T15:05:00.000Z' });
  });

  it('falhas sem lista ou com data quebrada não derrubam o tick', () => {
    expect(falhasDoChat([{ id: 'x', falhas: [{ em: 'lixo', erro: CREDITO }, null] }], '2026-11-16T00:00:00Z')).toEqual([]);
  });
});

describe('aluno, RH e robô da ficha (mudos de 18 a 21/12/2026 sem aviso)', () => {
  const DESDE = '2026-12-19T11:00:00.000Z';
  const agora = Date.parse('2026-12-19T11:02:00Z');
  const doAluno = falhasDeAgente('aluno', [{ telefone: '5500', detalhe: { motivo: CREDITO }, criada_em: '2026-12-19T11:00:11.5+00:00' }]);
  const daFicha = falhaDaFicha({ falha_codigo: 'SEM_CREDITO', falha_em: '2026-12-19T11:00:40+00:00' }, DESDE);
  const estadoHa = (min: number) => ({
    provedor: 'anthropic', falhando_desde: '2026-12-18T19:20:47Z', ultima_falha_em: '2026-12-19T10:35:00Z', ultimo_alerta_em: new Date(agora - min * 60000).toISOString(),
  });

  it('uma falha isolada do aluno, do RH ou da ficha já avisa, com o nome de quem parou', () => {
    for (const [eventos, nome] of [[doAluno, 'IA do aluno'], [falhasDeAgente('rh', [{ telefone: null, detalhe: { motivo: CREDITO }, criada_em: DESDE }]), 'IA do RH'], [daFicha, 'robô da ficha']] as const) {
      const f = resumirFalhas(eventos).get('anthropic')!;
      expect(f).toMatchObject({ motivo: 'sem_credito', n: 1, origens: [nome] });
      expect(decidirAcao({ falhas: f, estado: undefined, ultimoSucesso: null, agora })).toBe('alertar');
      const t = textoAlerta(f, null, false);
      expect(t).toContain(`(${nome})`);
      expect(t).toContain('1 falha em 1 conversa ');
      expect(t).toContain('Novo aviso em 6 h');
      expect(t).not.toContain('leads estão ficando SEM');
    }
  });
  it('sem lead no meio, lembra a cada 6 h; se o João também falha, volta a ser de hora em hora', () => {
    const quietas = resumirFalhas([...doAluno, ...daFicha]).get('anthropic')!;
    expect(decidirAcao({ falhas: quietas, estado: estadoHa(300), ultimoSucesso: null, agora })).toBe('nada');
    expect(decidirAcao({ falhas: quietas, estado: estadoHa(361), ultimoSucesso: null, agora })).toBe('lembrar');
    const comJoao = resumirFalhas([...doAluno, { erro: CREDITO, remotejid: '5500@s.whatsapp.net', criado_em: DESDE }]).get('anthropic')!;
    expect(decidirAcao({ falhas: comJoao, estado: estadoHa(61), ultimoSucesso: null, agora })).toBe('lembrar');
  });
  it('erro que não é de crédito, código desconhecido ou falha velha não contam', () => {
    expect(resumirFalhas(falhasDeAgente('aluno', [
      { telefone: 'x', detalhe: { motivo: 'onb_agente_contexto: canceling statement due to statement timeout' }, criada_em: DESDE },
      { telefone: 'x', detalhe: null, criada_em: DESDE },
    ])).size).toBe(0);
    expect(falhaDaFicha({ falha_codigo: 'ESTADO', falha_em: '2026-12-19T11:01:00Z' }, DESDE)).toEqual([]);
    expect(falhaDaFicha({ falha_codigo: 'SEM_CREDITO', falha_em: '2026-12-19T10:59:00Z' }, DESDE)).toEqual([]);
    expect(falhaDaFicha(null, DESDE)).toEqual([]);
  });
});

describe('decidirAcao (dedupe e recuperação)', () => {
  it('primeira rajada acima do limiar alerta', () => {
    expect(decidirAcao({ falhas: falhas(LIMIAR_FALHAS), estado: undefined, ultimoSucesso: null, agora: AGORA })).toBe('alertar');
  });
  it('uma falha só de crédito já alerta (é determinística)', () => {
    expect(decidirAcao({ falhas: falhas(1), estado: undefined, ultimoSucesso: null, agora: AGORA })).toBe('alertar');
  });
  it('sobrecarga só alerta em rajada (LIMIAR_SOBRECARGA na janela)', () => {
    expect(decidirAcao({ falhas: sobrecarga(LIMIAR_SOBRECARGA - 1), estado: undefined, ultimoSucesso: null, agora: AGORA })).toBe('nada');
    expect(decidirAcao({ falhas: sobrecarga(LIMIAR_SOBRECARGA), estado: undefined, ultimoSucesso: null, agora: AGORA })).toBe('alertar');
  });
  it('não repete dentro de 1 h e lembra depois de 1 h', () => {
    const estado = { provedor: 'anthropic', falhando_desde: '2026-09-22T13:04:00Z', ultima_falha_em: '2026-09-22T13:59:00Z', ultimo_alerta_em: '2026-09-22T13:05:00Z' };
    expect(decidirAcao({ falhas: falhas(30), estado, ultimoSucesso: null, agora: AGORA })).toBe('nada');
    expect(decidirAcao({ falhas: falhas(30), estado: { ...estado, ultimo_alerta_em: '2026-09-22T12:59:00Z' }, ultimoSucesso: null, agora: AGORA })).toBe('lembrar');
  });
  it('voltou exige janela limpa E uma chamada bem-sucedida depois da última falha', () => {
    const estado = { provedor: 'anthropic', falhando_desde: '2026-09-22T10:04:00Z', ultima_falha_em: '2026-09-22T13:40:00Z', ultimo_alerta_em: '2026-09-22T13:05:00Z' };
    expect(decidirAcao({ falhas: undefined, estado, ultimoSucesso: '2026-09-22T13:45:00Z', agora: AGORA })).toBe('voltou');
    // sem tráfego (madrugada): não afirma que voltou
    expect(decidirAcao({ falhas: undefined, estado, ultimoSucesso: null, agora: AGORA })).toBe('nada');
    // ainda pingando falha isolada: não voltou
    expect(decidirAcao({ falhas: falhas(1), estado, ultimoSucesso: '2026-09-22T13:45:00Z', agora: AGORA })).toBe('nada');
  });
  it('esquece em silêncio depois de 24 h sem falha nem sucesso', () => {
    const estado = { provedor: 'openai', falhando_desde: '2026-09-21T10:00:00Z', ultima_falha_em: '2026-09-21T11:00:00Z', ultimo_alerta_em: '2026-09-21T10:00:00Z' };
    expect(decidirAcao({ falhas: undefined, estado, ultimoSucesso: null, agora: AGORA })).toBe('esquecer');
  });
  it('sem estado falhando e sem falha: nada', () => {
    expect(decidirAcao({ falhas: undefined, estado: undefined, ultimoSucesso: null, agora: AGORA })).toBe('nada');
  });
});

describe('textos', () => {
  it('alerta traz provedor, motivo, hora de Brasília e onde resolver — nunca o corpo do erro', () => {
    const t = textoAlerta(falhas(12), '2026-09-22T13:04:00Z', false);
    expect(t).toContain('IA FORA DO AR — Anthropic');
    expect(t).toContain('sem crédito');
    expect(t).toContain('22/09 10:04');
    expect(t).toContain('12 falhas em 12 leads');
    expect(t).toContain('(João (Agente SDR))');
    expect(t).toContain('console.anthropic.com');
    expect(t).not.toContain('credit balance');
    expect(textoAlerta(falhas(12), '2026-09-22T13:04:00Z', true)).toContain('AINDA FORA');
  });
  it('sobrecarga aponta a página de status, não a cobrança', () => {
    const t = textoAlerta(sobrecarga(20), '2026-11-25T11:00:00Z', false);
    expect(t).toContain('IA FORA DO AR — OpenAI');
    expect(t).toContain('sobrecarregado');
    expect(t).toContain('status.openai.com');
    expect(t).not.toContain('Billing');
  });
  it('falha só da Mimosa diz Mimosa, não "leads sem resposta"', () => {
    const t = textoAlerta({ ...falhas(3), origens: ['Mimosa'] }, '2026-11-16T13:58:00Z', false);
    expect(t).toContain('(Mimosa)');
    expect(t).toContain('3 falhas em 3 conversas');
    expect(t).not.toContain('SEM resposta');
  });
  it('voltou traz a duração e os números do apagão', () => {
    const t = textoVoltou('anthropic', '2026-09-22T13:04:00Z', '2026-09-22T19:47:00Z', 867, 268);
    expect(t).toContain('IA VOLTOU');
    expect(t).toContain('22/09 10:04 a 22/09 16:47 (6h43)');
    expect(t).toContain('867 rodadas morreram em 268 leads');
    // apagão que não pegou o João: sem "0 rodadas morreram em 0 leads"
    expect(textoVoltou('anthropic', '2026-12-18T19:57:00Z', '2026-12-21T13:08:00Z', 0, 0)).not.toContain('morreram');
  });
  it('horaSP e duração', () => {
    expect(horaSP('2026-09-23T02:30:00Z')).toBe('22/09 23:30');
    expect(duracao('2026-09-22T13:00:00Z', '2026-09-22T13:40:00Z')).toBe('40 min');
    expect(duracao('2026-09-22T13:00:00Z', '2026-09-22T15:00:00Z')).toBe('2h');
  });
});

describe('telefoneParaEnvio', () => {
  it('normaliza para 55 + DDD + número', () => {
    expect(telefoneParaEnvio('(46) 99999-1234')).toBe('5546999991234');
    expect(telefoneParaEnvio('+55 46 9999-1234')).toBe('554699991234');
  });
  it('recusa vazio, placeholder e DDD impossível', () => {
    expect(telefoneParaEnvio(null)).toBeNull();
    expect(telefoneParaEnvio('00000000000')).toBeNull();
    expect(telefoneParaEnvio('0999991234')).toBeNull();
    expect(telefoneParaEnvio('123')).toBeNull();
  });
});
