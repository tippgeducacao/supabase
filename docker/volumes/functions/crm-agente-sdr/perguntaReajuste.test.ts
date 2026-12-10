import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TIPO_PERGUNTA_REAJUSTE } from './objecoesPorTipo';

// Pergunta do reajuste (10/12/2026, texto do Gustavo). No teste real, "como funciona esse reajuste?" recebeu a
// resposta de "tem desconto?", que não fala do reajuste. O tipo próprio precisa existir em TODA definição da
// ferramenta que a IA enxerga; faltar em uma delas devolve o lead à resposta errada sem erro nenhum.
const ler = (f: string) => readFileSync(join(__dirname, f), 'utf8');

describe('pergunta do reajuste: tipo próprio de consulta_objecoes', () => {
  it('toda lista de tipos que tem pergunta_condicao tem também pergunta_reajuste', () => {
    const luna = ler('tools-luna.ts');
    const listas = luna.match(/"pergunta_condicao",/g) ?? [];
    expect(listas.length).toBeGreaterThan(0);
    expect(luna.match(/"pergunta_reajuste",/g) ?? []).toHaveLength(listas.length);
    expect(ler('tools-luna-v2.ts')).toContain(`'${TIPO_PERGUNTA_REAJUSTE}' (pergunta do reajuste`);
  });
  it('a ferramenta lê a linha própria antes do caminho de "tem desconto?"', () => {
    const tools = ler('tools.ts');
    const reajuste = tools.indexOf('if (tipoLido in PERGUNTAS_COM_LINHA_PROPRIA)');
    expect(reajuste).toBeGreaterThan(0);
    expect(reajuste).toBeLessThan(tools.indexOf('const filtro = filtroDaObjecao(input, ctx);'));
  });
});

describe('pergunta do reajuste não é pedido de valor (10/12/2026)', () => {
  const lote = (t: string) => [{ tipo: 'text', mensagem: t }];
  it('"quanto sobe?" e parecidas ficam fora da fala do valor e do cronograma', async () => {
    const { detectarPedidoDeValor, detectarPerguntaDoReajuste, classificarPedidoDaRodada } = await import('./pedidoDeValor');
    for (const fala of [
      'mas me explica, como funciona esse reajuste? o preço vai subir quanto?', 'quanto sobe?', 'quanto vai subir o valor?',
      'o valor vai aumentar quanto em janeiro?', 'o reajuste é de quanto?', 'qual vai ser o reajuste?', 'sobe quanto o preço?',
      'e esse reajuste de janeiro, como funciona?', 'quanto é o aumento?', 'os valores vão subir?',
    ]) {
      expect(detectarPerguntaDoReajuste(lote(fala)), fala).toBe(true);
      expect(detectarPedidoDeValor(lote(fala)), fala).toBe(false);
      expect(classificarPedidoDaRodada(lote(fala), null), fala).toBe(null);
    }
  });
  it('quem pergunta o preço continua sendo pedido de valor, mesmo citando o reajuste', async () => {
    const { detectarPedidoDeValor, detectarPerguntaDoReajuste } = await import('./pedidoDeValor');
    for (const fala of ['qual o valor?', 'quanto custa a pós?', 'qual o valor antes do reajuste?', 'qual o valor de 2026?', 'me passa o preço']) {
      expect(detectarPedidoDeValor(lote(fala)), fala).toBe(true);
      expect(detectarPerguntaDoReajuste(lote(fala)), fala).toBe(false);
    }
  });
});

describe('"é pra fazer a matrícula na reunião?" tem resposta própria (10/12/2026, resposta do Gustavo)', () => {
  it('o tipo existe em toda definição da ferramenta e tem a linha própria, com o tipo de antes como reserva', async () => {
    const { PERGUNTAS_COM_LINHA_PROPRIA, TIPO_PERGUNTA_MATRICULA } = await import('./objecoesPorTipo');
    const luna = ler('tools-luna.ts');
    expect(luna.match(/"pergunta_matricula_na_reuniao",/g) ?? []).toHaveLength((luna.match(/"pergunta_condicao",/g) ?? []).length);
    expect(ler('tools-luna-v2.ts')).toContain(`'${TIPO_PERGUNTA_MATRICULA}' (pergunta se a reunião já é para fechar`);
    expect(PERGUNTAS_COM_LINHA_PROPRIA).toEqual({ pergunta_reajuste: 'pergunta_condicao', pergunta_matricula_na_reuniao: 'objecao_duvida' });
  });
  it('a IA tem o contexto no prompt: quem gosta e vê que cabe já faz a matrícula ali, sem obrigação', async () => {
    const { PROMPT_FIXO } = await import('./promptPorEtapa');
    expect(PROMPT_FIXO).toContain('Quem gosta da condição e vê que cabe no orçamento já faz a matrícula ali mesmo.');
    // 10/12/2026, Gustavo: "não tem obrigação nenhuma" saiu da resposta e do prompt. Tira o compromisso de quem vai à reunião.
    expect(PROMPT_FIXO).not.toMatch(/obrigad|obriga[çc][ãa]o/i);
  });
});
