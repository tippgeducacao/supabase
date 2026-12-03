// Trava (03/12/2026): depois de enviar o cronograma, o retorno da ferramenta traz UM horário real com a pergunta
// pronta e não manda mais repetir a explicação da condição. Caso de origem: teste real em que "a condição é
// somente com o monitor no meet, são 10 minutos" saiu três vezes seguidas, vinda de três lugares.
import { describe, expect, it } from 'vitest';
import { passoDepoisDoEnvio, perguntaDoHorario, quandoDoHorario, retornoComHorario, type HorarioDaAgenda, type SituacaoDoEnvio } from './horarioNoEnvio';
import { conferirHorarioDaFerramenta } from './travasDeterministicas';

const HOJE = '2026-12-03';
const h = (data: string, display = '17h', horario = '17:00'): HorarioDaAgenda =>
  ({ data, dia_semana: data === '2026-12-07' ? 'segunda-feira' : 'quinta-feira', horario, display, vendedor_id: 'v-1', vendedor_nome: 'Monitor' });
const situacao = (s: Partial<SituacaoDoEnvio> = {}): SituacaoDoEnvio =>
  ({ reuniaoMarcada: false, formacaoReprovada: false, reenvio: false, horario: h(HOJE), hojeIso: HOJE, ...s });
const ENVIADO = { id: 't', cronograma_enviado: true, cronograma_status: 'aceito', resultado: 'texto antigo' };

describe('horário no envio do cronograma', () => {
  it('diz o dia do jeito que se fala', () => {
    expect(quandoDoHorario(h(HOJE), HOJE)).toBe('17h de hoje');
    expect(quandoDoHorario(h('2026-12-04', '9h30', '09:30'), HOJE)).toBe('9h30 de amanhã');
    expect(quandoDoHorario(h('2026-12-07', '14h', '14:00'), HOJE)).toBe('14h de segunda-feira, dia 07/12');
    expect(perguntaDoHorario(h(HOJE), HOJE)).toBe('quer garantir o horário das 17h de hoje com o monitor?');
  });

  it('envio normal: um horário, a pergunta pronta e nenhuma explicação da condição', () => {
    const r = retornoComHorario(ENVIADO, situacao());
    const texto = String(r.resultado);
    expect(texto).toContain('te enviei o cronograma da pós por aqui');
    expect(texto).toContain('"quer garantir o horário das 17h de hoje com o monitor?"');
    expect(texto).not.toContain('somente com o monitor no meet');
    expect(texto).not.toContain('são 10 minutos');
    expect(texto).not.toContain('consulta_disponibilidade e ofereça até três');
    expect(r.slots_raw).toEqual([{ data: HOJE, dia_semana: 'quinta-feira', horario: '17:00', vendedor_id: 'v-1', vendedor_nome: 'Monitor' }]);
    expect(r.horario_no_envio).toBe('horario_a_oferecer');
    expect(String(r.resultado)).toContain('não chame consulta_disponibilidade nesta resposta');
  });

  it('o horário oferecido pelo envio vale para criar a reunião', () => {
    const r = retornoComHorario(ENVIADO, situacao());
    const historico = [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: JSON.stringify(r) }] }];
    const trava = conferirHorarioDaFerramenta({ data_escolhida: HOJE, horario_escolhido: '17:00', vendedor_id: 'v-1' }, historico as never, { vendedorObrigatorio: true, agora: new Date('2026-12-03T15:00:00-03:00') });
    expect(trava.ok).toBe(true);
  });

  it('não oferece horário com reunião marcada, formação reprovada ou reenvio', () => {
    for (const [s, motivo] of [[{ reuniaoMarcada: true }, 'reuniao_marcada'], [{ formacaoReprovada: true }, 'formacao_reprovada'], [{ reenvio: true }, 'reenvio']] as const) {
      const r = retornoComHorario(ENVIADO, situacao(s));
      expect(r.horario_no_envio).toBe(motivo);
      expect(r.slots_raw).toBeUndefined();
      expect(String(r.resultado)).not.toContain('quer garantir o horário');
    }
    expect(passoDepoisDoEnvio(situacao({ reenvio: true })).texto).toContain('conseguiu abrir');
  });

  it('agenda sem horário: fecha com a pergunta sem horário, sem inventar', () => {
    const r = retornoComHorario(ENVIADO, situacao({ horario: null }));
    expect(String(r.resultado)).toContain('"posso procurar um horário pra vc?"');
    expect(String(r.resultado)).not.toMatch(/\d{1,2}h/);
    expect(r.slots_raw).toBeUndefined();
  });

  it('envio que não saiu volta como veio', () => {
    const falhou = { id: 't', cronograma_enviado: false, resultado: 'O cronograma NÃO foi enviado.' };
    expect(retornoComHorario(falhou, situacao())).toBe(falhou);
  });
});
