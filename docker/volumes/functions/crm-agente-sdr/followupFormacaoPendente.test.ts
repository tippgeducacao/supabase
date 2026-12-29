import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { falaDeModelo, semCarimboDeModelo } from '../_shared/falaDeModelo';
import { ultimaFalaOfereceuHorario } from './agendaEscolhida';
import { conversaDaIa, falaDaChamada, formacaoPendente, ID_TOQUE_FORMACAO, silencioViraChamada, ultimaFalaSemResposta } from './followupFormacaoPendente';
import { formacaoRetomadaNoCiclo, ESCOPO_TOQUE } from './followupToques';

// O toque parte de onde a conversa parou (11/12/2026). Caso real de 10/12: o lead escolheu "10h", a IA pediu a
// graduação para fechar e, às 7h04 do dia seguinte, o toque mandou "tenho hoje às 10h ou 14h. qual fica melhor?".
const NOITE = Date.parse('2026-12-11T02:15:00Z'); // quinta 10/12/2026, 23h15 em Brasília
const MANHA = Date.parse('2026-12-11T10:04:00Z'); // sexta 11/12/2026, 7h04 em Brasília
const oferta = (horarios: string[]) => [
  { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'consulta_disponibilidade', input: {} }] },
  { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: JSON.stringify({
    slots_raw: horarios.map((horario) => ({ data: '2026-12-11', horario, vendedor_id: 'v1' })) }) }] },
  { role: 'assistant', content: 'Tenho amanhã às 10h ou 14h. Qual fica melhor pra vc?' },
];
const ESCOLHEU = [
  ...oferta(['10:00', '14:00']),
  { role: 'user', content: '10h' },
  { role: 'assistant', content: 'Pra eu fechar o agendamento da reunião das 10h de amanhã, só me confirma: sua graduação em Medicina Veterinária está concluída?' },
] as any;

describe('o lead escolheu o horário e ficou devendo a graduação', () => {
  it('o toque retoma a confirmação do horário escolhido, com o dia recalculado', () => {
    const r = formacaoPendente({ historico: ESCOLHEU, agora: MANHA, nome: 'Ana', jaRetomada: false });
    expect(r).toEqual({ situacao: 'perguntar', comHorario: true,
      fala: 'Ana, pra eu fechar o agendamento da reunião das 10h de hoje, só me confirma: sua graduação em Medicina Veterinária está concluída?' });
  });

  it('não reoferece os horários: a fala tem uma pergunta só e nenhum "qual fica melhor"', () => {
    const r = formacaoPendente({ historico: ESCOLHEU, agora: NOITE, nome: '', jaRetomada: false });
    if (r?.situacao !== 'perguntar') throw new Error('devia perguntar');
    expect(r.fala).toMatch(/das 10h de amanhã/);
    expect(r.fala).not.toMatch(/14h|qual fica melhor/i);
    expect(r.fala.match(/\?/g)).toHaveLength(1);
  });

  it('horário escolhido que já passou sai da fala: fica só a pergunta', () => {
    const depois = Date.parse('2026-12-11T12:40:00Z'); // 9h40: faltam 20 minutos para as 10h
    const r = formacaoPendente({ historico: ESCOLHEU, agora: depois, nome: 'Ana', jaRetomada: false });
    expect(r).toEqual({ situacao: 'perguntar', comHorario: false,
      fala: 'Ana, pra eu ver um horário com o monitor, só me confirma: sua graduação em Medicina Veterinária está concluída?' });
  });
});

describe('a IA perguntou a graduação e o lead não respondeu', () => {
  const TECNICO = [
    { role: 'user', content: 'Fiz um curso técnico' },
    { role: 'assistant', content: 'Show, granja de suínos tem tudo a ver com a pós. Além do técnico, vc tem ou está cursando alguma faculdade?' },
  ] as any;

  it('o toque é a pergunta, sem horário e sem a pergunta da pós', () => {
    const r = formacaoPendente({ historico: TECNICO, agora: MANHA, nome: 'Maria', jaRetomada: false });
    expect(r).toEqual({ situacao: 'perguntar', comHorario: false,
      fala: 'Maria, pra eu ver um horário com o monitor, só me confirma: além do técnico, vc tem ou está cursando alguma faculdade?' });
  });

  it('já retomada neste ciclo: aguarda, e o motor pula horário e a pergunta da pós', () => {
    expect(formacaoPendente({ historico: TECNICO, agora: MANHA, nome: 'Maria', jaRetomada: true })).toEqual({ situacao: 'aguardando' });
    const fonte = readFileSync(join(__dirname, 'followup.ts'), 'utf8');
    expect(fonte).toMatch(/pendente\?\.situacao === 'aguardando' && tipo !== 'mapa'\) continue;/);
  });

  it('o registro do toque no ciclo é lido de volta', () => {
    const jornada = { followup_carreira: [{ escopo: ESCOPO_TOQUE, pergunta_id: ID_TOQUE_FORMACAO, enviado_em: '2026-12-11T10:05:00Z' }] };
    expect(formacaoRetomadaNoCiclo(jornada, '2026-12-11T02:15:00Z', ID_TOQUE_FORMACAO)).toBe(true);
    expect(formacaoRetomadaNoCiclo(jornada, '2026-12-11T11:00:00Z', ID_TOQUE_FORMACAO)).toBe(false);
  });
});

