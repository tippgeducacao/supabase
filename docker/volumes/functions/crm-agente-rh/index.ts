// crm-agente-rh — o agente de RH e Contratação da PPG.
//
// Recebe o relay do crm-whatsapp-webhook (mesmo payload que o João recebe), conversa com o
// candidato pelo número Administrativo PPG, coleta seis informações e grava nos campos do
// card. Quem move o card na esteira é a rh_funil_tick(); este aqui só conversa.
//
// SEPARADO DO JOÃO DE PROPÓSITO (decisão do Rafael, 2026-08-28): não importa uma linha de
// crm-agente-sdr, tem prompt, telemetria e trava próprios. Mexer aqui nunca pode arriscar o
// agente que fala com lead de venda o dia inteiro.
//
// OS QUATRO GATES, nesta ordem — o primeiro que falhar encerra e deixa rastro:
//   1. NÚMERO  — só o Administrativo PPG.
//   2. ORIGEM  — só quem entrou pela página de vagas (tem o campo da área preenchido).
//   3. ETAPA   — só as etapas da esteira e a Triagem. Entrevista em diante é humano.
//   4. JANELA  — só respondendo a quem escreveu. O agente NUNCA inicia conversa.
//
// Responde 200 na hora e processa em background: o relay do gateway desiste em 10s.

// deno-lint-ignore-file no-explicit-any
import { exigirAcesso, respostaAcessoNegado } from '../_shared/acesso.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.50.3';
import { PROMPT_RH } from './prompt.ts';
import { extrairToolsVazadas, limparResposta } from '../_shared/respostaModelo.ts';

declare const EdgeRuntime: { waitUntil?: (p: Promise<unknown>) => void } | undefined;

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
// A chave vem do env quando existe. ⚠️ `ANTHROPIC_API_KEY` do container está INVÁLIDA
// (401 em 29/08) — quem funciona é a do agente do João. E há uma chave boa guardada em
// `ai_api_keys`, que é o fallback: sem ele, trocar a chave exigiria redeploy.
let ANTHROPIC_KEY = Deno.env.get('AGENTE_RH_ANTHROPIC_KEY')
  ?? Deno.env.get('AGENTE_SDR_ANTHROPIC_KEY')
  ?? Deno.env.get('ANTHROPIC_API_KEY')
  ?? '';

/**
 * O RH atende por DOIS canais: o número oficial da Meta e, desde 02/09, a linha de
 * WhatsApp Web da Marisa. Não é troca, é soma: a BM foi travada
 * ("Business Account locked", 131031) e o oficial parou de entregar, mas quando voltar as
 * duas convivem e o agente responde por onde a pessoa escreveu.
 *
 * A conexão Web vem de `rh_entrevista_config.wa_conexao_id`. Vazia, o Web fica de fora.
 */
async function conexaoWebDoRh(supabase: any): Promise<string | null> {
  const { data } = await supabase.rpc('rh_conexao_web');
  return data ? String(data) : null;
}

/** Filtro de canal para as consultas de mensagem: a conta da Meta OU a conexão Web. */
function filtroDeCanal(conexaoWeb: string | null): string {
  return conexaoWeb
    ? `wa_account_id.eq.${CONTA_RH},wa_conexao_id.eq.${conexaoWeb}`
    : `wa_account_id.eq.${CONTA_RH}`;
}

async function chaveDoBanco(): Promise<string> {
  const { data } = await supabase
    .from('ai_api_keys').select('api_key')
    .eq('provider', 'anthropic').eq('is_active', true)
    .limit(1).maybeSingle();
  return (data?.api_key ?? '').trim();
}
const SEND_URL = `${SUPABASE_URL}/functions/v1/crm-whatsapp-send`;

// ⚠️ Sonnet 5 recusa temperature≠default e budget_tokens (400). Nada de sampling aqui.
const MODELO = Deno.env.get('AGENTE_RH_MODEL') ?? 'claude-sonnet-5';

/**
 * ⚠️ QUAL número é o do RH sai do BANCO (`rh_conta_meta()`): a conta ativa marcada com
 * `agente_ia_persona = 'rh'`. Este UUID já esteve escrito aqui dentro, e quando o número
 * foi trocado (10/09/2026, BM travada) o agente seguiu ouvindo uma conta desativada — sem
 * erro em lugar nenhum, só silêncio. O env e o valor abaixo são o último recurso, para
 * ele não emudecer se a RPC falhar; a resposta boa é lida a cada rodada.
 */
const CONTA_RH_FALLBACK = Deno.env.get('AGENTE_RH_WA_ACCOUNT_ID') ?? 'db192b7f-5791-4387-b83e-c2c3395e7500';
let CONTA_RH = CONTA_RH_FALLBACK;
async function resolverContaDoRh(): Promise<string> {
  try {
    const { data } = await supabase.rpc('rh_conta_meta');
    if (data) CONTA_RH = String(data);
  } catch (e) {
    console.log('[crm-agente-rh] rh_conta_meta falhou, mantendo', CONTA_RH, e);
  }
  return CONTA_RH;
}
const FUNIL_RH = '27ab7e60-7cbc-432a-b852-52597bf277b4';
/**
 * O que o agente faz depende do PAPEL da etapa, que vem do banco (`rh_etapas_papel`),
 * e não do nome dela.
 *
 * Antes a decisão era uma lista de nomes aqui dentro: renomear uma etapa no kanban
 * desligava o agente em silêncio, sem erro em lugar nenhum. Etapa sem papel é etapa
 * onde ele não fala, e é assim de propósito: quem entra no funil por uma etapa nova
 * não vira conversa automática por acidente.
 *
 *   coleta  = pergunta e preenche os campos do candidato
 *   agendar = oferece horário e marca a entrevista
 *   marcada = já tem entrevista; só remarca se a pessoa pedir
 *
 * ⚠️ 18/09/2026, decisão do Rafael: o agente PARA NA TRIAGEM. Só `coleta` está ativo.
 * Nas etapas de `agendar` e de `marcada` ele não fala nada (morre em `pulado:etapa`),
 * porque marcar, remarcar e desmarcar entrevista é da equipe, no painel do SAC ou pelo
 * link público. O que puxou a mudança: um candidato pediu 14h30, o agente respondeu com
 * outros dois horários e ficou leiloando agenda, coisa que ninguém pediu para ele fazer.
 *
 * A máquina de agendar continua INTEIRA aqui embaixo (as ferramentas, a consulta de
 * horários, o Google Agenda): religar é acrescentar o papel de volta nesta linha. Foi
 * de propósito, para não ter que reescrever tudo se ele mudar de ideia.
 */
type PapelEtapa = 'coleta' | 'agendar' | 'marcada';
const PAPEIS_ATIVOS: PapelEtapa[] = ['coleta'];

/**
 * Agenda "RH  - Entrevistas" da conta programappgvet@gmail.com (já existia no Google e
 * já estava conectada). O evento nunca é a fonte da verdade: ele reserva o horário e
 * aparece para quem vai entrevistar.
 *
 * O agente só marca entrevista PRESENCIAL, então o evento que sai daqui nasce sem Google
 * Meet. Online existe desde 08/09/2026 (`rh_entrevistas.modalidade`), mas é exceção que o
 * time registra, e a sala dela é aberta na hora de registrar, não aqui: a edge
 * `google-calendar-create-event` aceita `create_meet: true` e devolve o `meetLink`, que foi
 * como a sala do Pedro nasceu.
 */
const AGENDA_RH_CALENDAR_ID =
  '6e754854f0195de0e5da031ebe91cba914842b5dc4186d7a2a3adae8077cbbd4@group.calendar.google.com';
/** Fallback: o local de verdade vem de `rh_entrevista_config`, editável sem deploy. */
const ENTREVISTA_LOCAL_PADRAO = 'PPG Educação, Ampére/PR';

