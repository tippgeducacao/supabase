import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { classificaTelefone } from '../_shared/telefone.ts'
import { canonicalConversationPhone, phoneVariants } from '../crm-whatsapp-send/telefoneConversa.ts'
import { problemaAgendaV1, UUID_AGENDA } from './agendaV1.ts'

type CadastroLead = {
  id: string; nome: string | null; whatsapp: string | null; profissao: string | null
  tempo_formacao: string | null; curso_interesse: string | null; arquivado: boolean | null
}

export async function carregarLeadParaLeituraV1(banco: SupabaseClient, leadId: string) {
  if (!UUID_AGENDA.test(leadId)) return problemaAgendaV1(422, 'lead_id_invalido', 'Informe um identificador de lead válido.')
  const { data: cadastro, error } = await banco.from('leads')
    .select('id,nome,whatsapp,profissao,tempo_formacao,curso_interesse,arquivado')
    .eq('id', leadId.toLowerCase()).maybeSingle<CadastroLead>()
  if (error) return problemaAgendaV1(503, 'cadastro_indisponivel', 'O cadastro do lead está temporariamente indisponível.')
  if (!cadastro) return problemaAgendaV1(404, 'lead_nao_encontrado', 'Lead não encontrado.')
  const whatsapp = cadastro.whatsapp?.trim()
  if (!whatsapp) return problemaAgendaV1(422, 'lead_sem_telefone', 'O cadastro está sem telefone para localizar a conversa.')
  const telefone = canonicalConversationPhone(whatsapp)
  if (!telefone) return problemaAgendaV1(422, 'lead_telefone_invalido', 'O telefone cadastrado para este lead é inválido.')
  const brasileiro = classificaTelefone(whatsapp) === 'br'
  const variantes = phoneVariants(whatsapp)
  const comDdi = brasileiro ? variantes.filter((v) => v.startsWith('55') && v.length >= 12) : variantes
  const remotejids = [...new Set([telefone, ...comDdi])].map((v) => `${v}@s.whatsapp.net`)
  return { cadastro, telefone, variantes, remotejids, brasileiro }
}
