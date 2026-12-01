import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3'
import { verificarCompatibilidade } from '../crm-agente-sdr/compatibilidadeCurso.ts'
import { avaliarConclusao } from '../crm-agente-sdr/elegibilidadeFormatura.ts'
import { avaliarFicha, carregarFicha, type FichaCarregada } from '../crm-agente-sdr/fichaAtendimento.ts'
import { jidsDoTelefone } from '../crm-agente-sdr/historico.ts'
import { PRAZO_MODELO_PILOTO_MS } from '../crm-agente-sdr/prazoModelo.ts'
import type { CtxConversa } from '../crm-agente-sdr/tools.ts'
import { problemaAgendaV1, responderAgendaV1, UUID_AGENDA } from './agendaV1.ts'

class DadosAcademicosAlterados extends Error {}

const avaliacaoIndisponivel = () => problemaAgendaV1(503, 'avaliacao_indisponivel',
  'A avaliação acadêmica não pôde ser concluída. Consulte o resultado registrado antes de confirmar a reunião.')

const texto = (valor: unknown) => typeof valor === 'string' ? valor.trim() : ''

function prepararAvaliacao(ficha: FichaCarregada, conclusaoDoCrm: unknown, curso: string) {
  const coleta = ficha.entrada.jornada.coleta ?? {}
  const conclusao = coleta.tempo_formacao === null ? '' : texto(coleta.tempo_formacao) || texto(conclusaoDoCrm)
  const entrada = { ...ficha.entrada, jornada: { ...ficha.entrada.jornada,
    coleta: { ...coleta, tempo_formacao: conclusao },
  } }
  let avaliacao = avaliarFicha(entrada)
  const agora = new Date()
  const previsao = conclusao ? avaliarConclusao(conclusao, null, agora).leitura : null
  const estudante = !avaliacao.semGraduacao && !avaliacao.graduacaoConcluida && (
    coleta.graduacao_concluida === 'cursando' || avaliacao.grupo === 'estudante'
    || previsao?.tipo === 'posicao_no_curso' || (previsao?.tipo === 'data' && previsao.data > agora)
  )
  if (estudante) {
    entrada.jornada.coleta.graduacao_concluida = 'cursando'
    avaliacao = avaliarFicha(entrada)
  }
  const formacao = texto(coleta.graduacao) || avaliacao.profissao
  if (!avaliacao.semGraduacao && !formacao) {
    return { motivo: 'formacao_ausente', mensagem: 'Pergunte qual é o curso de graduação do lead e registre a resposta para avaliar a compatibilidade.' }
  }
  if (!avaliacao.semGraduacao && !avaliacao.graduacaoConcluida && !estudante && !avaliacao.perguntaConfirmacaoFormacao) {
    return { motivo: 'conclusao_nao_confirmada', mensagem: 'Pergunte somente se o lead já concluiu a graduação ou ainda está cursando. Registre a resposta e refaça a avaliação.' }
  }

  return {
    ficha: { ...ficha, entrada, avaliacao },
    input: {
      curso_interesse: curso,
      formacao_academica: formacao ?? 'Sem formação superior',
      contexto_qualificacao: avaliacao.semGraduacao ? 'sem_graduacao' : estudante ? 'estudante' : 'normal',
      ...(estudante ? { conclusao_graduacao_bruta: conclusao } : {}),
    },
    evidencia: { conclusao, graduacaoConcluida: coleta.graduacao_concluida ?? null, pergunta: avaliacao.perguntaConfirmacaoFormacao },
  }
}

