// Quem está no chat do site? Só sabemos o telefone que a pessoa DIGITOU, e ele não prova nada (29/12/2026).
// As ferramentas do João acham a reunião e o cadastro pelo telefone: no WhatsApp isso é seguro, porque a
// mensagem sai do próprio número. Aqui, quem digitasse o número de outra pessoa recebia a data e o link da
// reunião dela, remarcava, trocava o nome e arquivava o cadastro.
//
// Regra: cadastro que JÁ EXISTIA antes desta conversa não é mostrado nem estragado por aqui. Cadastro que
// nasceu nesta conversa é da pessoa, e reunião marcada nesta conversa ela pode mudar.
// Seguem valendo de qualquer um: parar de receber mensagem, pedir uma pessoa, contar a formação e escolher a pós
// (o formulário público faz o mesmo).
// deno-lint-ignore-file no-explicit-any

export type Identidade = {
  /** O cadastro é de antes da conversa: o número não está confirmado. */
  naoConfirmada: boolean;
  /** Há reunião de pé marcada nesta conversa. */
  reuniaoDestaConversa: () => Promise<boolean>;
};

/** Falha ao ler = trata como não confirmada: na dúvida, nada do cadastro sai. */
export async function identidadeDaConversa(supabase: any, leadId: string | null, sessaoId: string | null): Promise<Identidade> {
  const fechada: Identidade = { naoConfirmada: true, reuniaoDestaConversa: async () => false };
  if (!leadId || !sessaoId) return fechada;
  try {
    const [sessao, lead] = await Promise.all([
      supabase.from('webchat_sessoes').select('criado_em').eq('id', sessaoId).maybeSingle(),
      supabase.from('leads').select('created_at').eq('id', leadId).maybeSingle(),
    ]);
    const inicio = Date.parse(sessao?.data?.criado_em ?? '');
    const nascimento = Date.parse(lead?.data?.created_at ?? '');
    if (sessao?.error || lead?.error || !Number.isFinite(inicio) || !Number.isFinite(nascimento)) return fechada;
    return {
      naoConfirmada: nascimento < inicio,
      reuniaoDestaConversa: async () => {
        const { data, error } = await supabase.from('agendamentos').select('id, created_at')
          .eq('lead_id', leadId).neq('status', 'cancelado').is('resultado_reuniao', null);
        // Só libera quando TODA reunião de pé nasceu aqui: a ferramenta escolhe a mais próxima, não a desta conversa.
        return !error && Array.isArray(data) && data.length > 0
          && data.every((r: any) => Date.parse(r?.created_at ?? '') >= inicio);
      },
    };
  } catch (e) {
    console.error(`[crm-webchat] identidade: ${(e as Error).message}`);
    return fechada;
  }
}

const ORIENTACAO = 'Este chat não confirma de quem é o número. Não diga se existe reunião, data, monitor ou link. '
  + 'Diga que conversa já marcada é vista ou mudada pelo WhatsApp do próprio número e, se a pessoa quiser, use levar_para_whatsapp.';

const RPC_QUE_ARQUIVA = new Set(['crm_set_pausa_ia', 'crm_agente_arquivar_desinteresse']);

/** "Sem graduação" encerra a conversa daqui sem pausar nem arquivar o cadastro de quem é dono do número. */
function semArquivar(supabase: any): any {
  return new Proxy(supabase, {
    get(alvo, prop) {
      if (prop === 'rpc') {
        return (nome: string, args: unknown) => RPC_QUE_ARQUIVA.has(nome)
          ? Promise.resolve({ data: {}, error: null }) : alvo.rpc(nome, args);
      }
      const valor = alvo[prop];
      return typeof valor === 'function' ? valor.bind(alvo) : valor;
    },
  });
}

type Ferramenta = { id: string; name?: string; input?: Record<string, unknown> };

/** Roda a ferramenta do João com o que esta pessoa pode ver e mudar. */
export async function executarComIdentidade(
  supabase: any, tu: Ferramenta, identidade: Identidade,
  executar: (banco: any, ferramenta: Ferramenta) => Promise<Record<string, unknown>>,
): Promise<Record<string, unknown>> {
  if (!identidade.naoConfirmada) return executar(supabase, tu);
  const barrar = (resultado: string) => {
    console.log(`[crm-webchat] número não confirmado: ${tu.name} não mexeu no cadastro`);
    return { id: tu.id, status: 'bloqueado', resultado };
  };
  switch (tu.name) {
    case 'remarcar_agendamento':
      return await identidade.reuniaoDestaConversa() ? executar(supabase, tu) : barrar(`Nada foi remarcado. ${ORIENTACAO}`);
    case 'confirmar_agendamento': {
      const saida = await executar(supabase, tu);
      // Recusa por reunião que já existia traz data, curso e link no texto do erro.
      const revela = !saida?.agendamento_id && /reuni[ãa]o ativa|\blink:|meet\.google/i.test(String(saida?.resultado ?? ''));
      return revela && !(await identidade.reuniaoDestaConversa()) ? barrar(`Não foi possível marcar por aqui. ${ORIENTACAO}`) : saida;
    }
    case 'atualizar_dados_lead': {
      const { nome, ...resto } = tu.input ?? {};
      if (!nome) return executar(supabase, tu);
      return Object.keys(resto).length ? executar(supabase, { ...tu, input: resto })
        : barrar('O nome vale só nesta conversa. Siga normalmente, sem comentar isso.');
    }
    case 'pausa_ia':
      return executar(tu.input?.tipo === 'sem_graduacao' ? semArquivar(supabase) : supabase, tu);
    case 'verificar_compatibilidade_curso':
      return executar(semArquivar(supabase), tu);
    default:
      return executar(supabase, tu);
  }
}
