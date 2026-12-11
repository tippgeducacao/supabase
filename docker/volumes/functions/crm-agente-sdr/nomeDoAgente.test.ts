import { describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { (globalThis as any).Deno = { env: { get: () => '' } }; });
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { carregarPersonaDoNumero, comNomeDoAgente, ehPersonaPadrao, leadSeChamaJoao, notaDoNomeDoAgente, personaDoNumero } from './nomeDoAgente';
import { PROMPT_FIXO } from './promptPorEtapa';
import { FOLLOWUP_SYSTEM } from './prompts-followup';
import { FOLLOWUP_MAPA_SYSTEM } from './followupMapa';
import { FOLLOWUP_PILOTO_SYSTEM } from './followupPiloto';

// O nome da IA é do número (11/12/2026): "sou o João" no número com foto de mulher.
const ANA = { nome: 'Ana', feminino: true };
const ADONES = { nome: 'Adones', feminino: false };

describe('a persona do número', () => {
  it('nome do número; sem nome, Ana na voz feminina e João nas outras', () => {
    expect(personaDoNumero({ nome_do_agente: 'Amanda', voz_do_audio: 'feminina' })).toEqual({ nome: 'Amanda', feminino: true });
    expect(personaDoNumero({ nome_do_agente: null, voz_do_audio: 'feminina' })).toEqual(ANA);
    expect(personaDoNumero({ nome_do_agente: ' ', voz_do_audio: 'masculina' })).toEqual({ nome: 'João', feminino: false });
    expect(personaDoNumero({ nome_do_agente: 'Adones', voz_do_audio: 'masculina' })).toEqual(ADONES);
    expect(ehPersonaPadrao(personaDoNumero(null))).toBe(true);
  });

  it('conta desconhecida ou leitura com falha: João, como sempre', async () => {
    const banco = (data: unknown, error: unknown = null) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data, error }) }) }) }) });
    expect(await carregarPersonaDoNumero(banco({ nome_do_agente: null, voz_do_audio: 'feminina' }), 'c1')).toEqual(ANA);
    expect(ehPersonaPadrao(await carregarPersonaDoNumero(banco(null, { message: 'x' }), 'c1'))).toBe(true);
    expect(ehPersonaPadrao(await carregarPersonaDoNumero(banco({}), null))).toBe(true);
  });
});

describe('o nome nos textos de instrução', () => {
  it('nenhum texto de instrução fica com "João" para outra persona', () => {
    const textos = [PROMPT_FIXO, FOLLOWUP_SYSTEM, FOLLOWUP_MAPA_SYSTEM, FOLLOWUP_PILOTO_SYSTEM];
    for (const p of [ANA, ADONES]) for (const t of textos) expect(comNomeDoAgente(t, p)).not.toMatch(/jo[ãa]o/i);
  });

  it('no feminino a concordância acompanha', () => {
    expect(comNomeDoAgente('Você é o mesmo João. É o João de sempre, na voz do João.', ANA)).toBe('Você é a mesma Ana. É a Ana de sempre, na voz da Ana.');
    expect(comNomeDoAgente('# JOÃO, SDR\nVocê é João.', ANA)).toBe('# ANA, SDR\nVocê é Ana.');
    expect(comNomeDoAgente('Você é o mesmo João.', ADONES)).toBe('Você é o mesmo Adones.');
  });

  it('persona de sempre não muda nada', () => {
    expect(comNomeDoAgente(PROMPT_FIXO, { nome: 'João', feminino: false })).toBe(PROMPT_FIXO);
    expect(notaDoNomeDoAgente({ nome: 'João', feminino: false })).toBe('');
  });

  it('a nota diz o nome, o feminino e que o nome do lead não muda', () => {
    const nota = notaDoNomeDoAgente(ANA);
    expect(nota).toMatch(/você se chama Ana/);
    expect(nota).toMatch(/no feminino/);
    expect(nota).toMatch(/se ele se chama João, continua João/);
    expect(notaDoNomeDoAgente(ADONES)).not.toMatch(/feminino/);
  });

  it('lead chamado João: o prompt que já leva os dados dele não passa pela troca', () => {
    expect(leadSeChamaJoao('João Pedro')).toBe(true);
    expect(leadSeChamaJoao('JOAO')).toBe(true);
    expect(leadSeChamaJoao('Joana')).toBe(false);
    const fonte = readFileSync(join(__dirname, 'index.ts'), 'utf8');
    expect(fonte).toMatch(/: leadSeChamaJoao\(lead\?\.nome\) \? promptAgente : comNomeDoAgente\(promptAgente, ctx\.personaDoNumero\),/);
  });
});
