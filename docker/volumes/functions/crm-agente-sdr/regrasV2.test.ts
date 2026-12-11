// Regras v2 (01/12/2026, chave regras_v2): o que o código procura no texto da v2, a forma das ferramentas,
// o contrato, a chave, a parcela do P5b e os textos de rodada. A v1 tem os testes dela, intactos.
import { describe, expect, it, vi } from 'vitest';
// saida.ts (via regrasDaRodada) lê Deno.env ao carregar: ambiente sintético, sem chave nem rede.
vi.hoisted(() => { (globalThis as Record<string, unknown>).Deno ??= { env: { get: () => '' } }; });
import { blocosDoPrompt } from './conjuntoPrompt';
import { renderPrompt, blocoConviteAgenda, montarContextoTemporal } from './contexto';
import { conferirContratoInstrucoes } from './contratoInstrucoes';
import { FERRAMENTAS, FERRAMENTAS_POR_AGENTE } from './tools-luna';
import { comDescricaoV2 } from './tools-luna-v2';
import { comGanchoDoLote, cursoDaConversa, secaoGanchoLote, TITULO_SECAO_GANCHO } from './ganchoLote';
import { comPassoDoMapa } from './aberturaMapa';
import { MARCADOR_MENSAGEM_LEAD_PAUSA } from './memoriaHumana';
import { avaliarFicha, montarBlocoFicha, SCRIPT_ANTES_DO_CRONOGRAMA } from './fichaAtendimento';
import { NOME_TOOL_RESPOSTA } from './canalResposta';
import { varsComMarcadores } from './prefixoFixo';
import { AGENTE_AULA, montarVarsAula } from './prompts-aula';
import { AGENTE_RECONTATO } from './prompts-recontato';
import { AGENTE_CAMPANHA_DIRETA } from './prompts-campanha-direta';
import { agendaSemOferta, CHAVE_REGRAS_V2, conjuntoDaRodada, contextoTemporalV2, correcaoDaAgendaSemOferta, correcaoDaEspera, correcaoDoRebateSemHorario, entradaSemParcela, rebateSemHorario, soEsperaOLead, textoDaMensagem } from './regrasV2';
import { CTA_VIU_VALOR, RESPOSTA_ROTINA_ESTUDO, RESPOSTA_SEM_DINHEIRO, RESPOSTA_VIU_VALOR, RESPOSTA_VIU_VALOR_V2, respostaAprovadaV2 } from './objecoesAprovadas';
import { resumoParaVendedor } from './resumoParaVendedor';
import { instrucaoPosPausa } from './regrasDaRodada';
import { respostaDoEncerramento } from './encerramento';
import { blocoElegibilidadeFormatura } from './elegibilidadeFormatura';

const v1 = blocosDoPrompt('luna');
const v2 = blocosDoPrompt('luna-v2');
const AULA = { titulo: 'Cannabis na clínica', tema: 'uso clínico', inicio_em: '2030-01-10T22:00:00Z', link: 'https://youtu.be/x',
  certificado_link: null, certificado_instrucoes: null, monitor_nome: 'Ana', curso_nome: 'PÓS | CANNABIS MEDICINAL VETERINÁRIA' };
const vars = (curso = 'MBA GESTÃO DA PECUÁRIA LEITEIRA', nome = 'Gustavo') => ({
  ...montarVarsAula(AULA), nome, curso_interesse_original: curso, pergunta_formacao: 'qual é a sua graduação?', curso_com_artigo: cursoDaConversa(curso),
});
const personasV2 = {
  agente_validacao: v2.validacao, agente_qualificador: v2.qualificador, agente_aula: v2.aula!,
  agente_recontato: v2.recontato!, agente_campanha_direta: v2.campanha!,
};
const toolsV2 = (agente: string) => FERRAMENTAS_POR_AGENTE[agente].map((a) => comDescricaoV2(FERRAMENTAS[a], agente));
const forma = (t: unknown) => JSON.parse(JSON.stringify(t, (k, v) => (k === 'description' ? undefined : v)));
const textosFixos = (agente: string) => [personasV2[agente as keyof typeof personasV2], v2.memoriaHumana, v2.fatosDoLead, v2.disponibilidade,
  v2.eventos, agente === 'agente_aula' ? v2.instrucaoAula! : v2.ficha, v2.voz, v2.canalResposta];

