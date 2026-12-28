import { describe, expect, it } from 'vitest';
import * as PROMPTS from './prompts';
import { encerramentoDeclarado, incompativelSemFato, respostaDoEncerramento, toolConcluida } from './encerramento';

describe('resposta do encerramento confirmado', () => {
  it.each([
    ['nao_perturbe', '', 'agradeço sua preferência'],
    ['sem_graduacao', '', 'graduação completa'],
    ['pausa', 'pediu atendimento humano', 'alguém do time'],
    ['pausa', 'já é aluno', 'alguém do suporte'],
    ['pausa', 'quer remarcar a reunião', 'verificar isso'],
  ])('despedida específica de %s/%s', (tipo, motivo, trecho) => {
    expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo, motivo } })).toContain(trecho);
  });
  // 28/12/2026: "Liga 19:30" recebeu "já vou te ligar" às 15:16; quem pediu para não ligarem recebeu a mesma frase.
  it('ligação não tem frase pronta: a IA responde ao que a pessoa disse', () => {
    for (const motivo of ['Lead pediu ligação às 19h30', 'Lead pediu ligação', 'Lead não consegue atender telefone hoje e não quer ligações insistentes.']) {
      expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'pausa', motivo } })).toBeNull();
    }
    for (const [nome, texto] of Object.entries(PROMPTS)) if (typeof texto === 'string') expect(texto, nome).not.toMatch(/vou te ligar/i);
  });
  // 07/12/2026: sem graduação e trabalha na área. A IA para, alguém do time assume e nada de outro curso.
  it('sem graduação que trabalha na área: passa para o time, sem oferecer outro curso nem dizer adeus', () => {
    const texto = respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'sem_graduacao_na_area' } });
    expect(texto).toContain('graduação completa');
    expect(texto).toContain('alguém do time');
    expect(texto).not.toMatch(/extens|curso livre|nos procurar/i);
  });
  it('encerramento que a ferramenta executou e declarou vale como a pausa que ela fez', () => {
    const declarado = { tool: 'pausa_ia', input: { tipo: 'sem_graduacao_na_area', motivo: 'x' } };
    expect(encerramentoDeclarado({ output: 'SEM_GRADUACAO', status: 'pausado', encerramento: declarado })).toEqual(declarado);
    expect(encerramentoDeclarado({ output: 'APROVADO' })).toBeNull();
    expect(encerramentoDeclarado(undefined)).toBeNull();
    // Recusada ou com erro, a ferramenta não encerrou nada.
    expect(encerramentoDeclarado({ status: 'bloqueado', encerramento: declarado })).toBeNull();
    expect(encerramentoDeclarado({ status: 'erro', encerramento: declarado })).toBeNull();
  });
  it('formatura desfaz a expectativa de reunião e não inventa data', () => {
    const texto = respostaDoEncerramento({ tool: 'agendar_retorno', input: { tipo: 'formatura', meses: 14 } });
    expect(texto).toContain('não vou marcar a reunião agora');
    expect(texto).toContain('lato sensu');
    expect(texto).toContain('quando estiver mais perto de se formar');
    expect(texto).not.toMatch(/14|2026/);
  });
  it('retorno para análise e motivo desconhecido exigem resposta própria, sem chutar desinteresse', () => {
    expect(respostaDoEncerramento({ tool: 'agendar_retorno', input: { tipo: 'analise', dias: 2 } })).toBeNull();
    expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { motivo: 'não classificado' } })).toBeNull();
    expect(respostaDoEncerramento(null)).toBeNull();
  });
  it.each([
    undefined, { status: 'bloqueado' }, { status: 'erro' }, { ok: false },
    { resultado: 'Erro ao executar pausa_ia: conexão recusada' },
    { resultado: 'Não consegui agendar o retorno (falhou)' },
  ])('não confirma encerramento com falha %j', (output) => {
    expect(toolConcluida(output)).toBe(false);
  });
});

