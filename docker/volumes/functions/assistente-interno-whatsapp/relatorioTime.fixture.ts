// Fixture do Relatório do time: o formato que comercial_relatorio_time_dados devolve (amostra
// real de 18–24/11/2026, enxugada e com ids falsos). Usada pelo teste da régua/PDF e pelo da tela.

export const V = (id: string) => `00000000-0000-4000-8000-${id.padStart(12, "0")}`;

/** O formato que comercial_relatorio_time_dados devolve (amostra real de 18–24/11/2026, enxugada). */
export function dadosSemana(over: Record<string, unknown> = {}) {
  return {
    periodo: { de: "2026-11-18", ate: "2026-11-24" },
    vendedores_chegada: [
      { id: V("1"), nome: "Adones", ativo: true, user_type: "vendedor", leads: 99 },
      { id: V("2"), nome: "Leticia Carolina", ativo: true, user_type: "coordenador", leads: 89 },
      { id: V("3"), nome: "Suéli", ativo: true, user_type: "vendedor", leads: 89 },
      // SDR que apareceu na chegada não entra na tabela dos vendedores.
      { id: V("9"), nome: "Alguém SDR", ativo: true, user_type: "sdr", leads: 4 },
    ],
    vendedores_atividade: [
      { id: V("1"), nome: "Adones", ativo: true, user_type: "vendedor", reunioes: 20, avaliadas: 18, compareceram: 12, nao_compareceram: 5, canceladas: 2, desqualificadas: 1, a_realizar: 0, convertidas: 5 },
      { id: V("2"), nome: "Leticia Carolina", ativo: true, user_type: "coordenador", reunioes: 10, avaliadas: 9, compareceram: 4, nao_compareceram: 5, canceladas: 1, a_realizar: 0, convertidas: 0 },
      // Só reunião, sem lead novo no período: entra com leads 0.
      { id: V("4"), nome: "João Pedro Colombo", ativo: true, user_type: "vendedor", reunioes: 3, avaliadas: 3, compareceram: 3, nao_compareceram: 0, canceladas: 0, a_realizar: 0, convertidas: 1 },
    ],
    vendedores_cobertura: { reunioes_sem_dono: 0, convertidas_sem_vendedor: 0 },
    vendedores_extras: {
      periodo: { de: "2026-11-18", ate: "2026-11-24" },
      linhas: [
        { vendedor_id: V("1"), nome: "Adones", ativo: true, indicacoes_cadastradas: 8, organicos_cadastrados: 2, tempo_conversa_segundos: 3725, mensagens_humanas_enviadas: 300, mensagens_com_lead: 280, leads_contatados_whatsapp: 70 },
        { vendedor_id: V("2"), nome: "Leticia Carolina", ativo: true, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: null, mensagens_humanas_enviadas: 10, mensagens_com_lead: 8, leads_contatados_whatsapp: 4 },
        { vendedor_id: V("3"), nome: "Suéli", ativo: true, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: 0, mensagens_humanas_enviadas: 0, mensagens_com_lead: 0, leads_contatados_whatsapp: 0 },
        { vendedor_id: V("4"), nome: "João Pedro Colombo", ativo: true, indicacoes_cadastradas: 1, organicos_cadastrados: 0, tempo_conversa_segundos: 60, mensagens_humanas_enviadas: 20, mensagens_com_lead: 20, leads_contatados_whatsapp: 10 },
        // Só atividade (trabalhou lead antigo): entra na tabela.
        { vendedor_id: V("5"), nome: "Ana Ligia", ativo: true, indicacoes_cadastradas: 0, organicos_cadastrados: 1, tempo_conversa_segundos: 0, mensagens_humanas_enviadas: 5, mensagens_com_lead: 5, leads_contatados_whatsapp: 5 },
        // Sem nada: não entra.
        { vendedor_id: V("6"), nome: "Parado", ativo: true, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: 0, mensagens_humanas_enviadas: 0, mensagens_com_lead: 0, leads_contatados_whatsapp: 0 },
      ],
      cobertura: {},
    },
    sdrs_atividade: {
      linhas: [
        { sdr_id: V("11"), nome: "Brenda Aparecida", ativo: true, agendamentos: 4, comparecimentos: 1, nao_compareceram: 2, matriculas: 0, indicacoes_cadastradas: 0, organicos_cadastrados: 30, tempo_conversa_segundos: 2077, mensagens_humanas_enviadas: 67, mensagens_com_lead: 60, leads_contatados_whatsapp: 20 },
        { sdr_id: V("12"), nome: "Flávia", ativo: true, agendamentos: 13, comparecimentos: 11, nao_compareceram: 1, matriculas: 6, indicacoes_cadastradas: 2, organicos_cadastrados: 24, tempo_conversa_segundos: 74, mensagens_humanas_enviadas: 134, mensagens_com_lead: 130, leads_contatados_whatsapp: 50 },
        { sdr_id: V("13"), nome: "Hallana", ativo: true, agendamentos: 0, comparecimentos: 0, nao_compareceram: 0, matriculas: 0, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: null, mensagens_humanas_enviadas: 0, mensagens_com_lead: 0, leads_contatados_whatsapp: 0 },
        { sdr_id: V("14"), nome: "IA SDR", ativo: true, agendamentos: 60, comparecimentos: 30, nao_compareceram: 20, matriculas: 8, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: null, mensagens_humanas_enviadas: 0, mensagens_com_lead: 0, leads_contatados_whatsapp: 0 },
        // Inativa e sem nada no período: fora.
        { sdr_id: V("15"), nome: "Saiu", ativo: false, agendamentos: 0, comparecimentos: 0, nao_compareceram: 0, matriculas: 0, indicacoes_cadastradas: 0, organicos_cadastrados: 0, tempo_conversa_segundos: null, mensagens_humanas_enviadas: 0, mensagens_com_lead: 0, leads_contatados_whatsapp: 0 },
      ],
      cobertura: { mensagens_humanas_sem_autor: 0 },
    },
    sdrs_recebidos: {
      linhas: [
        { usuario_id: V("11"), nome: "Brenda Aparecida", ativo: true, leads_recebidos: 50 },
        { usuario_id: V("12"), nome: "Flávia", ativo: true, leads_recebidos: 90 },
        { usuario_id: V("14"), nome: "IA SDR", ativo: true, leads_recebidos: 10 },
      ],
    },
    cpl: { cobertura: { dias_meta: 7, dias_google: 7, historico_parcial: false }, leads_pago: 1000, verba_centavos: 3_500_000 },
    semana: { ini: "2026-11-18", fim: "2026-11-24", ano: 2026, numero: 46, em_andamento: false },
    metas: [
      { usuario_id: V("1"), familia: "vendedor", pontos: 6, meta: 8, pct: 75, pontos_base: 6, pontos_vr: 0, nome: "Adones", ativo: true, teste: false },
      { usuario_id: V("2"), familia: "vendedor", pontos: 0, meta: 9, pct: 0, pontos_base: 0, pontos_vr: 0, nome: "Leticia Carolina", ativo: true, teste: false },
      { usuario_id: V("3"), familia: "vendedor", pontos: 0, meta: 8, pct: 0, pontos_base: 0, pontos_vr: 0, nome: "Suéli", ativo: true, teste: false },
      { usuario_id: V("4"), familia: "vendedor", pontos: 9.9, meta: 9, pct: 110, pontos_base: 9.9, pontos_vr: 0, nome: "João Pedro Colombo", ativo: true, teste: false },
      { usuario_id: V("11"), familia: "sdr", pontos: 3.8, meta: 40, pct: 9.5, pontos_base: 3.8, pontos_vr: 0, nome: "Brenda Aparecida", ativo: true, teste: false },
      { usuario_id: V("12"), familia: "sdr", pontos: 85, meta: 50, pct: 170, pontos_base: 81, pontos_vr: 4, nome: "Flávia", ativo: true, teste: false },
      { usuario_id: V("13"), familia: "sdr", pontos: 0, meta: 40, pct: 0, pontos_base: 0, pontos_vr: 0, nome: "Hallana", ativo: true, teste: false },
      { usuario_id: V("14"), familia: "sdr", pontos: 77, meta: 40, pct: 192.5, pontos_base: 77, pontos_vr: 0, nome: "IA SDR", ativo: true, teste: false },
      // Tem meta e nenhuma linha nas tabelas (sem lead novo, reunião ou atividade): a planilha
      // esconde, o relatório não pode deixar sumir (Ana Clara e Jaine na semana 46).
      { usuario_id: V("7"), familia: "vendedor", pontos: 0, meta: 7, pct: 0, pontos_base: 0, pontos_vr: 0, nome: "Jaine De Quadros De Oliveira", ativo: true, teste: false, criado_em: "2026-10-01" },
      // Cadastrada DEPOIS do fim do período (26/11 > 24/11): não existia na semana, fica fora.
      { usuario_id: V("9"), familia: "vendedor", pontos: 0, meta: 7, pct: 0, pontos_base: 0, pontos_vr: 0, nome: "Ana Clara Alves Rodrigues", ativo: true, teste: false, criado_em: "2026-11-26" },
      // Conta de teste com meta: fora de tudo.
      { usuario_id: V("8"), familia: "vendedor", pontos: 0, meta: 7, pct: 0, pontos_base: 0, pontos_vr: 0, nome: "teste guilherme", ativo: true, teste: true },
    ],
    funcoes_sdr: [
      { sdr_id: V("11"), funcao: "captacao" },
      { sdr_id: V("12"), funcao: "reativacao" },
      { sdr_id: V("14"), funcao: "automacao" },
    ],
    ...over,
  };
}

