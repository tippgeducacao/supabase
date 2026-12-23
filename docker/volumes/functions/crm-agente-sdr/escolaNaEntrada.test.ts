import { beforeEach, describe, expect, it, vi } from 'vitest';

const pecas = vi.hoisted(() => ({ jornada: {} as Record<string, any>, historico: [] as any[] }));
vi.mock('./fichaAtendimento.ts', async (original) => ({ ...(await original<object>()),
  registrarNaJornada: vi.fn(async (_s: unknown, _t: string, mutar: (j: any) => any) => { pecas.jornada = mutar(pecas.jornada); }) }));
vi.mock('./historico.ts', async (original) => ({ ...(await original<object>()),
  gravarMensagem: vi.fn(async (_s: unknown, _r: string, m: any) => { pecas.historico.push(m.content); }),
  atualizarLead: vi.fn(async (_s: unknown, _r: string, c: any) => { pecas.historico.push(c); }) }));
import { linkDaEscolaNaEntrada, mandarPelaEscola } from './escolaNaEntrada';
import { fluxoDaRodada, rodadaDaEscola } from './escolaNaRodada';
import { MODELO_DO_LINK, notaDaPrimeiraResposta, PERGUNTA_DA_ESCOLA } from './fluxoDaEscola';

const banco = (template: string | null) => {
  const q: any = new Proxy({}, { get: (_a, p) => p === 'then' ? (ok: any) => ok({ data: template ? [{ wa_message_id: 'wamid.M', template_name: template, created_at: '2026-12-23T12:00:00Z' }] : [], error: null }) : () => q });
  return { from: vi.fn(() => q) } as any;
};
const lead = (extra: object = {}) => ({ nome: 'ana souza', remotejid: '55@s', contexto_campanha: { persona: 'escola' }, jornada: pecas.jornada, ...extra });
const payload = (conteudo: string, id = 'in.1') => ({ id, telefone: '5546999990000', remotejid: '55@s', conteudo, wa_account_id: 'conta' });
const tel = { registrar: vi.fn() };
const aceita = () => vi.fn(async () => ({ ok: true })) as any;
beforeEach(() => { pecas.jornada = {}; pecas.historico = []; tel.registrar.mockClear(); });

