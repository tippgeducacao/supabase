// Trava (10/12/2026): o recontato (quem faltou à reunião) é atendido pelo motor por etapa do SDR Pós.
// Antes ele lia um prompt próprio e o código o tirava do prompt por etapa em seis pontos: cada melhoria do
// SDR Pós precisava ser lembrada duas vezes. O que fica próprio do recontato é só fato: o convite já foi
// feito (ele teve reunião marcada), o dossiê e a nota de retomada.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lerEtapa } from './etapa';
import type { Msg } from './historico';
import { voltaPorEtapa } from './promptPorEtapa';
import { V2_AGENTE_RECONTATO } from './prompts-luna-v2';
import { CHAVE_RECONTATO_POR_ETAPA, contextoDoRecontato, etapaDeQuemTeveReuniao, NOTA_RETOMADA } from './recontatoPorEtapa';

const so = (texto: string): Msg[] => [{ role: 'user', content: texto }];

describe('recontato por etapa: a etapa de quem já teve reunião marcada', () => {
  it('nunca é a abordagem: sem perguntas de carreira nem abertura da oferta', () => {
    expect(lerEtapa(so('oi'), { reuniaoMarcada: false }).etapa).toBe('abordagem');
    const l = lerEtapa(so('oi'), { reuniaoMarcada: false, reuniaoAnterior: true });
    expect(l).toMatchObject({ etapa: 'convite', convite: true, convite_de: ['reuniao_anterior'] });
  });

  it('o resto da leitura é o do SDR Pós: pediu horário vai para o agendamento; reunião de pé, reunião marcada', () => {
    expect(lerEtapa(so('consegue amanhã, que horas tem?'), { reuniaoMarcada: false, reuniaoAnterior: true }).etapa).toBe('agendamento');
    expect(lerEtapa(so('oi'), { reuniaoMarcada: true, reuniaoAnterior: true }).etapa).toBe('reuniao_marcada');
  });

  it('a SITUAÇÃO diz de onde veio o convite, e o bloco é o do convite', () => {
    const v = voltaPorEtapa(so('oi, tudo bem'), { reuniaoMarcada: false, cursoComArtigo: 'da pós', reuniaoAnterior: true });
    expect(v.checkpoint).toContain('Convite para a conversa com o monitor: feito antes desta conversa (ele já teve reunião marcada e não compareceu)');
    expect(v.bloco).toContain('## ETAPA: CONVITE');
    expect(v.bloco).not.toContain('perguntas de carreira');
  });

  it('a leitura do híbrido também não volta para a abordagem', () => {
    expect(etapaDeQuemTeveReuniao({ etapa: 'abordagem', convite: false })).toEqual({ etapa: 'convite', convite: true });
    expect(etapaDeQuemTeveReuniao({ etapa: 'agendamento', convite: true })).toEqual({ etapa: 'agendamento', convite: true });
  });
});

describe('recontato por etapa: o que entra no contexto', () => {
  it('a nota de retomada usa as frases do prompt de recontato, sem texto novo', () => {
    for (const frase of ['Você é o mesmo João, retomando uma reunião em que o lead não compareceu.', 'Reabra com leveza, sem cobrança nem culpa.',
      'Não repita abertura, pitch ou entrevista que já aconteceram.', 'Reunião passada não comprova reunião futura e o link dela não vale mais.']) {
      expect(NOTA_RETOMADA).toContain(frase);
      expect(V2_AGENTE_RECONTATO).toContain(frase);
    }
  });

  it('o dossiê vai junto quando existe', () => {
    expect(contextoDoRecontato('DOSSIÊ X')).toContain('DOSSIÊ X');
    expect(contextoDoRecontato('').trim()).toBe(NOTA_RETOMADA);
  });
});

describe('recontato por etapa: a ligação no motor', () => {
  const fonte = readFileSync(new URL('./index.ts', import.meta.url), 'utf8');
  it('só vale com a chave e com o prompt por etapa valendo para o lead; senão segue o prompt próprio', () => {
    expect(CHAVE_RECONTATO_POR_ETAPA).toBe('recontato_por_etapa');
    expect(fonte).toContain("if ((lead?.modo_recontato === true || falta) && conjuntoPrompt === 'luna-v2' && ctx.ficha && !ctx.semPosDefinida && !aulaDaCampanha) {");
    expect(fonte).toContain('for (const chave of [CHAVE_RECONTATO_POR_ETAPA, CHAVE_PROMPT_ENXUTO, CHAVE_PROMPT_POR_ETAPA]) {');
    expect(fonte).toContain("const persona = recontatoPorEtapa ? 'qualificador'");
  });

  it('nenhum ponto do motor tira o recontato do prompt por etapa quando a chave vale', () => {
    expect(fonte).not.toContain('lead?.modo_recontato !== true &&');
    expect(fonte.match(/pre\.lead\?\.modo_recontato === true && !pre\.recontatoPorEtapa/g)).toHaveLength(2);
    expect(fonte).toContain('const foraPorRecontato = lead?.modo_recontato === true && !preparo.recontatoPorEtapa;');
  });

  it('não refaz as perguntas de carreira do mapa e leva o dossiê', () => {
    expect(fonte).toContain("persona === 'qualificador' && !pre.recontatoPorEtapa && !ehCampanha");
    expect(fonte).toContain('contextoEfetivo += contextoDoRecontato(dossie);');
  });

  it('a chave nasce desligada', () => {
    const sql = readFileSync(new URL('../../migrations/20261210160000_sdr_recontato_por_etapa.sql', import.meta.url), 'utf8');
    expect(sql).toContain('recontato_por_etapa boolean not null default false');
  });
});