describe('os toques não mudam onde a conversa parou', () => {
  const MARCADOR = '[INTERNAL_MARKER_FOLLOWUP_AUTO_IGNORE]';
  const comToques = [...ESCOLHEU,
    { role: 'user', content: MARCADOR },
    { role: 'assistant', content: [{ type: 'text', text: 'Ana, pra eu fechar o agendamento da reunião das 10h de hoje, só me confirma: sua graduação em Medicina Veterinária está concluída?' }] },
    { role: 'user', content: MARCADOR },
    { role: 'assistant', content: [{ type: 'text', text: 'Ana, você trabalha com pequenos animais ou com grandes animais?' }] },
  ] as any;

  it('depois do toque de carreira a pendência continua: segue sem horário e sem a pergunta da pós', () => {
    expect(ultimaFalaSemResposta(comToques)?.nossa).toMatch(/^Pra eu fechar o agendamento/);
    expect(formacaoPendente({ historico: comToques, agora: MANHA, nome: 'Ana', jaRetomada: true })).toEqual({ situacao: 'aguardando' });
  });

  it('toque de horário com a consulta de agenda antes da fala também é pulado', () => {
    const h = [...ESCOLHEU, { role: 'user', content: MARCADOR },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_followup_1', name: 'consulta_disponibilidade', input: {} }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_followup_1', content: '{}' }] },
      { role: 'assistant', content: [{ type: 'text', text: 'Ana, ainda tenho hoje às 14h pra sua conversa com o monitor. Consegue nesse horário?' }] }] as any;
    expect(ultimaFalaSemResposta(h)?.nossa).toMatch(/^Pra eu fechar o agendamento/);
  });
});

