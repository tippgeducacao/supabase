import { describe, expect, it } from 'vitest';
import {
  avaliarConclusao,
  blocoElegibilidadeFormatura,
  decidirPrazoEstudante,
  instrucaoPerguntarConclusao,
  lerConclusao,
  limiteFormatura,
  limiteFormaturaFormatado,
} from './elegibilidadeFormatura.ts';

// Régua (usuário, 2026-08-06; âncora ampliada em 2026-08-28): elegível quem conclui a
// graduação em até 3 meses OU até 31/01 do ano SEGUINTE — o que for MAIOR. "Quem se forma
// em dezembro ou em janeiro já pode conhecer a pós." Aritmética de calendário quebra nas
// bordas, então elas estão todas aqui.

/** Instante UTC equivalente a uma hora de Brasília (UTC-3). */
const brt = (iso: string) => new Date(`${iso}-03:00`);

describe('estudante sem decisão antecipada pelo modelo (13/11/2026)', () => {
  const agora = brt('2026-11-13T10:00:00');
  it.each(['', '2º semestre', 'estou no quinto período'])('previsão %s exige esclarecimento, sem aprovar ou reprovar', (bruta) => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: bruta }, agora).acao).toBe('pergunta_data');
  });
  it('o código interpreta uma previsão dentro da janela', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: 'finalizo em janeiro de 2027' }, agora).acao).toBe('segue');
  });
  it('o código reprova prazo distante sem depender do rótulo fora_do_prazo', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: 'só me formo em dezembro de 2028' }, agora).acao).toBe('reprova');
  });
  it('semestre ambíguo não vira data por um MM/AAAA inventado pelo modelo', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: '2º semestre', conclusao_graduacao: '12/2026' }, agora).acao).toBe('pergunta_data');
  });
});

const emDias = (agora: Date) => {
  const base = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  return Math.round((limiteFormatura(agora).getTime() - base.getTime()) / 86_400_000);
};

describe('limiteFormatura', () => {
  it('em agosto, alcança 31/01 do ano seguinte (o caso que motivou a mudança)', () => {
    expect(limiteFormaturaFormatado(brt('2026-08-06T12:00:00'))).toBe('31/01/2027');
  });

  it('quem se forma em dezembro ou em janeiro é elegível; depois disso, não', () => {
    const agora = brt('2026-08-06T12:00:00');
    const limite = limiteFormatura(agora);
    expect(new Date(Date.UTC(2026, 11, 15)) <= limite).toBe(true);  // 15/12/2026 entra
    expect(new Date(Date.UTC(2027, 0, 31)) <= limite).toBe(true);   // 31/01/2027 entra
    expect(new Date(Date.UTC(2027, 2, 1)) <= limite).toBe(false);   // 01/03/2027 não
  });

  // CASO MILENA (2026-08-27): "Em janeiro finalizo" era REPROVADO_PRAZO por 31 dias de
  // diferença — a turma de janeiro é a mesma de dezembro, só cola grau depois da virada.
  it('CASO MILENA: quem conclui em janeiro do ano que vem entra', () => {
    const janeiro = new Date(Date.UTC(2027, 0, 31, 23, 59, 59));
    expect(janeiro <= limiteFormatura(brt('2026-08-27T17:10:00'))).toBe(true);
  });

  it('no início do ano a janela cobre o ano inteiro e mais janeiro', () => {
    expect(limiteFormaturaFormatado(brt('2026-01-01T09:00:00'))).toBe('31/01/2027');
    expect(limiteFormaturaFormatado(brt('2027-01-31T09:00:00'))).toBe('31/01/2028');
  });

  // ⚠️ O PISO É O CORAÇÃO DA RÉGUA: sem ele, a âncora de fim de turma ficaria MAIS restritiva
  // que os 90 dias antigos a cada virada de ano (em 20/01 sobrariam 11 dias) e quem se forma
  // em abril passaria a ser recusado — regressão silenciosa, todo mês de dezembro.
  it('nunca fica mais restritiva que os 3 meses antigos, em nenhuma data do ano', () => {
    for (let mes = 0; mes < 12; mes++) {
      for (const dia of [1, 15, 28]) {
        const agora = new Date(Date.UTC(2026, mes, dia, 15, 0, 0));
        expect(emDias(agora)).toBeGreaterThanOrEqual(89); // 3 meses ≈ 89-92 dias
      }
    }
  });

  it('no fim do ano o piso de 3 meses assume e atravessa a virada', () => {
    // Em outubro a âncora (31/01) ainda é maior que o piso (15/01); em dezembro o piso passa.
    expect(limiteFormaturaFormatado(brt('2026-10-15T09:00:00'))).toBe('31/01/2027');
    expect(limiteFormaturaFormatado(brt('2026-12-20T09:00:00'))).toBe('20/03/2027');
  });

  it('vira o ano junto com Brasília, não com o UTC', () => {
    // 31/12/2026 23:00 BRT = 01/01/2027 02:00 UTC. Se lesse UTC, o ano seria 2027 e a
    // janela pularia para 31/01/2028 — quase um ano a mais, em silêncio.
    expect(limiteFormaturaFormatado(brt('2026-12-31T23:00:00'))).toBe('31/03/2027');
  });

  it('sobrevive a mês de 31 dias e a ano bissexto', () => {
    expect(limiteFormaturaFormatado(brt('2026-10-31T09:00:00'))).toBe('31/01/2027');
    expect(limiteFormaturaFormatado(brt('2028-02-29T09:00:00'))).toBe('31/01/2029');
  });
});

