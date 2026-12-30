import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  AVISO_CONFIRMACAO_ENTREGUE, confirmacaoDaReuniao, confirmacaoDoResultado, repeteConfirmacao, resultadoConfirmacao,
  textoConfirmacaoAgendamento, textoHorarioTravado,
} from './confirmacaoAgendamento';
import { blocoConfirmacao } from '../crm-webchat/guardas';

const confirmacao = { data: 'sexta-feira, 25/09/2026 às 16:30', monitor: 'Ana', link: 'https://meet.google.com/abc-defg-hij' };

describe('confirmação da reunião: o texto e o que conta como reunião na agenda', () => {
  it('texto fixo, com os dados que a ferramenta devolveu', () => {
    expect(textoConfirmacaoAgendamento(confirmacao)).toBe([
      'Horário reservado pra você:',
      '📅 sexta-feira, 25/09/2026 às 16:30 de Brasília',
      '👨‍💼 Monitor Ana',
      '🔗 Link do meet: https://meet.google.com/abc-defg-hij',
    ].join('\n'));
    // Trava (17/12/2026): só os dados da reunião, sem pedido de aviso de falta e sem frase de fecho.
    expect(textoConfirmacaoAgendamento(confirmacao)).not.toMatch(/anteced|remanejar|d[uú]vida/i);
  });

  it('mensagem do horário travado: com o primeiro nome do cadastro; nome estranho ou vazio sai sem vocativo', () => {
    expect(textoHorarioTravado('Marina')).toBe('Marina, esse horário está travado na minha agenda para você.');
    expect(textoHorarioTravado(' José ')).toBe('José, esse horário está travado na minha agenda para você.');
    for (const ruim of ['', null, undefined, 'M', '5546999', '🐶', 'Dr.', 'lead_123']) {
      expect(textoHorarioTravado(ruim)).toBe('Esse horário está travado na minha agenda para você.');
    }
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

  it('aviso ao modelo depois da entrega: diz que já foi, e não traz o molde nem manda enviar', () => {
    expect(AVISO_CONFIRMACAO_ENTREGUE).toContain('já enviou ao lead a mensagem de confirmação');
    expect(AVISO_CONFIRMACAO_ENTREGUE).toContain('se não ficou nada pendente, não escreva nada');
    expect(AVISO_CONFIRMACAO_ENTREGUE).not.toMatch(/hor[aá]rio reservado|📅|🔗/i);
  });

  it('mede a repetição: a fala seguinte que traz o link entregue ou o título da confirmação', () => {
    expect(repeteConfirmacao('te espero lá: https://meet.google.com/abc-defg-hij', [confirmacao])).toBe(true);
    expect(repeteConfirmacao('Horário reservado, até sexta', [confirmacao])).toBe(true);
    expect(repeteConfirmacao('te enviei o cronograma aqui em cima também', [confirmacao])).toBe(false);
    // sem link devolvido pela agenda, link vazio não casa com qualquer fala
    expect(repeteConfirmacao('qualquer dúvida me chama', [{ ...confirmacao, link: '' }])).toBe(false);
  });

  it('resultado da ferramenta: só os fatos, e o chat do site continua extraindo o link inteiro', () => {
    const resultado = resultadoConfirmacao('ag-1', confirmacao);
    expect(resultado).toBe('Agendamento confirmado. id: ag-1, data: sexta-feira, 25/09/2026 às 16:30, monitor: Ana, link: https://meet.google.com/abc-defg-hij');
    const bloco = blocoConfirmacao(resultado);
    // Desde 30/12/2026 o cartão do chat do site sai sem emoji.
    expect(bloco).toContain('Link do Meet: https://meet.google.com/abc-defg-hij\n');
    expect(bloco).toContain('Data: sexta-feira, 25/09/2026 às 16:30 de Brasília');
    expect(bloco).toContain('Monitor: Ana');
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
