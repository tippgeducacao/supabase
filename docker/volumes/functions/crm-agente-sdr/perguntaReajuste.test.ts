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
    const reajuste = tools.indexOf('if (tipoLido === TIPO_PERGUNTA_REAJUSTE)');
    expect(reajuste).toBeGreaterThan(0);
    expect(reajuste).toBeLessThan(tools.indexOf('const filtro = filtroDaObjecao(input, ctx);'));
  });
});