describe('blocoElegibilidadeFormatura', () => {
  it('entrega a data pronta ao modelo e o proíbe de calcular de cabeça', () => {
    const bloco = blocoElegibilidadeFormatura(brt('2026-08-06T12:00:00'));
    expect(bloco).toContain('31/01/2027');
    expect(bloco).toMatch(/não calcule/i);
  });

  // A data-limite passou a cair no ano seguinte na maior parte do ano, e "ano que vem" é
  // justamente o gatilho que fazia o modelo reprovar de cabeça.
  it('avisa que a data-limite pode ser do ano que vem sem que isso reprove', () => {
    expect(blocoElegibilidadeFormatura()).toMatch(/ANO QUE VEM/);
  });

  it('avisa que a régua é interna e não pode ser citada ao lead', () => {
    expect(blocoElegibilidadeFormatura()).toMatch(/NUNCA cite ao lead/i);
  });

  // Com a régua nova o caminho "aprovado" ficou MUITO mais comum (antes quase todo
  // estudante era recusado), e no 1º teste de comportamento o agente escorregou:
  // "show, sua formação atende sim, dezembro tá dentro do prazo certinho" — dois laudos
  // proibidos numa frase só. O bloco carrega a proibição com o anti-exemplo real.
  it('proíbe comentar o resultado da checagem, com o anti-exemplo real', () => {
    const bloco = blocoElegibilidadeFormatura();
    expect(bloco).toMatch(/PROIBIDO/);
    expect(bloco).toMatch(/atende/i);
    expect(bloco).toMatch(/dentro do prazo/i);
    expect(bloco).toMatch(/ERRADO:/);
  });

  it('avisa que número de semestre não é data de conclusão (caso Edinara)', () => {
    const bloco = blocoElegibilidadeFormatura();
    expect(bloco).toMatch(/semestre/i);
    expect(bloco).toMatch(/mês e ano|mes e ano/i);
  });
});

// ── Caso Edinara (2026-08-13) ───────────────────────────────────────────────
// Ela respondeu "2 semestre" à pergunta "quando fica pronta essa conclusão", o modelo leu
// como "segundo semestre de 2026" e agendou uma aluna do 1º ano. A régua de data estava
// certa; o que faltava era alguém dizer que aquilo NÃO ERA UMA DATA.

const AGO = brt('2026-08-13T10:00:00'); // limite = 31/01/2027

