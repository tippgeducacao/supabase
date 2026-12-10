import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { semAberturaSobrando } from './travaAbertura';
import { FALA_DO_VALOR_COM_AUDIO, FALA_QUEBRA_DO_VALOR, responderComAQuebra, retornoDaQuebraComAudio } from './pedidoDeValor';
import { enviarAudioDeAbertura } from './audioDeAbertura';

// 10/12/2026, caso do lead final 8180 (primeiro lead real da regra): ele abriu com "qual o valor? presencial ou
// online?". A IA mandou a fala do valor E a abertura da oferta, as duas começando por "nessa reta final de ano a
// gente ainda tá trabalhando com o valor de 2026", ofereceu horário por conta dela e o áudio perdeu a vez.
// Decisão do Gustavo: "depois do lead falar, tem que ir esse áudio" e "repetiu 2 vezes nesta reta final, tá bem ruim".
const ABERTURA = 'Nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026 da pós em comportamento e bem-estar de animais de companhia e silvestres, antes do reajuste de janeiro, e eu queria te mostrar a condição, como funcionam as aulas, o cronograma e quem são os professores.';
const MEET = 'É uma conversa rápida no meet com um monitor especialista, uns 10 minutos, e vc já tira suas dúvidas.';
const VALOR = 'O valor integral não é o que vc veria no meet hoje. Nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro, mais em conta e com parcelamento mais leve, e quem apresenta essa condição é o monitor, numa conversa de 10 minutos.';
const HORARIOS = 'Tenho hoje às 17h ou amanhã às 9h. Qual fica melhor pra vc?';

describe('a frase do valor de 2026 não sai duas vezes na mesma fala', () => {
  it('fala do valor + abertura na mesma resposta: a abertura sai, o resto fica', () => {
    const fala = `A pós é online.\n\n${VALOR}\n\n${ABERTURA}\n\n${MEET} ${HORARIOS}`;
    const limpa = semAberturaSobrando(fala);
    expect(limpa).toBe(`A pós é online.\n\n${VALOR}\n\n${HORARIOS}`);
    expect(limpa.match(/nessa reta final de ano/gi)).toHaveLength(1);
  });
  it('a abertura sozinha (sem a fala do valor) não é mexida', () => {
    const fala = `Bacana, clínica de pequenos tem tudo a ver com a pós.\n\n${ABERTURA} ${MEET}`;
    expect(semAberturaSobrando(fala)).toBe(fala);
    expect(semAberturaSobrando(VALOR)).toBe(VALOR);
  });
  it('com o áudio de abertura nesta rodada, a abertura escrita sai sempre: a abertura é o áudio', () => {
    expect(semAberturaSobrando(`Show, pequenos animais combina com a pós.\n\n${ABERTURA} ${MEET}`, true)).toBe('Show, pequenos animais combina com a pós.');
    // Se a fala fosse só a abertura, tirar deixaria o lead sem resposta: fica como está.
    expect(semAberturaSobrando(`${ABERTURA} ${MEET}`, true)).toBe(`${ABERTURA} ${MEET}`);
  });
});

describe('pedido de valor de quem vai receber o áudio: a resposta fica curta e o áudio explica', () => {
  const horario = { data: '2026-12-11', dia_semana: 'sexta-feira', horario: '15:00', vendedor_id: 'v', vendedor_nome: 'x' } as never;
  it('a frase é o começo da fala aprovada do valor, sem a parte que o áudio já diz', () => {
    expect(FALA_QUEBRA_DO_VALOR.startsWith(FALA_DO_VALOR_COM_AUDIO)).toBe(true);
    expect(FALA_DO_VALOR_COM_AUDIO).not.toMatch(/2026|monitor/);
  });
  it('não leva horário (são do áudio) e proíbe a IA de convidar', () => {
    const fixa = retornoDaQuebraComAudio('id', 1);
    expect(fixa.fala_pronta).toBe(FALA_DO_VALOR_COM_AUDIO);
    expect(fixa).not.toHaveProperty('slots_raw');
    const daIa = retornoDaQuebraComAudio('id', 1, true);
    expect(daIa).not.toHaveProperty('fala_pronta');
    expect(String(daIa.instrucao)).toMatch(/não convide e não ofereça horário/);
    expect(daIa.pedido_de_valor).toMatchObject({ estado: 'quebra', com_audio: true });
  });
  it('a quebra é marcada do mesmo jeito; sem horário na agenda o áudio não sai e vale a quebra de sempre', async () => {
    const marcar = vi.fn(async () => {});
    const base = { id: 'id', hojeIso: '2026-12-10', semHoje: false, pedidosAntes: 0, comAudio: true, marcar, agora: Date.parse('2026-12-10T19:00:00.000Z') };
    const comHorario = await responderComAQuebra({ ...base, consultarAgenda: async () => ({ situacao: 'ok', horarios: [horario] }) });
    expect(comHorario.fala_pronta).toBe(FALA_DO_VALOR_COM_AUDIO);
    const semHorario = await responderComAQuebra({ ...base, consultarAgenda: async () => ({ situacao: 'ok', horarios: [] }) });
    expect(String(semHorario.fala_pronta)).toContain('qual período fica melhor');
    expect(marcar).toHaveBeenCalledTimes(2);
  });
});

describe('o áudio vai sempre depois da resposta ao lead', () => {
  it('a IA não consegue oferecer horário na rodada do áudio: a ferramenta de agenda devolve que os horários são do áudio', () => {
    const tools = readFileSync(join(__dirname, 'tools.ts'), 'utf8');
    expect(tools).toMatch(/if \(ctx\.audioDeAberturaPrevisto === true && !comDados\) \{\s*return \{ id: toolUseId, status: 'bloqueado', horarios_no_audio: true/);
    expect(tools).toContain('comAudio: ctx.audioDeAberturaPrevisto === true');
  });
  it('a resposta já levou horários (horário junto do cronograma): o áudio vai, sem segunda oferta', async () => {
    const o = {
      previsto: { voz: 'masculina' as const, roteiro: 'A' as const }, agora: Date.parse('2026-12-10T19:00:00.000Z'), horariosJaNaResposta: true,
      consultarAgenda: vi.fn(async () => null), url: vi.fn(async (a: string) => `https://x/${a}`), enviarAudio: vi.fn(async () => true),
      reservar: vi.fn(async () => true), soltar: vi.fn(async () => {}), confirmar: vi.fn(async () => {}), registrarAudio: vi.fn(async () => {}),
      marcar: vi.fn(async () => {}), registrarConsulta: vi.fn(async () => {}), enviarFala: vi.fn(async () => true), esperar: vi.fn(async () => {}),
    };
    const r = await enviarAudioDeAbertura(o);
    expect(r).toMatchObject({ enviado: true, horariosEnviados: false });
    expect(o.enviarAudio).toHaveBeenCalledTimes(1);
    expect(o.registrarAudio).toHaveBeenCalledTimes(1);
    expect(o.consultarAgenda).not.toHaveBeenCalled();
    expect(o.enviarFala).not.toHaveBeenCalled();
  });
  it('o motor não desiste do áudio porque a IA ofereceu horário', () => {
    const codigo = readFileSync(join(__dirname, 'audioDeAbertura.ts'), 'utf8');
    expect(codigo).not.toContain("motivo: 'horario_ja_ofertado' }); return;");
  });
});
