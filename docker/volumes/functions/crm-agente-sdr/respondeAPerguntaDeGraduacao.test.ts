// Trava da 3ª entrega do dono único da formação (situacaoDaFormacao.ts, 15/12/2026): "não tem graduação" vale como
// resposta a uma pergunta nossa de graduação, não por lista de frases.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Msg } from './historico';
import { MARCADOR_ATENDIMENTO_HUMANO, MARCADOR_FOLLOWUP } from './historico';
import { faltaPerguntarAGraduacao, objecaoSemArgumento, respondeAPerguntaDeGraduacao } from './situacaoDaFormacao';
import { PERGUNTA_TER_GRADUACAO } from './avaliacaoPelaFicha';

const ia = (t: string): Msg => ({ role: 'assistant', content: [{ type: 'text', text: t }] } as any);
const lead = (t: string): Msg => ({ role: 'user', content: t });
const PERGUNTA = 'Pra eu fechar o agendamento da reunião das 14h30 de hoje, só me confirma: qual é a sua graduação, e vc já se formou?';

describe('respondeAPerguntaDeGraduacao', () => {
  it('caso de 15/12: as frases que a lista barrava valem quando respondem à pergunta', () => {
    for (const fala of ['Não\nNunca nem comecei a faculdade', 'Não fiz faculdade', 'não tenho faculdade', 'Isso, nunca fiz e não estou fazendo', 'Não, nunca', 'só o ensino médio mesmo']) {
      expect(respondeAPerguntaDeGraduacao([lead('Oi'), ia(PERGUNTA), lead(fala)]), fala).toBe(true);
    }
  });

  it('caso de 12/09 (o erro que criou a lista): "nenhuma" sobre a área de atuação continua barrado', () => {
    expect(respondeAPerguntaDeGraduacao([ia('Em qual área vc atua hoje?'), lead('Nenhuma')])).toBe(false);
    expect(respondeAPerguntaDeGraduacao([ia('Vc já tem alguma pós-graduação ou seria a sua primeira?'), lead('Nenhuma')])).toBe(false);
  });

  it('declaração solta, sem pergunta nossa de graduação, não vale: a IA pergunta uma vez', () => {
    expect(respondeAPerguntaDeGraduacao([ia('Tenho hoje às 15h ou 18h30. Qual fica melhor pra vc?'), lead('Nunca nem comecei a faculdade')])).toBe(false);
    const retorno = faltaPerguntarAGraduacao('t1');
    expect(retorno).toMatchObject({ status: 'bloqueado', codigo: 'SEM_EVIDENCIA_SEM_GRADUACAO', pergunta: PERGUNTA_TER_GRADUACAO });
    expect(String(retorno.instrucao)).toContain(PERGUNTA_TER_GRADUACAO);
  });

  it('a pergunta pode não ser a última mensagem da leva nossa', () => {
    expect(respondeAPerguntaDeGraduacao([lead('Oi'), ia('Vc chegou a cursar alguma graduação?'), ia('Tenho hoje às 15h ou 18h30. Qual fica melhor pra vc?'), lead('Não')])).toBe(true);
    // Mas a pergunta de uma leva ANTERIOR, que ele já respondeu, não vale para a fala de agora.
    expect(respondeAPerguntaDeGraduacao([ia(PERGUNTA), lead('Sou formado em Zootecnia'), ia('Em qual área vc atua?'), lead('Nenhuma')])).toBe(false);
  });

  it('vale a mensagem que ele citou ao responder', () => {
    const citada = `[Em resposta à mensagem: "${PERGUNTA}"] Não tenho`;
    expect(respondeAPerguntaDeGraduacao([ia(PERGUNTA), lead('Ok'), ia('Certo.'), lead(citada)])).toBe(true);
  });

  it('pergunta do vendedor não conta; resultado de ferramenta e marcador do follow-up não interrompem', () => {
    expect(respondeAPerguntaDeGraduacao([ia(`${MARCADOR_ATENDIMENTO_HUMANO} vc é formado?`), lead('Não')])).toBe(false);
    const comFerramenta: Msg[] = [ia(PERGUNTA), lead('Nunca fiz faculdade'),
      { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'atualizar_dados_lead', input: {} }] } as any,
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{}' }] } as any];
    expect(respondeAPerguntaDeGraduacao(comFerramenta)).toBe(true);
    expect(respondeAPerguntaDeGraduacao([lead('Oi'), { role: 'user', content: MARCADOR_FOLLOWUP }, ia('Vc chegou a cursar alguma graduação?'), lead('nunca')])).toBe(true);
  });

  it('quem já tinha dito outra coisa só muda respondendo à pergunta direta', () => {
    expect(respondeAPerguntaDeGraduacao([ia(PERGUNTA), lead('Não')], { soTerGraduacao: true })).toBe(false);
    expect(respondeAPerguntaDeGraduacao([ia('Vc chegou a cursar alguma graduação?'), lead('Não')], { soTerGraduacao: true })).toBe(true);
  });

  it('sem fala do lead ou sem histórico: não vale', () => {
    expect(respondeAPerguntaDeGraduacao([])).toBe(false);
    expect(respondeAPerguntaDeGraduacao([ia(PERGUNTA)])).toBe(false);
  });
});