describe('lerConclusao', () => {
  it('número de semestre/período/ano é POSIÇÃO NO CURSO, nunca data', () => {
    for (const resposta of [
      '2 semestre', '2º semestre', 'segundo semestre', 'tô no 5º período',
      'estou no 1 ano', 'quarta fase', 'último ano', '6º semestre',
    ]) {
      expect(lerConclusao(resposta, AGO).tipo, resposta).toBe('posicao_no_curso');
    }
  });

  it('"28.2" só vale com ponto e ano 25–39: "28/2", decimais e notas não viram formatura', () => {
    for (const resposta of ['28/2', '8.2', '2.2', '128.2', '28.25', 'nota 9.5']) {
      expect(lerConclusao(resposta, AGO).tipo, resposta).not.toBe('data');
    }
  });

  it('com ANO explícito volta a ser data, mesmo falando de semestre', () => {
    const casos: [string, string][] = [
      ['termino em 2027.1', '2027-06-30'],
      ['2026.2', '2026-12-31'],
      ['concluo no 2º semestre de 2027', '2027-12-31'],
      ['12/2026', '2026-12-31'],
      ['2026-12', '2026-12-31'],
      ['dez/2026', '2026-12-31'],
      ['dezembro de 2026', '2026-12-31'],
      ['só me formo em 2028', '2028-12-31'],
      // Ano em dois dígitos com o semestre (28/09/2026, lead do Instagram).
      ['28.2', '2028-12-31'],
      ['me formo 27.1', '2027-06-30'],
      ['acho que 30.2', '2030-12-31'],
    ];
    for (const [resposta, iso] of casos) {
      const l = lerConclusao(resposta, AGO);
      expect(l.tipo, resposta).toBe('data');
      expect(l.tipo === 'data' && l.data.toISOString().slice(0, 10), resposta).toBe(iso);
    }
  });

  it('duração só conta com marcador explícito — "2 semestre" não vira "faltam 2 semestres"', () => {
    const doisAnos = lerConclusao('conclui em uns 2 anos', AGO);
    expect(doisAnos.tipo).toBe('data');
    expect(doisAnos.tipo === 'data' && doisAnos.data.toISOString().slice(0, 10)).toBe('2028-08-31');
    expect(lerConclusao('faltam 6 meses', AGO).tipo).toBe('data');
    expect(lerConclusao('daqui uns três semestres', AGO).tipo).toBe('data');
    // sem marcador, o mesmo número continua sendo posição no curso
    expect(lerConclusao('2 semestres', AGO).tipo).toBe('posicao_no_curso');
  });

  // 16/12/2026: à pergunta "em que mês e ano vc termina a graduação?" o lead respondeu "2 anos". O leitor leu "2º ano",
  // a conferência devolveu PRECISA_DATA_CONCLUSAO e a formação ficou pendente: o follow-up perguntou "vc já tem alguma pós?".
  it('a resposta inteira "2 anos" ou "6 meses" é duração; no singular ou no meio de outra frase segue posição', () => {
    const doisAnos = lerConclusao('2 anos', AGO);
    expect(doisAnos.tipo === 'data' && doisAnos.data.toISOString().slice(0, 10)).toBe('2028-08-31');
    for (const resposta of ['2 anos', 'uns 2 anos', 'Dois anos.', 'ainda 3 anos', '2 anos e meio', '18 meses']) {
      expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: resposta }, AGO).acao, resposta).toBe('reprova');
    }
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: '3 meses' }, AGO).acao).toBe('segue');
    for (const resposta of ['2 ano', '1 ano', 'tenho 22 anos, estou no 8 período', '2 semestres', 'estou no 4 ano']) {
      expect(lerConclusao(resposta, AGO).tipo, resposta).toBe('posicao_no_curso');
    }
    // o normalizado do modelo não muda o que o lead disse: "2 ano" com "12/2026" segue perguntando a data
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante', conclusao_graduacao_bruta: '2 ano', conclusao_graduacao: '12/2026' }, AGO).acao).toBe('pergunta_data');
  });

  it('mês sem ano é este ano, ou o próximo se o mês já passou', () => {
    const dez = lerConclusao('dezembro', AGO);
    expect(dez.tipo === 'data' && dez.data.toISOString().slice(0, 10)).toBe('2026-12-31');
    const mar = lerConclusao('em março', AGO);
    expect(mar.tipo === 'data' && mar.data.toISOString().slice(0, 10)).toBe('2027-03-31');
  });

  it('o que não dá pra cravar fica ilegível (vira pergunta, não chute)', () => {
    for (const resposta of ['', 'ano que vem', 'logo', 'to acabando', 'ainda vai demorar']) {
      expect(lerConclusao(resposta, AGO).tipo, resposta).toBe('ilegivel');
    }
  });
});

