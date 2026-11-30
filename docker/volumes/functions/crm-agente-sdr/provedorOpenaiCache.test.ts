import { describe, expect, it } from 'vitest';
import { instrucoesNoInput, paraPedidoOpenai } from './provedorOpenai';

const system = [
  { type: 'text', text: 'FIXO A' },
  { type: 'text', text: 'FIXO B', cache_control: { type: 'ephemeral' } },
  { type: 'text', text: 'AGORA: 30/11 17:00' },
];
const cfg = { modelo: 'gpt-6-luna', esforco: 'none' };

describe('instruções fixas como developer com ponto de cache (chave cache_followup_developer)', () => {
  it('sem a opção, nada muda: instructions de topo, como antes', () => {
    const p: any = paraPedidoOpenai({ system, messages: [{ role: 'user', content: 'oi' }] }, cfg);
    expect(p.instructions).toBe('FIXO A\nFIXO B\nAGORA: 30/11 17:00');
    expect(p.input[0].role).toBe('user');
  });

  it('com a opção, o fixo vai primeiro com o ponto de cache e o relógio depois, sem instructions', () => {
    const p: any = paraPedidoOpenai({ system, messages: [{ role: 'user', content: 'oi' }] }, { ...cfg, cacheDeveloper: true });
    expect(p.instructions).toBeUndefined();
    expect(p.input[0]).toEqual({ role: 'developer', content: [{ type: 'input_text', text: 'FIXO A\nFIXO B', prompt_cache_breakpoint: { mode: 'explicit' } }] });
    expect(p.input[1]).toEqual({ role: 'developer', content: [{ type: 'input_text', text: 'AGORA: 30/11 17:00' }] });
    expect(p.input[2].role).toBe('user');
  });

  it('system sem bloco marcado ou em texto puro: volta ao jeito antigo', () => {
    expect(instrucoesNoInput('texto')).toBeNull();
    expect(instrucoesNoInput([{ type: 'text', text: 'x' }])).toBeNull();
    const p: any = paraPedidoOpenai({ system: 'texto', messages: [] }, { ...cfg, cacheDeveloper: true });
    expect(p.instructions).toBe('texto');
  });
});
