import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { instrucaoDaObjecao, precisaDaAgenda, respostaDaObjecao, type LinhaDaObjecao } from './objecoesPorTipo';

// Fecho 'horarios' (10/12/2026, pedido do Gustavo). No teste real, "essa reunião já é pra fazer a matrícula?"
// recebeu a resposta e a pergunta "quer que eu veja um horário pra vc?": uma ida e volta gasta para dizer o que
// a agenda já sabia. A resposta passa a terminar nos horários conferidos na agenda.
const AGORA = Date.parse('2026-12-10T20:00:00Z'); // quinta 10/12/2026, 17h em Brasília
const MATRICULA: LinhaDaObjecao = {
  chave: 'pergunta_matricula_na_reuniao',
  argumento: '{{nome}}, a reunião é pra te apresentar a pós e a condição. a matrícula já pode ser feita ali mesmo.',
  sobre_a_reuniao: null,
  cta: 'qual período fica melhor pra vc, manhã, tarde ou noite?',
  fecho: 'horarios',
};
const DA_AGENDA = 'tenho hoje às 17h30 ou amanhã às 9h. qual fica melhor pra vc?';
const consulta = (horarios: string[]) => ({ role: 'user', content: [{ type: 'tool_result', content: JSON.stringify({
  slots_raw: horarios.map((horario) => ({ data: '2026-12-10', horario, vendedor_id: 'v1' })) }) }] });
const situacao = (extra: Partial<Parameters<typeof respostaDaObjecao>[1]> = {}) =>
  ({ conviteFeito: true, reuniaoMarcada: false, historico: [] as any, agora: AGORA, ...extra });

describe("fecho 'horarios': a resposta já traz os horários da agenda", () => {
  it('termina nos horários conferidos, sem perguntar se pode ver um horário', () => {
    const r = respostaDaObjecao(MATRICULA, situacao({ fechoDaAgenda: DA_AGENDA }));
    expect(r.texto.endsWith(DA_AGENDA)).toBe(true);
    expect(r.texto).not.toMatch(/quer que eu veja/i);
    expect(r.origem_cta).toBe('horario_da_agenda');
    expect(r.texto.match(/\?/g)).toHaveLength(1);
  });

  it('na rodada do áudio de abertura não leva convite nem pergunta: o áudio e os horários saem depois', () => {
    const r = respostaDaObjecao(MATRICULA, situacao({ fechoDaAgenda: DA_AGENDA, audioPrevisto: true }));
    expect(r.texto).toBe(MATRICULA.argumento);
    expect(r).toMatchObject({ cta: '', origem_cta: 'horarios_no_audio' });
    expect(instrucaoDaObjecao('horarios_no_audio')).toMatch(/sem convite, sem horário e sem pergunta/);
  });

  it('agenda sem horário: fecha com o CTA da linha, mesmo na rodada do áudio (sem horário o áudio não sai)', () => {
    for (const audioPrevisto of [false, true]) {
      const r = respostaDaObjecao(MATRICULA, situacao({ fechoDaAgenda: '', audioPrevisto }));
      expect(r.texto.endsWith(MATRICULA.cta)).toBe(true);
      expect(r.origem_cta).toBe('da_objecao');
    }
  });

  it('horário já oferecido que ainda vale continua sendo o CTA, e a agenda não é consultada de novo', () => {
    const historico = [consulta(['18:30'])] as any;
    expect(precisaDaAgenda(MATRICULA, { reuniaoMarcada: false, historico, agora: AGORA })).toBe(false);
    const r = respostaDaObjecao(MATRICULA, situacao({ historico, fechoDaAgenda: DA_AGENDA }));
    expect(r.origem_cta).toBe('horario_oferecido');
    expect(r.texto).toContain('18h30');
  });

  it('reunião marcada: sem horário e sem consulta à agenda', () => {
    expect(precisaDaAgenda(MATRICULA, { reuniaoMarcada: true, historico: [], agora: AGORA })).toBe(false);
    const r = respostaDaObjecao(MATRICULA, situacao({ reuniaoMarcada: true, fechoDaAgenda: DA_AGENDA }));
    expect(r.texto).toBe(MATRICULA.argumento);
  });

  it("a agenda só é consultada para linha de fecho 'horarios'", () => {
    expect(precisaDaAgenda(MATRICULA, { reuniaoMarcada: false, historico: [], agora: AGORA })).toBe(true);
    expect(precisaDaAgenda({ ...MATRICULA, fecho: 'convite' }, { reuniaoMarcada: false, historico: [], agora: AGORA })).toBe(false);
    const r = respostaDaObjecao({ ...MATRICULA, fecho: 'convite' }, situacao({ fechoDaAgenda: DA_AGENDA }));
    expect(r.origem_cta).toBe('da_objecao');
  });

  it('os horários oferecidos vão em slots_raw, de onde a trava de horário e a criação da reunião leem', () => {
    const tools = readFileSync(join(__dirname, 'tools.ts'), 'utf8');
    expect(tools).toMatch(/r\.origem_cta === 'horario_da_agenda' \? \{ slots_raw: slotsDe\(daAgenda\) \}/);
  });
});

describe("fecho 'horarios': a agenda consultada é a da pós do lead", () => {
  // Teste real de 10/12/2026: a consulta saiu sem a pós, a agenda voltou vazia e a resposta caiu na pergunta do período.
  it('sem pós na chamada da ferramenta, a consulta usa a pós do cadastro', () => {
    const tools = readFileSync(join(__dirname, 'tools.ts'), 'utf8');
    expect(tools).toMatch(/input\?\.curso_escolhido \|\| \(await buscarLead\(supabase, ctx\.remotejid\)\)\?\.curso_interesse_original/);
  });
});
