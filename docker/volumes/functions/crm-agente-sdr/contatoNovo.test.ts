import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('Deno', { env: { get: () => '' } });

import { comAvisoDeContatoNovo, contatoNovo, conversaDoContato } from './contatoNovo';
import { comData, gravadaEm, sanitizarHistorico, type Msg } from './historico';
import { LINHA_NAO_SEM_DATA, MOMENTO_SEM_CONVITE, voltaPorEtapa } from './promptPorEtapa';

const em = (quando: string, role: 'user' | 'assistant', content: Msg['content']): Msg => comData({ role, content }, quando);
const resultado = (saida: object): Msg['content'] => [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify(saida) }];
const uso: Msg['content'] = [{ type: 'tool_use', id: 't1', name: 'verificar_compatibilidade_curso', input: {} }];

// A forma do caso 7776: disparo com horário e "Não me notifique" em julho, cadastro na Escola em dezembro.
const caso7776 = (): Msg[] => [
  em('2026-07-20T20:41:00.000Z', 'assistant', 'podemos agendar uma conversa no meet. Qual horário prefere?'),
  em('2026-07-21 16:50:10.12+00', 'user', '[Em resposta à mensagem: "podemos agendar uma conversa no meet. Qual horário prefere: 14:30h ou 20:00h?"] Não me notifique'),
  em('2026-12-15T14:08:00.000Z', 'assistant', 'A sua reunião não aconteceu.'),
  em('2026-12-29T00:08:00.000Z', 'assistant', 'Recebemos o seu cadastro na Escola de Especialização.'),
  em('2026-12-29 00:12:38.86+00', 'user', 'Receber meu link'),
  em('2026-12-29T00:13:00.000Z', 'assistant', 'Me conta uma coisa: você já é formado(a)?'),
  em('2026-12-29 00:13:50+00', 'user', 'Ainda não'),
];
const escola = { reuniaoMarcada: false, cursoComArtigo: 'da pós', leadDaEscola: true, fluxoDoLink: true, fluxoContinuo: true };

describe('contato novo (29/12/2026)', () => {
  it('lê os dois formatos de data da coluna', () => {
    expect(gravadaEm(em('2026-12-29 00:13:38.86+00', 'user', 'a'))).toBe(Date.parse('2026-12-29T00:13:38.860Z'));
    expect(gravadaEm(em('2026-12-29T00:14:31.033Z', 'user', 'a'))).toBe(Date.parse('2026-12-29T00:14:31.033Z'));
    expect(gravadaEm({ role: 'user', content: 'a' })).toBeNull();
  });
  it('começa quando o lead volta depois de 7 dias, e o cadastro que o trouxe já é deste contato', () => {
    expect(contatoNovo(caso7776())).toEqual({ inicio: 3, volta: 4, dias: 160 });
  });
  it('conversa seguida, lead que nunca tinha falado e histórico sem data: nada muda', () => {
    expect(contatoNovo([em('2026-12-20T10:00:00Z', 'user', 'oi'), em('2026-12-26T10:00:00Z', 'user', 'voltei')])).toBeNull();
    expect(contatoNovo([em('2026-07-20T10:00:00Z', 'assistant', 'oi'), em('2026-12-26T10:00:00Z', 'user', 'oi')])).toBeNull();
    const semData: Msg[] = [{ role: 'user', content: 'não' }, { role: 'user', content: 'oi' }];
    expect(contatoNovo(semData)).toBeNull();
    expect(comAvisoDeContatoNovo(semData, semData, null)).toEqual(semData);
  });
  it('o aviso vai uma vez, na fala da volta, e o que a rodada acrescentou no fim continua', () => {
    const h = caso7776();
    const messages = [...sanitizarHistorico(h), { role: 'user' as const, content: 'reapresentada' }];
    const pedido = comAvisoDeContatoNovo(h, messages, contatoNovo(h));
    expect(pedido).toHaveLength(messages.length);
    expect(JSON.stringify(pedido).split('[CONTATO NOVO').length).toBe(2);
    expect(String(pedido.find((m) => String(m.content).includes('Receber meu link'))?.content)).toMatch(/^\[CONTATO NOVO: .*160 dias/);
    expect(pedido.at(-1)?.content).toBe('reapresentada');
    expect(JSON.stringify(h)).not.toContain('CONTATO NOVO');
  });
  it('7776: o pedido de horário de julho não tira o lead da Escola da qualificação', () => {
    const h = caso7776();
    const messages = sanitizarHistorico(h);
    expect(voltaPorEtapa(messages, escola).leitura.etapa).toBe('agendamento');
    const v = voltaPorEtapa(messages, { ...escola, contatoAtual: conversaDoContato(h, messages, contatoNovo(h)), perguntaQuandoSeForma: true });
    expect(v.bloco).toContain('## ETAPA: QUALIFICAÇÃO');
    expect(v.bloco).toContain(LINHA_NAO_SEM_DATA);
  });
  it('reprovação antiga volta para a conferência; aprovação antiga continua valendo', () => {
    const antes = (saida: object): Msg[] => [
      em('2026-09-29T19:57:00Z', 'user', 'vou concluir em 2029'), em('2026-09-29T19:58:00Z', 'assistant', uso),
      em('2026-09-29T19:58:01Z', 'user', resultado(saida)), ...caso7776().filter((_, i) => i > 2)];
    const formacao = (h: Msg[]) => { const m = sanitizarHistorico(h); return voltaPorEtapa(m, { ...escola, contatoAtual: conversaDoContato(h, m, contatoNovo(h)) }).leitura.formacao; };
    expect(formacao(antes({ output: 'REPROVADO_PRAZO', compativel: false }))).toBe('pendente');
    expect(formacao(antes({ output: 'APROVADO', compativel: true }))).toBe('aprovada');
  });
  it('mensagem gravada fora de ordem no começo não traz as antigas para o contato de agora', () => {
    const h = [em('2026-12-29T00:07:00.000Z', 'assistant', 'Memória limpa.'), ...caso7776()];
    expect(contatoNovo(h)).toEqual({ inicio: 4, volta: 5, dias: 160 });
  });
  it('"Ainda não" à pergunta da formação não chega à IA como recusa', () => {
    const h: Msg[] = [{ role: 'assistant', content: 'Me conta uma coisa: você já é formado(a)?' }, { role: 'user', content: 'Ainda não' }];
    const v = voltaPorEtapa(h, { ...escola, momento: 'sem_convite', perguntaQuandoSeForma: true });
    expect(v.bloco).toContain(LINHA_NAO_SEM_DATA);
    expect(v.bloco).not.toContain(MOMENTO_SEM_CONVITE);
    expect(voltaPorEtapa(h, { ...escola, leadDaEscola: false, momento: 'sem_convite', perguntaQuandoSeForma: true }).bloco).toContain(MOMENTO_SEM_CONVITE);
  });
  it('sem a chave, o texto da Escola continua o de antes', () => {
    const v = voltaPorEtapa([{ role: 'user', content: 'Ainda não' }], escola);
    expect(v.bloco).toContain('- Ainda estuda: "Qual curso vc faz e quando se forma?"');
    expect(v.bloco).not.toContain(LINHA_NAO_SEM_DATA);
  });
});