export async function avaliarElegibilidadeV1(banco: SupabaseClient, req: Request): Promise<Response> {
  const corpo: unknown = await req.json().catch(() => null)
  if (!corpo || typeof corpo !== 'object' || Object.keys(corpo).length !== 2
      || !('lead_id' in corpo) || typeof corpo.lead_id !== 'string' || !UUID_AGENDA.test(corpo.lead_id)
      || !('curso_id' in corpo) || typeof corpo.curso_id !== 'string' || !UUID_AGENDA.test(corpo.curso_id)) {
    return problemaAgendaV1(422, 'pedido_invalido', 'Informe somente lead_id e curso_id para avaliar a compatibilidade acadêmica.')
  }
  const lead = corpo.lead_id.toLowerCase()
  const curso = corpo.curso_id.toLowerCase()
  const consulta = { lead_id: lead, curso_id: curso }
  const lerLead = () => banco.from('leads').select('whatsapp, tempo_formacao').eq('id', lead).maybeSingle()
  const { data: cadastro, error: erroLead } = await lerLead()
  if (erroLead) return avaliacaoIndisponivel()
  if (!cadastro) return problemaAgendaV1(404, 'lead_nao_encontrado', 'Lead não encontrado.')
  const telefone = texto(cadastro.whatsapp)
  if (!telefone) return problemaAgendaV1(422, 'lead_sem_telefone', 'O lead está sem telefone para a avaliação acadêmica.')

  const { data: pos, error: erroPos } = await banco.rpc('fn_sdr_api_resolver_pos_graduacao', { p_valor: curso })
  if (erroPos) return avaliacaoIndisponivel()
  if (pos?.id !== curso || !texto(pos.nome)) return problemaAgendaV1(404, 'pos_nao_encontrada', 'Pós-graduação não encontrada.')
  const nomePos = texto(pos.nome)
  const ctx: CtxConversa = {
    telefone, remotejid: jidsDoTelefone(telefone)[0], leadId: lead,
    waAccountId: null, oportunidadeId: null, ficha: { inicioRodada: new Date().toISOString() },
  }
  const ficha = await carregarFicha(banco, ctx)
  if (!ficha) return avaliacaoIndisponivel()
  const dados = prepararAvaliacao(ficha, cadastro.tempo_formacao, nomePos)
  if (!dados.input) return responderAgendaV1(200, { ...consulta, status: 'pendente', motivo: dados.motivo, mensagem: dados.mensagem })
  const versaoLida = JSON.stringify([dados.input, dados.evidencia])

  try {
    const resultado = await verificarCompatibilidade(banco, dados.input, ctx, 'avaliacao-rest', {
      ficha: dados.ficha,
      prazoModeloMs: PRAZO_MODELO_PILOTO_MS,
      // A matriz pode demorar. Releia a coleta que foi avaliada antes de gravar o veredito.
      conferirDados: async () => {
        const [atual, fichaAtual] = await Promise.all([lerLead(), carregarFicha(banco, ctx)])
        if (atual.error || !fichaAtual) throw new Error('Dados acadêmicos indisponíveis')
        const novosDados = prepararAvaliacao(fichaAtual, atual.data?.tempo_formacao, nomePos)
        if (texto(atual.data?.whatsapp) !== telefone || JSON.stringify([novosDados.input, novosDados.evidencia]) !== versaoLida) {
          throw new DadosAcademicosAlterados()
        }
      },
    })
    const decisao = ctx.ultimaElegibilidade
    if (resultado.output === 'CURSO_NAO_IDENTIFICADO') {
      return problemaAgendaV1(404, 'pos_nao_encontrada', 'A pós deixou de estar disponível para avaliação.')
    }
    if (decisao?.decisao === 'aprovado' && decisao.avaliacaoId) {
      return responderAgendaV1(200, { ...consulta, status: 'aprovado', elegibilidade_id: decisao.avaliacaoId,
        mensagem: 'A avaliação acadêmica para esta pós está aprovada. Se o lead já escolheu um horário disponível, confirme a reunião. Caso contrário, consulte a agenda e ofereça horários.',
      })
    }
    if (decisao?.decisao === 'reprovado') {
      const mensagem = texto(resultado.instrucao) || texto(resultado.mensagem_para_lead)
        || 'A avaliação acadêmica para esta pós foi reprovada. Informe ao lead que a formação não atende ao requisito da pós.'
      return responderAgendaV1(200, { ...consulta, status: 'reprovado', motivo: 'elegibilidade_reprovada', mensagem })
    }
    if (resultado.output === 'CONFIRMAR_CONCLUSAO' || resultado.output === 'PRECISA_DATA_CONCLUSAO') {
      return responderAgendaV1(200, { ...consulta, status: 'pendente',
        motivo: resultado.output === 'PRECISA_DATA_CONCLUSAO' ? 'previsao_formatura_ausente' : 'conclusao_nao_confirmada',
        mensagem: texto(resultado.instrucao),
      })
    }
    if (decisao?.decisao === 'pendente') {
      return responderAgendaV1(200, { ...consulta, status: 'pendente', motivo: 'elegibilidade_pendente',
        mensagem: 'Ainda não há uma conclusão para esta avaliação. Confira os dados acadêmicos registrados antes de continuar com a agenda.',
      })
    }
    return avaliacaoIndisponivel()
  } catch (erro) {
    if (erro instanceof DadosAcademicosAlterados) {
      return problemaAgendaV1(409, 'dados_academicos_alterados', 'Os dados acadêmicos mudaram durante a avaliação. Refaça a checagem com os dados atuais.')
    }
    // A resposta pública resume a falha sem devolver detalhes do provedor ou dados do lead.
    return avaliacaoIndisponivel()
  }
}
