import { describe, expect, it } from 'vitest';
import { NOTA_SEM_POS, posDoCadastroDefinida } from './indicacaoPortfolio';

// Catálogo de mentira: só "PÓS | CANNABIS MEDICINAL VETERINÁRIA" existe.
const banco = {
  from: () => {
    const q: any = { select: () => q, eq: () => q, order: async () => ({ data: [{ id: 'c1', nome: 'PÓS | CANNABIS MEDICINAL VETERINÁRIA' }], error: null }) };
    return q;
  },
  rpc: async () => ({ data: { id: null }, error: null }),
} as any;

describe('lead de indicação sem pós no cadastro (casos Lorrayne e Luiza)', () => {
  it('a origem gravada no lugar do curso não é pós', async () => {
    expect(await posDoCadastroDefinida(banco, 'Cadastrado por:Adones')).toBe(false);
    expect(await posDoCadastroDefinida(banco, 'Captação orgânica por:Wellyngton Mateus')).toBe(false);
  });

  // 19/10/2026 (caso Júlia): curso vazio ou fora do catálogo não é indicação; segue o fluxo de sempre.
  it('curso vazio, pós do catálogo ou nome fora do catálogo: não é indicação', async () => {
    expect(await posDoCadastroDefinida(banco, 'PÓS | CANNABIS MEDICINAL VETERINÁRIA')).toBe(true);
    expect(await posDoCadastroDefinida(banco, 'Cooperativas')).toBe(true);
    expect(await posDoCadastroDefinida(banco, '')).toBe(true);
    expect(await posDoCadastroDefinida(banco, null)).toBe(true);
  });

  it('a nota manda o portfólio sem perguntar a graduação e espera a escolha dele', () => {
    expect(NOTA_SEM_POS).toContain('conteudo="portfolio"');
    expect(NOTA_SEM_POS).toContain('sem perguntar a graduação antes');
    expect(NOTA_SEM_POS).toContain('trocar_para');
  });
});

// 02/12/2026: o follow-up e a correção da abertura usavam o campo cru. Saía "primeiro lote promocional da pós em
// captação orgânica por:" (texto fixo) e "quer que eu te explique como funciona a pós em Captação Orgânica?" (modelo).
describe('a origem do lead não é falada como se fosse pós', () => {
  it('origem no lugar do curso vira cadastro vazio; pós de verdade passa como está', async () => {
    const { cursoDoCadastroParaFala } = await import('./indicacaoPortfolio');
    // Os formatos reais do cadastro que começam pela origem (7.261 leads em 02/12/2026).
    for (const c of ['Captação orgânica por:', 'Captação orgânica por:Fulana', 'Cadastrado por:Fulana de Tal', '  cadastrada por: Beltrana ', 'Indicação']) {
      expect(cursoDoCadastroParaFala(c)).toBe('');
    }
    expect(cursoDoCadastroParaFala('PÓS | CANNABIS MEDICINAL VETERINÁRIA')).toBe('PÓS | CANNABIS MEDICINAL VETERINÁRIA');
    expect(cursoDoCadastroParaFala(' MBA | POSTURA COMERCIAL ')).toBe('MBA | POSTURA COMERCIAL');
    expect(cursoDoCadastroParaFala('')).toBe('');
    expect(cursoDoCadastroParaFala(null)).toBe('');
  });

  it('o toque do follow-up e a correção da abertura não citam a origem', async () => {
    const { cursoDoCadastroParaFala, FALA_DEPOIS_DO_PORTFOLIO_INDICACAO } = await import('./indicacaoPortfolio');
    const { followupDaPendencia } = await import('./followupPendencia');
    const { correcaoDaAbertura, cursoDaAbertura } = await import('./travaAbertura');
    const curso = cursoDoCadastroParaFala('Captação orgânica por:');
    // A conversa do caso: o lead pergunta os cursos, recebe o portfólio e não responde mais.
    const historico = [
      { role: 'user', content: 'Quais cursos vc oferece?' },
      { role: 'assistant', content: FALA_DEPOIS_DO_PORTFOLIO_INDICACAO },
    ] as any;
    const { origemNoLugarDaPos } = await import('./indicacaoPortfolio');
    expect(origemNoLugarDaPos('Captação orgânica por:')).toBe(true);
    expect(origemNoLugarDaPos('MBA | POSTURA COMERCIAL')).toBe(false);
    expect(origemNoLugarDaPos('')).toBe(false);
    // Lead sem pós definida: o toque é só a pergunta do portfólio, sem o gancho da oferta.
    const toque = followupDaPendencia(historico, 'Carlos', curso, { semLote: origemNoLugarDaPos('Captação orgânica por:') });
    expect(toque).toBe('Carlos, dá uma olhada e me diz se alguma te interessa?');
    // Cadastro vazio de verdade (não é indicação) segue com o gancho, como antes.
    expect(followupDaPendencia(historico, 'Carlos', '')).toBe('Carlos, nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 da pós, antes do reajuste de janeiro. me conta, dá uma olhada e me diz se alguma te interessa?');
    const correcao = correcaoDaAbertura('tenho 15h ou 16h com o monitor. qual fica melhor?', cursoDaAbertura([], curso));
    expect(correcao).toContain('valor de 2026 da pós, antes do reajuste de janeiro, e eu queria te mostrar');
    for (const texto of [toque, correcao]) expect(texto).not.toMatch(/por:|capta[cç][aã]o org[aâ]nica/i);
  });
});