describe('avaliarConclusao', () => {
  it('CASO EDINARA: "2 semestre" não aprova, nem com o modelo mandando uma data pronta', () => {
    // O modelo converteu por conta própria para "12/2026" — e é justamente esse chute que
    // o veredito precisa ignorar, porque a resposta do lead não era uma data.
    expect(avaliarConclusao('2 semestre', '12/2026', AGO).veredito).toBe('indeterminado');
  });

  it('quem se forma dentro da janela é apto; depois dela, fora do prazo', () => {
    expect(avaliarConclusao('dezembro de 2026', null, AGO).veredito).toBe('apto');
    expect(avaliarConclusao('termino em 2027.1', null, AGO).veredito).toBe('fora_do_prazo');
    expect(avaliarConclusao('conclui em uns 2 anos', null, AGO).veredito).toBe('fora_do_prazo');
  });

  // CASO MILENA (2026-08-27): janeiro do ano que vem é a borda exata da régua nova.
  it('CASO MILENA: "em janeiro finalizo" é apto, em qualquer das formas', () => {
    for (const bruto of ['Em janeiro finalizo', 'janeiro', 'janeiro de 2027', '01/2027',
                         'finalizo em janeiro']) {
      expect(avaliarConclusao(bruto, null, AGO).veredito, bruto).toBe('apto');
    }
    // fevereiro do ano que vem já está fora — a régua parou em janeiro, não virou "o ano todo"
    expect(avaliarConclusao('fevereiro de 2027', null, AGO).veredito).toBe('fora_do_prazo');
  });

  it('usa o normalizado do modelo quando o bruto não fecha sozinho', () => {
    expect(avaliarConclusao('to terminando', '11/2026', AGO).veredito).toBe('apto');
    expect(avaliarConclusao(null, '06/2028', AGO).veredito).toBe('fora_do_prazo');
    expect(avaliarConclusao(null, null, AGO).veredito).toBe('indeterminado');
  });
});

// A decisão inteira, do jeito que o executor (tools.ts) e o mock do harness
// (crm-agente-sdr-simular) a consomem — os dois chamam ESTA função, e é isso que impede o
// mock de aprovar o que a produção reprova (a armadilha que já pegou o harness 4 vezes).
describe('decidirPrazoEstudante', () => {
  const decidir = (input: Record<string, unknown>) => decidirPrazoEstudante(input, AGO).acao;

  it('lead formado (contexto normal ou ausente) não passa por aqui', () => {
    expect(decidir({ contexto_qualificacao: 'normal' })).toBe('segue');
    expect(decidir({})).toBe('segue');
    expect(decidir({ contexto_qualificacao: 'correcao_sem_formacao' })).toBe('segue');
  });

  it('CASO EDINARA: "estudante_apto" + "2 semestre" vira pergunta, não aprovação', () => {
    const d = decidirPrazoEstudante({
      contexto_qualificacao: 'estudante_apto',
      conclusao_graduacao_bruta: '2 semestre',
      conclusao_graduacao: '12/2026', // o chute do modelo, que o código ignora
    }, AGO);
    expect(d.acao).toBe('pergunta_data');
    expect(d.acao === 'pergunta_data' && d.porque).toBe('posicao_no_curso');
  });

  it('o código tem a palavra final: "apto" com data fora da janela reprova assim mesmo', () => {
    expect(decidir({
      contexto_qualificacao: 'estudante_apto',
      conclusao_graduacao_bruta: 'termino em 2028',
    })).toBe('reprova');
  });

  it('e liberta quem o modelo classificou errado pro outro lado', () => {
    expect(decidir({
      contexto_qualificacao: 'estudante_fora_do_prazo',
      conclusao_graduacao_bruta: 'me formo em dezembro de 2026',
    })).toBe('segue');
  });

  // Assimetria proposital: exigir data pra RECUSAR abriria um buraco novo — o lead fora do
  // prazo passaria a ser aprovado sempre que o modelo esquecesse o parâmetro.
  it('reprovar nunca exige a data; aprovar sempre exige', () => {
    expect(decidir({ contexto_qualificacao: 'estudante_fora_do_prazo' })).toBe('reprova');
    expect(decidir({ contexto_qualificacao: 'estudante_apto' })).toBe('pergunta_data');
  });

  it('estudante apto com data legível segue pro julgamento de ÁREA (a matriz)', () => {
    expect(decidir({
      contexto_qualificacao: 'estudante_apto',
      conclusao_graduacao_bruta: 'termino em dezembro',
      conclusao_graduacao: '12/2026',
    })).toBe('segue');
  });

  it('a instrução de pergunta nunca vaza a régua interna pro lead', () => {
    for (const porque of ['posicao_no_curso', 'sem_data'] as const) {
      const txt = instrucaoPerguntarConclusao(porque);
      expect(txt).toMatch(/mês e o ano/i);
      expect(txt).toMatch(/PROIBIDO oferecer horário/i);
      expect(txt).toMatch(/Nunca cite "prazo"/);
    }
    expect(instrucaoPerguntarConclusao('posicao_no_curso')).toMatch(/NÃO deduza/);
    expect(instrucaoPerguntarConclusao('sem_data')).not.toMatch(/NÃO deduza/);
  });
});

