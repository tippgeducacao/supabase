// PROVISÓRIO: sai junto com escolaAntes.ts, quando a chave escola_fluxo_continuo ligar para todos.
import { describe, expect, it } from 'vitest';
import { BLOCO_DO_LINK_ANTES, cabeOLinkAntes, LINK_ANTES, passoAntes } from './escolaAntes';
import { lerLeva } from './fluxoDaEscola';
import { voltaPorEtapa } from './promptPorEtapa';

const estado = { modelo_id: 'wamid.1', modelo_em: '2026-12-23T12:00:00Z' };
const aberta = { ...estado, aberta_em: '2026-12-23T12:31:00Z' };
const leva = (...falas: string[]) => lerLeva(falas.map((mensagem) => ({ mensagem })));
const o = { reuniaoMarcada: false, semPos: false, recusou: false, adiou: false, portfolioJaFoi: false };

describe('com a chave desligada, o fluxo do link é o de 23/12/2026', () => {
  const agora = Date.parse('2026-12-23T13:00:00Z');
  it('o link sai na primeira mensagem, clicada ou escrita; depois, só no clique', () => {
    expect(cabeOLinkAntes(estado, { msgId: 'a', fala: 'oi, quero sim', agora })).toBe(true);
    const comLink = { ...estado, link_em: '2026-12-23T12:30:00Z', link_msg: 'a' };
    expect(cabeOLinkAntes(comLink, { msgId: 'b', fala: 'sou formado', agora })).toBe(false);
    expect(cabeOLinkAntes(comLink, { msgId: 'b', fala: 'Receber acesso', agora })).toBe(true);
    expect(cabeOLinkAntes(estado, { msgId: 'a', fala: 'não me mande mais mensagem', agora })).toBe(false);
  });
  it('os passos', () => {
    expect(passoAntes(estado, leva('Receber meu link'), o)).toBe('perguntar');
    expect(passoAntes(estado, leva('as aulas são online?'), o)).toBe('ia_pergunta');
    expect(passoAntes(estado, leva('agora não'), { ...o, adiou: true })).toBe('perguntar');
    expect(passoAntes(aberta, leva('Receber acesso'), o)).toBe('so_o_link');
    expect(passoAntes(estado, leva('oi'), { ...o, semPos: true })).toBe('portfolio');
    expect(passoAntes(aberta, leva('agora não'), { ...o, semPos: true, adiou: true })).toBe('conversa');
    expect(passoAntes(estado, leva('não tenho interesse'), { ...o, recusou: true })).toBe('conversa');
  });
  it('o bloco da qualificação leva o endereço de antes; com a chave, o novo', () => {
    const d = { reuniaoMarcada: false, cursoComArtigo: 'da pós', dadosColetados: {}, valorNaFerramenta: false, leadDaEscola: true, fluxoDoLink: true } as any;
    const conversa = [{ role: 'user', content: 'tenho sim' }] as any;
    expect(voltaPorEtapa(conversa, d).bloco).toContain(BLOCO_DO_LINK_ANTES);
    const novo = voltaPorEtapa(conversa, { ...d, fluxoContinuo: true }).bloco;
    expect(novo).toContain('https://academy.ppgvet.com.br/escola#entrar');
    expect(novo).not.toContain(LINK_ANTES);
  });
});
