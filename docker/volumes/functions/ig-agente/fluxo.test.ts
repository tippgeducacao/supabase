import { describe, expect, it } from 'vitest';
import {
  type Classificacao, decidirPasso, type EtapaFluxo, etapaCrmInstagram, extrairTelefoneBR, linkEscola,
  primeiroNomeConfiavel, TEXTOS,
} from './fluxo';

// Relógio fixo: o corte de "Na graduação" é a régua do João (hoje 31/01/2027) e muda com o tempo.
const AGORA = new Date('2026-09-25T12:00:00Z');

const cls = (p: Partial<Classificacao> = {}): Classificacao => ({
  intencao: 'outro', situacao: 'nao_informou', area: null, telefone: null, conclusao: null, resposta_pergunta: null,
  confirmar_conclusao: null, ...p,
});
const ctx = (p: {
  nomePerfil?: string | null; textoNovo?: string; tentativas?: number;
  situacaoSalva?: string | null; areaSalva?: string | null; dataSalva?: string | null;
} = {}) => ({
  nomePerfil: 'Gustavo Sutil', textoNovo: '', tentativas: 0, agora: AGORA, ...p,
});
const passo = (etapa: EtapaFluxo, c: Partial<Classificacao>, x: Parameters<typeof ctx>[0] = {}) =>
  decidirPasso(etapa, cls(c), ctx(x));

describe('caminho feliz do diretor comercial (25/09/2026)', () => {
  it('"tudo sim" → formação → "sou vet" → portfólio? → "sim" → WhatsApp → número', () => {
    const p1 = passo('boas_vindas', { intencao: 'outro' });
    expect(p1).toMatchObject({
      mensagens: ['Tudo ótimo por aqui! 😊 Sou a Flávia, da PPGVET.', 'Gustavo, você já se formou e tá trabalhando, ou ainda tá na graduação?'],
      proximaEtapa: 'pergunta_formacao',
    });

    const p2 = passo('pergunta_formacao', { situacao: 'formado', area: 'medicina veterinária' });
    expect(p2).toMatchObject({
      mensagens: ['Você tem interesse em conhecer as nossas pós-graduações? Te encaminho o nosso portfólio pra você olhar com calma?'],
      proximaEtapa: 'pergunta_interesse', situacao: 'formado', area: 'medicina veterinária',
    });

    const p3 = passo('pergunta_interesse', { intencao: 'aceita' });
    expect(p3).toMatchObject({
      mensagens: ['Não consigo encaminhar o PDF pelo Insta. Me passa seu WhatsApp com DDD que te mando por lá?'],
      proximaEtapa: 'pergunta_whatsapp',
    });

    const p4 = passo('pergunta_whatsapp', {}, { textoNovo: '46 9 9988-2268' });
    expect(p4).toMatchObject({
      // 25/09: no WhatsApp sai o RECIBO; o PDF vai quando a pessoa responde lá.
      mensagens: ['Prontinho! Acabei de te mandar uma mensagem no WhatsApp. Toca aqui pra abrir a conversa e manda um Oi pra confirmar que é você que eu já te encaminho o portfólio 😉\nhttps://wa.me/5546999241126?text=Oi'],
      proximaEtapa: 'whatsapp_enviado', telefone: '5546999882268', enviarWhatsapp: true,
    });
  });
});