describe('regras v2: a v1 não muda', () => {
  it("'luna' continua sem as personas da v2 (index.ts usa AGENTE_AULA/RECONTATO/CAMPANHA de sempre)", () => {
    expect(v1.aula ?? v1.recontato ?? v1.campanha ?? v1.instrucaoAula).toBeUndefined();
    expect(v2.validacao).not.toBe(v1.validacao);
  });
});

describe('regras v2: o que o código procura no texto', () => {
  it('âncoras: ficha, marcador da pausa, canal e o título do gancho nas 4 personas de venda', () => {
    expect(v2.ficha).toContain(SCRIPT_ANTES_DO_CRONOGRAMA);
    expect(v2.memoriaHumana).toContain(MARCADOR_MENSAGEM_LEAD_PAUSA);
    expect(v2.canalResposta).toContain(NOME_TOOL_RESPOSTA);
    for (const p of [v2.validacao, v2.qualificador, v2.recontato!, v2.campanha!]) {
      expect(p.split(TITULO_SECAO_GANCHO).length - 1).toBe(1);
    }
  });

  it('a abertura pelo mapa (aberturaMapa.ts) reconhece o passo 1 da v2', () => {
    const r = comPassoDoMapa(renderPrompt(v2.validacao, vars()));
    expect(r.trocou).toBe(true);
    expect(r.prompt).toContain('nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 do MBA em gestão da pecuária leiteira, antes do reajuste de janeiro');
  });

  it('P6: o gancho da oferta não é colado no recontato nem na campanha (nem em nenhuma persona da v2)', () => {
    const gancho = secaoGanchoLote({ nome: 'Gustavo', curso: 'x' }).split('\n')[1];
    // A aula nunca passa por comGanchoDoLote (index.ts: só com !aulaPiloto); as outras 4 já trazem o título.
    for (const [nome, p] of Object.entries(personasV2).filter(([n]) => n !== 'agente_aula')) {
      const texto = renderPrompt(p, vars());
      const r = comGanchoDoLote(texto, { nome: 'Gustavo', curso: 'x' });
      expect(r.prompt, nome).toBe(texto);
      expect(r.prompt, nome).not.toContain(gancho);
    }
    // a v1 continua recebendo a seção no recontato e na campanha
    expect(comGanchoDoLote(renderPrompt(AGENTE_RECONTATO, vars()), { nome: 'G', curso: 'x' }).prompt).toContain(TITULO_SECAO_GANCHO);
    expect(comGanchoDoLote(renderPrompt(AGENTE_CAMPANHA_DIRETA, vars()), { nome: 'G', curso: 'x' }).prompt).toContain(TITULO_SECAO_GANCHO);
  });

  it('toda variável tem valor e o texto fixo é igual para dois leads (cache_prefixo_fixo)', () => {
    for (const [nome, p] of Object.entries(personasV2)) {
      expect(renderPrompt(p, vars()).match(/\{\{\s*\$json\.\w+\s*\}\}/g), nome).toBeNull();
      if (nome === 'agente_aula') continue; // a aula leva os dados da aula, como na v1
      expect(renderPrompt(p, varsComMarcadores(vars('PÓS | NUTRIÇÃO', 'Ana'))), nome).toBe(renderPrompt(p, varsComMarcadores(vars())));
    }
  });

  it('P5/P6: sem "condição especial", "secretaria" nem "fico à disposição" fora da lista do Nunca', () => {
    const tudo = [...Object.values(personasV2), v2.memoriaHumana, v2.fatosDoLead, v2.disponibilidade, v2.eventos, v2.ficha, v2.instrucaoAula!,
      v2.canalResposta, ...Object.keys(FERRAMENTAS_POR_AGENTE).map((a) => JSON.stringify(toolsV2(a)))].join('\n');
    expect(tudo).not.toMatch(/condição especial|secretaria|fico à disposição|material só se/i);
    expect(v2.voz.match(/fico à disposição/g)).toHaveLength(1);
    expect(v2.voz).toMatch(/Nunca: [^\n]*"fico à disposição"/);
  });

  it('P1: a ordem de quem vence aparece uma vez no topo de cada persona, e nenhuma frase manda arbitrar com a descrição', () => {
    for (const [nome, p] of Object.entries(personasV2)) {
      expect(p.startsWith('## COMO DECIDIR'), nome).toBe(true);
      expect(textosFixos(nome).join('\n').match(/## COMO DECIDIR/g), nome).toHaveLength(1);
      expect(p, nome).not.toMatch(/descrição antiga sugerir/);
    }
  });

  it('P8: a aula tem uma pergunta de conexão e nenhuma regra morta (regra de ouro nº 5, CONVITE DE AGENDA)', () => {
    const aula = [v2.aula!, v2.instrucaoAula!].join('\n');
    expect(aula).not.toMatch(/Regra de ouro|CONVITE DE AGENDA|o que te chamou a atenção nessa aula e você já conhece|qual a sua formação\?"/);
    expect(aula.match(/e me conta, com o que vc trabalha hoje\?/g)).toHaveLength(1);
  });
});

describe('regras v2: ferramentas', () => {
  it('a forma (nome, parâmetros, tipos, enums, obrigatórios) é a mesma da v1 em cada persona', () => {
    for (const [agente, apelidos] of Object.entries(FERRAMENTAS_POR_AGENTE)) {
      expect(toolsV2(agente).map(forma), agente).toEqual(apelidos.map((a) => forma(FERRAMENTAS[a])));
    }
  });

  it('toda ferramenta e todo parâmetro têm descrição; o portfólio só na aula', () => {
    for (const agente of Object.keys(FERRAMENTAS_POR_AGENTE)) {
      for (const t of toolsV2(agente)) {
        expect(t.description.trim(), `${agente} ${t.name}`).not.toBe('');
        for (const [p, d] of Object.entries(t.parameters.properties ?? {})) expect(String(d.description ?? ''), `${agente} ${t.name}.${p}`).not.toBe('');
      }
    }
    const conteudo = (agente: string) => String(toolsV2(agente).find((t) => t.name === 'envia_informacoes')!.parameters.properties!.conteudo.description);
    expect(conteudo('agente_aula')).toContain('portfolio');
    expect(conteudo('agente_validacao')).not.toContain('portfolio');
  });

  it.each(Object.keys(personasV2))('contrato %s: sem função ausente, sem função duplicada, sem parágrafo repetido', (agente) => {
    const nomes = [...Object.values(FERRAMENTAS).map((t) => t.name), 'responder_ao_cliente'];
    const tools = [...toolsV2(agente), { name: 'responder_ao_cliente' }];
    const descricoes = toolsV2(agente).flatMap((t) => [t.description, ...Object.values(t.parameters.properties ?? {}).map((d) => String(d.description ?? ''))]);
    const contrato = conferirContratoInstrucoes([...textosFixos(agente), ...descricoes], tools, nomes);
    expect(contrato.referenciasAusentes).toEqual([]);
    expect(contrato.ferramentasDuplicadas).toEqual([]);
    expect(contrato.paragrafosDuplicados).toEqual([]);
  });

  it('meta: a v2 é menor que a v1 em cada persona (texto fixo + ferramentas)', () => {
    const v1Persona: Record<string, string> = {
      agente_validacao: v1.validacao, agente_qualificador: v1.qualificador, agente_aula: AGENTE_AULA,
      agente_recontato: AGENTE_RECONTATO, agente_campanha_direta: AGENTE_CAMPANHA_DIRETA,
    };
    for (const agente of Object.keys(personasV2)) {
      const antes = [v1Persona[agente], v1.memoriaHumana, v1.fatosDoLead, v1.disponibilidade, v1.eventos, v1.ficha, v1.voz, v1.canalResposta].join('').length
        + JSON.stringify(FERRAMENTAS_POR_AGENTE[agente].map((a) => FERRAMENTAS[a])).length;
      const depois = textosFixos(agente).join('').length + JSON.stringify(toolsV2(agente)).length;
      expect(depois, agente).toBeLessThan(antes);
    }
  });
});

describe('regras v2: chave', () => {
  const banco = (linha: Record<string, unknown> | null, erro = false) => ({
    from: (tabela: string) => {
      expect(tabela).toBe('crm_agente_sdr_config');
      return { select: (colunas: string) => {
        expect(colunas).toBe(`${CHAVE_REGRAS_V2}, ${CHAVE_REGRAS_V2}_telefones`);
        return { eq: () => ({ maybeSingle: async () => (erro ? { data: null, error: { message: 'x' } } : { data: linha, error: null }) }) };
      } };
    },
  });
  it("desligada, sem linha ou com erro: 'luna' (produção de hoje)", async () => {
    expect(await conjuntoDaRodada(banco({ regras_v2: false, regras_v2_telefones: [] }), '5545999990000')).toBe('luna');
    expect(await conjuntoDaRodada(banco(null), '5545999990000')).toBe('luna');
    expect(await conjuntoDaRodada(banco(null, true), '5545999990000')).toBe('luna');
  });
  it("ligada para todos, ou o telefone na lista (últimos 8 dígitos): 'luna-v2'", async () => {
    expect(await conjuntoDaRodada(banco({ regras_v2: true, regras_v2_telefones: [] }), '5545999990000')).toBe('luna-v2');
    expect(await conjuntoDaRodada(banco({ regras_v2: false, regras_v2_telefones: ['+55 45 9999-0000'] }), '554599990000')).toBe('luna-v2');
    expect(await conjuntoDaRodada(banco({ regras_v2: false, regras_v2_telefones: ['5545999991111'] }), '5545999990000')).toBe('luna');
  });
});

describe('regras v2: objeções aprovadas (P3, P5b)', () => {
  it('as três respostas valem; "achou caro" fecha chamando para a reunião, sem número e sem perguntar a parcela', () => {
    expect(respostaAprovadaV2('achei o valor salgado', 'objecao_financeira', false)).toBe(RESPOSTA_VIU_VALOR_V2);
    expect(RESPOSTA_VIU_VALOR_V2.startsWith(RESPOSTA_VIU_VALOR.replace(' quer ver se ela cabe pra vc?', ''))).toBe(true);
    expect(RESPOSTA_VIU_VALOR_V2.endsWith(CTA_VIU_VALOR)).toBe(true);
    // 04/12/2026: o SDR não negocia preço. Nenhuma resposta pergunta quanto o lead pode pagar.
    expect(RESPOSTA_VIU_VALOR_V2).not.toMatch(/valor de parcela|quanto (?:vc|você) (?:pode|consegue) pagar/i);
    expect(CTA_VIU_VALOR).toMatch(/reunião/);
    expect(respostaAprovadaV2('tô sem condições agora', 'objecao_financeira', true)).toBe(RESPOSTA_SEM_DINHEIRO);
    expect(respostaAprovadaV2('já faço outra pós', 'objecao_duvida', false)).toBe(RESPOSTA_ROTINA_ESTUDO);
    expect(respostaAprovadaV2('tô na correria', 'objecao_tempo', false)).toBeNull();
    expect(RESPOSTA_VIU_VALOR_V2.replace('valor de 2026', '')).not.toMatch(/R\$|\d{3,}/);
  });
});

describe('regras v2: a parcela não é perguntada nem lida (04/12/2026)', () => {
  it('o Resumo da IA do vendedor não traz parcela, mesmo com dado antigo na jornada', () => {
    const jornada = { parcela_desejada: { valor: 'R$ 300', em: '2026-12-01T12:00:00Z' } };
    expect(resumoParaVendedor({ jornada } as any).observacoes ?? '').not.toContain('300');
    const entrada = { cadastro: null, jornada, inicioRodada: '2026-12-01T12:00:00Z' };
    expect(montarBlocoFicha(entrada, avaliarFicha(entrada))).not.toContain('300');
  });
  it('texto da última fala da IA: string, blocos ou responder_ao_cliente', () => {
    expect(textoDaMensagem({ content: 'oi' })).toBe('oi');
    expect(textoDaMensagem({ content: [{ type: 'tool_use', name: 'responder_ao_cliente', input: { mensagem: CTA_VIU_VALOR } }] })).toContain('reunião');
  });
});

describe('regras v2: textos de rodada', () => {
  it('P6: despedida e instrução pós-pausa sem "fico à disposição"; v1 igual', () => {
    expect(instrucaoPosPausa(false, true)).not.toContain('fico à disposição');
    expect(instrucaoPosPausa(false)).toContain('fico à disposição');
    const desinteresse = { tool: 'pausa_ia', input: { tipo: 'nao_perturbe', motivo: 'Lead demonstrou desinteresse total' } };
    expect(respostaDoEncerramento(desinteresse, { regrasV2: true })).toBe('tranquilo, agradeço sua preferência pelo Grupo PPG.');
    expect(respostaDoEncerramento(desinteresse)).toContain('fico à disposição');
  });
  it('P6: o bloco CONVITE DE AGENDA da v2 só traz as frases; a regra fica no prompt', () => {
    expect(blocoConviteAgenda(undefined, [], true)).not.toContain('Com a compatibilidade APROVADA');
    expect(blocoConviteAgenda(undefined, [])).toContain('Com a compatibilidade APROVADA');
  });
  it('C10: na v2 o contexto temporal deixa responder "dá sim" quando ele pergunta', () => {
    const agora = new Date();
    const original = montarContextoTemporal();
    const ajustado = contextoTemporalV2(original, agora);
    expect(original).toContain(blocoElegibilidadeFormatura(agora));
    expect(ajustado).not.toBe(original);
    expect(ajustado).not.toContain('inclusive quando ele mesmo puxa o');
    expect(ajustado).toContain('"dá sim"');
  });
});


describe('DADOS COLETADOS da aula piloto (revisão de 01/12)', () => {
  it('a parcela que o lead disse não vai para a IA; o resto da jornada fica', () => {
    const entrada = { cadastro: 'x', jornada: { coleta: { formacao: 'vet' }, parcela_desejada: { valor: 'R$ 300', em: 'agora' } } };
    const limpa = entradaSemParcela(entrada);
    expect(JSON.stringify(limpa)).not.toContain('R$ 300');
    expect(limpa.jornada).toEqual({ coleta: { formacao: 'vet' } });
    expect(entrada.jornada.parcela_desejada.valor).toBe('R$ 300');
    expect(entradaSemParcela({ jornada: null })).toEqual({ jornada: null });
  });
});

describe('regras v2: trava da fala que só espera o lead (ensaio de 01/12)', () => {
  it('pega as falas do ensaio que desistiram na 1ª objeção', () => {
    for (const t of [
      'tranquilo, pode ver com calma. aguardo seu contato por aqui.',
      'bom dia, tudo bem também. desculpa pela insistência.  tranquilo, avalie com calma. aguardo seu contato quando vc decidir.',
      'tranquilo, cileide. dá uma olhada com calma. obrigada pelo retorno.',
      'bom dia. o valor integral fica no cronograma da pós em sanidade avícola. pode me chamar quando conseguir avaliar.',
      'oi, tudo bem sim. tranquilo, respeito sua decisão. obrigada por avisar.',
    ]) expect(soEsperaOLead(t), t).toBe(true);
  });
  it('não pega fala com pergunta, rebate ou confirmação de reunião', () => {
    for (const t of [
      'tranquilo, pode olhar com calma. o que vc quer ver melhor: a rotina ou o investimento?',
      'entendo o momento. a condição com o valor de 2026 tem parcelamento mais leve. tenho 18h ou 19h, qual fica melhor?',
      'fechou então, te aguardamos amanhã. bom trabalho',
      'te enviei o cronograma da pós por aqui, com os professores, os módulos e o valor integral.',
    ]) expect(soEsperaOLead(t), t).toBe(false);
  });
  it('a correção é interna e leva o texto barrado', () => {
    const c = correcaoDaEspera('aguardo seu contato.');
    expect(c.startsWith('[CORRECAO_INTERNA_AUTO_IGNORE]')).toBe(true);
    expect(c).toContain('aguardo seu contato.');
  });
});

describe('regras v2: rebate sem horário (2ª rodada do ensaio, 01/12)', () => {
  const tool = (o: unknown) => ({ role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: 't', content: JSON.stringify(o) }] });
  const lead = (t: string) => ({ role: 'user' as const, content: t });
  const usou = { role: 'assistant' as const, content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }] };
  const objecao = tool({ resposta_objecao: 'paulo, entendo o momento. ... quer ver se ela cabe pra vc?' });
  const aprovado = tool({ compativel: true, pode_cursar: true });
  const semHorario = 'tranquilo. a condição com o valor de 2026 tem parcelamento mais leve. quer ver se ela cabe pra vc?';

  it('barra rebate desta rodada, com APROVADO e sem horário', () => {
    expect(rebateSemHorario(semHorario, [lead('agora não tenho dinheiro'), usou, objecao, usou, aprovado])).toBe(true);
  });
  it('passa com horário, período, sem APROVADO ou sem rebate nesta rodada', () => {
    const h = [lead('agora não tenho dinheiro'), usou, objecao, usou, aprovado];
    expect(rebateSemHorario('... tenho 18h ou 19h. qual fica melhor?', h)).toBe(false);
    expect(rebateSemHorario('... fica melhor de manhã ou à tarde?', h)).toBe(false);
    // O convite de "achou caro" sem horário, com APROVADO, é barrado como qualquer rebate: a rodada leva os horários.
    expect(rebateSemHorario(`... ${CTA_VIU_VALOR}`, h)).toBe(true);
    expect(rebateSemHorario(semHorario, [lead('agora não tenho dinheiro'), usou, objecao])).toBe(false);
    expect(rebateSemHorario(semHorario, [lead('sem dinheiro'), usou, objecao, usou, aprovado, lead('e é online?')])).toBe(false);
  });
  it('resposta aprovada que não fecha em convite não é barrada (10/12/2026: "vamos deixar pro ano que vem")', () => {
    const combinado = 'combinado, sem pressa. quer que eu te chame quando abrir a próxima turma?';
    for (const origem_cta of ['pergunta_da_linha', 'despedida', 'sem_cta_reuniao_marcada', 'horarios_no_audio']) {
      const h = [lead('vamos deixar pro ano que vem'), usou, tool({ resposta_objecao: combinado, origem_cta }), usou, aprovado];
      expect(rebateSemHorario(combinado, h)).toBe(false);
    }
    const convite = [lead('tá caro'), usou, tool({ resposta_objecao: semHorario, origem_cta: 'da_objecao' }), usou, aprovado];
    expect(rebateSemHorario(semHorario, convite)).toBe(true);
  });
  it('a correção interna não conta como fala do lead', () => {
    const h = [lead('agora não tenho dinheiro'), usou, objecao, usou, aprovado, lead(correcaoDaEspera('aguardo seu contato'))];
    expect(rebateSemHorario(semHorario, h)).toBe(true);
    expect(correcaoDoRebateSemHorario(semHorario).startsWith('[CORRECAO_INTERNA_AUTO_IGNORE]')).toBe(true);
  });
});

