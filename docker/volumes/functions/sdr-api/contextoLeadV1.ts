import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { notaDasAnotacoes, reuniaoComAnotacao } from '../crm-agente-sdr/anotacoesVendedor.ts'
import { carregarDiasSemAtendimento, extrairPrimeiroNome, montarContextoTemporal, notaDoCurso, notaDoNome } from '../crm-agente-sdr/contexto.ts'
import { cursoDoCardSeFaltar } from '../crm-agente-sdr/cursoDoCard.ts'
import { carregarStatusMateriais } from '../crm-agente-sdr/envioMateriais.ts'
import { avaliarFicha, montarBlocoFicha, type Jornada } from '../crm-agente-sdr/fichaAtendimento.ts'
import { limpoEm } from '../crm-agente-sdr/limparTeste.ts'
import { pausaVigente, type LeadComPausa } from '../crm-agente-sdr/pausa.ts'
import { carregarReunioesDoLead, notaDasReunioes, reuniaoMarcadaNaAgenda, situacaoDaReuniao } from '../crm-agente-sdr/reunioesDoLead.ts'
import { chaveDeEnsaioLigada } from '../crm-agente-sdr/respostaAutomatica.ts'
import { problemaAgendaV1, responderAgendaV1, UUID_AGENDA } from './agendaV1.ts'
import { carregarLeadParaLeituraV1 } from './leadLeituraV1.ts'

type FichaPersistida = LeadComPausa & {
  nome: string | null; formacao_academica: string | null; curso_interesse_original: string | null
  jornada: Jornada | null; nao_perturbe: boolean | null; iniciar_atendimento: boolean | null
  modo_recontato: boolean | null; agente_atual: string | null; agendado: boolean | null
}

async function contaDoUltimoInbound(banco: SupabaseClient, variantes: string[]) {
  const { data: msg, error } = await banco.from('crm_whatsapp_messages').select('wa_account_id')
    .in('telefone', variantes).eq('direcao', 'inbound').not('wa_account_id', 'is', null)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle()
  if (error) return { status: 'indisponivel', conta: null }
  if (!msg?.wa_account_id) return { status: 'sem_conta', conta: null }

  const { data: conta, error: erroConta } = await banco.from('crm_whatsapp_accounts')
    .select('id,nome,numero_display,agente_ia_persona,agente_ia_ativo').eq('id', msg.wa_account_id).maybeSingle()
  if (erroConta || !conta) return { status: 'indisponivel', conta: null }
  return { status: 'localizada', conta: {
    id: conta.id, nome: conta.nome ?? null, numero: conta.numero_display ?? null,
    persona: conta.agente_ia_persona ?? null, ia_ativa: conta.agente_ia_ativo === true,
  } }
}

async function resolverCursoDoContexto(banco: SupabaseClient, nome: string) {
  if (!nome) return { status: 'nao_informado', id: null, nome: null }
  const { data, error } = await banco.rpc('fn_sdr_api_resolver_pos_graduacao', { p_valor: nome })
  if (error) return { status: 'indisponivel', id: null, nome }
  if (typeof data?.id !== 'string' || !UUID_AGENDA.test(data.id) || data.via === 'fuzzy') {
    return { status: 'nao_confirmado', id: null, nome }
  }
  return { status: 'confirmado', id: data.id, nome: typeof data.nome === 'string' && data.nome.trim() ? data.nome : nome }
}

