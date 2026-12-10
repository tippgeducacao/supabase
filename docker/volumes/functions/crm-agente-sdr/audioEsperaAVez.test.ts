import { describe, expect, it, vi } from 'vitest';

// agente.ts lê variável de ambiente ao carregar: o Deno de mentira precisa existir ANTES dos imports.
vi.hoisted(() => { (globalThis as any).Deno = { env: { get: () => '' } }; });

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cabeAudioDeAbertura, linhaDoAudioDeAbertura, MOTIVO_CONVITE_NAO_CABE, type SituacaoDoAudio } from './audioDeAbertura.ts';
import { fatosDaResposta, PROMPT_SO_FATOS_DA_ETAPA } from './roteadorDeEtapa';
import { precisaDaAgenda, respostaDaObjecao, type LinhaDaObjecao } from './objecoesPorTipo';

// 10/12/2026, primeira rodada de testes com falas reais de leads no número do Gustavo. O áudio de abertura (que é
// o convite) e os horários saíam depois de QUALQUER primeira resposta:
//   lead: "somente pra metade do ano que vem mesmo"
//   IA:   "combinado, sem pressa. quer que eu te chame quando abrir a próxima turma?" + áudio + "tenho amanhã às 9h ou 11h"
// O mesmo com "não tenho mais interesse", com o estudante do 9º período e com "já faço pós, tenho que terminar".
// Raiz: a decisão do áudio não lia o que o lead disse. Agora ela lê o fato `cabe_convite_agora`, que sai da
// mesma leitura da conversa que já roda antes de a IA responder.
const AGORA = Date.parse('2026-12-11T15:00:00.000Z');
const base = (extra: Partial<SituacaoDoAudio> = {}): SituacaoDoAudio => ({
  agora: AGORA, ligadaParaTodos: true, telefoneDeEnsaio: false, voz: 'masculina', canal: 'whatsapp',
  foraDoPublico: false, jaEnviado: false, agendado: false, horarioJaOfertado: false, ...extra });

describe('o áudio de abertura espera a vez quando o convite não cabe', () => {
  it('a leitura disse que não cabe: o áudio não sai nesta rodada, e o motivo fica registrado', () => {
    expect(cabeAudioDeAbertura(base({ conviteNaoCabe: true }))).toEqual({ cabe: false, motivo: MOTIVO_CONVITE_NAO_CABE });
  });
  it('sem leitura (a chamada falhou ou não rodou) o áudio sai como antes', () => {
    expect(cabeAudioDeAbertura(base()).cabe).toBe(true);
    expect(cabeAudioDeAbertura(base({ conviteNaoCabe: false })).cabe).toBe(true);
  });
  it('a rodada passa o fato da leitura para a decisão do áudio', () => {
    const index = readFileSync(join(__dirname, 'index.ts'), 'utf8');
    expect(index).toMatch(/cabeConvite: preparo\.fatosDaEtapa\?\.cabe_convite_agora \?\? null/);
    const audio = readFileSync(join(__dirname, 'audioDeAbertura.ts'), 'utf8');
    expect(audio).toMatch(/conviteNaoCabe: o\.cabeConvite === false/);
  });
  it('a leitura pergunta se cabe convite e devolve o fato; fato ausente não vira "não cabe"', () => {
    for (const caso of ['recusou', 'adiou', 'outra pós', 'estudante', 'Na dúvida, true']) expect(PROMPT_SO_FATOS_DA_ETAPA).toContain(caso);
    const volta = (input: unknown) => ({ content: [{ type: 'tool_use', input }] });
    expect(fatosDaResposta(volta({ convite_feito: false, lead_quer_horario: false, cabe_convite_agora: false })).cabe_convite_agora).toBe(false);
    expect(fatosDaResposta(volta({ convite_feito: false, lead_quer_horario: false })).cabe_convite_agora).toBeUndefined();
  });
});

describe('quando o áudio sai, a resposta da IA não convida de novo', () => {
  const CANAL: LinhaDaObjecao = { chave: 'objecao_canal', argumento: 'a condição eu não consigo te mandar pelo whatsapp.',
    sobre_a_reuniao: 'ela é somente com o monitor no meet, são 10 minutos.', cta: 'quer acessar essa condição ou não?' };
  const s = { conviteFeito: false, reuniaoMarcada: false, historico: [] as any, agora: AGORA };
  it('objeção com fecho de convite: na rodada do áudio vai sem a pergunta de convite', () => {
    expect(precisaDaAgenda(CANAL, { ...s, audioPrevisto: true })).toBe(true);
    const r = respostaDaObjecao(CANAL, { ...s, audioPrevisto: true, fechoDaAgenda: 'tenho amanhã às 9h ou 11h. qual fica melhor pra vc?' });
    expect(r.texto).not.toContain('?');
    expect(r.origem_cta).toBe('horarios_no_audio');
  });
  it('agenda sem horário (o áudio não sai): a pergunta da linha continua', () => {
    const r = respostaDaObjecao(CANAL, { ...s, audioPrevisto: true, fechoDaAgenda: '' });
    expect(r.texto.endsWith(CANAL.cta)).toBe(true);
  });
  it('fora da rodada do áudio nada muda para a linha de convite', () => {
    expect(precisaDaAgenda(CANAL, s)).toBe(false);
    expect(respostaDaObjecao(CANAL, { ...s, fechoDaAgenda: 'tenho amanhã às 9h.' }).origem_cta).toBe('da_objecao');
  });
  it('a ficha da rodada diz à IA que o convite é do áudio', () => {
    const linha = linhaDoAudioDeAbertura({ previsto: true });
    expect(linha).toContain('sem explicar a oferta ou a reunião de novo e sem pergunta de convite');
  });
});
