import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { VERSAO_REGRA_ELEGIBILIDADE } from '../crm-agente-sdr/elegibilidadeAgendamento.ts'
import { problemaAgendaV1, responderAgendaV1, telefoneDoLeadAgendaV1, UUID_AGENDA } from './agendaV1.ts'

const PENDENCIAS = new Set([
  'elegibilidade_ausente', 'elegibilidade_pendente', 'elegibilidade_fatos_alterados', 'regra_desatualizada',
])

const consultaIndisponivel = () => problemaAgendaV1(503, 'elegibilidade_indisponivel',
  'Não foi possível consultar a aprovação acadêmica agora. Aguarde uma consulta concluída antes de confirmar a reunião.')

export async function consultarElegibilidadeV1(banco: SupabaseClient, url: URL): Promise<Response> {
  const lead = (url.searchParams.get('lead_id') ?? '').toLowerCase()
  const curso = (url.searchParams.get('curso_id') ?? '').toLowerCase()
  if (!UUID_AGENDA.test(lead) || !UUID_AGENDA.test(curso)) {
    return problemaAgendaV1(422, 'pedido_invalido', 'Informe lead_id e curso_id para consultar a aprovação acadêmica.')
  }
  const telefone = await telefoneDoLeadAgendaV1(banco, lead)
  if (typeof telefone !== 'string') return telefone

  const { data, error } = await banco.rpc('crm_agente_elegibilidade_consultar', {
    p_telefone: telefone, p_curso: curso, p_regra_versao: VERSAO_REGRA_ELEGIBILIDADE,
  })
  if (error) return consultaIndisponivel()
  const consulta = { lead_id: lead, curso_id: curso }
  if (data?.success === true) {
    if (data.decisao !== 'aprovado' || data.curso_id !== curso || data.regra_versao !== VERSAO_REGRA_ELEGIBILIDADE
        || typeof data.avaliacao_id !== 'string' || !UUID_AGENDA.test(data.avaliacao_id)) {
      return consultaIndisponivel()
    }
    return responderAgendaV1(200, {
      ...consulta, status: 'aprovado', elegibilidade_id: data.avaliacao_id,
      mensagem: 'A avaliação acadêmica para esta pós está aprovada. Se o lead já escolheu um horário disponível, confirme o agendamento. ' +
        'Se ainda não escolheu, consulte a agenda e ofereça horários para a conversa com o monitor.',
    })
  }

  if (data?.success !== false) return consultaIndisponivel()
  const motivo = data.code
  if (motivo === 'curso_nao_resolvido') {
    return problemaAgendaV1(404, 'pos_nao_encontrada', 'Pós-graduação não encontrada.')
  }
  if (motivo === 'telefone_invalido') {
    return problemaAgendaV1(422, 'lead_telefone_invalido', 'O telefone cadastrado para este lead é inválido.')
  }
  if (data.decisao === 'reprovado' && motivo === 'elegibilidade_reprovada') {
    return responderAgendaV1(200, {
      ...consulta, status: 'reprovado', motivo,
      mensagem: 'A avaliação acadêmica para esta pós foi reprovada. Siga a orientação já recebida na avaliação. ' +
        'Se o lead informou novos dados acadêmicos, solicite uma nova avaliação antes de marcar a reunião.',
    })
  }
  if (data.decisao === 'pendente' && PENDENCIAS.has(motivo)) {
    return responderAgendaV1(200, {
      ...consulta, status: 'pendente', motivo,
      mensagem: 'Ainda não há uma aprovação acadêmica válida para esta pós. Verifique a compatibilidade com os dados que o lead já informou. ' +
        'Se faltar algum dado, pergunte somente o que falta. Aguarde a aprovação para confirmar a reunião.',
    })
  }
  return consultaIndisponivel()
}
