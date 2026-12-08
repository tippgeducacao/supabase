import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bemFormado, cortar, jsonBemFormado } from './textoSeguro.ts';
import { declaracaoDeConclusao } from './fichaAtendimento.ts';
import { semValores } from './anotacoesVendedor.ts';

// 08/12/2026, lead de final 5190: toda rodada morria com "HTTP 400: The request body is not valid JSON:
// unexpected end of hex escape". Uma fala dele tinha um emoji nas posições 159 e 160 e a ficha cortava a fala
// em 160, deixando meio emoji no pedido ao modelo.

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

describe('o caso do lead de final 5190', () => {
  it('a fala guardada na ficha não termina em meio emoji', () => {
    const inicio = 'sou veterinária formada e atendo na clínica ';
    const fala = `${inicio}${'a'.repeat(159 - inicio.length)}${EMOJI}${EMOJI} obrigada`;
    expect(fala.indexOf(EMOJI)).toBe(159);
    const guardada = declaracaoDeConclusao([fala]);
    expect(guardada).toBe(fala.slice(0, 159));
    expect(temMetadeSolta(String(guardada))).toBe(false);
  });
  it('a anotação do vendedor também não', () => {
    expect(temMetadeSolta(semValores(`${'a'.repeat(499)}${EMOJI} resto`))).toBe(false);
  });
});

describe('trava: corte de texto livre passa por cortar, e a saída para o modelo por jsonBemFormado', () => {
  const pasta = new URL('./', import.meta.url);
  const fontes = readdirSync(pasta).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'textoSeguro.ts');
  const ler = (f: string) => readFileSync(new URL(f, pasta), 'utf8');

  // Corte de lista, não de texto: pode ficar.
  const LISTAS = ['carreira.slice(0, MAX_PERGUNTAS_CARREIRA)'];

  // Corte em posição achada por regex (fim de frase, espaço, início de um trecho) cai sempre entre caracteres
  // inteiros e pode ficar. O que parte emoji é o corte por TAMANHO: número fixo ou variável de limite.
  it('nenhum arquivo corta texto por tamanho com .slice(0, N), substring ou substr', () => {
    const achados: string[] = [];
    for (const f of fontes) {
      ler(f).split(/\r?\n/).forEach((linha, i) => {
        if (/^\s*\/\//.test(linha)) return;
        if (/\.substr(?:ing)?\(0,/.test(linha)) achados.push(`${f}:${i + 1} substring`);
        for (const m of linha.matchAll(/([\w\])]+)\.slice\(0,\s*([\w.]+)\)/g)) {
          if (LISTAS.some((l) => linha.includes(l) && m[0].endsWith(l.slice(l.indexOf('.slice'))))) continue;
          const n = Number(m[2].replace(/_/g, ''));
          const porTamanho = Number.isNaN(n) ? /max|limite|tamanho/i.test(m[2]) : n >= 20;
          if (porTamanho) achados.push(`${f}:${i + 1} ${m[0]}`);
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