// Caso Regislaine (13/10/2026): formada em Gestão da Qualidade, com duas pós, pediu Sanidade Avícola,
// recusou a alternativa e recebeu "pede graduação completa compatível", como se não tivesse formação.
describe('despedida quando a pós pedida é exclusiva de médico veterinário', () => {
  const resultado = (extra: Record<string, unknown>) => ({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({
    output: 'A pós de Sanidade Avícola é exclusiva para Médicos Veterinários', compativel: false, pode_cursar: false,
    curso_solicitado: 'Sanidade Avícola', curso_alternativo: 'Gestão e Produção Avícola', curso_exclusivo_veterinario: true, ...extra }) }] });
  const pausa = { tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'Lead formada em Gestão da Qualidade, incompatível com Sanidade Avícola, e recusou a alternativa.' } };

  it('lê a pós exclusiva do último resultado da conferência', async () => {
    const { posExclusivaDaConversa } = await import('./encerramento');
    const historico = [
      { role: 'assistant', content: 'a pós de sanidade avícola é exclusiva para médicos veterinários.' },
      resultado({}),
      { role: 'user', content: 'Não gestão não' },
    ];
    expect(posExclusivaDaConversa(historico)).toBe('Sanidade Avícola');
    expect(posExclusivaDaConversa([resultado({ curso_solicitado: 'PÓS | SANIDADE AVÍCOLA' })])).toBe('SANIDADE AVÍCOLA');
    // A conferência mais recente decide: aprovado depois, ou reprovado numa pós aberta, não é este caso.
    expect(posExclusivaDaConversa([resultado({}), resultado({ pode_cursar: true, curso_exclusivo_veterinario: true })])).toBeNull();
    expect(posExclusivaDaConversa([resultado({}), resultado({ curso_exclusivo_veterinario: false, curso_solicitado: 'Produção de Suínos' })])).toBeNull();
    expect(posExclusivaDaConversa([{ role: 'user', content: [{ type: 'tool_result', content: 'texto solto' }] }])).toBeNull();
    expect(posExclusivaDaConversa(null)).toBeNull();
  });

  it('a despedida diz que a pós é exclusiva, sem falar em "graduação completa"', () => {
    const texto = respostaDoEncerramento(pausa, { posExclusiva: 'Sanidade Avícola' });
    expect(texto).toBe('a pós de sanidade avícola é exclusiva para médicos veterinários. fica à vontade pra nos procurar futuramente, vai ser um prazer te ajudar.');
  });

  it('sem pós exclusiva, ou em outro tipo de encerramento, nada muda', () => {
    expect(respostaDoEncerramento(pausa)).toContain('aceita algumas formações específicas, e a sua graduação não está entre elas');
    // 16/10/2026: pós reprovada que não é exclusiva de vet vai pelo nome.
    expect(respostaDoEncerramento(pausa, { posReprovada: 'Comportamento e Bem-estar Animal' }))
      .toBe('a pós de comportamento e bem-estar animal aceita algumas formações específicas, e a sua graduação não está entre elas. fica à vontade pra nos procurar futuramente, vai ser um prazer te ajudar.');
    expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'nao_perturbe' } }, { posExclusiva: 'Sanidade Avícola' })).toContain('agradeço sua preferência');
    expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'sem_graduacao' } }, { posExclusiva: 'Sanidade Avícola' })).toContain('quando concluir');
  });
});

describe('pausa para remarcar a reunião (caso Antônio)', () => {
  it('"mudar a reunião já agendada" é cancelamento/remarcação, não despedida', async () => {
    const { motivoDoEncerramento } = await import('./encerramento');
    expect(motivoDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'Lead pediu para mudar a reunião já agendada de 17h para 17h30' } })).toBe('cancelamento');
    expect(motivoDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'quer trocar o horário' } })).toBe('cancelamento');
  });
});

// 03/12/2026 (caso de 02/12): a lead tinha a formação APROVADA, a IA pausou com o motivo "informação não
// disponível no atendimento" e saiu "sua graduação não está entre as aceitas": "informação" contém "formação".
describe('despedida de formação incompatível só com o fato', () => {
  const pausaPorInformacao = { tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'Lead aceitou confirmar com o time se o conteúdo da pós aborda panificação, informação não disponível no atendimento.' } };
  const pausaIncompativel = { tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'Lead com formação incompatível' } };

  it('formação aprovada ou não conferida: a frase de incompatível não sai, a fala fica com o modelo', () => {
    expect(respostaDoEncerramento(pausaPorInformacao, { formacao: 'aprovada' })).toBeNull();
    expect(respostaDoEncerramento(pausaPorInformacao, { formacao: 'pendente' })).toBeNull();
    expect(respostaDoEncerramento(pausaIncompativel, { formacao: 'aprovada', posReprovada: 'Clínica' })).toBeNull();
    expect(incompativelSemFato(pausaPorInformacao, 'aprovada')).toBe(true);
  });

  it('formação reprovada na conversa: a despedida de incompatível sai como sempre', () => {
    expect(respostaDoEncerramento(pausaIncompativel, { formacao: 'reprovada' })).toContain('a sua graduação não está entre elas');
    expect(incompativelSemFato(pausaIncompativel, 'reprovada')).toBe(false);
  });

  it('os outros motivos não mudam, e quem não informa a formação segue como antes', () => {
    expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'nao_perturbe' } }, { formacao: 'aprovada' })).toContain('agradeço sua preferência');
    expect(respostaDoEncerramento({ tool: 'pausa_ia', input: { tipo: 'pausa', motivo: 'quer falar com um humano' } }, { formacao: 'pendente' })).toContain('alguém do time');
    expect(respostaDoEncerramento(pausaIncompativel)).toContain('a sua graduação não está entre elas');
  });
});
