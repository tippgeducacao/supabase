// Descrições das ferramentas na v2 (regras v2, 01/12/2026; chave regras_v2). Só os TEXTOS mudam:
// nome, parâmetros, tipos, enums e obrigatórios são os de tools-luna.ts (contrato com tools.ts;
// regrasV2.test.ts confere que a forma é idêntica à da v1 por persona).
//
// Por quê: na v1 cada persona tinha a sua cópia (49 descrições, 5 cópias) e várias repetiam regras do
// prompt com outra redação (C7, C8, C23). Aqui a descrição diz para que serve, quando chamar e como ler o
// retorno; a regra de conversa fica só no prompt (prompts-luna-v2.ts). Uma descrição por ferramenta para
// todas as personas, com as exceções de persona marcadas.
import type { ToolLuna } from './tools-luna.ts';
import { PERIODOS_EM_TEXTO } from './periodosDaAgenda.ts';

type DescricaoV2 = { descricao: string; parametros?: Record<string, string> };

const CURSO_CONFIRMADO = 'Nome oficial da pós (ou curso livre) confirmada por consulta_pos_disponiveis e escolhida pelo lead.';
const COPIE_DO_SLOT = 'Copie do slot escolhido em slots_raw; já está em Brasília, sem converter fuso.';

export const DESCRICOES_V2: Record<string, DescricaoV2> = {
  envia_informacoes: {
    descricao: 'Envia o PDF da pós confirmada (cronograma; valor e cronograma_e_valor mandam o mesmo PDF, com o investimento). Use para preço, grade, conteúdo, duração ou cronograma. Com FALTA COLETAR, o retorno diz o que perguntar (PRECISA_COLETAR). Pedido de reenvio por não ter recebido ou aberto: uma tentativa de recuperação. Leia o status atual: aceito não prova entrega, entrega não prova abertura; falhou/desconhecido não é envio. Nova tentativa automática só com reenvio_agendado_id. Para os três cursos livres confirmados, devolve dados e cronograma_url sem enviar arquivo nem exigir graduação. A fala depois do envio está em ENVIO DE MATERIAIS.',
    parametros: {
      conteudo: "'cronograma', 'valor' ou 'cronograma_e_valor' (todos enviam o PDF; o valor integral vai dentro dele).",
      curso_escolhido: CURSO_CONFIRMADO,
    },
  },
  temporizador_proxima_turma: {
    descricao: 'Agenda o recontato na data real da próxima turma, tira o lead dos disparos até lá e pausa a IA. Só com pedido ou aceite explícito do lead pela próxima turma; falta de tempo ou dinheiro sozinha não é aceite. Chame uma vez e confirme só o que o retorno agendou.',
    parametros: {
      curso: 'Curso de interesse, se souber. Vazio = o curso já conhecido.',
      motivo: "O que o lead pediu, em uma frase. Ex.: 'Lead pediu pra ser chamado quando abrir a próxima turma'.",
    },
  },
  consulta_pos_disponiveis: {
    descricao: 'Catálogo de pós ativas, modalidade por curso e os cursos livres confirmados (Gestão Estratégica de Fazendas Leiteiras; Ambiência, Manejo e Sanidade de Frangos de Corte; Curso de Cannabis Medicinal: curso_livre_confirmado traz valor e acesso, sem graduação nem meet). Chame antes de afirmar que temos uma pós, inclusive a primeira citada pelo lead, e para perguntas de existência ou modalidade (online/semipresencial). Nome dito pelo lead não comprova existência. Sem parâmetros lista o catálogo; não passe os dois campos juntos. Só curso_confirmado/interesse_atualizado autoriza adotar o curso; semelhança pede esclarecimento. Não encontrado: siga o retorno e não fale em catálogo com o lead. O retorno específico vale mais que frase genérica.',
    parametros: {
      curso_consulta: 'Nome exato dito pelo lead, para conferir existência/modalidade sem mudar o interesse.',
      trocar_para: 'Pós ou curso livre que o lead escolheu explicitamente. Valida e registra o novo interesse.',
    },
  },
  verificar_compatibilidade_curso: {
    descricao: 'Verifica a formação para esta pós e registra a decisão (regra completa em ELEGIBILIDADE). Chame com a pós validada e o que o lead respondeu sobre a graduação, antes de criar a reunião ou enviar o cronograma (horário pode ser mostrado antes); nunca junto com a criação de reunião. A função grava a resposta e decide pelo que está registrado; o cadastro do formulário não vale como resposta. Não use para confirmação de aula. Retornos: APROVADO; REPROVADO (curso_alternativo/outras_pos_compativeis: ofereça só essas, com a justificativa pública devolvida); REPROVADO_PRAZO; PRECISA_DATA_CONCLUSAO; CONFIRMAR_CONCLUSAO (falta um dado dele: faça a pergunta devolvida e chame de novo com a resposta); SEM_GRADUACAO (a função já encerrou o atendimento); FALHA_TECNICA (não ofereça horários; nova tentativa só com dado novo ou pedido concreto). Não exponha laudo, régua ou data-limite.',
    parametros: {
      area_trabalho: 'Opcional. Área de atuação, se já informada.',
      curso_interesse: 'Pós de interesse atual, validada no catálogo. A decisão fica ligada a ela; alternativa aceita pede nova checagem.',
      formacao_academica: "Nome específico da graduação (ex.: 'Medicina Veterinária', 'Zootecnia'). Vago ('estudante', 'formado', 'graduação'): não chame; pergunte o curso.",
      conclusao_graduacao: 'Opcional. MM/AAAA só quando o lead deu mês/ano ou prazo que permita normalizar sem adivinhar. Posição no curso: deixe vazio.',
      graduacao_concluida: 'O que o lead respondeu, não o cadastro. sim = concluiu: declaração, "sim" à pergunta de conclusão, pós/mestrado/doutorado, título profissional próprio ou graduação própria + exercício que a exige (ELEGIBILIDADE). cursando = ainda cursa. nao = declarou não ter graduação nenhuma. Faculdade trancada sem previsão de voltar = nao. Vazio se ele ainda não disse: a função devolve a pergunta que falta.',
      objetivos_profissionais: 'Opcional. Objetivo de carreira que o lead citou.',
      conclusao_graduacao_bruta: 'Quem ainda cursa: a resposta literal sobre conclusão ("finalizo em 2027.1", "5º período"). Vazio se não respondeu.',
    },
  },
  consulta_disponibilidade: {
    descricao: 'Horários da conversa individual com o monitor sobre a pós (não é aula nem retorno por mensagem). Para oferecer opções ou conferir a escolha do lead, mesmo antes de conferir a formação; ausência momentânea não chama a agenda. Use a data/hora pedida pelo lead se estiver no funcionamento; fora dele (domingo, sábado à tarde, madrugada), diga isso e consulte o próximo período válido. Sem preferência: hoje e os dois próximos dias com atendimento. A escolha exata voltou em slots_raw: preserve, sem novo menu. Não voltou: diga que esse horário já foi preenchido ("o horário das 17h foi preenchido já.") e ofereça alternativas reais. Mostre os horários sem nome de monitor, no horário de Brasília (o retorno já está em Brasília). Consulta não reserva: a reunião só existe depois da criação com sucesso.',
    parametros: {
      data_desejada: 'YYYY-MM-DD pelo contexto temporal. Data explícita do lead, se válida; sem preferência, hoje até dois dias com atendimento.',
      curso_escolhido: CURSO_CONFIRMADO,
      periodo_desejado: `${PERIODOS_EM_TEXTO}; qualquer = sem preferência.`,
      horario_inicio_desejado: 'Opcional, HH:mm. Vale mais que o período: confere a hora escolhida pelo lead ou busca a partir dela.',
    },
  },
  consulta_objecoes: {
    descricao: "Argumentos para objeção real: dinheiro, achou caro, falta de tempo pra fazer a pós, outra pós ou medo de não dar conta, canal (prefere WhatsApp), desconfiança, terceiro, adiamento com motivo, e perguntas sobre a instituição (quem somos, sede, reconhecimento: consulte antes de responder). Mande a fala literal e completa do lead. Retorno com resposta_objecao aprovada: é o argumento, use as mesmas informações. CONFIANCA_BAIXA/INDISPONIVEL: não há argumento confirmado; acolha sem inventar. Outra pós: chame de novo se ele repetir que já faz outra depois do argumento, disser que só faz a nossa quando terminar ou responder quando termina; a ferramenta devolve o próximo passo. Não use para ausência momentânea, saudação, aceite de horário, \"vou pensar\" sem motivo, existência/modalidade (consulta_pos_disponiveis) nem preço integral (envia_informacoes).",
    parametros: {
      tipo_objecao: "Filtra a busca: rótulo errado traz resposta de outro assunto. 'objecao_financeira' (não consegue pagar, achou caro, fora do orçamento), 'objecao_tempo' (sem tempo pra fazer a pós; sem tempo pra conversa agora também, o retorno diferencia), 'objecao_duvida' (vale a pena?, será que dou conta?), outra pós pela situação dele: 'outra_pos_cursando' (está cursando outra pós agora), 'outra_pos_depois_de_terminar' (cursa outra e só faria a nossa depois de terminar, mesmo dizendo o prazo, ou respondeu quando termina), 'outra_pos_fechou_em_outra' (fechou, se matriculou ou vai começar esta pós em outra instituição) ou 'outra_pos_ja_concluiu' (já concluiu uma pós), 'objecao_canal' (prefere whatsapp/não quer reunião), 'objecao_desconfianca', 'objecao_adiamento' (com motivo), 'adiamento_com_prazo' (adiou e já disse quando: semana que vem, depois de fevereiro, ano que vem), 'adiamento_motivo_pessoal' (adiou por problema pessoal: saúde, gravidez, luto, enchente, aperto), 'objecao_terceiro' (ver com esposa/sócio), 'pergunta_condicao' (tem desconto/bolsa/promoção), 'pergunta_reajuste' (pergunta do reajuste: se o preço vai subir, quando reajusta, até quando vale o valor de 2026), 'pergunta_matricula_na_reuniao' (pergunta se a reunião já é para fechar, se é para fazer a matrícula, se é obrigado a se matricular), 'pergunta_instituicao' (quem é a PPG, é reconhecida), 'pergunta_preco' e 'pergunta_modalidade' (legados: preço vai em envia_informacoes e modalidade no catálogo).",
      mensagem_lead: 'A mensagem exata e completa do lead, sem reformular, inclusive negações.',
      termino_outra_pos: 'Quando ele termina a outra pós, só se ele disse: MM/AAAA (só o ano = 12/AAAA; meio do ano = 06/AAAA). nao_sabe se ele disse que não sabe.',
      curso_consulta: 'Pós citada numa dúvida de modalidade; não muda o interesse.',
    },
  },
  pausa_ia: {
    descricao: 'Interrompe a IA. Use conforme SAÍDAS: nao_perturbe no pedido de parar mensagens; pausa para atendimento humano, ligação, matrícula paga, vínculo com a PPG comprovado (FATOS DO LEAD), cancelamento de reunião, ou formação incompatível sem alternativa aceita; sem_graduacao só com declaração própria de não ter graduação nem estar cursando uma (o executor confere o histórico). Não use para análise, ausência momentânea, estudante ou objeção. Execute antes de confirmar e responda conforme o retorno.',
    parametros: {
      tipo: 'pausa = atendimento humano, sem cancelar campanhas. nao_perturbe = opt-out: arquiva e tira de campanhas. sem_graduacao = arquiva; nunca para estudante.',
      motivo: "Motivo concreto pela fala do lead. Ex.: 'Lead pediu atendimento humano', 'Lead com formação incompatível'.",
    },
  },
  agendar_retorno: {
    descricao: 'Programa retorno por DIA (analise: o lead quer ler, pensar ou consultar alguém e combinou quando retomar, 1 a 7 dias) ou por MESES (formatura: depois de REPROVADO_PRAZO). Não reserva reunião nem hora de WhatsApp; ausência momentânea não usa esta ferramenta. Sem prazo dito, pergunte; acima de 7 dias siga SAÍDAS. Confirme a data só após sucesso. Depois dele, não chame pausa_ia: o lead pode voltar antes.',
    parametros: {
      dias: 'Só em analise: em quantos dias chamar (1 a 7).',
      tipo: 'analise = prazo combinado em dias; formatura = graduação em andamento fora da janela (REPROVADO_PRAZO).',
      meses: 'Só em formatura: meses até a conclusão informada (1 a 36; o sistema aplica teto de 12). Confirme o prazo retornado.',
      motivo: 'O que o lead disse, em poucas palavras. Ex.: "conclui a graduação em 2028".',
    },
  },
  atualizar_dados_lead: {
    descricao: 'Registra só o que o lead declarou (nome, graduação, conclusão, atuação), assim que ele disser, antes da compatibilidade ou do envio que depende da ficha. Não diga que salvou. Não puxe assunto só para completar cadastro; com FALTA COLETAR, pergunte só o dado pendente. Campo vazio na ficha não apaga o que está no histórico.',
    parametros: {
      nome: 'Nome do lead como ele informou (ex.: "Carlos Badia"). Só o nome.',
      formacao: 'Curso de graduação (ex.: "Medicina Veterinária"). Vago ("formado", "estudante"): pergunte o curso.',
      qual_pos: 'Pós que ele já tem, se disse.',
      possui_pos: 'sim ou nao, pela declaração dele; o nome vai em qual_pos.',
      vinculo: 'Vínculo de trabalho hoje: clt, autonomo, consultor, proprietario, servidor_publico, sem_trabalho. Sem pista clara, vazio.',
      area_atuacao: 'Área em que atua hoje, com as palavras dele.',
      atua_na_area: "'sim' se ficou claro que trabalha na área da pós; 'nao' se disse que não atua ou atua em outra.",
      tempo_formacao: 'O que disse sobre a conclusão (ex.: "formado há 2 anos", "cursando, conclui em dez/2026").',
      graduacao_concluida: "'sim' = formado; 'cursando' = ainda na faculdade (mande também tempo_formacao); 'nao' = sem graduação nenhuma. Faculdade trancada sem previsão de voltar = nao.",
    },
  },
  confirmar_agendamento: {
    descricao: 'Cria uma NOVA reunião individual com o monitor (nunca aula). Só com APROVADO persistido para a mesma pós, escolha vigente do lead e consulta_disponibilidade devolvendo esse slot; não chame junto da compatibilidade. Reunião existente que muda usa remarcar_agendamento. Com sucesso, o sistema envia ao lead a confirmação com data, monitor e link. Erro ou recusa não cria reunião.',
    parametros: {
      vendedor_id: 'UUID do monitor do slot oferecido em consulta_disponibilidade.',
      data_escolhida: `Data YYYY-MM-DD. ${COPIE_DO_SLOT}`,
      curso_escolhido: CURSO_CONFIRMADO,
      horario_escolhido: `Horário HH:mm. ${COPIE_DO_SLOT}`,
    },
  },
  remarcar_agendamento: {
    descricao: 'Altera uma reunião individual JÁ existente, sem criar outra (não altera aula). Consulte a disponibilidade para a nova preferência; com a escolha vigente e o slot retornado, chame com os campos desse slot. Com sucesso, o sistema envia ao lead a confirmação com a nova data, o monitor e o link; sem reunião existente ou em falha, não diga que remarcou.',
    parametros: {
      vendedor_id: 'UUID do monitor do slot escolhido.',
      data_escolhida: `Nova data YYYY-MM-DD. ${COPIE_DO_SLOT}`,
      horario_escolhido: `Novo horário HH:mm. ${COPIE_DO_SLOT}`,
    },
  },
};

// Exceção de persona: só a aula sem pós manda o portfólio (enum da aula tem 'portfolio').
const EXTRA_AULA: Record<string, Record<string, string>> = {
  envia_informacoes: {
    conteudo: "'cronograma', 'valor' ou 'cronograma_e_valor' (todos enviam o PDF da pós). 'portfolio' = PDF com todas as pós e MBAs, só na aula sem pós ligada, com curso_escolhido = \"portfolio\".",
  },
};

/** A ferramenta da v1 com os textos da v2. Forma (nome, tipos, enums, obrigatórios) intacta. */
export function comDescricaoV2(t: ToolLuna, agente: string): ToolLuna {
  const v2 = DESCRICOES_V2[t.name];
  if (!v2) throw new Error(`tools-luna-v2: sem descrição v2 para ${t.name}`);
  const copia = structuredClone(t);
  copia.description = v2.descricao;
  const extra = agente === 'agente_aula' ? EXTRA_AULA[t.name] ?? {} : {};
  for (const [nome, prop] of Object.entries(copia.parameters.properties ?? {})) {
    const texto = extra[nome] ?? v2.parametros?.[nome];
    if (texto) prop.description = texto;
    else delete prop.description;
  }
  return copia;
}