async function localDaEntrevista(supabase: any): Promise<string> {
  const { data } = await supabase
    .from('rh_entrevista_config').select('local').eq('id', true).maybeSingle();
  return (data?.local ?? '').trim() || ENTREVISTA_LOCAL_PADRAO;
}

/**
 * Que dia é hoje, por extenso e com a hora, no fuso de Ampére.
 *
 * Sem isto o agente não tem relógio: em 31/08 ele leu "segunda-feira, 31/08 às 18:00" na
 * conversa e respondeu "até segunda" para uma candidata cuja entrevista era naquele mesmo
 * dia, dali a poucas horas.
 */
function agora(): string {
  const fmt = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
  return fmt.format(new Date());
}

/**
 * Onde é a entrevista, do jeito que o candidato precisa ouvir. O link do mapa vem do
 * banco (`rh_entrevista_config.mapa_url`) e não do prompt: endereço muda, e trocar o que
 * o candidato lê não pode depender de deploy.
 */
async function contatoDoPedagogico(supabase: any): Promise<string> {
  const { data } = await supabase
    .from('rh_entrevista_config').select('pedagogico_contato').eq('id', true).maybeSingle();
  return (data?.pedagogico_contato ?? '').trim();
}

/**
 * A entrevista marcada deste card, quando existe: se é presencial ou online, e o link da
 * sala. Presencial continua o padrão da casa; online é a exceção, e desde 08/09/2026 é uma
 * exceção registrada em `rh_entrevistas.modalidade` em vez de alguém lembrar.
 *
 * Sem isto o agente não sabe a diferença. Foi assim que o Pedro, que mora em Balneário
 * Camboriú e ia fazer entrevista online, ouviu de nós que a entrevista dele era presencial
 * em Ampére; ele respondeu que achou que não tinha visto no anúncio que a vaga era
 * presencial e quase desistiu. Ninguém errou, não havia onde marcar.
 *
 * O link vem da própria entrevista. `rh_entrevista_config.link_online_padrao` é a sala fixa
 * da casa e hoje está VAZIA de propósito: sala reaproveitada por dois candidatos no mesmo
 * dia é gente entrando na entrevista do outro. Vazia significa "abre uma sala por
 * entrevista", e aí o candidato ouve que o link chega antes, sem prazo prometido.
 */
type EntrevistaMarcada = { modalidade: 'presencial' | 'online'; link: string
  decidido: boolean;
};

async function entrevistaMarcada(supabase: any, opId: string): Promise<EntrevistaMarcada | null> {
  const { data } = await supabase
    .from('rh_entrevistas')
    .select('modalidade, link_online, marcada_por')
    .eq('oportunidade_id', opId)
    .eq('status', 'marcada')
    .order('inicio', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;

  const modalidade: 'presencial' | 'online' = data.modalidade === 'online' ? 'online' : 'presencial';
  // ⚠️ `presencial` é o DEFAULT da coluna, não necessariamente uma decisão sobre esta
  // pessoa. Quem marcou pelo CRM escolheu o formato na tela; quem foi marcado pelo próprio
  // agente ficou presencial porque é o padrão, e ninguém olhou. O Pedro perguntou "a
  // entrevista é presencial?" nesse segundo estado, e confirmar teria sido um chute com
  // cara de fato.
  const decidido = data.marcada_por === 'manual';
  if (modalidade !== 'online') return { modalidade, link: '', decidido };

  let link = String(data.link_online ?? '').trim();
  if (!link) {
    const { data: cfg } = await supabase
      .from('rh_entrevista_config').select('link_online_padrao').eq('id', true).maybeSingle();
    link = String(cfg?.link_online_padrao ?? '').trim();
  }
  return { modalidade, link, decidido };
}

async function enderecoParaOCandidato(supabase: any): Promise<string> {
  const { data } = await supabase
    .from('rh_entrevista_config').select('local, mapa_url').eq('id', true).maybeSingle();
  const local = (data?.local ?? '').trim() || ENTREVISTA_LOCAL_PADRAO;
  const mapa = (data?.mapa_url ?? '').trim();
  return mapa ? `${local}. Link do mapa: ${mapa}` : local;
}

const BUFFER_MS = 6000;        // quem manda 3 balões seguidos recebe UMA resposta
const LOCK_TTL_SEGUNDOS = 90;
const JANELA_HORAS = 24;
const MAX_HISTORICO = 40;

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE);
const json = (d: unknown, s = 200) =>
  new Response(JSON.stringify(d), { status: s, headers: { 'Content-Type': 'application/json' } });

const so8 = (t: string) => (t ?? '').replace(/\D/g, '').slice(-8);
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function evento(tipo: string, dados: Record<string, unknown> = {}) {
  try {
    await supabase.from('rh_agente_eventos').insert({
      telefone: (dados.telefone as string) ?? null,
      lead_id: (dados.lead_id as string) ?? null,
      oportunidade_id: (dados.oportunidade_id as string) ?? null,
      tipo,
      detalhe: dados,
    });
  } catch (e) {
    console.error('[crm-agente-rh] telemetria falhou:', e instanceof Error ? e.message : String(e));
  }
}

// ── Nada que não seja mensagem chega ao candidato ─────────────────────────
// A régua é COMPARTILHADA (`_shared/respostaModelo.ts`) e determinística: tira o
// raciocínio simulado em <thinking> (lição do agente do João) e a chamada de ferramenta
// que o modelo escreveu no canal de texto (14/09/2026, candidata Ana). O porquê de cada
// uma, com os dois casos reais, está lá. Reexportada porque é por esta função que todo
// balão deste agente passa.
export { limparResposta };

// ── Anthropic com retry ────────────────────────────────────────────────────
async function chamarClaude(body: Record<string, unknown>): Promise<any> {
  let ultimo = '';
  let tentouBanco = false;
  for (let i = 1; i <= 4; i++) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': ANTHROPIC_KEY,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (res.ok) return await res.json();
    ultimo = `HTTP ${res.status}: ${(await res.text()).slice(0, 400)}`;
    // Chave do env inválida: busca a do banco UMA vez e repete. É o caso real de 29/08.
    if (res.status === 401 && !tentouBanco) {
      tentouBanco = true;
      const doBanco = await chaveDoBanco();
      if (doBanco && doBanco !== ANTHROPIC_KEY) { ANTHROPIC_KEY = doBanco; continue; }
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    if (i < 4) await dormir(2500);
  }
  throw new Error(`Anthropic: ${ultimo}`);
}

// A tool existe para o modelo ENTREGAR dado estruturado, não para decidir nada. Todos os
// campos são opcionais: ele grava o que já conseguiu, quando conseguiu, sem esperar o fim.
const TOOL_DADOS = {
  name: 'salvar_dados_candidato',
  description:
    'Grava no cadastro do candidato o que você já apurou nesta conversa. Chame sempre que ' +
    'descobrir uma informação nova, mesmo que ainda falte o resto. Nunca invente: só preencha ' +
    'o que a pessoa disse de verdade.',
  input_schema: {
    type: 'object',
    properties: {
      cidade: { type: 'string', description: 'Cidade onde a pessoa mora hoje.' },
      conhece_alguem: { type: 'string', description: 'Quem ela conhece que trabalha ou trabalhou na PPG. "não" se não conhece.' },
      habilidades: { type: 'string', description: 'As 3 principais habilidades, separadas por vírgula.' },
      mudanca: { type: 'string', description: 'Só quando mora fora de Ampére: o que ela respondeu sobre se mudar para Ampére. Morando por perto, a pergunta oferece também vir até a empresa todos os dias, e aí registre qual dos dois caminhos ela escolheu. Sempre com as palavras dela, e só o que ela disse: quem não falou de mudança não tem nada gravado aqui.' },
      home_office: { type: 'string', description: 'Só quando mora longe, fora da nossa região: o que ela respondeu sobre uma vaga para trabalhar de casa. Com as palavras dela, inclusive quando for não. Não preencha por dedução.' },
    },
    additionalProperties: false,
  },
} as const;

