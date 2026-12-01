// Regras v2 (01/12/2026): o simulador mede a v2 com prompt='luna-v2', sem ligar a chave regras_v2.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { validarEntradaSimulacao } from './simulacao';
import { blocosDoPrompt } from '../crm-agente-sdr/conjuntoPrompt';
import { DESCRICOES_V2 } from '../crm-agente-sdr/tools-luna-v2';
import { FERRAMENTAS, FERRAMENTAS_POR_AGENTE } from '../crm-agente-sdr/tools-luna';

let carregarTools: typeof import('../crm-agente-sdr/agente').carregarTools;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => '' } });
  ({ carregarTools } = await import('../crm-agente-sdr/agente'));
});

describe("simulador: prompt 'luna-v2'", () => {
  it("aceita 'luna-v2' e recusa conjunto desconhecido; sem prompt continua 'luna'", () => {
    expect(validarEntradaSimulacao({ mensagens: ['Olá'], prompt: 'luna-v2' }).prompt).toBe('luna-v2');
    expect(validarEntradaSimulacao({ mensagens: ['Olá'] }).prompt).toBe('luna');
    expect(() => validarEntradaSimulacao({ mensagens: ['Olá'], prompt: 'luna-v3' })).toThrow("'luna-v2'");
  });

  it('o conjunto escolhe as personas da v2 (campanha e aula incluídas) e as ferramentas com as descrições v2', async () => {
    const b = blocosDoPrompt('luna-v2');
    expect(b.campanha && b.aula && b.recontato && b.instrucaoAula).toBeTruthy();
    for (const agente of Object.keys(FERRAMENTAS_POR_AGENTE)) {
      const v2 = await carregarTools(null, agente, null, 'luna-v2');
      const v1 = await carregarTools(null, agente, null, 'luna');
      expect(v2.map((t) => t.name), agente).toEqual(v1.map((t) => t.name));
      for (const t of v2) expect(t.description, `${agente} ${t.name}`).toBe(DESCRICOES_V2[t.name].descricao);
      expect(v1[0].description).toBe(FERRAMENTAS[FERRAMENTAS_POR_AGENTE[agente][0]].description);
    }
  });
});
