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
// A fala mora na ferramenta da agenda, que todo caminho do conjunto lê (abertura, fechamento, recontato, aula,
// campanha direta e prompt por etapa). Em 08/12 ela estava só em duas personas e no bloco de agendamento: no
// teste real o recontato respondeu "às 17h não tenho hj".
describe('horário pedido que não está na agenda', () => {
  const FALA = 'o horário das 17h foi preenchido já.';
  it('a ferramenta da agenda ensina a fala, com e sem o prompt por etapa', async () => {
    const { DESCRICOES_V2 } = await import('./tools-luna-v2.ts');
    const { descricoesPorEtapa } = await import('./promptPorEtapa.ts');
    const descricao = DESCRICOES_V2.consulta_disponibilidade.descricao;
    expect(descricao).toContain(FALA);
    const [porEtapa] = descricoesPorEtapa([{ name: 'consulta_disponibilidade', description: descricao }]);
    expect(porEtapa.description).toContain(FALA);
  });
  it('nenhum prompt do conjunto repete a fala: a fonte é uma só', async () => {
    const v2 = await import('./prompts-luna-v2.ts');
    const { blocoDaEtapa, PROMPT_FIXO } = await import('./promptPorEtapa.ts');
    const prompts = Object.values(v2).filter((x) => typeof x === 'string').join('\n');
    expect(prompts).not.toContain('foi preenchido já');
    expect(`${PROMPT_FIXO}${blocoDaEtapa('agendamento', 'da pós')}`).not.toContain('foi preenchido já');
    expect(prompts).not.toContain('não aparece disponível agora');
    expect(v2.V2_FICHA).toContain('só me confirma, sua graduação em medicina veterinária está concluída?');
    expect(v2.V2_FICHA).not.toContain('aí eu já procuro um horário');
  });
});