// Contrapeso do `ignorar_nao_perturbe`: o funil de RH deixa de honrar o "não perturbe"
// COMERCIAL, então o candidato precisa de um jeito de mandar parar que valha de verdade.
// Isto escreve em `crm_bloqueio_whatsapp`, que barra TODOS os motores, RH incluído.
const TOOL_PARAR = {
  name: 'encerrar_contato',
  description:
    'Use quando a pessoa pedir para não ser mais procurada, disser que não tem interesse na ' +
    'vaga ou mandar parar de mandar mensagem. Não use por desânimo passageiro nem por demora ' +
    'em responder: só quando ela pedir de forma clara.',
  input_schema: {
    type: 'object',
    properties: {
      motivo: { type: 'string', description: 'O que ela disse, nas palavras dela.' },
    },
    required: ['motivo'],
    additionalProperties: false,
  },
} as const;

async function bloquearContato(telefone: string, leadId: string, opId: string, motivo: string) {
  // A canonização do telefone fica no BANCO (fn_canon_ddd8). Calcular aqui grava um `canon`
  // que a guarda não reconhece: o bloqueio existiria na tabela e não barraria nada.
  const { data: ok } = await supabase
    .rpc('rh_agente_bloquear_contato', { p_telefone: telefone, p_motivo: motivo ?? '' });
  await evento('contato_encerrado', { telefone, lead_id: leadId, oportunidade_id: opId, motivo, ok });
}

// Confere se um nome citado pelo candidato é de alguém da equipe HOJE.
// ⚠️ A RPC devolve BOOLEAN e nada mais — fin_colaboradores tem salário, vale e PIX, e o
// agente não pode falar o que nunca recebeu. Também não distingue "nunca trabalhou" de
// "já saiu": as duas voltam false, porque contar que fulano é ex-colaborador é informação
// sobre um terceiro que não autorizou nada.
const TOOL_COLABORADOR = {
  name: 'conferir_colaborador',
  description:
    'Use quando o candidato citar o nome de alguém que trabalharia na PPG. Responde apenas ' +
    'se existe alguém com esse nome na equipe HOJE. Não traz cargo, setor, salário nem ' +
    'contato. Essa informação não existe para você.',
  input_schema: {
    type: 'object',
    properties: { nome: { type: 'string', description: 'O nome como o candidato escreveu.' } },
    required: ['nome'],
    additionalProperties: false,
  },
} as const;

// Agenda da entrevista. O agente NUNCA inventa horário: ele pergunta quais existem e
// escolhe entre os que a função devolveu. Oferecer dois por vez é decisão do Rafael:
// lista longa trava a pessoa, e um só vira "esse não dá" sem contraproposta.
/**
 * Cria o evento da entrevista na agenda do RH. Falhar aqui NÃO desmarca a entrevista:
 * o horário já está travado no banco, e é o banco que manda. O evento é a comodidade de
 * quem entrevista, não a fonte da verdade.
 */