describe('o agente do WhatsApp usa a regra nova com a chave', () => {
  const fonte = readFileSync(join(__dirname, 'tools.ts'), 'utf8');

  it('a guarda do encerramento e da verificação decide pela resposta à pergunta; a lista de frases saiu', () => {
    const guarda = fonte.slice(fonte.indexOf('async function semGraduacaoComprovada('));
    expect(guarda.indexOf('respondeAPerguntaDeGraduacao(')).toBeGreaterThan(0);
    expect(fonte).not.toContain('avaliarEvidenciaSemGraduacao');
    expect(fonte).not.toContain('bloqueioSemEvidenciaGraduacao');
  });

  it('o encerramento anota "sem graduação" na ficha, sem depender de o modelo ter anotado', () => {
    const pausa = fonte.slice(fonte.indexOf('async function pausaIa('), fonte.indexOf('// ── agendar_retorno'));
    expect(pausa).toMatch(/aplicarColetaNaJornada\(j, \{ graduacao_concluida: 'nao' \}\)/);
    expect(pausa).toContain('faltaPerguntarAGraduacao(toolUseId)');
  });

  it('o registro de dados não anota "nao" fora da resposta a uma pergunta de graduação', () => {
    const registro = fonte.slice(fonte.indexOf('async function atualizarDadosLead('));
    expect(registro).toMatch(/=== 'nao' && ctx\.ficha\s*\n\s*&& await donoUnicoDaFormacao\(supabase, ctx\) && !\(await semGraduacaoComprovada\(supabase, ctx\)\)/);
    expect(registro).toContain('input = { ...input, graduacao_concluida: undefined };');
  });
});

describe('objeção de quem não pode fazer a pós não recebe argumento de oferta', () => {
  it('caso de 15/12: adiamento de quem não tem graduação ou ainda estuda volta sem argumento', () => {
    for (const situacao of ['sem_graduacao', 'estudante', 'nao_aceita'] as const) {
      const r = objecaoSemArgumento(situacao, 'objecao_adiamento');
      expect(r, situacao).toMatchObject({ resposta_objecao: 'SEM_ARGUMENTO_PELA_FORMACAO', situacao_da_formacao: situacao });
      expect(String(r?.instrucao)).toContain('Não use argumento de oferta, prazo ou condição');
    }
    expect(String(objecaoSemArgumento('sem_graduacao', 'objecao_financeira')?.instrucao)).toContain('pausa_ia tipo=sem_graduacao');
    expect(objecaoSemArgumento('estudante', 'adiamento_com_prazo')).not.toBeNull();
    expect(objecaoSemArgumento('sem_graduacao', 'outra_pos_cursando')).not.toBeNull();
  });

  it('formação aprovada ou ainda não conferida segue com o argumento; pergunta de fato segue para todos', () => {
    expect(objecaoSemArgumento('aprovada', 'objecao_adiamento')).toBeNull();
    expect(objecaoSemArgumento('nao_conferida', 'objecao_tempo')).toBeNull();
    expect(objecaoSemArgumento('sem_graduacao', 'pergunta_modalidade')).toBeNull();
    expect(objecaoSemArgumento('estudante', 'pergunta_duracao')).toBeNull();
  });

  it('a ferramenta de objeções pergunta a situação antes de qualquer argumento', () => {
    const fonte = readFileSync(join(__dirname, 'tools.ts'), 'utf8');
    const consulta = fonte.slice(fonte.indexOf('async function consultaObjecoes('));
    const guarda = consulta.indexOf('objecaoSemArgumento(situacaoDaFormacao(');
    expect(guarda).toBeGreaterThan(0);
    expect(guarda).toBeLessThan(consulta.indexOf('if (ehOutraPos(tipoLido))'));
  });
});