export async function contextoLeadV1(banco: SupabaseClient, leadId: string): Promise<Response> {
  const lead = await carregarLeadParaLeituraV1(banco, leadId)
  if (lead instanceof Response) return lead
  const { cadastro, telefone, variantes, remotejids, brasileiro } = lead
  const agora = new Date()

  const [ficha, canal, reunioes, aluno, diasSemAtendimento] = await Promise.all([
    banco.from('cliente_ppg_leads_sdr').select('nome,formacao_academica,curso_interesse_original,jornada,nao_perturbe,iniciar_atendimento,pausa_ia,pausa_ia_ate,modo_recontato,agente_atual,agendado')
      .in('remotejid', remotejids).order('id', { ascending: false }).limit(1).maybeSingle<FichaPersistida>(),
    contaDoUltimoInbound(banco, variantes),
    // Para DDI estrangeiro, a leitura pelo ID basta e evita a comparação com telefones brasileiros.
    carregarReunioesDoLead(banco, brasileiro ? telefone : '', cadastro.id),
    brasileiro ? banco.rpc('crm_e_aluno_telefone', { p_telefone: telefone }) : Promise.resolve(null),
    carregarDiasSemAtendimento(banco),
  ])
  if (ficha.error) return problemaAgendaV1(503, 'contexto_indisponivel', 'Não foi possível consultar a ficha do lead. Atualize o contexto antes de iniciar a rodada.')
  const sdr = ficha.data
  const cursoDoSdr = sdr?.curso_interesse_original?.trim()
  const comAnotacao = reuniaoComAnotacao(reunioes, agora)
  const [cursoDoCard, materiais, anotacaoLigada] = await Promise.all([
    brasileiro && !cursoDoSdr ? cursoDoCardSeFaltar(banco, telefone, sdr) : Promise.resolve(null),
    carregarStatusMateriais(banco, { telefone, waAccountId: canal.conta?.id ?? null, variantesTelefone: variantes }, limpoEm(sdr)),
    comAnotacao ? chaveDeEnsaioLigada(banco, 'anotacoes_vendedor', telefone) : Promise.resolve(false),
  ])
  const curso = await resolverCursoDoContexto(banco, cursoDoSdr || cursoDoCard || cadastro.curso_interesse?.trim() || '')
  let anotacoes = ''
  if (comAnotacao && anotacaoLigada) {
    const { data, error } = await banco.from('agendamentos').select('data_agendamento,resumo_reuniao,objecoes_apresentadas')
      .eq('id', comAnotacao.id).maybeSingle()
    if (!error && data) anotacoes = notaDasAnotacoes(data, comAnotacao.monitor)
  }

  const jornada = sdr?.jornada && typeof sdr.jornada === 'object' && !Array.isArray(sdr.jornada) ? sdr.jornada : {}
  const tempoFormacao = jornada.coleta?.tempo_formacao
  const coleta = { ...jornada.coleta, tempo_formacao: tempoFormacao === null ? null : tempoFormacao || cadastro.tempo_formacao }
  const entrada = { cadastro: cadastro.profissao?.trim() || sdr?.formacao_academica?.trim() || null,
    jornada: { ...jornada, coleta }, agendado: sdr?.agendado === true, inicioRodada: agora.toISOString() }
  const avaliacao = avaliarFicha(entrada)
  const pausada = pausaVigente(sdr, agora.getTime())
  const nome = sdr?.nome?.trim() || cadastro.nome
  const notaAgenda = reunioes === null
    ? 'A situação atual das reuniões está indisponível. Verifique a agenda antes de confirmar um horário citado no histórico.'
    : notaDasReunioes(reunioes, agora) || 'A agenda atual está sem reuniões registradas para este lead.'
  const mensagem = [montarContextoTemporal(diasSemAtendimento), notaDoNome(extrairPrimeiroNome(nome)),
    notaDoCurso(curso.status === 'confirmado' ? curso.nome : null), notaAgenda, anotacoes,
    montarBlocoFicha(entrada, avaliacao), materiais].filter(Boolean).map((texto) => texto.trim()).join('\n\n')

  return responderAgendaV1(200, {
    lead_id: cadastro.id, consultado_em: agora.toISOString(),
    cadastro: { nome, profissao: cadastro.profissao, arquivado: cadastro.arquivado === true },
    curso, canal,
    atendimento: {
      ficha_existe: sdr !== null, pausada, pausa_ate: pausada ? sdr?.pausa_ia_ate ?? null : null,
      nao_perturbe: sdr?.nao_perturbe === true, iniciar_atendimento: sdr?.iniciar_atendimento === true,
      modo_recontato: sdr?.modo_recontato === true, agente_atual: sdr?.agente_atual ?? null,
      aluno_matriculado: aluno?.error || typeof aluno?.data !== 'boolean' ? null : aluno.data,
    },
    ficha: {
      graduacao: coleta.graduacao || sdr?.formacao_academica || avaliacao.profissao,
      graduacao_concluida: coleta.graduacao_concluida ?? (avaliacao.graduacaoConcluida ? 'sim' : null),
      tempo_formacao: coleta.tempo_formacao,
      area_atuacao: coleta.area_atuacao ?? null,
      pergunta_confirmacao_formacao: avaliacao.perguntaConfirmacaoFormacao,
    },
    agenda: {
      reuniao_marcada: reuniaoMarcadaNaAgenda(reunioes, agora),
      reunioes: reunioes?.map((r) => ({
        id: r.id, status: r.status, situacao: situacaoDaReuniao(r, agora), resultado_reuniao: r.resultado_reuniao,
        data_agendamento: r.data_agendamento, data_fim_agendamento: r.data_fim_agendamento ?? null,
        monitor: r.monitor, mudou_em: r.mudou_em, mudou_por: r.mudou_por, compareceu_antes: r.compareceu_antes === true,
      })) ?? null,
    },
    materiais: { mensagem: materiais.trim() }, mensagem,
  })
}
