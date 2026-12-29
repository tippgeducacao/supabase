import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('Deno', { env: { get: () => '' } });

import { jaPerguntamosAData, minutosAteORetorno, perguntaDaDataNoToque, prazoDoEstudante, retornoDaFormatura } from './estudanteForaDoPrazo';
import { silencioViraChamada } from './followupFormacaoPendente';
import type { Msg } from './historico';

const AGORA = new Date('2026-12-29T13:00:00Z');
const lead = (content: string): Msg => ({ role: 'user', content });
const ia = (content: string): Msg => ({ role: 'assistant', content });

describe('prazo do estudante (29/12/2026)', () => {
  it('3691: a data está anotada sem o "cursando", e mesmo assim ele está longe', () => {
    expect(prazoDoEstudante({ tempo_formacao: 'Vai começar Medicina Veterinária no ano que vem e prevê se formar em 2031.' }, AGORA)).toEqual({ prazo: 'longe', meses: 60 });
  });
  it('sem data, dentro do prazo, formado e sem graduação', () => {
    expect(prazoDoEstudante({ graduacao_concluida: 'cursando', tempo_formacao: 'começou a graduação recentemente' }, AGORA)).toEqual({ prazo: 'sem_data' });
    expect(prazoDoEstudante({ graduacao_concluida: 'cursando', tempo_formacao: 'fevereiro de 2027' }, AGORA)).toEqual({ prazo: 'cabe' });
    expect(prazoDoEstudante({ graduacao_concluida: 'sim', tempo_formacao: '2031' }, AGORA)).toBeNull();
    expect(prazoDoEstudante({ graduacao_concluida: 'nao' }, AGORA)).toBeNull();
    expect(prazoDoEstudante({ tempo_formacao: 'formada em 2019' }, AGORA)).toBeNull();
    expect(prazoDoEstudante({}, AGORA)).toBeNull();
  });
  it('"em 2 anos" conta de quando ele disse: vencido o tempo, ele volta a caber', () => {
    expect(prazoDoEstudante({ graduacao_concluida: 'cursando', tempo_formacao: 'em 2 anos', atualizado_em: '2026-12-20T10:00:00Z' }, AGORA)?.prazo).toBe('longe');
    expect(prazoDoEstudante({ graduacao_concluida: 'cursando', tempo_formacao: 'em 2 anos', atualizado_em: '2025-01-10T10:00:00Z' }, AGORA)?.prazo).not.toBe('longe');
  });
});

describe('o toque de quem não deu a data', () => {
  it('pergunta uma vez; perguntado, silêncio, e o silêncio não vira a chamada pelo nome', () => {
    expect(perguntaDaDataNoToque([ia('você já é formado(a)?'), lead('ainda não')], {}, 'Gustavo')).toBe('Gustavo, qual curso vc faz e quando se forma?');
    expect(perguntaDaDataNoToque([lead('curso veterinária')], { graduacao: 'Medicina Veterinária' }, '')).toBe('em que mês e ano vc termina a graduação, mais ou menos?');
    expect(perguntaDaDataNoToque([ia('Qual curso vc faz e quando se forma?'), lead('ano que vem, não sei o mês')], {}, '')).toBeNull();
    expect(silencioViraChamada('estudante_sem_data_retido')).toBe(false);
  });
  it('pergunta do atendente ou de outro assunto não conta como a nossa', () => {
    expect(jaPerguntamosAData([ia('[ATENDIMENTO_HUMANO] Ana · data\nquando vc se forma?')])).toBe(false);
    expect(jaPerguntamosAData([ia('quando fica melhor pra vc?')])).toBe(false);
  });
});

describe('retorno e pausa', () => {
  it('pausa até 08:00 de Brasília do dia do retorno', () => {
    expect(minutosAteORetorno('30/12/2026', AGORA)).toBe(22 * 60);
    expect(minutosAteORetorno('28/12/2026', AGORA)).toBeNull();
    expect(minutosAteORetorno('logo', AGORA)).toBeNull();
  });
  const banco = (erroNaPausa = false) => ({ rpc: vi.fn(async (nome: string) => nome === 'crm_set_pausa_ia'
    ? { data: {}, error: erroNaPausa ? { message: 'x' } : null } : { data: { ok: true, retorno_em: '24/12/2099' }, error: null }) });
  it('com a chave pausa; sem ela, ou se a pausa falhar, só o retorno', async () => {
    const o = { telefone: '5546', meses: 60, motivo: null };
    const ligado = banco();
    expect((await retornoDaFormatura(ligado, { ...o, pausar: true })).ia_pausada).toBe(true);
    expect(ligado.rpc).toHaveBeenCalledTimes(2);
    const desligado = banco();
    expect((await retornoDaFormatura(desligado, { ...o, pausar: false })).ia_pausada).toBeUndefined();
    expect(desligado.rpc).toHaveBeenCalledTimes(1);
    expect((await retornoDaFormatura(banco(true), { ...o, pausar: true })).ia_pausada).toBeUndefined();
  });
  it('a pausa do retorno não engole a despedida, e o estudante longe sai antes de qualquer toque', () => {
    const fonte = (f: string) => readFileSync(join(__dirname, f), 'utf8');
    expect(fonte('index.ts')).toMatch(/ia_pausada === true\)\) pausouPorTool = true/);
    const followup = fonte('followup.ts');
    expect(followup.indexOf("prazo?.prazo === 'longe'")).toBeLessThan(followup.indexOf('cabeFigurinhaNoToque({'));
    expect(followup.indexOf("prazo?.prazo === 'longe'")).toBeGreaterThan(0);
  });
});