async function criarEventoEntrevista(
  supabase: any,
  args: { inicio: string; fim: string; nome: string; area: string; telefone: string },
): Promise<string | null> {
  try {
    const { data: integ } = await supabase
      .from('calendar_integrations')
      .select('id')
      .eq('external_calendar_id', AGENDA_RH_CALENDAR_ID)
      .eq('is_active', true)
      .not('oauth_refresh_token', 'is', null)
      .limit(1)
      .maybeSingle();
    if (!integ?.id) return null;

    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/google-calendar-create-event`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
      },
      body: JSON.stringify({
        integration_id: integ.id,
        title: `Entrevista: ${args.nome}`,
        description: `Candidato: ${args.nome}\nÁrea: ${args.area}\nWhatsApp: ${args.telefone}\n\nMarcado pelo agente de RH.`,
        location: await localDaEntrevista(supabase),
        starts_at: args.inicio,
        ends_at: args.fim,
        create_meet: false,
        reminders: [{ method: 'popup', minutes: 60 }, { method: 'popup', minutes: 10 }],
      }),
    });
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    return json?.event?.id ?? json?.id ?? null;
  } catch {
    return null;
  }
}

// Nem toda mensagem pede resposta. "Perfeito", "obrigada", um 🙏: responder a isso é o que
// faz o agente parecer um robô ansioso, e foi assim que ele mandou "até segunda" numa
// segunda-feira só para não deixar a última palavra com a candidata.
// MAS o "ok" no meio da coleta não é fim de conversa (31/12/2026): o Wellington respondeu "Ok"
// ao rh_02 ("pode me responder por aqui que eu sigo com o seu cadastro na hora") e o agente
// ficou quieto, porque esta descrição listava "ok" como silêncio sem exceção. Faltava ele
// dizer se conhecia alguém da PPG, e a conversa morreu ali. Outros 5 desde outubro.
// Quem escreve querendo DAR AULA não está na esteira de vagas. Pedir cidade e "3
// habilidades" dessa pessoa é constrangedor e não serve para nada. O que serve é o Lattes
// e a área, e é isso que se pede — ANTES de chamar esta ferramenta, porque ela move o card
// para a Triagem e lá o agente fica mudo (a etapa não tem papel): o Lattes que chegasse
// depois ficaria só na conversa, sem ninguém para gravar. Da Triagem, quem leva o card para
// o funil de professores é o atendente, à mão (decisão do Rafael, 11/09/2026).
const TOOL_PROFESSOR = {
  name: 'encaminhar_para_triagem',
  description:
    'Use quando a pessoa quer ser PROFESSOR, dar aula, palestrar ou oferecer conteúdo, ' +
    'em vez de se candidatar a uma vaga administrativa ou comercial. Chame SÓ DEPOIS de ' +
    'ter pedido o Currículo Lattes atualizado e a área em que ela quer dar aula, e de ela ' +
    'ter respondido: mandando o Lattes, ou dizendo que não tem ou não consegue mandar agora. ' +
    'Depois de chamar isto, o assunto está encerrado: o card vai para a Triagem e o RH assume.',
  input_schema: {
    type: 'object',
    properties: {
      motivo: { type: 'string', description: 'Em poucas palavras, o que a pessoa quer.' },
      lattes: {
        type: 'string',
        description: 'O link do Currículo Lattes, exatamente como a pessoa mandou. Se ela mandou o ' +
          'Lattes em arquivo, escreva "PDF enviado na conversa". Deixe vazio se ela não mandou.',
      },
      area_docencia: {
        type: 'string',
        description: 'Em qual área ou tema ela quer dar aula, com as palavras dela. Vazio se não disse.',
      },
    },
    required: ['motivo'],
    additionalProperties: false,
  },
} as const;

// Botões do disparo de virada 2026/27 (rh_38, rh_39, rh_40) que NÃO pedem conversa. Quem
// toca neles é movido pela `rh_virada_2027_tick` (QUALIFICADOS VENDAS / DESQUALIFICADOS) e
// não deve ouvir o agente: em Contato 03 ele está ativo e responderia por cima, ou chamaria
// encerrar_contato, que bloqueia a pessoa em TODOS os números da casa. Os textos têm de ser
// os mesmos da migration 20261231143545 e dos botões aprovados na Meta (guarda no teste
// agenteRhOkNaColeta.test.ts). Escritos já normalizados (minúsculo, sem acento).
const BOTOES_VIRADA_SEM_AGENTE = ['seguir recebendo vagas', 'tirar meu nome'];
// O valor de `_rh_virada_2027` de quem tocou "Quero me candidatar": libera o gate de origem.
const RESPOSTA_VIRADA_CANDIDATO = 'Quer se candidatar';
// O clique em botão de modelo chega CITANDO o modelo (msg.context.id), e o webhook grava
// `[Em resposta à mensagem: "<texto do modelo>"] Tirar meu nome`: tira a citação antes.
const normalizarBotao = (t: string) =>
  t.replace(/^\[Em resposta à mensagem: "[\s\S]*"\]\s*/, '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

const TOOL_QUIETO = {
  name: 'nao_responder',
  description:
    'Use em DOIS casos. Primeiro: a mensagem não pede nada, é agradecimento, "ok", ' +
    '"perfeito", confirmação, emoji sozinho, E não falta nada do cadastro para você ' +
    'perguntar. Se ainda falta algum dado, um "ok", "sim", "pode", "tenho interesse", "quero ' +
    'me candidatar", uma saudação ou um emoji NÃO são motivo para ficar quieto: são a deixa ' +
    'para você fazer, curta, a próxima pergunta que falta. Vale principalmente quando a última ' +
    'mensagem nossa foi automática pedindo para a pessoa responder: ela respondeu, e agora é a ' +
    'sua vez. Essa deixa NÃO vale, e você fica quieto, quando: a mensagem é resposta automática ' +
    'de ausência ou de horário de atendimento; a pessoa recusou ou adiou ("agora não", "por ' +
    'enquanto não", "obrigado, mas não"); ela disse que vai mandar o currículo ou a informação ' +
    'daqui a pouco e ainda não mandou; ou ela está esperando a equipe sobre a entrevista. ' +
    'Segundo, e mais importante: você NÃO SABE a ' +
    'resposta e responder seria chutar. Nesse caso não invente, não desconverse e não ' +
    'prometa que alguém retorna: apenas fique quieto, que uma pessoa do RH assume a ' +
    'conversa. Chamar isto encerra o turno sem enviar mensagem nenhuma. Ficar em silêncio ' +
    'é a resposta certa com mais frequência do que parece.',
  input_schema: {
    type: 'object',
    properties: {
      motivo: {
        type: 'string',
        description:
          'Em poucas palavras, por que você não respondeu. Isso não vai para o candidato, ' +
          'fica no registro para o RH saber o que a pessoa perguntou e você não soube.',
      },
    },
    required: [],
    additionalProperties: false,
  },
} as const;

const TOOL_HORARIOS = {
  name: 'consultar_horarios_entrevista',
  description:
    'Use para saber quais horários de entrevista estão livres. Devolve os próximos, já ' +
    'sem os que outro candidato pegou. Ofereça DOIS por vez ao candidato, com as palavras ' +
    'exatas do campo rotulo. Nunca invente nem sugira horário que não veio daqui.',
  input_schema: {
    type: 'object',
    properties: {
      quantidade: { type: 'integer', description: 'Quantos trazer. Use 2, ou 2 novos se ele recusou os anteriores.' },
    },
    required: [],
    additionalProperties: false,
  },
} as const;

const TOOL_MARCAR = {
  name: 'marcar_entrevista',
  description:
    'Use quando o candidato escolher um dos horários que você ofereceu. Passe o campo ' +
    'inicio EXATAMENTE como veio de consultar_horarios_entrevista. Se a resposta disser ' +
    'que o horário acabou de ser pego, peça desculpa com naturalidade e ofereça outros dois.',
  input_schema: {
    type: 'object',
    properties: {
      inicio: { type: 'string', description: 'O campo `inicio` do horário escolhido, copiado sem alterar.' },
    },
    required: ['inicio'],
    additionalProperties: false,
  },
} as const;

const CAMPO_POR_CHAVE: Record<string, string> = {
  cidade: '_rh_cidade',
  conhece_alguem: '_rh_conhece_alguem',
  habilidades: '_rh_habilidades',
  mudanca: '_rh_mudanca',
  // Quem mora longe demais para vir todo dia: o interesse dela em vaga de trabalho em casa.
  home_office: '_rh_home_office',
  // Só de quem quer DAR AULA, gravados pelo encaminhar_para_triagem.
  lattes: '_rh_lattes',
  area_docencia: '_rh_area_docencia',
};

async function gravarDados(leadId: string, dados: Record<string, string>): Promise<string[]> {
  const gravados: string[] = [];
  for (const [chave, alias] of Object.entries(CAMPO_POR_CHAVE)) {
    const valor = (dados?.[chave] ?? '').toString().trim();
    if (!valor) continue;
    const { data: campo } = await supabase
      .from('crm_campos').select('id').eq('alias', alias).maybeSingle();
    if (!campo?.id) continue;

    const { data: existente } = await supabase
      .from('crm_campo_valores').select('id')
      .eq('lead_id', leadId).eq('campo_id', campo.id).maybeSingle();

    if (existente?.id) {
      await supabase.from('crm_campo_valores')
        .update({ value_text: valor, updated_at: new Date().toISOString() }).eq('id', existente.id);
    } else {
      await supabase.from('crm_campo_valores')
        .insert({ lead_id: leadId, campo_id: campo.id, value_text: valor });
    }
    gravados.push(alias);
  }
  return gravados;
}

/**
 * Quanto o agente espera antes de responder, em segundos.
 *
 * Ele lia, pensava e respondia em três segundos — e três segundos é a assinatura de um robô.
 * Na conversa da Eduarda (10/09) as respostas saíram 18:12, 18:13, 18:14, uma atrás da outra,
 * sem um segundo de hesitação. Decisão do Rafael no mesmo dia: esperar de 2 a 3 minutos, com
 * variação, para a conversa ter o ritmo de alguém que estava fazendo outra coisa.
 *
 * O sorteio é de 120 a 165 s. O envio em si sai pela fila (`crm_mensagens_agendadas`), que é
 * varrida de minuto em minuto, então o tempo REAL na conversa fica entre 2 e ~3min45 — o
 * piso de dois minutos é garantido, o teto é o preço de a fila ter granularidade de minuto.
 */
/** Assinatura das respostas do agente na fila — é por ela que uma resposta nova substitui a pendente. */
const AUTOR_AGENTE_RH = 'Agente de RH';
const ESPERA_MIN_S = 120;
const ESPERA_MAX_S = 165;
const esperaSorteada = () =>
  ESPERA_MIN_S + Math.floor(Math.random() * (ESPERA_MAX_S - ESPERA_MIN_S + 1));

/**
 * A resposta é ENFILEIRADA, não enviada na hora.
 *
 * Dormir dentro da função seria mais simples e é justamente o que não se pode fazer: o
 * worker do edge runtime pode ser reciclado no meio da espera e a resposta sumiria sem
 * deixar rastro — o modo de falha que este funil já pagou caro duas vezes. Na fila, ela é
 * uma linha no banco: se o processo morrer, o `crm-agendadas-dispatch` entrega mesmo assim.
 */
async function enviar(
  telefone: string,
  texto: string,
  leadId: string | null,
  opId: string | null,
  conexaoId: string | null,
): Promise<number> {
  const espera = esperaSorteada();
  const quando = new Date(Date.now() + espera * 1000).toISOString();

  // ⚠️ A espera abre uma janela que não existia: se a pessoa escreve de novo antes da resposta
  // sair, este turno novo não enxerga a resposta anterior (ela ainda está na fila, não no
  // histórico) e escreveria OUTRA — duas respostas parecidas, uma atrás da outra. Quem lê as
  // duas mensagens e responde uma vez só é o comportamento de gente, então a resposta que ainda
  // não saiu é substituída por esta, que já considerou tudo o que a pessoa mandou.
  if (opId) {
    await supabase.from('crm_mensagens_agendadas')
      .update({ status: 'cancelado', erro_detalhe: 'Substituída por uma resposta mais nova do agente de RH.' })
      .eq('oportunidade_id', opId)
      .eq('criado_por_nome', AUTOR_AGENTE_RH)
      .eq('status', 'agendado');
  }

  // Responde POR ONDE a pessoa escreveu: a conexão Web quando veio dela, senão a conta da
  // Meta. Preencher os dois faria o dispatch preferir a conta e a resposta sairia pelo
  // número errado.
  const { error } = await supabase.from('crm_mensagens_agendadas').insert({
    criado_por_nome: AUTOR_AGENTE_RH,
    wa_account_id: conexaoId ? null : CONTA_RH,
    wa_conexao_id: conexaoId,
    lead_id: leadId,
    oportunidade_id: opId,
    telefone,
    tipo_mensagem: 'texto',
    conteudo: texto,
    enviar_em: quando,
    status: 'agendado',
  });
  if (error) throw new Error(`fila crm_mensagens_agendadas: ${error.message}`);
  return espera;
}

async function processar(payload: any, profundidade = 0) {
  // Por onde a pessoa escreveu: null = número oficial da Meta.
  const conexaoId: string | null = payload?.wa_conexao_id ? String(payload.wa_conexao_id) : null;
  const conexaoWeb = await conexaoWebDoRh(supabase);
  const telefone: string = payload?.telefone ?? '';
  const msgId: string = payload?.id ?? '';
  const fone8 = so8(telefone);
  if (!fone8) return;

  // GATE 1 já passou no handler (número). Idempotência antes de qualquer coisa cara.
  const { error: errDup } = await supabase
    .from('rh_agente_processadas').insert({ wa_message_id: msgId, telefone });
  if (errDup) { await evento('pulado:duplicada', { telefone, msgId }); return; }

  await evento('recebido', { telefone, msgId, conteudo: String(payload?.conteudo ?? '').slice(0, 200) });

  const { data: pegou } = await supabase.rpc('rh_agente_lock_claim', {
    p_telefone: fone8, p_ttl_segundos: LOCK_TTL_SEGUNDOS,
  });
  if (!pegou) {
    // ⚠️ A marca de "já processei" foi gravada ACIMA, antes de saber se o lock estava
    // livre. Sem desfazê-la, a mensagem fica registrada como feita e ninguém mais vem
    // buscá-la: em 31/08 o João respondeu "Ampére" 7 segundos depois de "Oi bom dia", a
    // segunda caiu aqui, e o agente perguntou a cidade DE NOVO. Devolver à fila é o que
    // permite ao turno em andamento pegá-la quando terminar.
    await supabase.from('rh_agente_processadas').delete().eq('wa_message_id', msgId);
    await evento('pulado:lock', { telefone });
    return;
  }

  // Marco do início do turno: tudo que entrar daqui pra frente é resposta que chegou
  // enquanto eu pensava, e precisa ser lida antes de eu considerar a conversa parada.
  const turnoIniciadoEm = new Date().toISOString();

  // Até onde este turno LEU a conversa. É ele, e não o início do turno, que diz o que
  // "chegou no meio": o turno dorme o BUFFER antes de ler, e o que chega nesse intervalo
  // entra na resposta. Medindo pelo início, a mesma mensagem era lida E retomada — em
  // 10/09/2026 o Eduardo mandou "santa izabel do oeste" e "paraná" com 3,5 s de
  // diferença, a primeira resposta já tinha os dois, e a retomada reprocessou o "paraná":
  // obrigado a falar sem nada novo, o modelo repetiu a própria pergunta com outras
  // palavras. Vale o início só se o turno sair antes de ler (aí não viu nada mesmo).
  let conversaLidaAte = turnoIniciadoEm;

  const ehFollowup = payload?.motivo === 'followup';

  try {
    // Buffer: dá tempo de a pessoa terminar de escrever antes de responder.
    // Na cutucada não existe ninguém digitando do outro lado, então não espera.
    if (!ehFollowup) await dormir(BUFFER_MS);

    // ── Lead, card e etapa, em três consultas simples ────────────────────
    // Sem embed do PostgREST de propósito: join por nome de relacionamento quebra calado
    // se a FK for renomeada, e aqui "quebrar calado" significa o candidato sem resposta.
    // A busca do card mora no BANCO (rh_agente_card_por_telefone), não aqui.
    // Duas razões, as duas descobertas em produção:
    //   • o MESMO telefone tem dezenas de leads duplicados e só um tem card no RH;
    //   • `leads.whatsapp` guarda o número FORMATADO ("46 99932-1082"), então filtrar por
    //     `ilike '%<8 dígitos>'` no cliente deixava de fora justamente o dono do card.
    // No SQL a comparação é por dígitos, que é a régua canônica do resto do sistema.
    const { data: achado } = await supabase
      .rpc('rh_agente_card_por_telefone', { p_telefone: telefone });
    const card = Array.isArray(achado) ? achado[0] : achado;
    if (!card?.oportunidade_id) { await evento('pulado:sem_card', { telefone }); return; }

    const leadId = card.lead_id as string;
    const lead = { nome: card.lead_nome as string | null };
    const etapa = (card.etapa_nome as string) ?? '';

    // GATE 3 — etapa.
    const papel = (card.papel ?? null) as PapelEtapa | null;
    if (!papel || !PAPEIS_ATIVOS.includes(papel)) {
      await evento('pulado:etapa', { telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id, etapa });
      return;
    }

    // GATE 2 — origem: só quem veio da página de vagas tem o campo da área.
    const { data: campoArea } = await supabase
      .from('crm_campos').select('id').eq('alias', '_contratacao_em_qual_area').maybeSingle();
    // Sem o campo cadastrado não dá para afirmar a origem de ninguém. Falha FECHADO:
    // é melhor o agente calar do que conversar com quem não é candidato. (E `.eq` com
    // string vazia estouraria na hora, por uuid inválido.)
    if (!campoArea?.id) {
      await evento('pulado:sem_campo_area', { telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id });
      return;
    }
    const { data: temArea } = await supabase
      .from('crm_campo_valores').select('id')
      .eq('lead_id', leadId).eq('campo_id', campoArea.id).maybeSingle();
    // Quem tocou "Quero me candidatar" no disparo da virada 2026/27 também é candidato, mesmo
    // sem área: os da Indicação nunca escolheram uma, e carimbar "Administrativo" de padrão
    // faria o rh_03 dizer "sua inscrição para Administrativo" a quem não se inscreveu nela.
    // O valor é gravado pela rh_virada_2027_tick (migration 20261231143545).
    let candidatoDaVirada = false;
    if (!temArea) {
      const { data: campoVirada } = await supabase
        .from('crm_campos').select('id').eq('alias', '_rh_virada_2027').maybeSingle();
      if (campoVirada?.id) {
        const { data: virada } = await supabase
          .from('crm_campo_valores').select('value_text')
          .eq('lead_id', leadId).eq('campo_id', campoVirada.id).maybeSingle();
        candidatoDaVirada = virada?.value_text === RESPOSTA_VIRADA_CANDIDATO;
      }
    }
    if (!temArea && !candidatoDaVirada) {
      await evento('pulado:origem', { telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id });
      return;
    }

    // ── Histórico da conversa NESTE número ───────────────────────────────
    // ⚠️ O filtro por TELEFONE é obrigatório aqui. Sem ele, o agente enxerga a conversa de
    // todos os candidatos daquele número e responde com o contexto da pessoa errada.
    // O ilike casa os últimos 8 dígitos, que é a régua de telefone do resto do sistema
    // (imune ao 9º dígito, ao DDI e à formatação).
    const { data: msgs } = await supabase
      .from('crm_whatsapp_messages')
      .select('direcao, conteudo, created_at, telefone')
      .or(filtroDeCanal(conexaoWeb))
      .ilike('telefone', `%${fone8}`)
      .order('created_at', { ascending: false })
      .limit(120);

    // ⚠️ Uma chamada de ferramenta que vazou uma vez fica GRAVADA como mensagem enviada e
    // volta por aqui como turno do assistente — o XML viraria exemplo do próprio jeito de
    // responder. Passa pela mesma régua na ENTRADA, e o que sobrar vazio sai do histórico.
    const conversa = (msgs ?? [])
      .map((m: any) => ({ ...m, conteudo: limparResposta(String(m.conteudo ?? '')) }))
      .filter((m: any) => m.conteudo.trim() && so8(m.telefone) === fone8)
      .reverse()
      .slice(-MAX_HISTORICO);

    // A mensagem mais nova que o modelo vai ler. Pelo relógio do BANCO, e não do servidor
    // da edge: é a mesma régua do `created_at` que a retomada compara lá embaixo.
    const ultimaLida = (msgs ?? []).reduce(
      (max: string, m: any) => (m.created_at && m.created_at > max ? m.created_at : max),
      '',
    );
    if (ultimaLida) conversaLidaAte = ultimaLida;

    // GATE 4 — janela: só respondemos quem escreveu nas últimas 24h.
    const ultimoInbound = [...conversa].reverse().find((m: any) => m.direcao === 'inbound');
    const idadeH = ultimoInbound
      ? (Date.now() - new Date(ultimoInbound.created_at).getTime()) / 3_600_000
      : Infinity;
    if (idadeH > JANELA_HORAS) {
      await evento('pulado:janela', { telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id, idadeH });
      return;
    }

    // Botão do disparo de virada que não pede conversa: quem decide o destino é a
    // rh_virada_2027_tick, e o agente fica fora (ver BOTOES_VIRADA_SEM_AGENTE). Olha TODO
    // inbound desde a nossa última saída, não só o último: um "obrigado" logo depois do
    // "Tirar meu nome" seria, sozinho, a deixa para a próxima pergunta da coleta.
    const idxUltimaNossa = conversa.map((m: any) => m.direcao).lastIndexOf('outbound');
    const botaoDeSaida = conversa.slice(idxUltimaNossa + 1)
      .find((m: any) => m.direcao === 'inbound'
        && BOTOES_VIRADA_SEM_AGENTE.includes(normalizarBotao(String(m.conteudo ?? ''))));
    if (!ehFollowup && botaoDeSaida) {
      await evento('pulado:botao_virada', {
        telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id,
        botao: String(botaoDeSaida.conteudo ?? '').slice(-40),
      });
      return;
    }

    // ── Porta 8: uma PESSOA está conduzindo esta conversa ────────────────────
    //
    // Se a última mensagem que saiu daqui foi escrita por gente, o agente não fala. Em
    // 31/08 o Rafael pediu o currículo em PDF a um candidato às 08:42, o candidato
    // respondeu às 08:45 e o agente respondeu POR CIMA dele no mesmo minuto.
    //
    // A régua é o estado, não um tempo: enquanto a última mensagem nossa for humana, ele
    // fica quieto. Volta a falar sozinho quando algo nosso não humano sair de novo, que é
    // exatamente o que acontece ao mover o card de etapa (a automação dispara o template).
    // Assim o RH assume a conversa sem precisar desligar nada, e devolve sem lembrar de
    // religar.
    const { data: ultimaSaida } = await supabase
      .from('crm_whatsapp_messages')
      .select('metadata, created_at, telefone')
      .or(filtroDeCanal(conexaoWeb))
      .eq('direcao', 'outbound')
      // Mesma régua de telefone do resto do arquivo: os últimos 8 dígitos. Igualdade
      // exata erraria, porque o mesmo número aparece com e sem o 9.
      .ilike('telefone', `%${fone8}`)
      .order('created_at', { ascending: false })
      .limit(5);

    const ultima = (ultimaSaida ?? []).find((m: any) => so8(m.telefone) === fone8);
    if (ultima?.metadata?.origem === 'humano') {
      await evento('pulado:humano_no_comando', {
        telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id,
        quem: ultima.metadata?.enviado_por_nome ?? null,
      });
      return;
    }

    const messages = conversa
      .map((m: any) => ({
        role: m.direcao === 'inbound' ? 'user' : 'assistant',
        content: String(m.conteudo ?? '').slice(0, 4000).trim(),
      }))
      // ⚠️ Bloco de conteúdo VAZIO derruba a chamada inteira com HTTP 400
      // ("messages.N: user messages must have non-empty content"). Um áudio ou um PDF
      // sem legenda chega assim.
      .filter((m: any) => m.content.length > 0);

    if (!messages.length || messages[messages.length - 1].role !== 'user') {
      const texto = String(payload?.conteudo ?? '').trim();
      messages.push({
        role: 'user',
        // Na RETOMADA não existe mensagem nova: é o cron cutucando o agente. Empurrar
        // string vazia aqui é o que fazia toda retomada morrer em 400, e como o cron
        // nasceu desligado ninguém tinha visto ainda.
        content: texto.slice(0, 4000) || (ehFollowup
          ? '(sem mensagem nova: a pessoa parou de responder e você está retomando a conversa)'
          : '(a pessoa mandou algo sem texto, como um arquivo ou um áudio)'),
      });
    }

    // ── Claude ───────────────────────────────────────────────────────────
    // Presencial é o padrão, online é exceção registrada. Sem esta linha o endereço logo
    // acima vira a única pista que o modelo tem, e ele afirma "presencial em Ampére" para
    // quem vai fazer online. Foi o caso do Pedro, em 08/09.
    const entrevista = await entrevistaMarcada(supabase, card.oportunidade_id);
    const linhaDaModalidade = !entrevista
      ? ''
      : entrevista.modalidade === 'online'
        ? `- ATENÇÃO: a entrevista JÁ MARCADA desta pessoa é ONLINE, não presencial. Nunca ` +
          `diga que ela é presencial e nunca peça para a pessoa vir até Ampére. ${
            entrevista.link
              ? `O link da sala é ${entrevista.link}, e é esse que você manda, copiado igual.`
              : 'Ainda não existe link. Se ela perguntar, diga que o link chega antes da ' +
                'entrevista, e não prometa prazo nem horário.'
          }\n`
        : entrevista.decidido
          ? `- A entrevista JÁ MARCADA desta pessoa é PRESENCIAL, no endereço acima. Alguém do ` +
            `RH escolheu esse formato para ela, então pode confirmar.\n`
          : `- A entrevista desta pessoa está como presencial, mas isso é só o PADRÃO da casa: ` +
            `ninguém decidiu o formato dela ainda. Você pode falar do endereço quando ela ` +
            `estiver combinando o horário. Mas se ela QUESTIONAR o formato, perguntar se pode ` +
            `ser online ou remoto, ou disser que mora longe, NÃO confirme que é presencial: ` +
            `fique quieto com nao_responder e escreva o motivo, que uma pessoa decide isso.\n`;

    const contexto =
      `\n\nCONTEXTO DESTE CANDIDATO (não repita de volta para ele, use para conversar):\n` +
      `- HOJE é ${agora()}\n` +
      `- Nome no cadastro: ${lead.nome ?? 'não informado'}\n` +
      `- Área que ele escolheu na página: ${card.titulo ?? 'não informada'}\n` +
      `- Onde é a entrevista: ${await enderecoParaOCandidato(supabase)}\n` +
      linhaDaModalidade +
      `- Contato do time pedagógico (para quem quer dar aula): ${
        (await contatoDoPedagogico(supabase)) || 'não temos um número para passar'
      }\n` +
      `- Etapa atual: ${etapa}\n` +
      `- O que fazer agora: ${
        papel === 'coleta'
          ? 'conversar e coletar o que falta'
          : papel === 'agendar'
            ? 'MARCAR A ENTREVISTA. Não colete mais nada.'
            : 'a entrevista JÁ está marcada. Só confirme ou remarque se ele pedir.'
      }` +
      (ehFollowup
        ? `\n\nATENÇÃO: esta mensagem é uma RETOMADA, não uma resposta. A pessoa parou de ` +
          `responder no meio da conversa e ninguém escreveu nada novo. Mande UMA mensagem ` +
          `curta, leve e sem cobrança, retomando exatamente de onde parou, citando o que ` +
          `faltava, se faltava algo. Nada de "você está aí?" nem de repetir o que já foi dito. ` +
          `Se a conversa já tinha terminado bem, com tudo coletado, responda apenas a palavra ` +
          `PULAR e mais nada.`
        : '');

    let resposta = '';
    let dadosGravados: string[] = [];
    let rodada = 0;
    const historico: any[] = [...messages];

    while (rodada < 4) {
      rodada++;
      const r = await chamarClaude({
        model: MODELO,
        max_tokens: 1024,
        thinking: { type: 'disabled' },
        system: [{ type: 'text', text: PROMPT_RH + contexto, cache_control: { type: 'ephemeral' } }],
        messages: historico,
        // Na etapa da entrevista ele para de coletar e passa a marcar: dar as duas
        // caixas de ferramenta ao mesmo tempo faria ele voltar a pedir currículo no
        // meio da negociação de horário.
        tools: papel === 'coleta'
          ? [TOOL_DADOS, TOOL_PARAR, TOOL_COLABORADOR, TOOL_QUIETO, TOOL_PROFESSOR]
          : [TOOL_HORARIOS, TOOL_MARCAR, TOOL_PARAR, TOOL_QUIETO],
      });

      const blocos = r?.content ?? [];
      let texto = blocos.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n').trim();
      const usos = blocos.filter((b: any) => b.type === 'tool_use');

      // O modelo erra o CANAL de vez em quando e escreve a chamada dentro do texto. O que
      // falhou foi o formato, não a decisão: a chamada é remontada, entra no laço como se
      // tivesse vindo certa, e a rodada seguinte escreve a mensagem de verdade. Sem isto,
      // o XML ia inteiro para o WhatsApp do candidato — foi o que aconteceu em 14/09/2026.
      if (!usos.length && texto) {
        const vazada = extrairToolsVazadas(texto);
        if (vazada.chamadas.length) {
          await evento('tool_vazada_no_texto', {
            telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id, rodada,
            tools: vazada.chamadas.map((c) => c.name),
          });
          // O texto que sobrou é mensagem de verdade: vira a rede do `textoAntesDaFerramenta`
          // logo abaixo, como acontece com qualquer texto que veio junto de uma ferramenta.
          texto = vazada.limpo;
          vazada.chamadas.forEach((c, i) => usos.push({
            type: 'tool_use', id: `toolu_txt${rodada}${i}`, name: c.name, input: c.input,
          }));
        }
      }

      if (usos.length) {
        // ⚠️ SÓ os blocos de ferramenta entram no histórico — nunca o texto que veio
        // junto deles. Esse texto AINDA NÃO foi enviado ao candidato; deixá-lo aqui
        // faz o modelo acreditar que já falou, e a rodada seguinte vira um retoque do
        // que ele acha que disse: "Fico no aguardo da sua resposta sobre a mudança"
        // sem nunca ter perguntado, "Fico aguardando o currículo" sem nunca ter
        // pedido, "Qualquer outra dúvida é só falar" em cima de uma pergunta direta
        // do candidato. Nos três casos a mensagem BOA era justamente a que estava
        // aqui e foi descartada (Luciano e Carlize, 30/08/2026).
        historico.push({ role: 'assistant', content: usos });
        const results: any[] = [];
        for (const u of usos) {
          if (u.name === 'conferir_colaborador') {
            const { data: eh } = await supabase
              .rpc('rh_agente_conhece_colaborador', { p_nome: u.input?.nome ?? '' });
            results.push({
              type: 'tool_result', tool_use_id: u.id,
              content: eh === true
                ? 'sim, está na equipe hoje'
                : 'não há ninguém com esse nome na equipe hoje. NÃO comente nada sobre isso, apenas siga a conversa',
            });
            continue;
          }
          if (u.name === 'encaminhar_para_triagem') {
            // Grava ANTES de mover: na Triagem o card sai do alcance do agente, e o que não
            // estiver no campo a essa altura só existe na conversa.
            const gravadosProf = await gravarDados(leadId, {
              lattes: String(u.input?.lattes ?? ''),
              area_docencia: String(u.input?.area_docencia ?? ''),
            });
            dadosGravados = [...dadosGravados, ...gravadosProf];
            await supabase.rpc('rh_encaminhar_para_triagem', {
              p_oportunidade_id: card.oportunidade_id,
              p_motivo: u.input?.motivo ?? null,
            });
            await evento('encaminhado:professor', {
              telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id,
              motivo: u.input?.motivo ?? null,
              campos: gravadosProf,
            });
            results.push({
              type: 'tool_result', tool_use_id: u.id,
              content: 'encaminhado. Escreva a mensagem de agradecimento e encerre; não pergunte mais nada.',
            });
            continue;
          }
          if (u.name === 'nao_responder') {
            // O motivo é o que faz o silêncio ser útil. Sem ele, ninguém do RH descobre o
            // que o candidato perguntou e o agente não soube responder, e a pergunta fica
            // esperando alguém abrir a conversa por acaso.
            const motivo = String(u.input?.motivo ?? '').trim().slice(0, 300) || null;
            await evento('silencio', {
              telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id, etapa, motivo,
            });
            return;
          }
          if (u.name === 'consultar_horarios_entrevista') {
            const qtd = Math.min(Math.max(Number(u.input?.quantidade ?? 2) || 2, 1), 4);
            const { data: livres } = await supabase
              .rpc('rh_entrevista_horarios_livres', { p_qtd: qtd, p_dias: 21 });
            results.push({
              type: 'tool_result', tool_use_id: u.id,
              content: (livres ?? []).length
                ? JSON.stringify(livres)
                : 'não há horário livre nas próximas semanas. Diga que vai confirmar a agenda e retornar, e não prometa data.',
            });
            continue;
          }
          if (u.name === 'marcar_entrevista') {
            // Quatro argumentos de propósito: a RPC assume `presencial`. Quem decide que uma
            // entrevista é online é o time, e isso não está definido em lugar nenhum, então o
            // agente não ganha esse poder. Online se registra fora daqui, pela tela do RH
            // (`rh_entrevista_definir_modalidade`), e o agente só precisa saber ler.
            const { data: r } = await supabase.rpc('rh_entrevista_marcar', {
              p_oportunidade_id: card.oportunidade_id,
              p_inicio: u.input?.inicio ?? '',
              p_por: 'agente',
            });
            const linha = Array.isArray(r) ? r[0] : r;
            if (linha?.ok === true) {
              const eventoId = await criarEventoEntrevista(supabase, {
                inicio: linha.inicio, fim: linha.fim,
                nome: lead.nome ?? 'Candidato', area: card.titulo ?? 'não informada', telefone,
              });
              if (eventoId) {
                await supabase.from('rh_entrevistas')
                  .update({ google_event_id: eventoId })
                  .eq('oportunidade_id', card.oportunidade_id)
                  .eq('status', 'marcada');
              }
              // O card sai da esteira de agendamento e vai esperar o parecer da
              // entrevista. Quem move é aqui, e não uma automação de tempo: a esteira
              // continuaria empurrando o candidato que JÁ marcou.
              await supabase.rpc('rh_entrevista_mover_para_agendada', {
                p_oportunidade_id: card.oportunidade_id,
              });
            }
            // O que confirmar sai do BANCO, não do costume: a entrevista acabou de ser
            // gravada, então é ela quem diz se é presencial ou online.
            const gravada = linha?.ok === true
              ? await entrevistaMarcada(supabase, card.oportunidade_id)
              : null;
            const ondeEla = gravada?.modalidade === 'online'
              ? (gravada.link
                  ? `que é online, e mande o link: ${gravada.link}`
                  : 'que é online e que o link chega antes da entrevista, sem prometer prazo')
              : 'que é presencial, aqui em Ampére';

            await evento('entrevista', {
              telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id,
              inicio: u.input?.inicio, ok: linha?.ok === true,
              modalidade: gravada?.modalidade ?? null, motivo: linha?.motivo ?? null,
            });
            results.push({
              type: 'tool_result', tool_use_id: u.id,
              content: linha?.ok === true
                ? `marcado para ${linha.rotulo}. Confirme com ele em uma frase: o dia e a hora, ${ondeEla}, e que você lembra ele antes.`
                : linha?.motivo === 'acabou_de_ser_pego'
                  ? 'esse horário acabou de ser pego por outra pessoa. Peça desculpa sem drama e ofereça outros dois.'
                  : 'não deu para marcar nesse horário. Consulte os horários de novo e ofereça dois que existam.',
            });
            continue;
          }
          if (u.name === 'encerrar_contato') {
            await bloquearContato(telefone, leadId, card.oportunidade_id, u.input?.motivo ?? '');
            results.push({ type: 'tool_result', tool_use_id: u.id, content: 'ok, não procuramos mais' });
            continue;
          }
          const gravou = await gravarDados(leadId, u.input ?? {});
          dadosGravados = [...dadosGravados, ...gravou];
          results.push({ type: 'tool_result', tool_use_id: u.id, content: `ok, gravei: ${gravou.join(', ') || 'nada novo'}` });
        }
        historico.push({ role: 'user', content: results });
        continue;
      }
      // 14/09/2026: texto junto de ferramenta é intermediário e pode conter análise
      // interna. Resposta vazia não autoriza recuperá-lo como fala ao candidato.
      resposta = texto;
      break;
    }

    resposta = limparResposta(resposta);
    // Saída de emergência da cutucada: se o próprio modelo achar que não há o que retomar,
    // é melhor o silêncio do que uma mensagem sem motivo.
    if (ehFollowup && /^pular\.?$/i.test(resposta.trim())) {
      await evento('followup_dispensado', { telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id });
      return;
    }
    if (!resposta) {
      await evento('erro', { telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id, motivo: 'resposta vazia' });
      return;
    }

    const esperaS = await enviar(telefone, resposta, leadId, card.oportunidade_id, conexaoId);
    await evento(ehFollowup ? 'followup_enviado' : 'respondido', {
      telefone, lead_id: leadId, oportunidade_id: card.oportunidade_id, etapa,
      campos: dadosGravados, rodadas: rodada, tamanho: resposta.length,
      // Quanto esta resposta esperou. Sem isto, "respondido" às 18:12 com a mensagem
      // chegando 18:15 parece atraso de sistema, e não a espera de propósito.
      espera_s: esperaS,
    });
  } catch (e) {
    await evento('erro', { telefone, motivo: e instanceof Error ? e.message : String(e) });
    console.error('[crm-agente-rh]', e);
  } finally {
    await supabase.rpc('rh_agente_lock_liberar', { p_telefone: fone8 });
  }

  // ── A pessoa escreveu enquanto eu pensava? ─────────────────────────────────
  //
  // Quem manda três balões seguidos é atendido pelo BUFFER; quem manda o segundo depois
  // que o turno já começou caía no lock e sumia. Aqui, com o lock já solto, o turno que
  // terminou vai buscar o que chegou no meio. Duas rodadas extras bastam: mais que isso
  // é conversa que não fecha, e o próprio webhook traz a próxima.
  if (profundidade >= 2) return;

  const { data: novas } = await supabase
    .from('crm_whatsapp_messages')
    .select('wa_message_id, telefone, conteudo, created_at')
    .or(filtroDeCanal(conexaoWeb))
    .eq('direcao', 'inbound')
    .ilike('telefone', `%${fone8}`)
    .gt('created_at', conversaLidaAte)
    .order('created_at', { ascending: true })
    .limit(5);

  const pendente = (novas ?? []).find(
    (m: any) => m.wa_message_id && so8(m.telefone) === fone8,
  );
  if (!pendente) return;

  // Só reprocessa o que NÃO está marcado como feito (o ramo do lock desfaz a marca).
  const { data: jaFeita } = await supabase
    .from('rh_agente_processadas')
    .select('wa_message_id')
    .eq('wa_message_id', pendente.wa_message_id)
    .maybeSingle();
  if (jaFeita) return;

  await evento('retomando:chegou_no_meio', { telefone, msgId: pendente.wa_message_id });
  await processar(
    { ...payload, id: pendente.wa_message_id, conteudo: pendente.conteudo, telefone: pendente.telefone },
    profundidade + 1,
  );
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { status: 200 });
  if (req.method !== 'POST') return json({ erro: 'use POST' }, 405);

  // QUEM CHAMA (29/10/2026). Os três chamadores mandam a chave de serviço exata: o relay do
  // crm-whatsapp-webhook (destino interno), o wa-uazapi-webhook e rh_followup_janela_tick
  // (migration 20261029131000). Qualquer outro pedido para aqui, antes de ler o corpo.
  // A conferência de ORIGEM abaixo continua como segunda camada.
  try {
    await exigirAcesso(req, { servico: true });
  } catch (e) {
    return respostaAcessoNegado(e);
  }

  let payload: any = {};
  try { payload = await req.json(); } catch { return json({ erro: 'json inválido' }, 400); }

  // GATE 1 — número. Silencioso: mensagem de outro número não é problema, é rotina.
  // GATE 1 — canal. Aceita o número oficial da Meta OU a linha Web que o RH atende.
  const conexaoDoPayload = payload?.wa_conexao_id ? String(payload.wa_conexao_id) : null;
  await resolverContaDoRh();
  const conexaoWeb = await conexaoWebDoRh(supabase);
  const ehCanalDoRh =
    payload?.wa_account_id === CONTA_RH ||
    (!!conexaoDoPayload && !!conexaoWeb && conexaoDoPayload === conexaoWeb);
  if (!ehCanalDoRh) return json({ ok: true, pulado: 'numero' });
  if (payload?.direcao !== 'inbound' || payload?.from_me === true) return json({ ok: true, pulado: 'nao_inbound' });

  // ORIGEM DA MENSAGEM (29/10/2026). O endpoint não pede credencial (o relay do
  // crm-whatsapp-webhook não manda nenhuma) e o UUID da conta do RH é conhecido, então o id
  // e o telefone do corpo eram aceitos de olho fechado: cada POST forjado com um id novo
  // furava a idempotência e gerava um turno pago + WhatsApp ao candidato. Os dois relays
  // (Meta e Uazapi) GRAVAM a mensagem em crm_whatsapp_messages ANTES de chamar aqui, então
  // o que vale é o banco: o id tem de ser um inbound deste canal, do mesmo telefone.
  // A retomada de janela aberta (`motivo: 'followup'`, rh_followup_janela_tick) usa id
  // sintético e não passa por aqui; ela já foi barrada acima se não trouxe a chave de serviço.
  if (payload?.motivo !== 'followup') {
    const msgId = String(payload?.id ?? '').trim();
    if (!msgId) return json({ ok: true, pulado: 'sem_id' });
    const { data: origem, error: origemErr } = await supabase
      .from('crm_whatsapp_messages')
      .select('telefone')
      .eq('wa_message_id', msgId)
      .eq('direcao', 'inbound')
      .or(filtroDeCanal(conexaoWeb))
      .limit(1)
      .maybeSingle();
    if (origemErr) {
      console.error('[crm-agente-rh] conferência de origem falhou:', origemErr.message);
      return json({ ok: false, erro: 'origem_indisponivel' }, 503);
    }
    if (!origem || !so8(String(origem.telefone ?? '')) || so8(String(origem.telefone)) !== so8(String(payload?.telefone ?? ''))) {
      console.warn('[crm-agente-rh] mensagem que o banco não conhece neste canal, ignorada:', msgId);
      return json({ ok: true, pulado: 'origem' });
    }
  }

  if (!ANTHROPIC_KEY) ANTHROPIC_KEY = await chaveDoBanco();
  if (!ANTHROPIC_KEY) { await evento('erro', { motivo: 'sem ANTHROPIC key' }); return json({ ok: true, pulado: 'sem_chave' }); }

  const tarefa = processar(payload);
  if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) EdgeRuntime.waitUntil(tarefa);
  else await tarefa;
  return json({ ok: true });
});