describe('posição no curso E data de conclusão na mesma resposta', () => {
  /*
    Caso real de 22/08/2026, achado na telemetria do chat do site. A lead respondeu
    "10 período, finalizo em novembro". O modelo mandou `conclusao_graduacao: "11/2026"` —
    CERTO — mas a guarda lia só o texto cru, via "10 período" e devolvia
    PRECISA_DATA_CONCLUSAO, descartando a data. Ela respondeu quatro vezes, escreveu
    "Já respondi", e a conversa só destravou quando o modelo repetiu a data noutro formato.
  */
  const agora = brt('2026-08-22T11:44:00');

  it('lê a data quando o lead diz a posição E quando conclui', () => {
    const r = lerConclusao('10 período, finalizo em novembro', agora);
    expect(r.tipo).toBe('data');
    if (r.tipo === 'data') expect(r.data.toISOString().slice(0, 7)).toBe('2026-11');
  });

  it('a tool PASSA a rodar nesse caso, em vez de pedir a data de novo', () => {
    const d = decidirPrazoEstudante({
      contexto_qualificacao: 'estudante_apto',
      conclusao_graduacao: '11/2026',
      conclusao_graduacao_bruta: '10 período, finalizo em novembro',
    }, agora);
    expect(d.acao).toBe('segue');
  });

  it('outras formas de dizer a mesma coisa', () => {
    for (const txt of ['5o periodo, termino em dezembro', 'to no 8 semestre e concluo em julho',
                       'ultimo periodo, me formo em novembro']) {
      expect(lerConclusao(txt, agora).tipo).toBe('data');
    }
  });

  // ⚠️ A guarda original existe por um motivo real (caso Edinara: o modelo transformou
  // "2 semestre" numa data plausível por conta própria). Ela CONTINUA valendo.
  it('posição SOZINHA continua exigindo a data', () => {
    for (const txt of ['2 semestre', 'tô no 5º período', 'primeiro ano', 'última fase']) {
      expect(lerConclusao(txt, agora).tipo).toBe('posicao_no_curso');
    }
    expect(decidirPrazoEstudante({
      contexto_qualificacao: 'estudante_apto',
      conclusao_graduacao: '12/2026',
      conclusao_graduacao_bruta: '2 semestre',
    }, agora).acao).toBe('pergunta_data');
  });

  // O mês precisa estar ligado a um verbo de CONCLUSÃO — mês solto ao lado da posição pode
  // ser o começo do curso, e aí deduzir seria o mesmo erro de antes.
  it('mês que não é de conclusão não vale como data', () => {
    expect(lerConclusao('tô no 3º período, comecei em janeiro', agora).tipo).toBe('posicao_no_curso');
  });
});

