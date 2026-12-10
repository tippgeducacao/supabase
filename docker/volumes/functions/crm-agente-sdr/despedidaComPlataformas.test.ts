import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CHAVE_DESPEDIDA_COM_PLATAFORMAS, comPlataformasNaDespedida, DESPEDIDA_COM_PLATAFORMAS,
  LINK_ACADEMY, LINK_CENTRAL_DE_TALENTOS,
} from './despedidaComPlataformas.ts';
import { respostaDoEncerramento, type Encerramento } from './encerramento.ts';
import { fracionarTextoDeterministico } from './fracionamentoTexto.ts';

// 09/12/2026 (Gustavo): "antes de encerrar nossa conversa, o acesso das nossas duas plataformas", no lugar de
// "agradeço sua preferência pelo Grupo PPG".
const desinteresse: Encerramento = { tool: 'pausa_ia', input: { tipo: 'nao_perturbe' } };
const incompativel: Encerramento = { tool: 'pausa_ia', input: { motivo: 'formação incompatível' } };
const formatura: Encerramento = { tool: 'agendar_retorno', input: { tipo: 'formatura' } };
const fonte = (arquivo: string) => readFileSync(new URL(arquivo, import.meta.url), 'utf8');

describe('despedida com as duas plataformas', () => {
  it('diz o que cada plataforma é e leva os dois endereços', () => {
    expect(DESPEDIDA_COM_PLATAFORMAS).toContain('antes de encerrar nossa conversa');
    // Cada link sozinho no seu balão (10/12/2026): junto do texto a prévia do site sai feia.
    expect(DESPEDIDA_COM_PLATAFORMAS).toContain(`central de vagas de emprego:\n\n${LINK_CENTRAL_DE_TALENTOS}\n\n`);
    expect(DESPEDIDA_COM_PLATAFORMAS.endsWith(`plataforma de cursos gratuitos:\n\n${LINK_ACADEMY}`)).toBe(true);
    expect(fracionarTextoDeterministico(DESPEDIDA_COM_PLATAFORMAS)).toEqual(expect.arrayContaining([LINK_CENTRAL_DE_TALENTOS, LINK_ACADEMY]));
    expect(LINK_CENTRAL_DE_TALENTOS).toBe('https://centraldetalentos.ppgvet.com.br/');
    expect(LINK_ACADEMY).toBe('https://academy.ppgvet.com.br/');
  });

  it('desinteresse: a frase "agradeço sua preferência" é trocada, não acompanhada', () => {
    for (const regrasV2 of [false, true]) {
      const antiga = respostaDoEncerramento(desinteresse, { regrasV2 })!;
      const r = comPlataformasNaDespedida(antiga, desinteresse, '', true);
      expect(r.anexou).toBe(true);
      expect(r.texto).not.toContain('agradeço sua preferência');
      expect(r.texto).toBe(`tranquilo. ${DESPEDIDA_COM_PLATAFORMAS}`);
    }
  });

  it('encerramento com motivo: a explicação fica e as plataformas vêm depois', () => {
    const explicacao = respostaDoEncerramento(incompativel, { posReprovada: 'Sanidade Avícola', formacao: 'reprovada' })!;
    const r = comPlataformasNaDespedida(explicacao, incompativel, '', true);
    expect(r.texto.startsWith(explicacao)).toBe(true);
    expect(r.texto.endsWith(DESPEDIDA_COM_PLATAFORMAS)).toBe(true);

    const estudante = respostaDoEncerramento(formatura)!;
    expect(comPlataformasNaDespedida(estudante, formatura, '', true).texto).toBe(`${estudante}\n\n${DESPEDIDA_COM_PLATAFORMAS}`);
  });

  it('não sai quando alguém do time assume, quando já foi mandada, sem encerramento ou com a chave desligada', () => {
    const fala = 'claro, já te passo pra alguém do time aqui.';
    expect(comPlataformasNaDespedida(fala, { tool: 'pausa_ia', input: { motivo: 'pediu atendente humano' } }, '', true)).toEqual({ texto: fala, anexou: false });
    expect(comPlataformasNaDespedida('só um momento, por favor.', { tool: 'pausa_ia', input: { tipo: 'sem_agenda' } }, '', true).anexou).toBe(false);
    expect(comPlataformasNaDespedida('tranquilo.', desinteresse, `antes: ${LINK_ACADEMY}`, true).anexou).toBe(false);
    expect(comPlataformasNaDespedida('tranquilo.', null, '', true).anexou).toBe(false);
    // Passagem para o time e retorno combinado não são despedida.
    expect(comPlataformasNaDespedida('beleza, já peço pro time.', { tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'quer trocar o dia' } }, '', true).anexou).toBe(false);
    expect(comPlataformasNaDespedida('combinado, te chamo na segunda.', { tool: 'agendar_retorno', input: { tipo: 'prazo' } }, '', true).anexou).toBe(false);
    expect(comPlataformasNaDespedida('tranquilo.', desinteresse, '', false)).toEqual({ texto: 'tranquilo.', anexou: false });
  });

  it('o motor aplica nas duas saídas de despedida, pela chave de ensaio', () => {
    const motor = fonte('./index.ts');
    expect(motor).toContain('chaveDeEnsaioLigada(supabase, CHAVE_DESPEDIDA_COM_PLATAFORMAS, telefone)');
    expect(motor.match(/comPlataformasNaDespedida\(/g)?.length).toBe(2);
    expect(CHAVE_DESPEDIDA_COM_PLATAFORMAS).toBe('despedida_com_plataformas');
    const migration = fonte('../../migrations/20261209230000_sdr_despedida_com_plataformas.sql');
    expect(migration).toContain('despedida_com_plataformas boolean not null default false');
    expect(migration).toContain('despedida_com_plataformas_telefones');
  });
});
