// Trava de 08/12/2026 (decisão do Gustavo, a partir do atendimento do lead final 7872, em recontato):
// "primeiro os horários; a formação entra depois que o lead escolher, antes de criar a reunião" vale no conjunto
// luna-v2 INTEIRO (recontato, aula, campanha direta, abertura e fechamento), não só no prompt por etapa.
// A ordem está na fonte; os remendos que o prompt por etapa aplicava por cima foram apagados.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { blocoElegibilidadeFormatura } from './elegibilidadeFormatura.ts';
import { avaliarFicha, montarBlocoFicha } from './fichaAtendimento.ts';
import { INSTRUCAO_RESPOSTA_APROVADA_V2 } from './objecoesAprovadas.ts';
import { proximoPassoDaColeta } from './proximoPassoColeta.ts';
import {
  V2_AGENTE_AULA, V2_AGENTE_CAMPANHA_DIRETA, V2_AGENTE_QUALIFICADOR, V2_AGENTE_RECONTATO, V2_AGENTE_VALIDACAO,
  V2_CONDUCAO, V2_DISPONIBILIDADE, V2_ELEGIBILIDADE, V2_FICHA, V2_PERSONA_AULA, V2_PERSONA_FECHAMENTO,
  V2_PERSONA_RECONTATO, V2_SAIDAS,
} from './prompts-luna-v2.ts';
import { FRASE_AGENDA_V2, INSTRUCAO_CONDICAO_V2, INSTRUCAO_TEMPO_V2, contextoTemporalV2 } from './regrasV2.ts';
import { FERRAMENTAS, FERRAMENTAS_POR_AGENTE } from './tools-luna.ts';
import { comDescricaoV2 } from './tools-luna-v2.ts';

const fonte = (nome: string) => readFileSync(fileURLToPath(new URL(`./${nome}`, import.meta.url)), 'utf8');

// Frases que ensinavam a ordem antiga (formação antes do horário). Nenhuma pode voltar a nenhum texto da v2.
const ORDEM_ANTIGA = [
  /com(?: a)? compatibilidade APROVADA[^.\n]*(?:ofereça|chame consulta_disponibilidade|consulte a agenda)/i,
  /sem APROVADO[^.\n]*resolva/i,
  /sem ela, (?:resolva|vira) a (?:pend[êe]ncia da )?elegibilidade/i,
  /elegibilidade vem antes de hor[áa]rio/i,
  /antes de qualquer hor[áa]rio/i,
  /Espere o resultado antes da agenda/i,
  /resolva s[óo] a forma[çc][ãa]o que falta e, com APROVADO/i,
  /Com interesse e APROVADO/i,
  /com APROVADO, (?:2|dois) hor[áa]rios/i,
  /antes de oferecer hor[áa]rio ou agendar/i,
];

