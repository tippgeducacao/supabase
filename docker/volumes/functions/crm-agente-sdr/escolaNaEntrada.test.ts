import { beforeEach, describe, expect, it, vi } from 'vitest';

const pecas = vi.hoisted(() => ({ jornada: {} as Record<string, any>, historico: [] as any[] }));
vi.mock('./fichaAtendimento.ts', async (original) => ({ ...(await original<object>()),
  registrarNaJornada: vi.fn(async (_s: unknown, _t: string, mutar: (j: any) => any) => { pecas.jornada = mutar(pecas.jornada); }) }));
vi.mock('./historico.ts', async (original) => ({ ...(await original<object>()),
  gravarMensagem: vi.fn(async (_s: unknown, _r: string, m: any) => { pecas.historico.push(m.content); }),
  atualizarLead: vi.fn(async (_s: unknown, _r: string, c: any) => { pecas.historico.push(c); }) }));
import { linkDaEscolaNaEntrada, mandarPelaEscola } from './escolaNaEntrada';
import { fluxoDaRodada, rodadaDaEscola } from './escolaNaRodada';
import { FALA_AGORA_NAO, MODELO_DO_LINK, PERGUNTA_DO_ESTUDANTE } from './fluxoDaEscola';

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
    expect(mandar.mock.calls[0][1].conteudo).toMatch(/^Parabéns, Ana! 🎉/);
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
    const l = lead({ jornada: { escola: { modelo_id: 'wamid.M', modelo_em: '2026-12-23T12:00:00Z', link_em: '2026-12-23T12:30:00Z' } }, ...(extra as any).lead });
    pecas.jornada = l.jornada;
    const fluxo = fluxoDaRodada(l, 'PÓS | SANIDADE AVÍCOLA')!;
    return rodadaDaEscola({} as any, { fluxo, conversa: { telefone: '55', waAccountId: null, leadId: null, oportunidadeId: null }, remotejid: '55@s',
      itens: falas.map((mensagem) => ({ mensagem })), semPos: false, reuniaoMarcada: false, recusou: false, portfolioJaFoi: false,
      pausada: async () => false, tel, ...extra, lead: l }, mandar).then((r) => ({ r, fluxo, mandar }));
  };
  it('a pergunta sai com os três botões; se o número recusar botões, sai em texto', async () => {
    const { r, mandar } = await rodar(['Receber meu link']);
    expect(r.fim).toEqual({ motivo: 'escola_pergunta', respondeu: true });
    expect(mandar.mock.calls[0][1]).toMatchObject({ tipo: 'interactive', interactive_tipo: 'button' });
    expect(mandar.mock.calls[0][1].interactive_buttons).toHaveLength(3);
    expect(pecas.jornada.escola.aberta_em).toBeTruthy();
    const so = vi.fn(async (_c: unknown, corpo: any) => ({ ok: corpo.tipo === 'text' })) as any;
    expect((await rodar(['oi'], {}, so)).r.fim?.respondeu).toBe(true);
    expect(so.mock.calls[1][1]).toMatchObject({ tipo: 'text' });
  });
  it('formado: guarda a conclusão e manda conferir a formação', async () => {
    const { r, fluxo } = await rodar(['Sim, sou formado(a)']);
    expect(r.fim).toBeUndefined();
    expect(fluxo.conferir).toBe(true);
    expect(pecas.jornada.escola.resposta).toBe('formado');
    expect(JSON.stringify(pecas.jornada.coleta)).toContain('sim');
  });
  it('estudante: a pergunta aprovada', async () => {
    const { mandar } = await rodar(['Sim, ainda estudo']);
    expect(mandar.mock.calls[0][1]).toEqual({ tipo: 'text', conteudo: PERGUNTA_DO_ESTUDANTE });
  });
  it('agora não: despede, para o follow-up, e ele volta se a pessoa mudar de ideia', async () => {
    const { mandar } = await rodar(['Agora não']);
    expect(mandar.mock.calls[0][1].conteudo).toBe(FALA_AGORA_NAO);
    expect(pecas.historico).toContainEqual({ followup_ativado: false, followup_desligado_motivo: 'escola_agora_nao' });
    pecas.historico = [];
    await rodar(['Sim, sou formado(a)'], { lead: { followup_desligado_motivo: 'escola_agora_nao' } });
    expect(pecas.historico).toContainEqual({ followup_ativado: true });
  });
  it('IA pausada: nada além do link', async () => {
    const { r, mandar } = await rodar(['Receber acesso'], { pausada: async () => true });
    expect(r.fim).toEqual({ motivo: 'ia_pausada', respondeu: false });
    expect(mandar).not.toHaveBeenCalled();
  });
  it('sem o estado gravado na entrada, o fluxo não vale', () => {
    expect(fluxoDaRodada({ jornada: {} }, 'x')).toBeUndefined();
  });
});
