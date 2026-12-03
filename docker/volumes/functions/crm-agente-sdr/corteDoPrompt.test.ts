import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('Deno', { env: { get: () => '' } });

import type { Msg } from './historico';
import { blocosCortados, situacoesDaConversa } from './corteDoPrompt';
import { semReguaDeFormatura, contextoTemporalV2 } from './regrasV2';
import { blocoElegibilidadeFormatura } from './elegibilidadeFormatura';
import { INSTRUCAO_ALUNO_PPG } from './evidenciaAlunoPpg';
import { INSTRUCAO_CURSOS_LIVRES_VENDA } from './cursosLivresVenda';
import { V2_EVENTOS } from './prompts-luna-v2';

const lead = (t: string): Msg => ({ role: 'user', content: t });
const ia = (t: string): Msg => ({ role: 'assistant', content: t });
const ferramenta = (saida: Record<string, unknown>): Msg => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: JSON.stringify(saida) }] });
const semAula = { temAula: false };

describe('situações da conversa: na dúvida, o bloco fica', () => {
  it('conversa comum de pós: os quatro blocos saem', () => {
    const s = situacoesDaConversa([lead('oi, quero saber da pós em clínica'), ia('legal, vc é formado em quê?'), lead('sou veterinária')], semAula);
    expect(s).toEqual({ eventos: false, cursosLivres: false, alunoPpg: false, estudante: false });
    expect(blocosCortados(s)).toEqual(['eventos', 'cursosLivres', 'alunoPpg', 'estudante']);
  });

  it('aula ou evento: pela campanha do lead ou por qualquer menção na conversa (inclusive nossa)', () => {
    expect(situacoesDaConversa([lead('oi')], { temAula: true }).eventos).toBe(true);
    expect(situacoesDaConversa([ia('te espero na aula hoje às 19h'), lead('ok')], semAula).eventos).toBe(true);
    expect(situacoesDaConversa([lead('vi a live de vocês')], semAula).eventos).toBe(true);
  });

  it('curso livre: o termo ou o produto', () => {
    expect(situacoesDaConversa([lead('vocês têm curso livre?')], semAula).cursosLivres).toBe(true);
    expect(situacoesDaConversa([lead('quero o cattle clinic')], semAula).cursosLivres).toBe(true);
    expect(situacoesDaConversa([lead('quero a pós')], semAula).cursosLivres).toBe(false);
  });

  it('aluno da PPG: qualquer menção a aluno ou matrícula', () => {
    expect(situacoesDaConversa([lead('já sou aluna de vocês')], semAula).alunoPpg).toBe(true);
    expect(situacoesDaConversa([lead('estou matriculado na turma 3')], semAula).alunoPpg).toBe(true);
  });

  it('quem ainda estuda: fala de estudar ou concluir, ou veredito da ferramenta', () => {
    for (const fala of ['ainda estou cursando', 'me formo em dezembro', 'tô no 8º semestre', 'termino a faculdade ano que vem', 'sou estudante']) {
      expect(situacoesDaConversa([lead(fala)], semAula).estudante, fala).toBe(true);
    }
    expect(situacoesDaConversa([lead('oi'), ferramenta({ output: 'PRECISA_DATA_CONCLUSAO' })], semAula).estudante).toBe(true);
    // Quem já se formou não precisa da régua; "ainda não me formei" precisa.
    expect(situacoesDaConversa([lead('sou veterinária, me formei em 2019')], semAula).estudante).toBe(false);
    expect(situacoesDaConversa([lead('ainda não me formei')], semAula).estudante).toBe(true);
  });

  it('o que NÓS dizemos não liga o bloco à toa (medido: "aulas ao vivo", "nossos alunos" mantinham quase tudo)', () => {
    const s = situacoesDaConversa([lead('quero saber da pós'), ia('a pós tem aulas ao vivo e nossos alunos têm acesso ao período de atendimento'), lead('legal')], semAula);
    expect(s).toEqual({ eventos: false, cursosLivres: false, alunoPpg: false, estudante: false });
    // "cannabis" sozinho é nome de pós, não de curso livre.
    expect(situacoesDaConversa([lead('quero a pós em cannabis medicinal')], semAula).cursosLivres).toBe(false);
    expect(situacoesDaConversa([lead('tem o curso de cannabis?')], semAula).cursosLivres).toBe(true);
  });
});

describe('régua de formatura sai do contexto da rodada', () => {
  const agora = new Date('2026-12-03T15:00:00Z');
  const regua = blocoElegibilidadeFormatura(agora);
  const contexto = `RELÓGIO\nlinha da agenda\n${regua}\n\nNOTA DO NOME`;

  it('tira a régua original e a da v2, e deixa o resto', () => {
    for (const c of [contexto, contextoTemporalV2(contexto, agora)]) {
      const sem = semReguaDeFormatura(c, agora);
      expect(sem).not.toContain('ELEGIBILIDADE DE QUEM AINDA CURSA');
      expect(sem).toContain('RELÓGIO');
      expect(sem).toContain('NOTA DO NOME');
      expect(sem.length).toBeLessThan(c.length - regua.length / 2);
    }
  });

  it('sem a régua no texto, devolve como veio', () => {
    expect(semReguaDeFormatura('RELÓGIO\nNOTA', agora)).toBe('RELÓGIO\nNOTA');
  });
});

describe('o pedido ao modelo com o corte', () => {
  it('sem o campo, tudo entra; com o campo, só o que a conversa tem', async () => {
    const { montarPedidoPrincipal } = await import('./agente');
    const base = { promptAgente: 'PERSONA', contextoTemporal: 'RELOGIO', messages: [lead('oi')], tools: [], conjunto: 'luna-v2' as const, comFicha: true };
    const textoDe = (p: { pedido: Record<string, any> }) => (p.pedido.system as { text: string }[]).map((b) => b.text).join('\n§\n');

    const cheio = montarPedidoPrincipal(base);
    expect(textoDe(cheio)).toContain(V2_EVENTOS);
    expect(textoDe(cheio)).toContain(INSTRUCAO_CURSOS_LIVRES_VENDA);
    expect(textoDe(cheio)).toContain(INSTRUCAO_ALUNO_PPG);

    const enxuto = montarPedidoPrincipal({ ...base, corte: { eventos: false, cursosLivres: false, alunoPpg: false, estudante: false } });
    expect(textoDe(enxuto)).not.toContain(V2_EVENTOS);
    expect(textoDe(enxuto)).not.toContain(INSTRUCAO_CURSOS_LIVRES_VENDA);
    expect(textoDe(enxuto)).not.toContain(INSTRUCAO_ALUNO_PPG);
    expect(textoDe(enxuto)).toContain('FATOS DO LEAD');
    // Os rótulos do Debug acompanham os blocos, um por um.
    expect(enxuto.origens.system).toHaveLength(enxuto.pedido.system.length);
    expect(cheio.origens.system).toHaveLength(cheio.pedido.system.length);
    // O último bloco segue sendo o do canal, com a marca de cache.
    expect(enxuto.pedido.system.at(-1).cache_control).toEqual({ type: 'ephemeral' });

    const comAssunto = montarPedidoPrincipal({ ...base, corte: { eventos: true, cursosLivres: true, alunoPpg: true, estudante: true } });
    expect(textoDe(comAssunto)).toBe(textoDe(cheio));
  });
});
