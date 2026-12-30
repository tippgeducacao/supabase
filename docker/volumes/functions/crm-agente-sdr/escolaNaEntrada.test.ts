import { beforeEach, describe, expect, it, vi } from 'vitest';

const pecas = vi.hoisted(() => ({ jornada: {} as Record<string, any>, historico: [] as any[] }));
vi.mock('./fichaAtendimento.ts', async (original) => ({ ...(await original<object>()),
  registrarNaJornada: vi.fn(async (_s: unknown, _t: string, mutar: (j: any) => any) => { pecas.jornada = JSON.parse(JSON.stringify(mutar(pecas.jornada))); }) }));
vi.mock('./historico.ts', async (original) => ({ ...(await original<object>()),
  gravarMensagem: vi.fn(async (_s: unknown, _r: string, m: any) => { pecas.historico.push(m.content); }),
  atualizarLead: vi.fn(async (_s: unknown, _r: string, c: any) => { pecas.historico.push(c); }) }));
import { linkDaEscolaNaEntrada, mandarPelaEscola } from './escolaNaEntrada';
import { escolaDaRodada, fecharRodadaDaEscola, garantirOLink, rodadaDaEscola } from './escolaNaRodada';
import { FALA_AGORA_NAO_COM_LINK, FRASE_DO_LINK, LINK_DA_ESCOLA, MODELO_DO_LINK, notaDaConversa, notaDaPrimeiraResposta, PERGUNTA_DA_ESCOLA, NOTA_FORMACAO_JA_INFORMADA, cadastroRespondeFormacao } from './fluxoDaEscola';

const FLAVIA = 'conta-da-flavia';
const ANTES = '2026-12-23T12:00:00Z';
/** A chave da conversa contínua (ligada, salvo aviso) e a última boas-vindas do telefone. */
const banco = (template: string | null, o: { chave?: boolean; id?: string; em?: string } = {}) => {
  const dados: Record<string, unknown> = {
    crm_agente_sdr_config: { escola_fluxo_continuo: o.chave ?? true, escola_fluxo_continuo_telefones: [] },
    crm_whatsapp_messages: template ? [{ wa_message_id: o.id ?? 'wamid.M', template_name: template, created_at: o.em ?? ANTES, wa_account_id: FLAVIA }] : [],
  };
  return { from: vi.fn((tabela: string) => {
    const q: any = new Proxy({}, { get: (_a, p) => p === 'then' ? (ok: any) => ok({ data: dados[tabela], error: null }) : () => q });
    return q;
  }) } as any;
};
const lead = (extra: object = {}) => ({ nome: 'ana souza', remotejid: '55@s', contexto_campanha: { persona: 'escola' }, jornada: pecas.jornada, ...extra });
/** O que o lead lê: o texto, ou o cartão com o endereço do botão (cartaoDoLink.ts). */
const lido = (corpo: any) => corpo.interactive_url ? `${corpo.conteudo} ${corpo.interactive_url}` : corpo.conteudo;
const payload = (conteudo: string, id = 'in.1', conta = FLAVIA) => ({ id, telefone: '5546999990000', remotejid: '55@s', conteudo, wa_account_id: conta });
const tel = { registrar: vi.fn() };
const aceita = () => vi.fn(async () => ({ ok: true })) as any;
const recusa = () => vi.fn(async () => ({ ok: false, erro: 'HTTP 500' })) as any;
beforeEach(() => { pecas.jornada = {}; pecas.historico = []; tel.registrar.mockClear(); });