// 02/12/2026: em novembro, 159 de 660 leads APROVADOS com horário devolvido pela agenda ficaram sem horário na
// fala (108 deles logo depois do cronograma). A regra vale pelo ESTADO da rodada, não pelo tipo de fala.
describe('regras v2: agenda consultada, horário na fala (conflito K2)', () => {
  const tool = (o: unknown) => ({ role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: 't', content: typeof o === 'string' ? o : JSON.stringify(o) }] });
  const lead = (t: string) => ({ role: 'user' as const, content: t });
  const usou = { role: 'assistant' as const, content: [{ type: 'tool_use', id: 't', name: 'x', input: {} }] };
  const aprovado = tool({ compativel: true, pode_cursar: true });
  const agenda = tool({ resultado: 'Horários disponíveis para a conversa com o monitor (Brasília):\n- 15h30 de terça-feira',
    slots_raw: [{ data: '2030-01-08', horario: '15:30', vendedor_id: 'v1' }] });
  const agendaSemVaga = tool({ resultado: 'Nenhum horário disponível para a conversa com o monitor no período solicitado.', slots_raw: [] });
  const semHorario = 'te enviei o cronograma da pós por aqui. a condição é só com o monitor no meet. quer conversar com ele sobre essa condição?';
  const h = [lead('qual o valor da pós?'), usou, aprovado, usou, agenda];

  it('barra: APROVADO, agenda com horário nesta rodada e fala sem horário', () => {
    expect(agendaSemOferta(semHorario, h)).toBe(true);
    // Só "te enviei o cronograma", sem pergunta nenhuma, também deixa o lead sem horário.
    expect(agendaSemOferta('te enviei o cronograma da pós por aqui.', h)).toBe(true);
    // Período do dia não é horário: a agenda já respondeu.
    expect(agendaSemOferta('fica melhor de manhã ou à tarde?', h)).toBe(true);
  });
  it('passa: com horário, sem APROVADO, agenda sem vaga ou consulta de rodada anterior', () => {
    expect(agendaSemOferta('pra conversa com o monitor, tenho 15h30 ou 16h. qual fica melhor?', h)).toBe(false);
    expect(agendaSemOferta('tenho amanhã às 10:30. pode ser?', h)).toBe(false);
    expect(agendaSemOferta(semHorario, [lead('qual o valor da pós?'), usou, agenda])).toBe(false);
    expect(agendaSemOferta(semHorario, [lead('qual o valor da pós?'), usou, aprovado, usou, agendaSemVaga])).toBe(false);
    expect(agendaSemOferta(semHorario, [...h, lead('e é online?')])).toBe(false);
  });
  it('vale para o retorno em texto do simulador, e a correção é interna e leva o texto barrado', () => {
    const texto = tool('Horários disponíveis para a conversa com o monitor (Brasília):\n- 15h30 de terça-feira, dia 2030-01-08 (vendedor_id: 7, nome: Ana)');
    expect(agendaSemOferta(semHorario, [lead('qual o valor?'), usou, aprovado, usou, texto])).toBe(true);
    const c = correcaoDaAgendaSemOferta(semHorario);
    expect(c.startsWith('[CORRECAO_INTERNA_AUTO_IGNORE]')).toBe(true);
    expect(c).toContain(semHorario);
    // A correção interna não conta como fala do lead (a consulta continua sendo "desta rodada").
    expect(agendaSemOferta(semHorario, [...h, lead(correcaoDaEspera('aguardo seu contato'))])).toBe(true);
  });
  // Trava: a ordem contrária saiu da FONTE (relógio de toda rodada). Se a frase voltar, este teste reprova.
  it('relógio: a v1 não muda; a v2 não manda mais obter o aceite antes de consultar a agenda', () => {
    const original = montarContextoTemporal();
    expect(original).toContain('primeiro obtenha o aceite específico do lead e consulte a agenda');
    const ajustado = contextoTemporalV2(original);
    expect(ajustado).not.toMatch(/aceite específico/);
    // 08/12/2026: horário primeiro, formação antes de criar a reunião. O relógio não exige mais APROVADO.
    expect(ajustado).toContain('Para a conversa individual: consulte a agenda e ofereça 2 horários reais');
    expect(ajustado).not.toMatch(/APROVADA, consulte a agenda/);
  });
});
