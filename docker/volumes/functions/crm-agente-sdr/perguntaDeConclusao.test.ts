import { describe, expect, it } from 'vitest';
import { perguntaSobreAGraduacao } from './avaliacaoPelaFicha.ts';
import { leadConfirmouConclusao } from './confirmacaoPelaConversa.ts';
import { falaDoHorario } from './followupToques.ts';
import { perguntaDeConclusao, perguntaSemAbertura } from './perguntaDeConclusao.ts';

// Texto do Gustavo (08/12/2026): a pergunta de conclusão é simples e vai sozinha, sem "aí procuro um horário
// pra vc". Este teste trava o texto e o que depende dele: a leitura do "sim" curto, a conferência de que a
// fala da IA pergunta a graduação e as duas falas que já trazem o seu "só me confirma".
const PERGUNTA = 'só me confirma, sua graduação em Medicina Veterinária está concluída?';

describe('pergunta de conclusão da graduação', () => {
  it('o texto é o aprovado', () => {
    expect(perguntaDeConclusao('Medicina Veterinária')).toBe(PERGUNTA);
  });

  it('o "sim" curto que a responde vale como conclusão confirmada', () => {
    const conversa = [{ role: 'assistant', content: PERGUNTA }, { role: 'user', content: 'Sim' }] as any;
    expect(leadConfirmouConclusao(conversa)).toBe(true);
  });

  it('a fala que a traz é reconhecida como pergunta sobre a graduação (o motor não a troca)', () => {
    expect(perguntaSobreAGraduacao(PERGUNTA)).toBe(true);
  });

  it('fala que já abre com "só me confirma" não repete a abertura', () => {
    expect(perguntaSemAbertura(PERGUNTA)).toBe('sua graduação em Medicina Veterinária está concluída?');
    expect(perguntaSemAbertura('qual é a sua graduação, e vc já se formou?')).toBe('qual é a sua graduação, e vc já se formou?');
    const toque = falaDoHorario({ nome: '', horarios: [{ data: '2026-12-09', horario: '09:00', vendedor_id: 'v1' }] as any,
      hojeIso: '2026-12-08', conviteFeito: true, perguntaFormacao: PERGUNTA } as any);
    expect(toque).toContain(' e só me confirma: sua graduação em Medicina Veterinária está concluída?');
    expect(toque).not.toContain('só me confirma: só me confirma');
  });
});

// Texto do Gustavo (08/12/2026): horário pedido que não está na agenda é "o horário das 17h foi preenchido já.",
// seguido das opções. Antes a IA escrevia "às 17h não tenho horário disponível".
describe('horário pedido que não está na agenda', () => {
  it('o prompt por etapa e as personas do conjunto ensinam a mesma fala', async () => {
    const { blocoDaEtapa } = await import('./promptPorEtapa.ts');
    const { V2_PERSONA_ABERTURA, V2_PERSONA_FECHAMENTO, V2_FICHA } = await import('./prompts-luna-v2.ts');
    const FALA = '"o horário das 17h foi preenchido já."';
    expect(blocoDaEtapa('agendamento', 'da pós')).toContain(FALA);
    expect(V2_PERSONA_ABERTURA).toContain(FALA);
    expect(V2_PERSONA_FECHAMENTO).toContain(FALA);
    expect(`${V2_PERSONA_ABERTURA}${V2_PERSONA_FECHAMENTO}`).not.toContain('não aparece disponível agora');
    expect(V2_FICHA).toContain('só me confirma, sua graduação em medicina veterinária está concluída?');
    expect(V2_FICHA).not.toContain('aí eu já procuro um horário');
  });
});