describe('o link na porta de entrada', () => {
  it('sai no toque do botão, com a IA pausada, e entra no histórico da IA', async () => {
    const mandar = aceita();
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link'), lead({ pausa_ia: true }), tel, mandar);
    expect(mandar).toHaveBeenCalledTimes(1);
    expect(lido(mandar.mock.calls[0][1])).toBe(`Ana, seu acesso à Escola de Especialização já está liberado, é só entrar por aqui: ${LINK_DA_ESCOLA}`);
    expect(pecas.jornada.escola).toMatchObject({ modelo_id: 'wamid.M', link_msg: 'in.1' });
    expect(pecas.historico[0]).toContain('academy.ppgvet.com.br/escola#entrar');
  });
  // Casos 1404 ("Não / Só depois do recesso") e 6898 ("Vou dar uma olhada e entro em contato"), 23/12/2026.
  it('quem escreve é lido primeiro: nada sai na porta, e o estado fica guardado para a rodada', async () => {
    const mandar = aceita();
    for (const fala of ['Só depois do recesso', 'Vou dar uma olhada na pós e depois entro em contato', 'oi', 'quero o link']) {
      pecas.jornada = {};
      await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload(fala), lead(), tel, mandar);
      expect(pecas.jornada.escola, fala).toEqual({ modelo_id: 'wamid.M', modelo_em: ANTES });
    }
    expect(mandar).not.toHaveBeenCalled();
  });
  it('a mesma mensagem devolvida de manhã não manda o link de novo', async () => {
    const mandar = aceita();
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link'), lead(), tel, mandar);
    pecas.jornada.escola.link_em = '2026-12-23T02:00:00Z';
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link'), lead(), tel, mandar);
    expect(mandar).toHaveBeenCalledTimes(1);
  });
  it('não aceito pela Meta: a marca sai e o próximo toque tenta de novo', async () => {
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber acesso'), lead(), tel, recusa());
    expect(pecas.jornada.escola).toEqual({ modelo_id: 'wamid.M', modelo_em: ANTES });
    expect(pecas.historico).toEqual([]);
  });
  // Caso 0346: ela se cadastrou de novo no meio da conversa, e o andamento recomeçava do zero.
  it('cadastro novo não apaga o andamento: só a data anda, e o toque no botão novo recebe o link', async () => {
    pecas.jornada = { escola: { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z', link_em: '2026-12-22T12:01:00Z', aberta_em: '2026-12-22T12:02:00Z' } };
    const mandar = aceita();
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('sim, sou formada'), lead(), tel, mandar);
    expect(pecas.jornada.escola).toEqual({ modelo_id: 'wamid.M', modelo_em: ANTES, link_em: '2026-12-22T12:01:00Z', aberta_em: '2026-12-22T12:02:00Z' });
    expect(mandar).not.toHaveBeenCalled();
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('Receber meu link', 'in.2'), lead(), tel, mandar);
    expect(mandar).toHaveBeenCalledTimes(1);
    expect(pecas.jornada.escola).toMatchObject({ aberta_em: '2026-12-22T12:02:00Z', link_msg: 'in.2' });
  });
  it('mensagem em outro número nosso não mexe no fluxo', async () => {
    const mandar = aceita();
    pecas.jornada = { escola: { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z' } };
    const antes = structuredClone(pecas.jornada);
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK), payload('quero saber da pós', 'in.1', 'conta-da-ana'), lead(), tel, mandar);
    expect(mandar).not.toHaveBeenCalled();
    expect(pecas.jornada).toEqual(antes);
  });
  it('quem recebeu o modelo antigo não entra no fluxo; quem voltou ao antigo sai dele', async () => {
    const mandar = aceita();
    pecas.jornada = { escola: { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z' } };
    await linkDaEscolaNaEntrada(banco('escola_boas_vindas_sa_v1'), payload('quero'), lead(), tel, mandar);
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
  // Sai com escolaAntes.ts, quando a chave ligar para todos.
  it('com a chave desligada, como antes: quem escreve recebe o link na hora e o cadastro novo recomeça o fluxo', async () => {
    const mandar = aceita();
    pecas.jornada = { escola: { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z', link_em: '2026-12-22T12:01:00Z', aberta_em: '2026-12-22T12:02:00Z' } };
    await linkDaEscolaNaEntrada(banco(MODELO_DO_LINK, { chave: false }), payload('oi', 'in.1', 'conta-da-ana'), lead(), tel, mandar);
    expect(lido(mandar.mock.calls[0][1])).toContain('https://academy.ppgvet.com.br/escola/passaporte');
    expect(pecas.jornada.escola.modelo_id).toBe('wamid.M');
    expect(pecas.jornada.escola.aberta_em).toBeUndefined();
  });
});

describe('a rodada é da Escola?', () => {
  const daRodada = (o: { conta?: string; canal?: string; chave?: boolean; template?: string | null } = {}, l: object = {}) =>
    escolaDaRodada(banco(o.template === undefined ? MODELO_DO_LINK : o.template, { chave: o.chave }), lead(l), { telefone: '5546999990000', waAccountId: o.conta ?? FLAVIA, canal: o.canal ?? 'whatsapp' });
  const jornada = { escola: { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z', aberta_em: '2026-12-22T12:02:00Z' } };
  it('sim no número que mandou a boas-vindas, com o andamento e a data do último cadastro', async () => {
    expect(await daRodada({}, { jornada })).toEqual({ daEscola: true, fluxo: { modelo_id: 'wamid.M', modelo_em: ANTES, aberta_em: '2026-12-22T12:02:00Z', continuo: true } });
  });
  // Caso 4764: a conversa da pós, no número da Ana, recebeu o áudio e o portfólio da Escola.
  it('não em outro número nosso, no chat do site nem para quem não veio da Escola', async () => {
    expect(await daRodada({ conta: 'conta-da-ana' }, { jornada })).toEqual({ daEscola: false });
    expect(await daRodada({ canal: 'webchat' }, { jornada })).toEqual({ daEscola: false });
    expect(await daRodada({}, { contexto_campanha: null })).toEqual({ daEscola: false });
  });
  it('quem recebeu só o modelo antigo é da Escola, sem o fluxo do link', async () => {
    expect(await daRodada({ template: 'escola_boas_vindas_sa_v1' }, { jornada: {} })).toEqual({ daEscola: true });
  });
  it('boas-vindas não lida: segue com o andamento gravado', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const b = banco(MODELO_DO_LINK);
    const from = b.from.getMockImplementation();
    b.from.mockImplementation((t: string) => { if (t === 'crm_whatsapp_messages') throw new Error('fora'); return from(t); });
    expect(await escolaDaRodada(b, lead({ jornada }), { telefone: '5546999990000', waAccountId: FLAVIA })).toEqual({ daEscola: true, fluxo: { ...jornada.escola, continuo: true } });
  });
  it('com a chave desligada, como antes: o andamento gravado, em qualquer número', async () => {
    expect(await daRodada({ chave: false, conta: 'conta-da-ana' }, { jornada })).toEqual({ daEscola: true, fluxo: jornada.escola });
  });
});

describe('a rodada', () => {
  const COM_LINK = { modelo_id: 'wamid.M', modelo_em: ANTES, link_em: '2026-12-23T12:30:00Z' };
  const SEM_LINK = { modelo_id: 'wamid.M', modelo_em: ANTES };
  /** `saiu` = o que o lead recebeu do código, na ordem. */
  const rodar = async (falas: string[], escola: object, extra: object = {}, aceito = true) => {
    const saiu: string[] = [];
    const mandar = vi.fn(async (_c: unknown, corpo: any) => { saiu.push(lido(corpo)); return aceito ? { ok: true } : { ok: false, erro: 'HTTP 500' }; }) as any;
    const audio = vi.fn(async () => { saiu.push('(áudio)'); });
    pecas.jornada = { escola };
    const fluxo = (await escolaDaRodada(banco(MODELO_DO_LINK), lead(), { telefone: '55', waAccountId: FLAVIA })).fluxo!;
    const destino = { fluxo, conversa: { telefone: '55', waAccountId: FLAVIA, leadId: null, oportunidadeId: null }, remotejid: '55@s', nome: 'ana souza', tel };
    const r = await rodadaDaEscola({} as any, { ...destino, itens: falas.map((mensagem) => ({ mensagem })), semPos: false, reuniaoMarcada: false, recusou: false, adiou: false,
      portfolioJaFoi: false, aberturaAntiga: false, pausada: async () => false, audio, ...extra }, mandar);
    return { r, fluxo, saiu, destino, mandar };
  };
  const LINK = `Ana, seu acesso à Escola de Especialização já está liberado, é só entrar por aqui: ${LINK_DA_ESCOLA}`;

  it('tocou no botão: o link já saiu na porta; vêm o áudio e a pergunta em texto puro, uma vez', async () => {
    const { r, fluxo, saiu } = await rodar(['Receber meu link'], COM_LINK);
    expect(r.fim).toEqual({ motivo: 'escola_pergunta', respondeu: true });
    expect(saiu).toEqual(['(áudio)', PERGUNTA_DA_ESCOLA]);
    expect(pecas.historico).toEqual([PERGUNTA_DA_ESCOLA]);
    expect(pecas.jornada.escola).toMatchObject({ ...COM_LINK, aberta_em: fluxo.aberta_em });
  });
  it('escreveu "oi" ou pediu o link em vez de tocar: link, áudio e pergunta', async () => {
    for (const fala of ['oi', 'quero o link', 'sim, quero receber']) {
      const { saiu } = await rodar([fala], SEM_LINK);
      expect(saiu, fala).toEqual([LINK, '(áudio)', PERGUNTA_DA_ESCOLA]);
      expect(pecas.jornada.escola.link_em, fala).toBeTruthy();
    }
  });
  it('trouxe uma dúvida: o link e o áudio saem, e a fala é da IA', async () => {
    const { r, saiu } = await rodar(['até quando os cursos ficam liberados?'], SEM_LINK);
    expect(saiu).toEqual([LINK, '(áudio)']);
    expect(r).toEqual({ nota: notaDaPrimeiraResposta('ia_pergunta') });
  });
  // 29/12/2026: 170 de 170 leads ouviram a pergunta depois de responder no formulário (chave escola_formacao_do_cadastro).
  it('o formulário já trouxe a formação: vai o áudio, que já pergunta, e não a pergunta da formação', async () => {
    const saidas: string[] = [];
    const sabe = { formacaoNoCadastro: async () => true, audio: async () => { saidas.push('(áudio)'); return { enviado: true }; } };
    const { r, fluxo, saiu } = await rodar(['Receber meu link'], COM_LINK, sabe);
    expect(saidas).toEqual(['(áudio)']);
    expect(saiu).toEqual([]);
    expect(r).toEqual({ fim: { motivo: 'escola_audio', respondeu: true } });
    expect(pecas.jornada.escola.aberta_em).toBe(fluxo.aberta_em);
  });
  it('formação no formulário, com dúvida ou sem áudio no número: quem fala é a IA, sem a pergunta', async () => {
    const sabe = (enviado: boolean) => ({ formacaoNoCadastro: async () => true, audio: async () => ({ enviado }) });
    for (const [fala, enviado] of [['até quando os cursos ficam liberados?', true], ['oi', false]] as const) {
      const { r } = await rodar([fala], COM_LINK, sabe(enviado));
      expect(r, fala).toEqual({ nota: NOTA_FORMACAO_JA_INFORMADA });
      expect(r.nota).not.toContain(PERGUNTA_DA_ESCOLA);
    }
  });
  it('o que conta como resposta do formulário', () => {
    for (const v of ['Médico Veterinário (a)', 'Sou formado em outra área', 'Na faculdade do 1º ao 8º período', 'Não possuo formação']) expect(cadastroRespondeFormacao(v), v).toBe(true);
    for (const v of [null, '', '  ', 'Não informado']) expect(cadastroRespondeFormacao(v)).toBe(false);
  });
  // 29/12/2026, pedido do Gustavo: "se a pessoa marcou que é médico veterinário, você deveria perguntar se já terminou".
  it('a pergunta parte do que ele marcou no formulário; sem o que aproveitar, a de sempre', async () => {
    const PRONTA = 'só me confirma, sua graduação em Medicina Veterinária está concluída?';
    const pronta = { perguntaDoCadastro: async () => PRONTA };
    expect((await rodar(['Receber meu link'], COM_LINK, pronta)).saiu).toEqual(['(áudio)', PRONTA]);
    expect(pecas.historico.at(-1)).toBe(PRONTA);
    expect((await rodar(['até quando os cursos ficam liberados?'], COM_LINK, pronta)).r.nota).toContain(`"${PRONTA}"`);
    expect((await rodar(['Receber meu link'], COM_LINK, { perguntaDoCadastro: async () => null })).saiu).toEqual(['(áudio)', PERGUNTA_DA_ESCOLA]);
  });
  // Casos 1404 e 6898: a pessoa disse "não, só depois do recesso" e recebeu o link, o áudio e "você já é formado(a)?".
  it('disse outra coisa: nada sai pelo código, e a IA responde com o link dentro', async () => {
    const { r, fluxo, saiu, destino, mandar } = await rodar(['Não', 'Só depois do recesso'], SEM_LINK, { adiou: true });
    expect(saiu).toEqual([]);
    expect(r.nota).toContain(`"${FRASE_DO_LINK}"`);
    expect(r.nota).toContain(`"${FALA_AGORA_NAO_COM_LINK}"`);
    await fecharRodadaDaEscola({} as any, destino, FALA_AGORA_NAO_COM_LINK, mandar);
    expect(saiu).toEqual([]);
    expect(pecas.jornada.escola).toMatchObject({ link_em: fluxo.link_em, aberta_em: fluxo.aberta_em });
    expect(fluxo.link_em).toBeTruthy();
  });
  it('a IA respondeu sem o link: ele sai logo depois, uma vez', async () => {
    const { saiu, destino, mandar } = await rodar(['Só depois do recesso'], SEM_LINK, { adiou: true });
    await fecharRodadaDaEscola({} as any, destino, 'combinado, bom descanso!', mandar);
    await fecharRodadaDaEscola({} as any, destino, 'combinado, bom descanso!', mandar);
    expect(saiu).toEqual([LINK]);
    expect(pecas.jornada.escola.aberta_em).toBeTruthy();
  });
  it('disse a formação na primeira mensagem: a IA lê, sem a pergunta que ele já respondeu', async () => {
    // Falas reais de dezembro: a leitura que só aceitava "sou formada" e "me formei" deixava passar metade delas.
    for (const fala of ['Oi, sou formada em medicina veterinária', 'ainda estou na faculdade, me formo em julho', 'Sou recém formada e gostaria de iniciar a pós.',
      'Sou graduada em Enfermagem', 'Não tenho graduação', 'esperando emissão de diploma', 'Graduação concluída', 'sou médica veterinária']) {
      const { r, saiu } = await rodar([fala], SEM_LINK);
      expect(saiu, fala).toEqual([]);
      expect(r.nota, fala).toContain(LINK_DA_ESCOLA);
    }
  });
  // A espera de 45 segundos junta as duas na mesma leitura: a pergunta sairia por cima da resposta.
  it('tocou no botão e já disse a formação em seguida: o link do toque basta, e a IA lê a resposta', async () => {
    for (const fala of ['sou formada já', 'sou sim, formado em 2019', 'ainda estou na faculdade']) {
      const { r, saiu } = await rodar(['Receber meu link', fala], COM_LINK);
      expect(saiu, fala).toEqual([]);
      expect(r, fala).toEqual({ nota: notaDaConversa(false, true) });
    }
  });
  // Caso 0346: cadastro repetido no meio da conversa, com toque no botão novo.
  it('cadastrou de novo e tocou no botão: a conversa segue de onde parou, sem a pergunta outra vez', async () => {
    const { r, saiu } = await rodar(['sim, sou formada', 'Receber meu link'], { modelo_id: 'velho', modelo_em: '2026-12-22T12:00:00Z', aberta_em: '2026-12-22T12:02:00Z', link_em: '2026-12-23T12:30:00Z' });
    expect(saiu).toEqual([]);
    expect(r.nota).toContain('Siga a conversa de onde ela está');
    expect(r.nota).not.toContain(LINK_DA_ESCOLA);
  });
  it('tocou no botão outra vez na mesma conversa: o link basta', async () => {
    const { r, saiu } = await rodar(['Receber acesso'], { ...COM_LINK, aberta_em: '2026-12-23T12:31:00Z' });
    expect(r.fim).toEqual({ motivo: 'escola_link', respondeu: true });
    expect(saiu).toEqual([]);
  });
  it('no meio da conversa, com o link já enviado: nenhuma nota, a IA segue', async () => {
    expect((await rodar(['sou formado em 2019'], { ...COM_LINK, aberta_em: '2026-12-23T12:31:00Z' })).r).toEqual({});
  });
  it('a pergunta não saiu: ela não entra no histórico e a próxima mensagem tenta de novo', async () => {
    const { r } = await rodar(['Receber acesso'], COM_LINK, {}, false);
    expect(r.fim).toEqual({ motivo: 'escola_pergunta_nao_saiu', respondeu: false });
    expect(pecas.historico).toEqual([]);
    expect(pecas.jornada.escola.aberta_em).toBeUndefined();
  });
  it('o link não saiu: a marca não fica, e a próxima mensagem tenta de novo', async () => {
    const { destino, mandar } = await rodar(['Só depois do recesso'], SEM_LINK, { adiou: true }, false);
    await garantirOLink({} as any, destino, 'combinado!', mandar);
    expect(pecas.jornada.escola).toEqual(SEM_LINK);
  });
  it('IA pausada no meio da rodada: nada sai', async () => {
    for (const extra of [{}, { semPos: true }]) {
      const { r, saiu } = await rodar(['oi'], SEM_LINK, { pausada: async () => true, ...extra });
      expect(r.fim).toEqual({ motivo: 'ia_pausada', respondeu: false });
      expect(saiu).toEqual([]);
    }
  });
  it('sem pós: o link, e o áudio vai com o portfólio (index.ts); "agora não" fica sem os dois', async () => {
    const semPos = { semPos: true };
    expect(await rodar(['oi'], SEM_LINK, semPos)).toMatchObject({ r: { portfolio: true }, saiu: [LINK] });
    expect((await rodar(['Receber acesso', 'as aulas são online?'], COM_LINK, semPos)).r).toEqual({ portfolio: true, nota: notaDaPrimeiraResposta('portfolio') });
    const { r, saiu } = await rodar(['agora não'], SEM_LINK, { ...semPos, adiou: true });
    expect(saiu).toEqual([]);
    expect(r.portfolio).toBeUndefined();
    expect(r.nota).toContain(FALA_AGORA_NAO_COM_LINK);
  });
  it('recusa por escrito: sem áudio e sem pergunta por cima', async () => {
    const { r, saiu } = await rodar(['não tenho interesse'], SEM_LINK, { recusou: true });
    expect(saiu).toEqual([]);
    expect(r.fim).toBeUndefined();
  });
});
