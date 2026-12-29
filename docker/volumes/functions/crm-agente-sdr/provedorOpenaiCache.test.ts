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

describe('cache da conversa (chave cache_conversa)', () => {
  const ponto = { mode: 'explicit' };
  const marca = { cache_control: { type: 'ephemeral' } };
  const ligada = { ...cfg, cacheConversa: true };
  const pontos = (p: any) => p.input.flatMap((i: any) => [...(Array.isArray(i.content) ? i.content : []), ...(Array.isArray(i.output) ? i.output : [])])
    .filter((b: any) => b.prompt_cache_breakpoint).map((b: any) => b.text);
  /** Tudo o que vem até o ponto, como o provedor compara: igual letra por letra. */
  const ate = (p: any, texto: string) => { const s = JSON.stringify(p.input); return s.slice(0, s.indexOf(JSON.stringify(texto))); };
  const historico = [
    { role: 'user', content: 'oi' }, { role: 'assistant', content: 'oi, tudo bem?' },
    { role: 'user', content: 'quero a pós' },
  ];
  const agora = (fala: string, relogio: string) => ({ role: 'user', content: [{ type: 'text', text: fala, ...marca }, { type: 'text', text: relogio }] });
  const primeira: any = paraPedidoOpenai({ system, messages: [...historico.slice(0, 2), agora('quero a pós', 'AGORA 10:00')] }, ligada);

  it('desligada, o pedido é o de sempre', () => {
    const messages = [...historico.slice(0, 2), agora('quero a pós', 'AGORA 10:00'), { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok' }] }];
    const p: any = paraPedidoOpenai({ system, messages }, cfg);
    expect(JSON.stringify(p)).not.toMatch(/prompt_cache|ponto_de_cache/);
    expect(p.input.at(-1)).toEqual({ type: 'function_call_output', call_id: 'c1', output: 'ok' });
    expect(p.input[0]).toEqual({ role: 'user', content: 'oi' });
  });

  it('o ponto fica depois da fala e antes do relógio, e só o que é marcado paga gravação', () => {
    expect(primeira.prompt_cache_options).toEqual({ mode: 'explicit' });
    expect(pontos(primeira)).toEqual(['FIXO A\nFIXO B', 'oi', 'quero a pós']);
    expect(primeira.input.at(-1).content.at(-1)).toEqual({ type: 'input_text', text: 'AGORA 10:00' });
  });

  it('a volta depois da ferramenta acha o que a anterior gravou: começo igual e ponto no mesmo lugar', () => {
    const volta: any = paraPedidoOpenai({ system, messages: [...historico,
      { role: 'assistant', content: [{ type: 'tool_use', id: 'c1', name: 'x', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'resultado', ...marca }, { type: 'text', text: 'AGORA 10:01' }] }] }, ligada);
    // A regra fixa do sistema traz o relógio depois do ponto dela: aqui ele é o mesmo nas duas.
    expect(ate(volta, 'quero a pós')).toBe(ate(primeira, 'quero a pós'));
    expect(pontos(volta)).toEqual(['FIXO A\nFIXO B', 'oi', 'quero a pós', 'resultado']);
    expect(volta.input.find((i: any) => i.type === 'function_call_output').output[0].prompt_cache_breakpoint).toEqual(ponto);
  });

  it('conversa longa: só as falas recentes levam ponto', () => {
    const longa = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `fala ${i}` }));
    const p: any = paraPedidoOpenai({ system, messages: [...longa, agora('agora', 'AGORA')] }, ligada);
    expect(pontos(p)).toEqual(['FIXO A\nFIXO B', 'fala 14', 'fala 16', 'fala 18', 'agora']);
  });
});