/**
 * O formato que comercial_relatorio_time_comparativo devolve, para o semanal de 18–24/11 da fixture
 * (atual) e para a semana anterior, 11–17/11 (anterior). Números inventados em torno do quadro
 * manual de 30/11/2026.
 */
export function comparativoSemana() {
  const semanas = [
    { inicio: "2026-10-28", fim: "2026-11-03", numero: 43, parcial: false },
    { inicio: "2026-11-04", fim: "2026-11-10", numero: 44, parcial: false },
    { inicio: "2026-11-11", fim: "2026-11-17", numero: 45, parcial: false },
    { inicio: "2026-11-18", fim: "2026-11-24", numero: 46, parcial: false },
    { inicio: "2026-11-25", fim: "2026-12-01", numero: 47, parcial: true },
  ].slice(0, 4);
  const atual = {
    periodo: { de: "2026-11-18", ate: "2026-11-24" },
    conversas: [
      { user_id: V("1"), mensagens: 806, audios: 155, leads_conversa: 84, dias_com_mensagem: 3, msg_por_lead: 5.2, escreveu: 100, r15: 57.67, sem24: 15.63 },
      // Poucas vezes em que o lead escreveu: a taxa sai, mas sem cor.
      { user_id: V("2"), mensagens: 40, audios: 10, leads_conversa: 8, dias_com_mensagem: 2, msg_por_lead: 4.65, escreveu: 2, r15: 100, sem24: 0 },
      { user_id: V("4"), mensagens: 300, audios: 60, leads_conversa: 120, dias_com_mensagem: 2, msg_por_lead: 1.68, escreveu: 40, r15: 66.03, sem24: 10.9 },
      { user_id: V("5"), mensagens: 90, audios: 30, leads_conversa: 30, dias_com_mensagem: 3, msg_por_lead: 4.13, escreveu: 20, r15: 51.88, sem24: 29.32 },
    ],
    resultado: [
      { user_id: V("1"), matriculas: 5, agenda: 18, marcou: 6, agenda_propria: 33.33 },
      { user_id: V("2"), matriculas: 0, agenda: 13, marcou: 2, agenda_propria: 15.38 },
      { user_id: V("4"), matriculas: 1, agenda: 3, marcou: 1, agenda_propria: 33.33 },
    ],
    semanas,
    metas: [
      { user_id: V("1"), pontos: [8.9, 13, 4.3, 6], meta: [8, 8, 8, 8] },
      { user_id: V("2"), pontos: [2, 3, 0.2, 0], meta: [9, 9, 9, 9] },
    ],
  };
  const anterior = {
    periodo: { de: "2026-11-11", ate: "2026-11-17" },
    conversas: [
      { user_id: V("1"), mensagens: 600, audios: 120, leads_conversa: 60, dias_com_mensagem: 3, msg_por_lead: 5.1, escreveu: 90, r15: 50, sem24: 20 },
      { user_id: V("2"), mensagens: 50, audios: 12, leads_conversa: 10, dias_com_mensagem: 2, msg_por_lead: 4.6, escreveu: 30, r15: 60, sem24: 10 },
      { user_id: V("5"), mensagens: 70, audios: 25, leads_conversa: 20, dias_com_mensagem: 3, msg_por_lead: 4, escreveu: 15, r15: 40, sem24: 30 },
    ],
    resultado: [
      { user_id: V("1"), matriculas: 3, agenda: 15, marcou: 3, agenda_propria: 20 },
      { user_id: V("2"), matriculas: 0, agenda: 2, marcou: 0, agenda_propria: 0 },
    ],
    semanas: semanas.slice(0, 3),
    metas: [],
  };
  return { atual, anterior };
}
