import { describe, expect, it, vi } from 'vitest';

// agente.ts lê variável de ambiente ao carregar: o Deno de mentira precisa existir ANTES dos imports.
vi.hoisted(() => { (globalThis as any).Deno = { env: { get: () => '' } }; });

import { pedidoRouter } from './agente';
import { etapaDoRoteador, leituraDoRoteadorDeEtapa, pedidoRoteadorDeEtapa, PROMPT_FATOS_DA_ETAPA } from './roteadorDeEtapa';
import type { Msg } from './historico';

const historico: Msg[] = [{ role: 'user', content: 'oi' }];
const resposta = (input: Record<string, unknown>) => ({ content: [{ type: 'tool_use', name: 'router_output', input }] });

describe('roteador de etapa: o pedido do roteador de hoje, só com acréscimo', () => {
  const antigo = pedidoRouter(historico) as any;
  const novo = pedidoRoteadorDeEtapa(historico) as any;

  it('nada do roteador sai nem muda: mesmos blocos, na mesma ordem, e o mesmo histórico', () => {
    const textos = (p: any) => p.system.map((b: any) => b.text);
    expect(textos(novo).slice(0, antigo.system.length)).toEqual(textos(antigo));
    expect(textos(novo)).toHaveLength(antigo.system.length + 1);
    expect(textos(novo).at(-1)).toBe(PROMPT_FATOS_DA_ETAPA);
    expect(novo.messages).toEqual(antigo.messages);
    expect(novo.model).toBe(antigo.model);
    expect(novo.tool_choice).toEqual(antigo.tool_choice);
  });

  it('o campo agent segue igual e obrigatório; entram dois campos de sim ou não', () => {
    const esquema = novo.tools[0].input_schema;
    expect(esquema.properties.agent).toEqual(antigo.tools[0].input_schema.properties.agent);
    expect(esquema.required).toEqual(['agent', 'convite_feito', 'lead_quer_horario']);
    expect(esquema.properties.convite_feito).toEqual({ type: 'boolean' });
    expect(novo.tools[0].name).toBe(antigo.tools[0].name);
  });

  it('um ponto de cache só, no último bloco', () => {
    expect(novo.system.filter((b: any) => b.cache_control)).toHaveLength(1);
    expect(novo.system.at(-1).cache_control).toEqual({ type: 'ephemeral' });
  });

  it('o bloco novo diz que não muda a decisão do agent', () => {
    expect(PROMPT_FATOS_DA_ETAPA).toContain('Elas não mudam a decisão de `agent`');
    expect(PROMPT_FATOS_DA_ETAPA).toContain('ANTES de o lead escrever qualquer coisa não conta');
  });
});

describe('leitura da resposta', () => {
  it('agent fora do contrato é erro, como no roteador', () => {
    expect(() => leituraDoRoteadorDeEtapa(resposta({ agent: 'outro', convite_feito: true, lead_quer_horario: true }))).toThrow();
    expect(() => leituraDoRoteadorDeEtapa({ content: [] })).toThrow();
  });

  it('fechamento = horário específico escolhido, e quem escolheu quer horário', () => {
    expect(leituraDoRoteadorDeEtapa(resposta({ agent: 'agente_qualificador', convite_feito: true, lead_quer_horario: false })))
      .toEqual({ agente: 'agente_qualificador', convite_feito: true, lead_quer_horario: true, escolheu_horario: true });
  });

  it('fato ausente ou torto vale false', () => {
    expect(leituraDoRoteadorDeEtapa(resposta({ agent: 'agente_validacao', convite_feito: 'sim' })))
      .toEqual({ agente: 'agente_validacao', convite_feito: false, lead_quer_horario: false, escolheu_horario: false });
  });
});

describe('a etapa sai dos fatos, e o dado do sistema vence', () => {
  const f = (convite_feito: boolean, lead_quer_horario: boolean) => ({ convite_feito, lead_quer_horario });
  it('primeiro fato que falta', () => {
    expect(etapaDoRoteador(f(false, false), { reuniaoMarcada: false })).toBe('abordagem');
    expect(etapaDoRoteador(f(true, false), { reuniaoMarcada: false })).toBe('convite');
    expect(etapaDoRoteador(f(true, true), { reuniaoMarcada: false })).toBe('agendamento');
    expect(etapaDoRoteador(f(false, true), { reuniaoMarcada: false })).toBe('agendamento');
  });
  it('reunião de pé na agenda é reunião marcada, diga o modelo o que disser; agenda ilegível não inventa reunião', () => {
    expect(etapaDoRoteador(f(false, false), { reuniaoMarcada: true })).toBe('reuniao_marcada');
    expect(etapaDoRoteador(f(true, true), { reuniaoMarcada: null })).toBe('agendamento');
  });
});

describe('fatos da etapa numa chamada à parte: o roteador fica intocado', () => {
  it('prompt próprio, sem o campo agent, com o mesmo histórico', async () => {
    const { pedidoFatosDaEtapa, PROMPT_SO_FATOS_DA_ETAPA } = await import('./roteadorDeEtapa');
    const p = pedidoFatosDaEtapa(historico) as any;
    expect(p.system).toHaveLength(1);
    expect(p.system[0].text).toBe(PROMPT_SO_FATOS_DA_ETAPA);
    expect(p.messages).toEqual((pedidoRouter(historico) as any).messages);
    expect(Object.keys(p.tools[0].input_schema.properties)).toEqual(['convite_feito', 'lead_quer_horario', 'cabe_convite_agora']);
    expect(PROMPT_SO_FATOS_DA_ETAPA).toContain('ANTES de o lead escrever qualquer coisa NÃO contam');
    expect(PROMPT_SO_FATOS_DA_ETAPA).toContain('Convite para AULA, live ou evento não é convite para a reunião');
  });

  it('resposta fora do contrato é erro; dentro, vira os dois fatos', async () => {
    const { fatosDaResposta } = await import('./roteadorDeEtapa');
    expect(fatosDaResposta({ content: [{ type: 'tool_use', input: { convite_feito: true, lead_quer_horario: false } }] }))
      .toEqual({ convite_feito: true, lead_quer_horario: false });
    expect(() => fatosDaResposta({ content: [{ type: 'tool_use', input: { convite_feito: 'sim' } }] })).toThrow();
    expect(() => fatosDaResposta({ content: [] })).toThrow();
  });

  it('híbrido: o agent do roteador decide o horário escolhido; quem escolheu quer horário', async () => {
    const { leituraDoHibrido } = await import('./roteadorDeEtapa');
    expect(leituraDoHibrido('agente_qualificador', { convite_feito: true, lead_quer_horario: false }))
      .toEqual({ agente: 'agente_qualificador', convite_feito: true, lead_quer_horario: true, escolheu_horario: true });
    expect(leituraDoHibrido('agente_validacao', { convite_feito: true, lead_quer_horario: true }))
      .toEqual({ agente: 'agente_validacao', convite_feito: true, lead_quer_horario: true, escolheu_horario: false });
  });
});
