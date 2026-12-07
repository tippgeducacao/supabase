import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  confirmacaoDaReuniao, confirmacaoDoResultado, resultadoConfirmacao, textoConfirmacaoAgendamento,
} from './confirmacaoAgendamento';
import { blocoConfirmacao } from '../crm-webchat/guardas';

const confirmacao = { data: 'sexta-feira, 25/09/2026 às 16:30', monitor: 'Ana', link: 'https://meet.google.com/abc-defg-hij' };

describe('confirmação da reunião: o texto e o que conta como reunião na agenda', () => {
  it('texto fixo, com os dados que a ferramenta devolveu', () => {
    expect(textoConfirmacaoAgendamento(confirmacao)).toBe([
      'Horário reservado pra você:',
      '📅 sexta-feira, 25/09/2026 às 16:30',
      '👨‍💼 Monitor Ana',
      '🔗 Link do meet: https://meet.google.com/abc-defg-hij',
      '',
      'Se você não conseguir comparecer me avisa com 2h de antecedência para eu remanejar esse horário e qualquer dúvida é só me chamar por aqui.',
    ].join('\n'));
  });

  it('sem link devolvido pela agenda, a linha do link sai (nunca inventar); sem nome do monitor, a linha dele sai', () => {
    const semLink = textoConfirmacaoAgendamento({ ...confirmacao, link: '' });
    expect(semLink).not.toContain('Link do meet');
    expect(semLink).toContain('👨‍💼 Monitor Ana');
    const semMonitor = textoConfirmacaoAgendamento({ ...confirmacao, monitor: '' });
    expect(semMonitor).not.toContain('Monitor');
    expect(semMonitor).toContain('🔗 Link do meet: https://meet.google.com/abc-defg-hij');
  });

  it('só reunião de fato criada ou remarcada tem confirmação', () => {
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', confirmacao })).toEqual(confirmacao);
    expect(confirmacaoDoResultado({ agendamento_id: null, confirmacao })).toBeNull(); // modo teste / erro
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1' })).toBeNull();
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', confirmacao: { ...confirmacao, data: ' ' } })).toBeNull();
    expect(confirmacaoDoResultado('Erro ao agendar: sem id_calendar')).toBeNull();
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', confirmacao: { ...confirmacao, link: null, monitor: ' ' } }))
      .toEqual({ ...confirmacao, link: '', monitor: '' });
    // A ferramenta foi chamada e a reunião não nasceu: erro, bloqueio e recusa da trava de horário.
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', status: 'erro', confirmacao })).toBeNull();
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', status: 'bloqueado', confirmacao })).toBeNull();
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', ok: false, confirmacao })).toBeNull();
    expect(confirmacaoDoResultado({ agendamento_id: 'ag-1', trava: 'horario', confirmacao })).toBeNull();
  });

  it('vale para criar e para remarcar, e para nenhuma outra ferramenta', () => {
    const saida = { agendamento_id: 'ag-1', confirmacao };
    expect(confirmacaoDaReuniao('confirmar_agendamento', saida)).toEqual(confirmacao);
    expect(confirmacaoDaReuniao('remarcar_agendamento', saida)).toEqual(confirmacao);
    expect(confirmacaoDaReuniao('consulta_disponibilidade', saida)).toBeNull();
    expect(confirmacaoDaReuniao('remarcar_agendamento', { resultado: 'Nenhum agendamento ativo encontrado para este lead.' })).toBeNull();
    expect(confirmacaoDaReuniao('remarcar_agendamento', { status: 'erro', agendamento_id: 'ag-1', resultado: 'sincronização incompleta' })).toBeNull();
  });

  it('resultado da ferramenta: só os fatos, e o chat do site continua extraindo o link inteiro', () => {
    const resultado = resultadoConfirmacao('ag-1', confirmacao);
    expect(resultado).toBe('Agendamento confirmado. id: ag-1, data: sexta-feira, 25/09/2026 às 16:30, monitor: Ana, link: https://meet.google.com/abc-defg-hij');
    const bloco = blocoConfirmacao(resultado);
    expect(bloco).toContain('🔗 Link do meet: https://meet.google.com/abc-defg-hij\n');
    expect(bloco).toContain('📅 sexta-feira, 25/09/2026 às 16:30');
    expect(bloco).toContain('👨‍💼 Monitor Ana');
  });
});

// TRAVA (07/12/2026): a confirmação nasce da ferramenta e existe em um lugar só. Se o molde voltar para um
// prompt, ou o modelo voltar a ser instruído a escrevê-la, este teste reprova.
describe('trava: o texto da confirmação não volta para os prompts do WhatsApp', () => {
  const ler = (arquivo: string) => readFileSync(fileURLToPath(new URL(arquivo, import.meta.url)), 'utf8');
  it.each(['promptPorEtapa.ts', 'prompts-luna-v2.ts', 'prompts-luna.ts', 'prompts.ts', 'tools-luna-v2.ts', 'tools.ts', 'index.ts'])(
    '%s não traz o molde nem manda o modelo enviar a confirmação', (arquivo) => {
      const texto = ler(arquivo);
      expect(texto).not.toContain('Horário reservado pra você');
      expect(texto).not.toContain('[LINK_MEET_RETORNADO]');
      expect(texto).not.toContain('Envie AGORA ao lead a confirmação');
    });
});
