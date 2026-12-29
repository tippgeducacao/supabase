import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHAVE_CONVERSA_NO_SITE, falasNoSite, notaDaConversaNoSite } from './conversaNoSite';

const AGORA = new Date('2026-12-29T15:00:00Z');
const fala = (conteudo: string, criado_em = '2026-12-20T15:00:00Z') => ({ conteudo, criado_em });

/** Banco de mentira: guarda os filtros de cada tabela e devolve o que foi combinado. */
function banco(respostas: Record<string, { data: unknown; error?: unknown }>) {
  const filtros: Record<string, unknown[][]> = {};
  return {
    filtros,
    from(tabela: string) {
      const passos: unknown[][] = (filtros[tabela] = []);
      const q: unknown = new Proxy({}, {
        get: (_alvo, nome: string) => nome === 'then'
          ? (ok: (v: unknown) => unknown) => ok({ error: null, ...respostas[tabela] })
          : (...args: unknown[]) => { passos.push([nome, ...args]); return q; },
      });
      return q;
    },
  };
}

describe('o que foi dito no chat do site', () => {
  it('acha a última conversa de até 30 dias pelo telefone, com ou sem 55 e nono dígito, fora teste e bloqueada', async () => {
    const b = banco({ webchat_sessoes: { data: { id: 's1', historico_semeado_em: null } }, webchat_mensagens: { data: [fala('quanto tempo dura a pós?')] } });
    expect(await falasNoSite(b, '5546999990000', AGORA)).toEqual([fala('quanto tempo dura a pós?')]);
    const sessoes = b.filtros.webchat_sessoes;
    expect((sessoes.find((p) => p[0] === 'in')![2] as string[]).sort()).toEqual(['4699990000', '46999990000', '554699990000', '5546999990000']);
    expect(sessoes).toContainEqual(['gte', 'ultima_atividade', '2026-11-29T15:00:00.000Z']);
    expect(sessoes).toContainEqual(['eq', 'modo_teste', false]);
    expect(sessoes).toContainEqual(['eq', 'bloqueada', false]);
    expect(b.filtros.webchat_mensagens).toContainEqual(['eq', 'direcao', 'inbound']);
  });

  it('não repete o que a continuidade do site já copiou para a memória: só o que veio depois da cópia', async () => {
    const b = banco({ webchat_sessoes: { data: { id: 's1', historico_semeado_em: '2026-12-21T10:00:00Z' } }, webchat_mensagens: { data: [] } });
    expect(await falasNoSite(b, '5546999990000', AGORA)).toEqual([]);
    expect(b.filtros.webchat_mensagens).toContainEqual(['gt', 'criado_em', '2026-12-21T10:00:00Z']);
  });

  it('toque no botão, áudio sem texto e resposta curta solta saem; ficam as 6 mais novas, na ordem', async () => {
    const uteis = Array.from({ length: 8 }, (_, i) => fala(`dúvida número ${i + 1}`));
    const ruido = ['Olá, quero falar com um monitor sobre a pós de Felinos', '[áudio]', 'Sim', 'não.', 'Ok!', ' ', 'Boa tarde'].map((t) => fala(t));
    const b = banco({ webchat_sessoes: { data: { id: 's1', historico_semeado_em: null } }, webchat_mensagens: { data: [...ruido, ...uteis] } });
    expect((await falasNoSite(b, '46999990000', AGORA)).map((f) => f.conteudo)).toEqual(uteis.slice(-6).map((f) => f.conteudo));
  });

  it('sem conversa não há nota; erro de leitura sobe para virar evento', async () => {
    expect(await falasNoSite(banco({ webchat_sessoes: { data: null } }), '46999990000', AGORA)).toEqual([]);
    expect(notaDaConversaNoSite([])).toBe('');
    await expect(falasNoSite(banco({ webchat_sessoes: { data: null, error: { message: 'caiu' } } }), '46999990000', AGORA)).rejects.toThrow('caiu');
  });

  it('a nota não dá certeza de quem falou, manda confirmar sem contar e traz a data de Brasília', () => {
    const nota = notaDaConversaNoSite([fala('sou zootecnista,\n\nposso fazer?', '2026-12-21T01:00:00Z'), fala('x'.repeat(500))]);
    expect(nota).toContain('alguém que informou este número disse no site');
    expect(nota).toContain('confirme se foi ela quem falou no chat do site, sem contar o que foi dito lá');
    expect(nota).toContain('- 20/12: "sou zootecnista, posso fazer?"');
    expect(nota).toContain(`"${'x'.repeat(200)}"`);
    expect(nota).not.toContain('x'.repeat(201));
  });
});

describe('a ligação no agente', () => {
  const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  it('só entra com a chave, e falha de leitura não derruba a rodada', () => {
    expect(fonte).toMatch(/if \(await chaveDeEnsaioLigada\(supabase, CHAVE_CONVERSA_NO_SITE, telefone\)\) \{\s+try \{/);
    expect(fonte).toMatch(/\+ notaAnotacoes\s+\+ notaSite/);
  });
  it('a chave nasce desligada', () => {
    const sql = readFileSync(new URL('../../migrations/20261230114000_sdr_nota_conversa_no_site.sql', import.meta.url), 'utf8');
    expect(sql).toContain(`${CHAVE_CONVERSA_NO_SITE} boolean not null default false`);
  });
});