describe('a ficha do lead sem pós', () => {
  it('tira a coleta do cronograma e põe o portfólio como próximo passo', async () => {
    const { fichaSemPos } = await import('./indicacaoPortfolio');
    const ficha = '[FICHA]\nCronograma: pedido\nFALTA COLETAR antes de enviar o cronograma: qual é a graduação dele\nPRÓXIMO PASSO: Antes de enviar o cronograma, diga "claro"';
    const nova = fichaSemPos(ficha);
    expect(nova).not.toContain('FALTA COLETAR');
    expect(nova).not.toContain('Antes de enviar o cronograma, diga');
    expect(nova).toContain('PRÓXIMO PASSO: lead sem pós definida');
    expect(nova).toContain('conteudo="portfolio"');
    expect(nova).toContain('Cronograma: pedido');
  });
});

describe('o portfólio da indicação sai pelo código', () => {
  it('recusa não recebe portfólio; dúvida e "não sei" recebem', async () => {
    const { recusaDaIndicacao } = await import('./indicacaoPortfolio');
    for (const f of ['Não me notifique', 'não tenho interesse', 'para de me mandar mensagem', 'Sair']) expect(recusaDaIndicacao(f)).toBe(true);
    for (const f of ['Que pós graduação?', 'Não sei', 'Vcs que mandaram mensagem', 'quem é?', 'Receber Cronograma']) expect(recusaDaIndicacao(f)).toBe(false);
  });

  it('portfólio já enviado: pela fala da IA ou pelo vendedor', async () => {
    const { portfolioJaEnviado, FALA_DEPOIS_DO_PORTFOLIO_INDICACAO } = await import('./indicacaoPortfolio');
    expect(portfolioJaEnviado([{ role: 'assistant', content: FALA_DEPOIS_DO_PORTFOLIO_INDICACAO }])).toBe(true);
    expect(portfolioJaEnviado([{ role: 'assistant', content: '[ATENDIMENTO_HUMANO] O atendente humano Flávia solicitou o envio do documento "Portfolio_2026.pdf"' }])).toBe(true);
    expect(portfolioJaEnviado([{ role: 'assistant', content: 'oi' }, { role: 'user', content: 'te enviei o portfólio' }])).toBe(false);
  });
});

// 21/12/2026: o lead do Linktree da PPGVET se cadastra sem escolher pós ("Falar com um especialista"). A rota do site
// grava "Origem: Linktree PPGVET" no curso: recebe o portfólio como a indicação, mas a fala não cita colega nenhum.
describe('cadastro próprio sem pós (Linktree)', () => {
  it('"Origem:" no curso é sem pós e é cadastro próprio; indicação não é cadastro próprio', async () => {
    const { cadastroProprioSemPos } = await import('./indicacaoPortfolio');
    expect(await posDoCadastroDefinida(banco, 'Origem: Linktree PPGVET')).toBe(false);
    expect(cadastroProprioSemPos('Origem: Linktree PPGVET')).toBe(true);
    expect(cadastroProprioSemPos('  origem:x')).toBe(true);
    for (const c of ['Cadastrado por:Adones', 'Captação orgânica por:', 'PÓS | CANNABIS MEDICINAL VETERINÁRIA', '', null]) {
      expect(cadastroProprioSemPos(c)).toBe(false);
    }
  });

  it('a fala e a nota do cadastro próprio não falam de indicação e mandam o portfólio', async () => {
    const { FALA_DEPOIS_DO_PORTFOLIO_CADASTRO, NOTA_SEM_POS_CADASTRO, portfolioJaEnviado } = await import('./indicacaoPortfolio');
    expect(FALA_DEPOIS_DO_PORTFOLIO_CADASTRO).not.toMatch(/colega|indica/i);
    expect(FALA_DEPOIS_DO_PORTFOLIO_CADASTRO).toMatch(/link pra falar com um especialista/);
    expect(portfolioJaEnviado([{ role: 'assistant', content: FALA_DEPOIS_DO_PORTFOLIO_CADASTRO }])).toBe(true);
    expect(NOTA_SEM_POS_CADASTRO).not.toMatch(/colega passou|contato frio/i);
    expect(NOTA_SEM_POS_CADASTRO).toContain('conteudo="portfolio"');
    expect(NOTA_SEM_POS_CADASTRO).toContain('trocar_para');
  });
});

describe('a pós escolhida vira o segmento do contato (cadastro próprio)', () => {
  const bancoDoCurso = (segmento: string | null) => {
    const gravados: unknown[] = [];
    const b: any = {
      from: (tabela: string) => tabela === 'cursos'
        ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { segmento_id: segmento }, error: null }) }) }) }
        : { upsert: async (linha: unknown, opcoes: unknown) => { gravados.push({ tabela, linha, opcoes }); return { error: null }; } },
    };
    return { b, gravados };
  };

  it('curso com segmento: grava no contato sem duplicar', async () => {
    const { marcarSegmentoDaPosEscolhida } = await import('./indicacaoPortfolio');
    const { b, gravados } = bancoDoCurso('seg-suinos');
    expect(await marcarSegmentoDaPosEscolhida(b, 'lead-1', 'curso-1')).toBe('seg-suinos');
    expect(gravados).toEqual([{ tabela: 'crm_lead_segmentos', linha: { lead_id: 'lead-1', segmento_id: 'seg-suinos', origem: 'auto' },
      opcoes: { onConflict: 'lead_id,segmento_id', ignoreDuplicates: true } }]);
  });

  it('curso sem segmento ligado: não grava nada', async () => {
    const { marcarSegmentoDaPosEscolhida } = await import('./indicacaoPortfolio');
    const { b, gravados } = bancoDoCurso(null);
    expect(await marcarSegmentoDaPosEscolhida(b, 'lead-1', 'curso-1')).toBeNull();
    expect(gravados).toEqual([]);
  });
});