describe('boas_vindas: a pessoa respondeu o "Oii, tudo bem?"', () => {
  it('nome que não é de gente fica de fora', () => {
    expect(passo('boas_vindas', {}, { nomePerfil: 'JS MIMOS' }).mensagens)
      .toEqual([TEXTOS.apresentacao, 'Você já se formou e tá trabalhando, ou ainda tá na graduação?']);
  });

  it('já disse que é estudante → pergunta quando se forma', () => {
    expect(passo('boas_vindas', { situacao: 'estudante' })).toMatchObject({
      mensagens: [TEXTOS.apresentacao, TEXTOS.perguntaCursoEstudante], proximaEtapa: 'pergunta_curso', situacao: 'estudante',
    });
  });

  it('já disse que é formado → pula direto para a pergunta do portfólio', () => {
    expect(passo('boas_vindas', { situacao: 'formado', area: 'zootecnia' })).toMatchObject({
      mensagens: [TEXTOS.apresentacao, TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse', situacao: 'formado', area: 'zootecnia',
    });
  });

  it('pergunta antes de tudo → responde e faz a pergunta da formação', () => {
    expect(passo('boas_vindas', { intencao: 'pergunta', resposta_pergunta: 'Somos a PPGVET!' }).mensagens)
      .toEqual([TEXTOS.apresentacao, 'Somos a PPGVET!', TEXTOS.perguntaFormacao('Gustavo')]);
  });

  it('a apresentação da Flávia só sai na PRIMEIRA resposta da IA', () => {
    expect(passo('pergunta_formacao', { situacao: 'formado', area: 'zootecnia' }).mensagens).toEqual([TEXTOS.perguntaInteresse]);
  });

  it('não quer papo → despedida e encerra, sem apresentação', () => {
    expect(passo('boas_vindas', { intencao: 'recusa' })).toMatchObject({ mensagens: [TEXTOS.recusa], proximaEtapa: 'encerrada' });
  });
});

describe('pergunta_data_formacao: confirma a leitura em vez de soar robótico (28/09/2026)', () => {
  it('data ambígua com leitura do modelo → a confirmação dele, UMA vez', () => {
    expect(passo('pergunta_data_formacao', { situacao: 'estudante', confirmar_conclusao: 'Seria no 2º semestre de 2028? 😊' },
      { textoNovo: 'fim de 28', tentativas: 0, situacaoSalva: 'estudante' })).toMatchObject({
      mensagens: ['Seria no 2º semestre de 2028? 😊'], proximaEtapa: 'pergunta_data_formacao', tentativas: 1,
    });
  });

  it('sem leitura do modelo → a frase fixa de sempre', () => {
    expect(passo('pergunta_data_formacao', {}, { textoNovo: 'hmm', tentativas: 0 }).mensagens)
      .toEqual([TEXTOS.reperguntarDataFormacao]);
  });

  it('"isso" depois da confirmação: vale a data que o modelo leu no histórico', () => {
    const p = passo('pergunta_data_formacao', { situacao: 'estudante', conclusao: '12/2028' },
      { textoNovo: 'isso', tentativas: 1, situacaoSalva: 'estudante' });
    expect(p).toMatchObject({ proximaEtapa: 'pergunta_interesse', dataFormacao: '2028-12-31' });
  });

  it('"28.2" já é data, sem precisar confirmar', () => {
    expect(passo('pergunta_data_formacao', { situacao: 'estudante' }, { textoNovo: '28.2', situacaoSalva: 'estudante' }))
      .toMatchObject({ proximaEtapa: 'pergunta_interesse', dataFormacao: '2028-12-31' });
  });
});

describe('"superior incompleto": pergunta se ainda cursa (28/09/2026)', () => {
  it('sem o curso → "Você ainda tá cursando? E qual é o curso?", fica na etapa da formação', () => {
    expect(passo('pergunta_formacao', { situacao: 'incompleto' }, { textoNovo: 'Grau superior incompleto...' })).toMatchObject({
      mensagens: ['Entendi! Você ainda tá cursando? E qual é o curso?'], proximaEtapa: 'pergunta_formacao', tentativas: 1,
    });
  });

  it('com o curso → só pergunta se ainda cursa, e guarda o curso', () => {
    expect(passo('pergunta_formacao', { situacao: 'incompleto', area: 'zootecnia' })).toMatchObject({
      mensagens: ['Entendi! E você ainda tá cursando?'], proximaEtapa: 'pergunta_formacao', area: 'zootecnia',
    });
  });

  it('a resposta decide: cursando com o curso → data; trancou → Escola', () => {
    expect(passo('pergunta_formacao', { situacao: 'estudante', area: 'zootecnia' }, { tentativas: 1 }).proximaEtapa)
      .toBe('pergunta_data_formacao');
    expect(passo('pergunta_formacao', { situacao: 'nenhum' }, { tentativas: 1 }).proximaEtapa).toBe('escola_enviada');
  });

  it('também na 1ª resposta (boas-vindas)', () => {
    expect(passo('boas_vindas', { situacao: 'incompleto' }).mensagens)
      .toEqual([TEXTOS.apresentacao, 'Entendi! Você ainda tá cursando? E qual é o curso?']);
  });
});

describe('pergunta_formacao', () => {
  it('formado de área fora do catálogo também segue (tem MBA e extensão)', () => {
    expect(passo('pergunta_formacao', { situacao: 'formado', area: 'direito' }).proximaEtapa).toBe('pergunta_interesse');
  });

  it('nem formado nem estudante → link da Escola, sem CRM', () => {
    const p = passo('pergunta_formacao', { situacao: 'nenhum' });
    expect(p).toMatchObject({ mensagens: [TEXTOS.escola], proximaEtapa: 'escola_enviada' });
    expect(p.mensagens[0]).toContain(linkEscola());
    expect(p.mensagens[0]).toContain('mais de 10 cursos');
    expect(p.enviarWhatsapp).toBeUndefined();
  });

  it('resposta vaga → repergunta; na 2ª pergunta "Qual a sua graduação?" (12/11/2026); só na 3ª a Escola', () => {
    expect(passo('pergunta_formacao', {}, { tentativas: 0 })).toMatchObject({
      mensagens: [TEXTOS.reperguntarFormacao], proximaEtapa: 'pergunta_formacao', tentativas: 1,
    });
    expect(passo('pergunta_formacao', {}, { tentativas: 1 })).toMatchObject({
      mensagens: ['Qual a sua graduação?'], proximaEtapa: 'pergunta_formacao', tentativas: 2,
    });
    expect(passo('pergunta_formacao', {}, { tentativas: 2 })).toMatchObject({
      mensagens: [TEXTOS.escola], proximaEtapa: 'escola_enviada',
    });
  });

  it('a 2ª pergunta não acusa nem leva o nome: a frase é a mesma para todo perfil', () => {
    expect(passo('pergunta_formacao', {}, { tentativas: 1, nomePerfil: 'JS MIMOS' }).mensagens)
      .toEqual(['Qual a sua graduação?']);
    expect(TEXTOS.perguntaQualGraduacao).not.toMatch(/não possui|não consegui entender/i);
  });

  it('depois de "Qual a sua graduação?": "veterinária" segue o roteiro; "não tenho" vai para a Escola', () => {
    expect(passo('pergunta_formacao', { situacao: 'formado', area: 'medicina veterinária' }, { tentativas: 2 }).proximaEtapa)
      .toBe('pergunta_interesse');
    expect(passo('pergunta_formacao', { situacao: 'nenhum' }, { tentativas: 2 }).proximaEtapa).toBe('escola_enviada');
  });

  it('pergunta da pessoa depois de "Qual a sua graduação?": responde e repergunta, sem gastar a Escola', () => {
    expect(passo('pergunta_formacao', { intencao: 'pergunta', resposta_pergunta: 'Temos MBA, sim!' }, { tentativas: 2 }))
      .toMatchObject({ mensagens: ['Temos MBA, sim!', TEXTOS.reperguntarFormacao], proximaEtapa: 'pergunta_formacao', tentativas: 3 });
  });
});

describe('pergunta_curso: "qual é a sua graduação?" (25/09/2026)', () => {
  it('"não tenho formação" desfaz o formado deduzido de "trabalhando já": Escola, sem CRM (12/11/2026)', () => {
    const p = passo('pergunta_curso', { situacao: 'nenhum' }, { situacaoSalva: 'formado' });
    expect(p).toMatchObject({ mensagens: [TEXTOS.escola], proximaEtapa: 'escola_enviada' });
    expect(p.enviarWhatsapp).toBeUndefined();
  });

  it('"tô na graduação" sem curso → "Legal! E qual curso você faz?"', () => {
    expect(passo('pergunta_formacao', { situacao: 'estudante' }, { textoNovo: 'to na graduação' })).toMatchObject({
      mensagens: ['Legal! E qual curso você faz?'], proximaEtapa: 'pergunta_curso', situacao: 'estudante',
    });
  });

  it('"sou formado" sem curso → "Show! E qual é a sua formação?"', () => {
    expect(passo('pergunta_formacao', { situacao: 'formado' })).toMatchObject({
      mensagens: ['Show! E qual é a sua formação?'], proximaEtapa: 'pergunta_curso', situacao: 'formado',
    });
  });

  it('estudante que deu a data mas não o curso: guarda a data e pergunta o curso', () => {
    expect(passo('pergunta_formacao', { situacao: 'estudante' }, { textoNovo: 'tô na graduação, termino em dezembro de 2027' })).toMatchObject({
      mensagens: [TEXTOS.perguntaCursoEstudante], proximaEtapa: 'pergunta_curso', dataFormacao: '2027-12-31',
    });
  });

  it('estudante diz o curso → pergunta a data', () => {
    expect(passo('pergunta_curso', { area: 'medicina veterinária' }, { situacaoSalva: 'estudante' })).toMatchObject({
      mensagens: [TEXTOS.perguntaDataFormacao], proximaEtapa: 'pergunta_data_formacao', situacao: 'estudante', area: 'medicina veterinária',
    });
  });

  it('estudante diz o curso e a data já estava guardada → portfólio', () => {
    expect(passo('pergunta_curso', { area: 'zootecnia' }, { situacaoSalva: 'estudante', dataSalva: '2027-12-31' })).toMatchObject({
      mensagens: [TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse', area: 'zootecnia', dataFormacao: '2027-12-31',
    });
  });

  it('estudante diz curso e data juntos → portfólio', () => {
    expect(passo('pergunta_curso', { area: 'agronomia' }, { situacaoSalva: 'estudante', textoNovo: 'agronomia, me formo em 06/2028' })).toMatchObject({
      proximaEtapa: 'pergunta_interesse', area: 'agronomia', dataFormacao: '2028-06-30',
    });
  });

  it('formado diz a formação → portfólio', () => {
    expect(passo('pergunta_curso', { area: 'medicina veterinária' }, { situacaoSalva: 'formado' })).toMatchObject({
      mensagens: [TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse', situacao: 'formado', area: 'medicina veterinária',
    });
  });

  it('resposta vaga → repergunta UMA vez; depois segue sem o curso', () => {
    expect(passo('pergunta_curso', {}, { situacaoSalva: 'formado', tentativas: 0 })).toMatchObject({
      mensagens: [TEXTOS.reperguntarCurso], proximaEtapa: 'pergunta_curso', tentativas: 1,
    });
    expect(passo('pergunta_curso', {}, { situacaoSalva: 'formado', tentativas: 1 })).toMatchObject({
      mensagens: [TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse',
    });
    expect(passo('pergunta_curso', {}, { situacaoSalva: 'estudante', tentativas: 1 })).toMatchObject({
      mensagens: [TEXTOS.perguntaDataFormacao], proximaEtapa: 'pergunta_data_formacao',
    });
  });
});

describe('pergunta_data_formacao (estudante)', () => {
  it('estudante → "E você se forma quando? Me fala o mês e o ano 😊"', () => {
    expect(passo('pergunta_formacao', { situacao: 'estudante', area: 'agronomia' })).toMatchObject({
      mensagens: ['E você se forma quando? Me fala o mês e o ano 😊'], proximaEtapa: 'pergunta_data_formacao', situacao: 'estudante', area: 'agronomia',
    });
  });

  it('estudante que já diz a data junto não é perguntado de novo', () => {
    expect(passo('pergunta_formacao', { situacao: 'estudante', area: 'medicina veterinária' }, { textoNovo: 'faço vet, me formo em julho de 2027' })).toMatchObject({
      mensagens: [TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse', situacao: 'estudante', dataFormacao: '2027-07-31',
    });
  });

  it.each([
    ['julho de 2027', '2027-07-31'],
    ['12/2026', '2026-12-31'],
    ['termino em 2028', '2028-12-31'],
    ['dezembro', '2026-12-31'],
  ])('"%s" → grava o último dia do mês (%s) e pergunta do portfólio', (texto, data) => {
    expect(passo('pergunta_data_formacao', {}, { textoNovo: texto })).toMatchObject({
      mensagens: [TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse', dataFormacao: data,
    });
  });

  it('"tô no 7º período" é posição no curso, não data → pergunta mês e ano UMA vez', () => {
    expect(passo('pergunta_data_formacao', {}, { textoNovo: 'tô no 7º período' })).toMatchObject({
      mensagens: [TEXTOS.reperguntarDataFormacao], proximaEtapa: 'pergunta_data_formacao', tentativas: 1,
    });
  });

  it('posição no curso ganha do que o modelo "achou" (caso Edinara do João)', () => {
    expect(passo('pergunta_data_formacao', { conclusao: '12/2026' }, { textoNovo: '2 semestre' }).dataFormacao).toBeUndefined();
  });

  it('o que o modelo entendeu vale quando o texto não fecha data', () => {
    expect(passo('pergunta_data_formacao', { conclusao: '07/2027' }, { textoNovo: 'no meio do ano que vem' }).dataFormacao)
      .toBe('2027-07-31');
  });

  it('depois de uma repergunta sem data, segue para o portfólio sem travar', () => {
    const p = passo('pergunta_data_formacao', {}, { textoNovo: 'não sei ainda', tentativas: 1 });
    expect(p).toMatchObject({ mensagens: [TEXTOS.perguntaInteresse], proximaEtapa: 'pergunta_interesse' });
    expect(p.dataFormacao).toBeUndefined();
  });
});

describe('etapaCrmInstagram: em qual etapa do 1.5 INSTAGRAM', () => {
  it.each([
    ['formado', null, 'Formados'],
    ['estudante', '2026-12-31', 'Na graduação'],
    ['estudante', '2027-01-31', 'Na graduação'],
    ['estudante', '2027-02-28', 'Forma em 2027/06'],
    ['estudante', '2027-07-31', 'Forma em 2027/06'],
    ['estudante', '2027-08-31', 'Forma em 2028/01'],
    ['estudante', '2027-12-31', 'Forma em 2028/01'],
    ['estudante', '2028-01-31', 'Forma em 2028/01'],
    ['estudante', '2028-06-30', 'Forma em 2028/06'],
    ['estudante', '2028-12-31', 'Forma em 2029/01'],
    ['estudante', '2031-06-30', 'Forma em 2031/06'],
    ['estudante', '2031-12-31', 'Forma depois de 2031/06'],
    ['estudante', '2033-06-30', 'Forma depois de 2031/06'],
    ['estudante', null, 'Na graduação'],
  ])('%s, %s → %s', (situacao, data, esperada) => {
    expect(etapaCrmInstagram(situacao, data, AGORA)).toBe(esperada);
  });
});

describe('pergunta_interesse (o portfólio)', () => {
  it('não quer → despedida e encerra', () => {
    expect(passo('pergunta_interesse', { intencao: 'recusa' })).toMatchObject({ mensagens: [TEXTOS.recusa], proximaEtapa: 'encerrada' });
  });

  it('"quero, meu zap é …" → captura na hora, sem pedir de novo', () => {
    expect(passo('pergunta_interesse', { intencao: 'aceita' }, { textoNovo: 'quero, meu zap é (46) 99988-2268' })).toMatchObject({
      mensagens: [TEXTOS.confirmacaoWhatsapp()], proximaEtapa: 'whatsapp_enviado', telefone: '5546999882268', enviarWhatsapp: true,
    });
  });

  it('pergunta → responde e refaz a pergunta do portfólio', () => {
    expect(passo('pergunta_interesse', { intencao: 'pergunta', resposta_pergunta: 'Temos especializações e MBAs.' }, { tentativas: 2 }).mensagens)
      .toEqual(['Temos especializações e MBAs.', TEXTOS.perguntaInteresse]);
  });

  it('resposta solta → refaz UMA vez, depois espera calado', () => {
    expect(passo('pergunta_interesse', {}, { tentativas: 0 }).mensagens).toEqual([TEXTOS.perguntaInteresse]);
    expect(passo('pergunta_interesse', {}, { tentativas: 1 }).mensagens).toEqual([]);
  });
});

describe('pergunta_whatsapp', () => {
  it('número incompleto → pede de novo', () => {
    expect(passo('pergunta_whatsapp', {}, { textoNovo: '99988-2268' })).toMatchObject({
      mensagens: [TEXTOS.telefoneInvalido], proximaEtapa: 'pergunta_whatsapp',
    });
  });

  it('número que só o classificador entendeu também vale', () => {
    expect(passo('pergunta_whatsapp', { telefone: '46999882268' }, { textoNovo: 'quarenta e seis...' }).telefone).toBe('5546999882268');
  });

  it('não quer passar → resposta provisória e encerra (decisão do comercial em aberto)', () => {
    expect(passo('pergunta_whatsapp', { intencao: 'recusa' })).toMatchObject({ mensagens: [TEXTOS.recusaWhatsapp], proximaEtapa: 'encerrada' });
  });

  it('conversa solta → relembra UMA vez, depois espera calado', () => {
    expect(passo('pergunta_whatsapp', {}, { tentativas: 0 }).mensagens).toEqual([TEXTOS.relembrarWhatsapp]);
    expect(passo('pergunta_whatsapp', {}, { tentativas: 1 }).mensagens).toEqual([]);
  });
});

describe('fim do roteiro', () => {
  it.each(['escola_enviada', 'whatsapp_enviado', 'encerrada'] as const)('%s: só responde pergunta', (etapa) => {
    expect(passo(etapa, { intencao: 'outro', situacao: 'formado' })).toMatchObject({ mensagens: [], proximaEtapa: etapa });
    expect(passo(etapa, { intencao: 'pergunta', resposta_pergunta: 'Claro!' }).mensagens).toEqual(['Claro!']);
  });
});

describe('primeiroNomeConfiavel', () => {
  it.each([
    ['Gustavo Sutil', 'Gustavo'],
    ['Geórgia Sampaio | Vet em formação | 10⁰ semestre 🎓', 'Geórgia'],
    ['JS MIMOS', null],
    ["JHORRAN BARBER'S SHOP", null],
    ['Dra. Ana', null],
    ['Clinica Veterinária Bicho Bom', null],
    ['sutil_gu', null],
    ['', null],
    [null, null],
  ])('%s → %s', (nome, esperado) => {
    expect(primeiroNomeConfiavel(nome)).toBe(esperado);
  });
});

describe('extrairTelefoneBR', () => {
  it.each([
    ['46 9 9988-2268', '5546999882268'],
    ['(46) 99988-2268', '5546999882268'],
    ['+55 46 99988-2268', '5546999882268'],
    ['5546999882268', '5546999882268'],
    ['meu numero é 4699882268', '554699882268'],
    ['99988-2268', null],
    ['06 99988-2268', null],
    ['sou formado em 2019', null],
    ['', null],
  ])('%s → %s', (texto, esperado) => {
    expect(extrairTelefoneBR(texto)).toBe(esperado);
  });
});

describe('pergunta da área (chave pergunta_area, 30/12/2026)', () => {
  const comArea = (etapa: EtapaFluxo, c: Partial<Classificacao>, x: Parameters<typeof ctx>[0] = {}) =>
    decidirPasso(etapa, cls(c), { ...ctx(x), perguntaArea: true });

  it('formado: a pergunta de interesse sai como a da área, sem pergunta a mais', () => {
    const c = { situacao: 'formado', area: 'zootecnia' } as const;
    const antes = passo('pergunta_formacao', c, { textoNovo: 'sou zootecnista' });
    const depois = comArea('pergunta_formacao', c, { textoNovo: 'sou zootecnista' });
    expect(depois.proximaEtapa).toBe(antes.proximaEtapa);
    expect(depois.mensagens).toEqual(antes.mensagens.map((m) => (m === TEXTOS.perguntaInteresse ? TEXTOS.perguntaArea : m)));
    expect(depois.mensagens).toContain(TEXTOS.perguntaArea);
  });

  it('dizer a área ou o tema já pede o WhatsApp e leva o que ela disse', () => {
    expect(comArea('pergunta_interesse', { intencao: 'outro', area_pos: 'pequenos_animais', interesse_pos: 'cannabis' }))
      .toMatchObject({ mensagens: [TEXTOS.pedirWhatsapp], proximaEtapa: 'pergunta_whatsapp', areaPos: 'pequenos_animais', interessePos: 'cannabis' });
    const todas = comArea('pergunta_interesse', { intencao: 'aceita' });
    expect(todas.proximaEtapa).toBe('pergunta_whatsapp');
    expect(todas).not.toHaveProperty('areaPos');
  });

  it('recusa continua recusa, mesmo citando um tema', () => {
    const c = { intencao: 'recusa', interesse_pos: 'cannabis' } as const;
    expect(comArea('pergunta_interesse', c).mensagens).toEqual(passo('pergunta_interesse', c).mensagens);
  });

  it('desligada: nada muda, nem que o classificador mande a área', () => {
    const p = passo('pergunta_interesse', { intencao: 'outro', area_pos: 'lideranca', interesse_pos: 'gestão' });
    expect(p).toEqual(passo('pergunta_interesse', { intencao: 'outro' }));
  });
});