// 28/12/2026, três casos do dia: o toque repetiu a frase de um áudio do atendente ("queria saber qual é a tua graduação,
// né") como se fosse a pergunta da IA, e um disparo em massa que saiu depois da IA escondeu a pergunta e o horário dela.
describe('o atendente e o disparo em massa não são onde a conversa da IA parou', () => {
  const PERGUNTA = { role: 'assistant', content: 'Show! Sua graduação em Medicina Veterinária está concluída?' };
  const ATENDENTE = { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Vendedor · 2026-12-10T20:00:00Z\n[Transcrição do áudio enviado pelo atendente] Oi, queria saber qual é a tua graduação, né? Me fala aí.' };
  const DISPARO = semCarimboDeModelo(falaDeModelo('Oi! Já conhece o nosso programa de embaixadores? Toca no botão e participa.'));
  const lead = { role: 'user', content: 'Tenho interesse' };
  const pergunta = (h: unknown[]) => formacaoPendente({ historico: conversaDaIa(h as any), agora: MANHA, nome: 'Ana', jaRetomada: false });
  const RETOMADA = { situacao: 'perguntar', comHorario: false, fala: 'Ana, pra eu ver um horário com o monitor, só me confirma: sua graduação em Medicina Veterinária está concluída?' };

  it('atendente falou depois da pergunta da IA: o toque é a pergunta da IA', () => {
    expect(pergunta([lead, PERGUNTA, ATENDENTE])).toEqual(RETOMADA);
  });

  it('só o atendente falou: a frase dele não vira pergunta do sistema', () => {
    expect(pergunta([lead, ATENDENTE])).toBeNull();
  });

  it('disparo em massa depois da pergunta: ela continua pendente', () => {
    expect(pergunta([lead, PERGUNTA, DISPARO])).toEqual(RETOMADA);
  });

  it('disparo em massa depois da oferta de horário: a oferta continua de pé', () => {
    const h = [...oferta(['10:00', '14:00']), DISPARO] as any;
    expect(ultimaFalaOfereceuHorario(h)).toBe(false);
    expect(ultimaFalaOfereceuHorario(conversaDaIa(h))).toBe(true);
  });

  it('horário oferecido pelo atendente fica de pé, e o que veio antes da fala do lead não muda', () => {
    const doAtendente = { role: 'assistant', content: '[ATENDIMENTO_HUMANO] Vendedor · 2026-12-10T20:00:00Z\nTenho 15h ou 16h, qual fica melhor?' };
    expect(pergunta([lead, PERGUNTA, doAtendente])).toBeNull();
    const antes = [DISPARO, ATENDENTE, lead, PERGUNTA] as any;
    expect(conversaDaIa(antes)).toEqual(antes);
  });

  it('o toque e a chamada leem a conversa assim, com a chave', () => {
    const fonte = readFileSync(join(__dirname, 'followup.ts'), 'utf8');
    expect(fonte.match(/ondeParou \? conversaDaIa\(history\) : history/g)).toHaveLength(2);
    expect(fonte).toMatch(/ultimaFalaOfereceuHorario\(conversa\)/);
  });
});

describe('no lugar do silêncio, a chamada pelo nome', () => {
  it('a fala é só o nome com interrogação; sem nome não há fala', () => {
    expect(falaDaChamada('Gustavo')).toBe('Gustavo?');
    expect(falaDaChamada('')).toBe('');
  });

  it('toque segurado pelo portão, formação reprovada e sequência do robô seguem em silêncio', () => {
    expect(silencioViraChamada('sem retomada')).toBe(true);
    for (const rotulo of ['toque_horario_retido:recusou_conversa', 'toque_formacao_retido:ja_respondeu', 'formacao_reprovada', 'sequencia_do_robo_fim']) {
      expect(silencioViraChamada(rotulo)).toBe(false);
    }
  });

  it('o motor só chama depois do toque de formação, uma vez por ciclo e com a pendência de pé', () => {
    const fonte = readFileSync(join(__dirname, 'followup.ts'), 'utf8');
    expect(fonte).toMatch(/if \(formacaoRetomadaNoCiclo\(lead\.jornada, ciclo, ID_TOQUE_CHAMADA\)\) return gerado;/);
    expect(fonte).toMatch(/if \(!formacaoRetomadaNoCiclo\(lead\.jornada, ciclo, ID_TOQUE_FORMACAO\)\) return gerado;/);
    expect(fonte).toMatch(/pendente\?\.situacao === 'aguardando' \? falaDaChamada/);
  });
});

describe('fora da pendência, a ordem de sempre', () => {
  it('última fala sem pergunta de graduação', () => {
    expect(formacaoPendente({ historico: oferta(['10:00', '14:00']) as any, agora: NOITE, nome: '', jaRetomada: false })).toBeNull();
  });

  it('"pós-graduação" não é pergunta de graduação', () => {
    const h = [{ role: 'user', content: 'oi' }, { role: 'assistant', content: 'Vc já tem alguma pós-graduação ou seria a primeira?' }] as any;
    expect(formacaoPendente({ historico: h, agora: NOITE, nome: '', jaRetomada: false })).toBeNull();
  });

  it('toque de horário que já leva a pergunta junto segue o fluxo de sempre', () => {
    const h = [...oferta(['10:00', '14:00']),
      { role: 'assistant', content: 'Ana, pra sua conversa com o monitor tenho hoje às 10h ou 14h. Qual fica melhor pra vc? E só me confirma: sua graduação está concluída?' }] as any;
    expect(formacaoPendente({ historico: h, agora: NOITE, nome: '', jaRetomada: false })).toBeNull();
  });

  it('o lead falou por último: não há pendência nossa', () => {
    expect(ultimaFalaSemResposta([...ESCOLHEU, { role: 'user', content: 'Sim, concluída' }] as any)).toBeNull();
    expect(formacaoPendente({ historico: [...ESCOLHEU, { role: 'user', content: 'Sim' }] as any, agora: MANHA, nome: '', jaRetomada: false })).toBeNull();
  });

  it('resposta automática do lead não conta como resposta', () => {
    const h = [...ESCOLHEU, { role: 'user', content: '[RESPOSTA AUTOMÁTICA] Olá, no momento estou fora do horário de atendimento.' }] as any;
    expect(formacaoPendente({ historico: h, agora: MANHA, nome: '', jaRetomada: false })?.situacao).toBe('perguntar');
  });
});

describe('lead da Escola parado na primeira pergunta (23/12/2026)', () => {
  const PERGUNTA = 'você já é formado(a)?';
  const h = [{ role: 'user', content: 'Receber meu link' }, { role: 'assistant', content: 'Ana, seu acesso já está liberado' }, { role: 'assistant', content: `Me conta uma coisa: ${PERGUNTA}` }] as any;
  it('o toque repete a pergunta, sem falar em horário', () => {
    expect(formacaoPendente({ historico: h, agora: MANHA, nome: 'Ana', jaRetomada: false })).toEqual({ situacao: 'perguntar', comHorario: false, fala: `Ana, ${PERGUNTA}` });
  });
  it('a pergunta que partiu do formulário também se repete sem falar em horário', () => {
    for (const [pergunta, fala] of [
      ['só me confirma, sua graduação em Medicina Veterinária está concluída?', 'Ana, sua graduação em Medicina Veterinária está concluída?'],
      ['Vi que vc ainda está na faculdade. Qual curso vc faz e quando se forma?', 'Ana, qual curso vc faz e quando se forma?'],
      ['Vi que vc ainda não tem graduação. Está cursando alguma?', 'Ana, vi que vc ainda não tem graduação, está cursando alguma?'],
    ]) {
      const historico = [{ role: 'user', content: 'Receber meu link' }, { role: 'assistant', content: pergunta }] as any;
      expect(formacaoPendente({ historico, agora: MANHA, nome: 'Ana', jaRetomada: false, daEscola: true })).toEqual({ situacao: 'perguntar', comHorario: false, fala });
    }
  });
  it('uma vez por ciclo', () => {
    expect(formacaoPendente({ historico: h, agora: MANHA, nome: 'Ana', jaRetomada: true })).toEqual({ situacao: 'aguardando' });
  });
});

// Teste de 23/12/2026 na Escola: riu da figurinha, a IA disse "Show" e o toque ofereceu "hoje às 18h30 ou 19h".
describe('reação com emoji não responde a pergunta da formação', () => {
  const PERGUNTA = 'Me conta uma coisa: você já é formado(a)?';
  const FIGURINHA = [{ role: 'user', content: '[INTERNAL_MARKER_FOLLOWUP_AUTO_IGNORE]' },
    { role: 'assistant', content: [{ type: 'text', text: '[Figurinha enviada ao lead: "tem gente aí". É uma brincadeira perguntando se o lead ainda está por ali.]' }] }];
  const ler = (historico: unknown[], jaRetomada = false) => formacaoPendente({ historico: historico as any, agora: MANHA, nome: 'Ana', jaRetomada });
  const REPETE = { situacao: 'perguntar', comHorario: false, fala: 'Ana, você já é formado(a)?' };

  it('riu da figurinha e a IA acenou: o toque repete a pergunta', () => {
    const h = [{ role: 'assistant', content: PERGUNTA }, ...FIGURINHA, { role: 'user', content: '[reacao]😂' }, { role: 'assistant', content: 'Show' }];
    expect(ler(h)).toEqual(REPETE);
    expect(ler(h, true)).toEqual({ situacao: 'aguardando' });
  });
  it('reagiu direto à pergunta, com ou sem aceno da IA: a pergunta segue pendente', () => {
    expect(ler([{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: '[reacao]👍' }])).toEqual(REPETE);
    expect(ler([{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: '[reacao]👍' }, { role: 'assistant', content: 'Combinado.' }])).toEqual(REPETE);
    expect(ler([...ESCOLHEU, { role: 'user', content: '[reacao]👍' }, { role: 'assistant', content: 'Combinado' }])).toMatchObject({ situacao: 'perguntar', comHorario: true });
  });
  it('escreveu junto da reação, ou depois dela: é resposta', () => {
    expect(ler([{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: '[reacao]👍\nsou sim' }, { role: 'assistant', content: 'Show' }])).toBeNull();
    expect(ler([{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: '[reacao]👍' }, { role: 'user', content: 'sou sim' }])).toBeNull();
  });
  it('a IA seguiu depois da reação (perguntou ou usou ferramenta): a conversa parou ali', () => {
    expect(ler([{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: '[reacao]👍' }, { role: 'assistant', content: 'Show. Vc já trabalha na área?' }])).toBeNull();
    expect(ler([{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: '[reacao]👍' },
      { role: 'assistant', content: [{ type: 'tool_use', id: 'v', name: 'envia_informacoes', input: {} }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'v', content: '{}' }] },
      { role: 'assistant', content: 'Te enviei o cronograma da pós por aqui.' }])).toBeNull();
  });
  it('a fala antes da reação oferecia horário: o toque segue a ordem de sempre', () => {
    const h = [...oferta(['10:00', '14:00']).filter((_, i) => i < 2),
      { role: 'assistant', content: 'Tenho amanhã às 10h ou 14h, qual fica melhor pra vc? E só me confirma: sua graduação está concluída?' },
      { role: 'user', content: '[reacao]❤️' }, { role: 'assistant', content: 'Combinado' }];
    expect(ler(h)).toBeNull();
  });
});