describe('horário primeiro, formação antes de criar a reunião: o conjunto v2 inteiro', () => {
  const personas = {
    abertura: V2_AGENTE_VALIDACAO, fechamento: V2_AGENTE_QUALIFICADOR, recontato: V2_AGENTE_RECONTATO,
    campanha_direta: V2_AGENTE_CAMPANHA_DIRETA, aula: V2_AGENTE_AULA,
  };

  it('nenhuma persona, seção comum, retorno de ferramenta ou relógio ensina a ordem antiga', () => {
    const textos: Record<string, string> = {
      ...personas, V2_DISPONIBILIDADE, V2_FICHA, FRASE_AGENDA_V2, INSTRUCAO_CONDICAO_V2, INSTRUCAO_TEMPO_V2,
      INSTRUCAO_RESPOSTA_APROVADA_V2, regua: blocoElegibilidadeFormatura(), relogio: contextoTemporalV2(
        'Para a conversa individual, primeiro obtenha o aceite específico do lead e consulte a agenda; ao apresentar opções reais, diga que são para a conversa com o monitor.'),
    };
    for (const [nome, texto] of Object.entries(textos)) {
      for (const re of ORDEM_ANTIGA) expect(texto, `${nome} · ${re}`).not.toMatch(re);
    }
  });

  it('o convite mostra os horários antes da formação, e a formação entra depois da escolha', () => {
    expect(V2_CONDUCAO).toContain('Primeiro os horários: não pergunte a formação antes de mostrá-los nem peça outro aceite.');
    expect(V2_CONDUCAO).toContain('A formação ainda não conferida entra depois que ele escolher o horário, porque criar a reunião exige compatibilidade APROVADA (ELEGIBILIDADE).');
    expect(V2_CONDUCAO).toContain('Na mesma mensagem do rebate, leve à conversa com 2 horários reais.');
  });

  it('recontato (o caso do print): horários com interesse, formação só antes de criar a reunião', () => {
    expect(V2_PERSONA_RECONTATO).toContain('2. Com interesse, ofereça 2 horários reais, mesmo com a formação ainda não conferida.');
    expect(V2_PERSONA_RECONTATO).toContain('3. Depois que ele escolher o horário e antes de criar a reunião:');
    expect(V2_PERSONA_RECONTATO).toContain('consulta_disponibilidade primeiro, mesmo com a formação ainda não conferida; confirmar_agendamento só com escolha vigente e APROVADO');
  });

  it('fechamento consulta a agenda primeiro; aula oferece horários com interesse', () => {
    const f = V2_PERSONA_FECHAMENTO;
    expect(f.indexOf('1. consulta_disponibilidade para a preferência vigente')).toBeGreaterThan(-1);
    expect(f.indexOf('2. Com o horário escolhido e dado acadêmico faltando')).toBeGreaterThan(f.indexOf('1. consulta_disponibilidade'));
    expect(V2_PERSONA_AULA).toContain('2 horários reais, mesmo com a formação ainda não conferida (ela entra depois da escolha do horário)');
  });

  it('a elegibilidade diz quando usar, e a ordem das ferramentas termina na criação', () => {
    expect(V2_ELEGIBILIDADE).toContain('### Quando usar\n- Ele informou a graduação, perguntou se pode fazer, pediu o cronograma, ou é hora de criar a reunião. Horário pode ser mostrado antes; criar a reunião e enviar o cronograma, não.');
    expect(V2_ELEGIBILIDADE).not.toContain('### Quando checar');
    expect(V2_SAIDAS).toContain('Ordem até a reunião: consulta_disponibilidade, escolha do lead, a formação que faltar (atualizar_dados_lead e verificar_compatibilidade_curso), APROVADO, criação');
    expect(V2_FICHA).toContain('Lead já propôs data e hora: consulte essa data e hora primeiro; o dado pendente da formação se pergunta depois da escolha, antes de criar a reunião.');
  });

  it('as ferramentas dizem o mesmo: agenda sem exigir formação, compatibilidade antes de criar a reunião', () => {
    for (const agente of ['agente_validacao', 'agente_qualificador', 'agente_recontato'] as const) {
      const tools = (FERRAMENTAS_POR_AGENTE as Record<string, string[]>)[agente].map((a) => comDescricaoV2(FERRAMENTAS[a], agente));
      const agenda = tools.find((t) => t.name === 'consulta_disponibilidade')?.description ?? '';
      const compat = tools.find((t) => t.name === 'verificar_compatibilidade_curso')?.description ?? '';
      expect(agenda, agente).toContain('Para oferecer opções ou conferir a escolha do lead, mesmo antes de conferir a formação;');
      expect(compat, agente).toContain('antes de criar a reunião ou enviar o cronograma (horário pode ser mostrado antes)');
      for (const re of ORDEM_ANTIGA) { expect(agenda, `${agente} · ${re}`).not.toMatch(re); expect(compat, `${agente} · ${re}`).not.toMatch(re); }
    }
  });

  it('o retorno da agenda manda oferecer e lembra que a formação vem antes de criar a reunião', () => {
    expect(FRASE_AGENDA_V2).toBe('Ofereça agora, na mesma resposta, 2 destes horários numa pergunta de escolha, sem pedir outro aceite. '
      + 'A formação ainda não conferida se pergunta depois que ele escolher, antes de criar a reunião.');
  });

  it('a ficha manda confirmar a formação depois da escolha do horário, com a pergunta simples', () => {
    const entrada = { cadastro: 'Médico Veterinário (a)', jornada: {} };
    const ficha = montarBlocoFicha(entrada, avaliarFicha(entrada));
    expect(ficha).toContain('Formação a confirmar DEPOIS que o lead escolher o horário e ANTES de criar a reunião (primeiro os horários): "só me confirma, sua graduação em Medicina Veterinária está concluída?"');
    expect(ficha).not.toContain('Se o lead pedir horários ou aceitar procurar um encaixe, confirme diretamente');
    expect(ficha).not.toContain('Preserve o período pedido');
  });

  it('o registro da graduação não manda segurar o horário', () => {
    const passo = proximoPassoDaColeta({ formacao: 'Medicina Veterinária' });
    expect(passo).toContain('antes de criar a reunião ou enviar material (horário pode ser mostrado antes)');
    expect(passo).not.toMatch(/antes de convidar para a reunião, oferecer horário/);
  });

  it('os remendos do prompt por etapa saíram: a ordem não é mais trocada por cima da fonte', () => {
    const etapa = fonte('promptPorEtapa.ts');
    expect(etapa).not.toContain('TROCA_NA_AGENDA');
    expect(etapa).not.toContain('Quando checar');
    expect(etapa).toContain('const ELEGIBILIDADE = semTitulo(V2_ELEGIBILIDADE);');
    for (const nome of ['index.ts', 'tools.ts', 'regrasV2.ts']) {
      const texto = fonte(nome);
      expect(texto, nome).not.toContain('horarioAntesDaFormacao');
      expect(texto, nome).not.toContain('contextoSemExigirAprovacao');
      expect(texto, nome).not.toContain('FRASE_AGENDA_ETAPA');
    }
  });

  it('quem escolheu um horário oferecido vai para o agente que agenda, com ou sem formação aprovada', () => {
    const index = fonte('index.ts');
    expect(index).toContain('if (escolheuHorarioOfertado(historicoAgenda, pre.conteudo, Date.now(), await carregarFusoDoLead(supabase, pre.telefone))) {');
    expect(index).not.toContain('aprovadoNaConversa(historicoAgenda) && escolheuHorarioOfertado');
  });
});