describe('data de INÍCIO do curso não é conclusão (24/09/2026)', () => {
  const agora = new Date('2026-09-24T14:46:00Z');
  const real = 'iniciei a faculdade no segundo semestre de 2024, a faculdade finaliza em 2028, porem não sei exato o mês';

  it('caso real: início 2024 + fim 2028 ⇒ lê 2028 e reprova (antes: 2024 ⇒ apto ⇒ reunião marcada)', () => {
    expect(lerConclusao(real, agora)).toMatchObject({ tipo: 'data', via: 'ano' });
    expect((lerConclusao(real, agora) as { data: Date }).data.getUTCFullYear()).toBe(2028);
    for (const contexto_qualificacao of ['estudante_fora_do_prazo', 'estudante_apto']) {
      expect(decidirPrazoEstudante({ contexto_qualificacao, conclusao_graduacao: '12/2028', conclusao_graduacao_bruta: real }, agora).acao).toBe('reprova');
    }
  });

  it.each([
    ['entrei em 2024.1 e termino em 2028.2', 2028],
    ['comecei em 03/2024, termino em 12/2026', 2026],
    ['a faculdade começou em março de 2023 e me formo em dezembro de 2027', 2027],
  ])('outros formatos: %s ⇒ %i', (texto, ano) => {
    const leitura = lerConclusao(texto, agora);
    expect(leitura.tipo).toBe('data');
    expect((leitura as { data: Date }).data.getUTCFullYear()).toBe(ano);
  });

  it('"início" como substantivo continua sendo conclusão, e só o início sem fim fica indeterminado', () => {
    expect((lerConclusao('termino no início de 2027', agora) as { data: Date }).data.getUTCFullYear()).toBe(2027);
    expect(lerConclusao('comecei em 2024', agora)).toEqual({ tipo: 'ilegivel' });
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_apto', conclusao_graduacao_bruta: 'comecei em 2024' }, agora).acao).toBe('pergunta_data');
  });
});

describe('caso Paulo Renato (21/09/2026): o lead disse o ANO numa fala e o MÊS em outra', () => {
  const agora = new Date('2026-09-20T20:22:00Z');
  it('bruto "Outubro" + normalizado 10/2027 + fora_do_prazo ⇒ reprova (antes: outubro/2026 assumido ⇒ apto ⇒ reunião marcada)', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_fora_do_prazo', conclusao_graduacao: '10/2027', conclusao_graduacao_bruta: 'Outubro' }, agora).acao).toBe('reprova');
  });
  it('mesmo com o enum "apto", o ano explícito do normalizado vence o ano assumido do mês solto', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_apto', conclusao_graduacao: '10/2027', conclusao_graduacao_bruta: 'Outubro' }, agora).acao).toBe('reprova');
  });
  it('fora_do_prazo com mês solto e SEM normalizado: reprovar nunca exige data', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_fora_do_prazo', conclusao_graduacao_bruta: 'Outubro' }, agora).acao).toBe('reprova');
  });
  it('quem conclui este ano continua seguindo: "dezembro" + 12/2026 + apto', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_apto', conclusao_graduacao: '12/2026', conclusao_graduacao_bruta: 'dezembro' }, agora).acao).toBe('segue');
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_apto', conclusao_graduacao_bruta: 'me formo em dezembro' }, agora).acao).toBe('segue');
  });
});

