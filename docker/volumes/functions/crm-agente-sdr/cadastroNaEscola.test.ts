import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aberturaDaEscolaJaFeita, cabeAberturaDaEscola, ehLeadDaEscola, FALA_DEPOIS_DO_PORTFOLIO_ESCOLA, NOTA_SEM_POS_ESCOLA, notaDoCadastroNaEscola, pediuParaParar, temPosDoCatalogo } from './cadastroNaEscola';
import { portfolioJaEnviado } from './indicacaoPortfolio';

describe('lead que se cadastrou na Escola de Especialização', () => {
  it('sem contexto, ou com outro contexto, não há nota', () => {
    for (const c of [null, undefined, {}, { persona: 'aula', aula_id: 'a1' }, { persona: 'pos' }, 'escola']) {
      expect(notaDoCadastroNaEscola(c)).toBe('');
      expect(ehLeadDaEscola(c)).toBe(false);
    }
  });
  it('com o contexto da Escola, a IA recebe o fato e a data do cadastro', () => {
    const nota = notaDoCadastroNaEscola({ persona: 'escola', produto: 'escola', origem: 'webhook', disparado_em: '2026-12-21T15:00:00.000Z' });
    expect(nota).toContain('CADASTRO NA ESCOLA DE ESPECIALIZAÇÃO');
    expect(nota).toContain('"cadastrou_na_escola_em":"21/12/2026"');
    expect(nota).toContain('aulas gratuitas dos cursos');
  });
  // No teste de 23/12/2026 a IA respondeu "preciso confirmar com o time se as aulas da Escola são gravadas".
  it('a IA sabe que as aulas da Escola são gravadas e até quando ficam na plataforma', () => {
    const nota = notaDoCadastroNaEscola({ persona: 'escola' });
    expect(nota).toContain('As aulas gratuitas da Escola são gravadas e ficam disponíveis na plataforma até 31/01/2027.');
    expect(nota).toContain('não das aulas da pós');
  });
  it('é o mesmo nome de persona que o webhook grava e que o banco aceita', () => {
    const webhook = readFileSync(new URL('../crm-lead-webhook/personaDoProduto.ts', import.meta.url), 'utf8');
    expect(webhook).toContain("'escola'");
    const sql = readFileSync(new URL('../../migrations/20260916203000_sdr_persona_aula_minima.sql', import.meta.url), 'utf8');
    expect(sql).toContain("'escola'");
  });
  it('a nota entra no contexto da rodada', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain('notaDoCadastroNaEscola(lead?.contexto_campanha)');
  });
});

describe('abertura do lead da Escola: portfólio e a pergunta de qual pós (fluxo aprovado em 21/12/2026)', () => {
  const banco = (data: unknown, error: unknown = null) => ({ rpc: async () => ({ data, error }) });
  it('cadastro sem curso, ou com curso que o catálogo não reconhece, é lead sem pós', async () => {
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'exato' }), '')).toBe(false);
    expect(await temPosDoCatalogo(banco({ id: null }), 'Curso de Bovinocultura')).toBe(false);
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'fuzzy' }), 'Nutricao')).toBe(false);
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'curso_livre' }), 'Cattle Clinic')).toBe(false);
  });
  it('pós do catálogo no cadastro conta; falha na consulta não vira "sem pós"', async () => {
    expect(await temPosDoCatalogo(banco({ id: 'x', via: 'alias' }), 'Medicina Integrativa')).toBe(true);
    expect(await temPosDoCatalogo(banco(null, { message: 'fora' }), 'Medicina Integrativa')).toBe(true);
  });
  it('a abertura sai uma vez, e não sai para quem pediu para parar ou tem reunião marcada', () => {
    const base = { leadDaEscola: true, agendado: false, pediuParaParar: false, jaFeita: false };
    expect(cabeAberturaDaEscola(base)).toBe(true);
    expect(cabeAberturaDaEscola({ ...base, jaFeita: true })).toBe(false);
    expect(cabeAberturaDaEscola({ ...base, pediuParaParar: true })).toBe(false);
    expect(cabeAberturaDaEscola({ ...base, agendado: true })).toBe(false);
    expect(cabeAberturaDaEscola({ ...base, leadDaEscola: false })).toBe(false);
  });
  it('qualquer resposta recebe a abertura; só o pedido para parar de receber mensagem fica de fora', () => {
    for (const fala of ['sim', 'Quero ver', 'quanto custa?', 'quem é?', 'já consegui acessar', 'não tenho interesse', 'não quero fazer pós agora', '👍', 'vou sair agora, depois vejo', '']) {
      expect(pediuParaParar(fala), fala).toBe(false);
    }
    for (const fala of ['Não me notifique', 'Não me Notifique Mais', 'não quero receber mensagens', 'pare de me mandar mensagem', 'me remova da lista', 'nao me chame mais']) {
      expect(pediuParaParar(fala), fala).toBe(true);
    }
  });
  it('portfólio mandado antes, no atendimento de uma pós, não impede a abertura da Escola; a própria abertura impede', () => {
    expect(aberturaDaEscolaJaFeita([{ role: 'assistant', content: 'te enviei aqui o portfólio com todas as nossas pós. dá uma olhada e me diz se alguma te interessa?' }])).toBe(false);
    expect(aberturaDaEscolaJaFeita([{ role: 'assistant', content: [{ type: 'text', text: 'Te enviei aqui o portfólio com todas as nossas pós. Qual delas mais chama a sua atenção?' }] }])).toBe(true);
    expect(aberturaDaEscolaJaFeita([{ role: 'assistant', content: FALA_DEPOIS_DO_PORTFOLIO_ESCOLA }])).toBe(true);
    expect(aberturaDaEscolaJaFeita([{ role: 'user', content: FALA_DEPOIS_DO_PORTFOLIO_ESCOLA }])).toBe(false);
  });
  it('o áudio de abertura, que leva os horários, não sai para o lead da Escola: ele é qualificado antes', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(/const sdrPosParaAudio = Boolean\([^;]*!ctx\.leadDaEscola/.test(fonte)).toBe(true);
  });
  it('a pergunta pede a pós e é reconhecida como "portfólio já enviado" (não repete)', () => {
    expect(FALA_DEPOIS_DO_PORTFOLIO_ESCOLA).toMatch(/qual delas mais chama a sua atenção\?$/);
    expect(portfolioJaEnviado([{ role: 'assistant', content: FALA_DEPOIS_DO_PORTFOLIO_ESCOLA }])).toBe(true);
  });
  it('a nota não diz que ele pediu a pós nem pergunta a formação antes do portfólio', () => {
    expect(NOTA_SEM_POS_ESCOLA).toContain('aulas gratuitas');
    expect(NOTA_SEM_POS_ESCOLA).toContain('sem perguntar a graduação antes');
  });
  it('o index liga o lead da Escola ao trilho do portfólio', () => {
    const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
    expect(fonte).toContain("ctx.leadDaEscola ? NOTA_SEM_POS_ESCOLA");
    expect(fonte).toContain("'portfolio-escola'");
    expect(fonte).toContain('cabeAberturaDaEscola({');
  });
});