describe('o link na porta de entrada', () => {
  it('sai com a IA pausada e entra no histórico da IA', async () => {
    const mandar = aceita();
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link'), lead({ pausa_ia: true }), tel, mandar);
    expect(mandar).toHaveBeenCalledTimes(1);
    expect(mandar.mock.calls[0][1].conteudo).toMatch(/^Ana, seu acesso/);
    expect(pecas.jornada.escola).toMatchObject({ modelo_id: 'wamid.M', link_msg: 'in.1' });
    expect(pecas.historico[0]).toContain('academy.ppgvet.com.br/escola/passaporte');
  });
  it('a mesma mensagem devolvida de manhã não manda o link de novo', async () => {
    const mandar = aceita();
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link'), lead(), tel, mandar);
    pecas.jornada.escola.link_em = '2026-12-23T02:00:00Z';
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link'), lead({ jornada: pecas.jornada }), tel, mandar);
    expect(mandar).toHaveBeenCalledTimes(1);
  });
  it('não aceito pela Meta: a marca sai e a próxima mensagem tenta de novo', async () => {
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('oi'), lead(), tel, vi.fn(async () => ({ ok: false, erro: 'HTTP 500' })) as any);
    expect(pecas.jornada.escola.link_em).toBeUndefined();
    expect(pecas.historico).toEqual([]);
  });
  it('quem recebeu o modelo antigo não entra no fluxo; quem voltou ao antigo sai dele', async () => {
    const mandar = aceita();
    pecas.jornada = { escola: { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z' } };
    await linkDaEscolaNaEntrada(banco('escola_boas_vindas_sa_v1'), payload('quero'), lead({ jornada: pecas.jornada }), tel, mandar);
    expect(mandar).not.toHaveBeenCalled();
    expect(pecas.jornada.escola).toBeUndefined();
  });
  it('lead que não é da Escola não gasta consulta', async () => {
    const b = banco(null);
    await linkDaEscolaNaEntrada(b, payload('oi'), { nome: 'x', jornada: {}, contexto_campanha: null }, tel, aceita());
    expect(b.from).not.toHaveBeenCalled();
  });
  it('erro não derruba a entrada da mensagem', async () => {
    await expect(linkDaEscolaNaEntrada({ from: () => { throw new Error('fora'); } } as any, payload('oi'), lead(), tel, aceita())).resolves.toBeUndefined();
    expect(tel.registrar).toHaveBeenCalledWith('erro', { onde: 'escola_link' }, undefined, 'fora');
  });
  it('só vale como enviado o que o WhatsApp aceitou', async () => {
    vi.stubGlobal('Deno', { env: { get: () => 'x' } });
    const res = (ok: boolean, corpo: unknown) => vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => corpo })) as any;
    const c = { telefone: '55', waAccountId: null, leadId: null, oportunidadeId: null };
    expect((await mandarPelaEscola(c, {}, res(true, { success: true }))).ok).toBe(true);
    expect((await mandarPelaEscola(c, {}, res(true, { success: false }))).ok).toBe(false);
    expect((await mandarPelaEscola(c, {}, res(false, null))).ok).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('a rodada', () => {
  const rodar = (falas: string[], extra: object = {}, mandar = aceita()) => {
    const audio = vi.fn(async () => { expect(mandar).not.toHaveBeenCalled(); });
    const l = lead({ jornada: { escola: { modelo_id: 'wamid.M', modelo_em: '2026-12-23T12:00:00Z', link_em: '2026-12-23T12:30:00Z' } } });
    pecas.jornada = l.jornada;
    const fluxo = fluxoDaRodada(l)!;
    return rodadaDaEscola({} as any, { fluxo, conversa: { telefone: '55', waAccountId: null, leadId: null, oportunidadeId: null }, remotejid: '55@s',
      itens: falas.map((mensagem) => ({ mensagem })), semPos: false, reuniaoMarcada: false, recusou: false, adiou: false, portfolioJaFoi: false,
      pausada: async () => false, audio, tel, ...extra }, mandar).then((r) => ({ r, fluxo, mandar, audio }));
  };
  it('o áudio e, em seguida, a pergunta em texto puro, sem botão, uma vez', async () => {
    const { r, fluxo, mandar, audio } = await rodar(['Receber meu link']);
    expect(audio).toHaveBeenCalledOnce();
    expect(r.fim).toEqual({ motivo: 'escola_pergunta', respondeu: true });
    expect(mandar.mock.calls.map((c: any[]) => c[1])).toEqual([{ tipo: 'text', conteudo: PERGUNTA_DA_ESCOLA }]);
    expect(pecas.historico).toEqual([PERGUNTA_DA_ESCOLA]);
    expect(pecas.jornada.escola).toMatchObject({ modelo_id: 'wamid.M', link_em: '2026-12-23T12:30:00Z', aberta_em: fluxo.aberta_em });
  });
  it('a pergunta não saiu: ela não entra no histórico e a próxima mensagem tenta de novo', async () => {
    const { r } = await rodar(['oi'], {}, vi.fn(async () => ({ ok: false, erro: 'HTTP 500' })) as any);
    expect(r.fim).toEqual({ motivo: 'escola_pergunta_nao_saiu', respondeu: false });
    expect(pecas.historico).toEqual([]);
    expect(pecas.jornada.escola.aberta_em).toBeUndefined();
  });
  it('IA pausada: nada além do link', async () => {
    for (const extra of [{}, { semPos: true }]) {
      const { r, mandar, audio } = await rodar(['Receber acesso'], { pausada: async () => true, ...extra });
      expect(r.fim).toEqual({ motivo: 'ia_pausada', respondeu: false });
      expect(mandar).not.toHaveBeenCalled();
      expect(audio).not.toHaveBeenCalled();
    }
  });
  it('ele trouxe uma dúvida: o áudio sai e a fala é da IA', async () => {
    const { r, mandar, audio } = await rodar(['Receber acesso', 'as aulas são online?']);
    expect(audio).toHaveBeenCalledOnce();
    expect(mandar).not.toHaveBeenCalled();
    expect(r).toEqual({ nota: notaDaPrimeiraResposta('ia_pergunta') });
  });
  it('sem pós: o áudio vai com o portfólio (index.ts), e não duas vezes', async () => {
    const { r, audio } = await rodar(['Receber acesso'], { semPos: true });
    expect(r).toEqual({ portfolio: true });
    expect(audio).not.toHaveBeenCalled();
    expect((await rodar(['Receber acesso', 'as aulas são online?'], { semPos: true })).r).toEqual({ portfolio: true, nota: notaDaPrimeiraResposta('portfolio') });
  });
  it('resposta à pergunta e recusa por escrito: sem áudio', async () => {
    expect((await rodar(['não tenho interesse'], { recusou: true })).audio).not.toHaveBeenCalled();
  });
  it('sem o estado gravado na entrada, o fluxo não vale', () => {
    expect(fluxoDaRodada({ jornada: {} })).toBeUndefined();
  });
});