describe('mês é a PALAVRA inteira, não o começo de qualquer palavra (25/09/2026)', () => {
  const agora = new Date('2026-09-25T10:10:35Z');
  it('caso real: "agora em dezembro" + 12/2026 + apto ⇒ segue (antes: "ago" de "agora" = agosto/2027 ⇒ reprova)', () => {
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_apto', conclusao_graduacao: '12/2026', conclusao_graduacao_bruta: 'agora em dezembro' }, agora).acao).toBe('segue');
  });
  it.each([
    ['agora em dezembro', 12, 2026],
    ['termino agora em dezembro', 12, 2026],
    ['me formo mais ou menos em janeiro', 1, 2027],
    ['outro semestre não, termino em dezembro', 12, 2026],
    ['me formo agora em dezembro de 2026', 12, 2026],
  ])('%s ⇒ %i/%i', (texto, mes, ano) => {
    const leitura = lerConclusao(texto, agora) as { tipo: string; data: Date };
    expect(leitura.tipo).toBe('data');
    expect(leitura.data.getUTCMonth() + 1).toBe(mes);
    expect(leitura.data.getUTCFullYear()).toBe(ano);
  });
  it.each([['dez/2026', 12], ['dez', 12], ['março', 3], ['set de 2027', 9], ['dezenbro', 12], ['setembro', 9]])(
    'nome, abreviação e erro de digitação continuam valendo: %s ⇒ %i',
    (texto, mes) => {
      const leitura = lerConclusao(texto, agora) as { tipo: string; data: Date };
      expect(leitura.tipo).toBe('data');
      expect(leitura.data.getUTCMonth() + 1).toBe(mes);
    },
  );
  it('palavra que só COMEÇA como mês não vira data', () => {
    for (const t of ['agora', 'mais pra frente', 'outro dia', 'é novo pra mim', 'junto com a turma', 'na janela']) {
      expect(lerConclusao(t, agora).tipo).toBe('ilegivel');
    }
  });
});

describe('ano/semestre corrente sem número (25/09/2026)', () => {
  const agora = new Date('2026-09-25T13:00:00Z');
  it.each([
    ['me formo no fim do ano', 12, 2026],
    ['Final do ano agora termino', 12, 2026],
    ['termino esse ano', 12, 2026],
    ['Esse ano', 12, 2026],
    ['Termino agora neste semestre. Só falta o ESO.', 12, 2026],
    ['último período, me formo no fim do ano', 12, 2026],
  ])('%s ⇒ %i/%i', (texto, mes, ano) => {
    const l = lerConclusao(texto, agora) as { tipo: string; data: Date };
    expect(l.tipo).toBe('data');
    expect(l.data.getUTCMonth() + 1).toBe(mes);
    expect(l.data.getUTCFullYear()).toBe(ano);
  });
  it('no 1º semestre, "este semestre" é junho', () => {
    const l = lerConclusao('termino este semestre', new Date('2026-03-10T13:00:00Z')) as { data: Date };
    expect(l.data.getUTCMonth() + 1).toBe(6);
  });
  it('"ano que vem" e "próximo semestre" continuam sem data (falta o mês)', () => {
    expect(lerConclusao('fim do ano que vem', agora).tipo).toBe('ilegivel');
    expect(lerConclusao('Fim do ano q vem', agora).tipo).toBe('ilegivel');
    expect(lerConclusao('no final do próximo semestre', agora).tipo).toBe('ilegivel');
  });
  it('posição no curso sem ano corrente continua posição', () => {
    expect(lerConclusao('estou no 5 semestre', agora).tipo).toBe('posicao_no_curso');
  });
  it('com mês na frase, o mês manda (regressão de 30 dias, casos reais)', () => {
    const colacao = lerConclusao('Termino no final do ano. Todavia, as provas finais só devem acontecer em fevereiro de 27', agora) as { data: Date };
    expect(colacao.data.getUTCMonth() + 1).toBe(2);
    expect(decidirPrazoEstudante({ contexto_qualificacao: 'estudante_fora_do_prazo', conclusao_graduacao: '12/2027', conclusao_graduacao_bruta: 'Fim do ano q vem' }, agora).acao).toBe('reprova');
  });
});

