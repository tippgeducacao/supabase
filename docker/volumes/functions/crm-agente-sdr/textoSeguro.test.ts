import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bemFormado, cortar, jsonBemFormado } from './textoSeguro.ts';
import { declaracaoDeConclusao } from './fichaAtendimento.ts';
import { semValores } from './anotacoesVendedor.ts';
import { blocoPerguntasRecentes } from './perguntasRecentes.ts';

// 08/12/2026, leads de final 5190 e 8822: toda rodada morria com "HTTP 400: The request body is not valid JSON:
// unexpected end of hex escape". O bloco "perguntas já feitas" do prompt junta as respostas do lead e corta em
// 159 caracteres; nos dois leads havia um emoji exatamente nas posições 158 e 159, e meio emoji ia no pedido.

const EMOJI = '😀'; // duas unidades UTF-16
const METADE_ALTA = EMOJI[0];
const METADE_BAIXA = EMOJI[1];
const temMetadeSolta = (texto: string) => bemFormado(texto) !== texto;

describe('cortar', () => {
  it('texto menor que o limite volta igual', () => {
    expect(cortar('oi', 160)).toBe('oi');
    expect(cortar(`oi ${EMOJI}`, 5)).toBe(`oi ${EMOJI}`);
  });
  it('corte no meio do emoji tira o emoji inteiro', () => {
    const texto = `${'a'.repeat(159)}${EMOJI} fim`;
    expect(texto.slice(0, 160).endsWith(METADE_ALTA)).toBe(true); // o defeito
    expect(cortar(texto, 160)).toBe('a'.repeat(159));
  });
  it('corte logo depois do emoji mantém o emoji', () => {
    expect(cortar(`${'a'.repeat(158)}${EMOJI} fim`, 160)).toBe(`${'a'.repeat(158)}${EMOJI}`);
  });
  it('limite zero ou negativo devolve vazio', () => {
    expect(cortar('abc', 0)).toBe('');
    expect(cortar('abc', -3)).toBe('');
  });
});

describe('bemFormado e jsonBemFormado', () => {
  it('tira metade solta e mantém emoji inteiro', () => {
    expect(bemFormado(`a${METADE_ALTA}b`)).toBe('ab');
    expect(bemFormado(`a${METADE_BAIXA}b`)).toBe('ab');
    expect(bemFormado(`a${EMOJI}b${EMOJI}${EMOJI}`)).toBe(`a${EMOJI}b${EMOJI}${EMOJI}`);
  });
  it('o JSON do pedido não leva a sequência que o modelo recusa, em qualquer profundidade', () => {
    const pedido = { system: [{ type: 'text', text: `ficha ${METADE_ALTA}` }], messages: [{ role: 'user', content: `oi ${EMOJI} ${METADE_BAIXA}` }] };
    expect(JSON.stringify(pedido)).toMatch(/\\ud83d/i); // o defeito
    const json = jsonBemFormado(pedido);
    expect(json).not.toMatch(/\\ud[89a-f][0-9a-f]{2}/i);
    expect(JSON.parse(json)).toEqual({ system: [{ type: 'text', text: 'ficha ' }], messages: [{ role: 'user', content: `oi ${EMOJI} ` }] });
  });
});

describe('o caso dos leads de final 5190 e 8822', () => {
  it('o bloco "perguntas já feitas" não leva meio emoji ao prompt', () => {
    // Resposta do lead com um emoji nas posições 158 e 159: o corte em 159 ficava com a primeira metade.
    const resposta = `${'atuo na clínica de pequenos animais '.repeat(5).slice(0, 158)}${EMOJI}${EMOJI} e quero me especializar mais`;
    expect(resposta.indexOf(EMOJI)).toBe(158);
    const bloco = blocoPerguntasRecentes([
      { role: 'assistant', content: 'vc já atua na área ou ainda está na graduação?' },
      { role: 'user', content: resposta },
    ] as any);
    expect(bloco).toContain('atuo na clínica');
    expect(bloco).toContain('…');
    expect(temMetadeSolta(bloco)).toBe(false);
  });
  it('a fala de conclusão guardada pela ficha também não', () => {
    const inicio = 'sou veterinária formada e atendo na clínica ';
    const fala = `${inicio}${'a'.repeat(159 - inicio.length)}${EMOJI}${EMOJI} obrigada`;
    expect(fala.indexOf(EMOJI)).toBe(159);
    const guardada = declaracaoDeConclusao([fala]);
    expect(guardada).toBe(fala.slice(0, 159));
    expect(temMetadeSolta(String(guardada))).toBe(false);
  });
  it('nem a anotação do vendedor', () => {
    expect(temMetadeSolta(semValores(`${'a'.repeat(499)}${EMOJI} resto`))).toBe(false);
  });
});

describe('trava: corte de texto livre passa por cortar, e a saída para o modelo por jsonBemFormado', () => {
  const pasta = new URL('./', import.meta.url);
  const fontes = readdirSync(pasta).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'textoSeguro.ts');
  const ler = (f: string) => readFileSync(new URL(f, pasta), 'utf8');

  // `.slice(0, X)` com X que não é número: só os desta lista, cada um com o porquê. O corte que derrubou os
  // dois leads era `s.slice(0, n - 1)`; a primeira versão desta trava só olhava número e nome "max" e não o viu.
  const LIBERADOS: Record<string, Record<string, string>> = {
    'carreiraPos.ts': { 'MAX_PERGUNTAS_CARREIRA': 'lista de perguntas' },
    'followupMapa.ts': { 'corte': 'posição achada por regex (fim de frase)' },
    'fracionamentoTexto.ts': { 'fim': 'posição achada por regex', 'corte': 'posição achada por regex (frase, vírgula, espaço)' },
    'objecaoFinanceira.ts': { 'inicio': 'início de um trecho achado por regex' },
    'linksConhecidos.ts': { '-pontuacao.length': 'tira pontuação ASCII do fim da URL' },
    'provedorOpenai.ts': { 'ultimoFixo + 1': 'lista de blocos do system' },
    'testeFollowup.ts': { 'Math.max(0, history.length - ignorarUltimas': 'lista de mensagens' },
    'tools.ts': { 'n': 'lista de horários' },
  };

  it('nenhum arquivo corta texto por tamanho com .slice(0, …), substring ou substr', () => {
    const achados: string[] = [];
    for (const f of fontes) {
      ler(f).split(/\r?\n/).forEach((linha, i) => {
        if (/^\s*\/\//.test(linha)) return;
        if (/\.substr(?:ing)?\(0,/.test(linha)) achados.push(`${f}:${i + 1} substring`);
        for (const m of linha.matchAll(/\.slice\(0,\s*([^)]*)\)/g)) {
          const arg = m[1].trim();
          const numero = /^-?\d[\d_]*$/.test(arg) ? Number(arg.replace(/_/g, '')) : null;
          // Número pequeno ou negativo: DDD, data ISO, "todos menos o último" de uma lista.
          const liberado = numero === null ? !!LIBERADOS[f]?.[arg] : numero < 20;
          if (!liberado) achados.push(`${f}:${i + 1} ${m[0]}`);
        }
      });
    }
    expect(achados).toEqual([]);
  });

  it('os pedidos ao modelo e ao Jev saem por jsonBemFormado', () => {
    for (const f of ['agente.ts', 'jev.ts']) {
      const fonte = ler(f);
      expect(fonte).toContain('body: jsonBemFormado(');
      expect(fonte).not.toContain('body: JSON.stringify(');
    }
  });
});