// 09/12/2026 (Gustavo): "muita gente pode se formar agora em dezembro, mas colar grau só em março. Então a pergunta
// está sendo errada." A data que vale é o fim do curso; a colação sozinha só reprova quando está muito além do prazo.
describe('fim do curso vale, colação de grau não', () => {
  const dezembro = new Date('2026-12-09T15:00:00Z'); // limite: 09/03/2027

  it('fim do curso e colação na mesma resposta: vale o fim do curso', () => {
    const l = lerConclusao('Termino agora em dezembro, mas a colação de grau é só em março de 2027', dezembro) as { tipo: string; data: Date; soColacao?: boolean };
    expect(l.tipo).toBe('data');
    expect(l.data.getUTCMonth() + 1).toBe(12);
    expect(l.soColacao).toBeUndefined();
    expect(avaliarConclusao('Termino agora em dezembro, mas a colação de grau é só em março de 2027', null, dezembro).veredito).toBe('apto');
  });

  it('caso real de 20/11: termina em duas semanas e cola grau em abril ou julho', () => {
    expect(avaliarConclusao('vai finalizar em 2 semanas, aí nossa colação de grau só ano que vem, lá para o mês de abril', null, dezembro).veredito).not.toBe('fora_do_prazo');
  });

  it('só a colação, pouco depois do prazo: não reprova, pergunta o fim do curso', () => {
    const r = avaliarConclusao('Colo grau em abril de 2027', null, dezembro);
    expect(r.veredito).toBe('indeterminado');
    expect((r.leitura as { soColacao?: boolean }).soColacao).toBe(true);
  });

  it('só a colação, dentro do prazo: apto', () => {
    expect(avaliarConclusao('colo grau em fevereiro de 2027', null, dezembro).veredito).toBe('apto');
  });

  it('só a colação, muito além do prazo: reprova sem perguntar de novo', () => {
    expect(avaliarConclusao('vou colar grau em dezembro de 2028', null, dezembro).veredito).toBe('fora_do_prazo');
  });

  it('a pergunta ao lead fala do fim da graduação, não da colação', () => {
    expect(instrucaoPerguntarConclusao('sem_data')).toContain('e em que mês e ano vc termina a graduação, mais ou menos?');
    expect(instrucaoPerguntarConclusao('sem_data')).not.toContain('cola grau');
    expect(blocoElegibilidadeFormatura(dezembro)).not.toContain('cola grau');
  });
});

// Bateria de 09/12/2026 (pedido do Gustavo: "tudo que você alterou, você vai ter que testar, vários cenários").
// Cada frase é o que um estudante responde à pergunta do fim da graduação; o veredito é o que a ferramenta decide.
describe('bateria de respostas de estudante: fim do curso x colação', () => {
  const hoje = new Date('2026-12-09T15:00:00Z'); // limite: 09/03/2027
  it.each([
    ['termino em dezembro', 'apto'],
    ['me formo agora em dezembro', 'apto'],
    ['termino em fevereiro de 2027', 'apto'],
    ['Termino as aulas agora em dezembro, mas a colação de grau é só em março', 'apto'],
    ['termino em dezembro, mas só colo grau em março de 2029', 'apto'],
    ['a colação é em abril, mas já terminei as aulas', 'apto'],
    ['já terminei, só falta colar grau', 'apto'],
    ['aguardando a colação', 'apto'],
    ['terminei as aulas semana passada e a colação é em maio', 'apto'],
    ['falta só a colação, que é em fevereiro', 'apto'],
    ['colo grau em março', 'indeterminado'],
    ['colo grau em março de 2027', 'indeterminado'],
    ['colação em julho de 2027', 'indeterminado'],
    ['acabo o curso mês que vem, colação em maio', 'indeterminado'],
    ['ainda não terminei, a colação é em abril de 2027', 'indeterminado'],
    ['não terminei as aulas ainda, colo grau em abril', 'indeterminado'],
    ['estou no último período', 'indeterminado'],
    ['estou no 9º período', 'indeterminado'],
    ['não sei ainda', 'indeterminado'],
    ['formo em julho de 2027', 'fora_do_prazo'],
    ['termino em junho de 2027 e colo grau em agosto', 'fora_do_prazo'],
    ['colo grau em dezembro de 2028', 'fora_do_prazo'],
    ['me formo em 2027', 'fora_do_prazo'],
  ])('"%s" → %s', (frase, veredito) => {
    expect(avaliarConclusao(frase, null, hoje).veredito).toBe(veredito);
  });
});
