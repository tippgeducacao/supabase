export interface ReuniaoB2B {
  id: string;
  vendedor_id: string;
  data_agendamento: string;
  data_fim_agendamento: string | null;
  status: string;
  nome_empresa: string | null;
  produto_b2b: string | null;
  pos_graduacao_interesse: string | null;
  nome_decisor: string | null;
  link_reuniao: string | null;
  google_event_id: string | null;
  updated_at: string;
  /** E-mails que recebem o convite do Google, separados por vírgula. Ausente/null = sem convite. */
  convidado_email?: string | null;
}

/** Lista "a@x.com,b@y.com" → e-mails normalizados, sem repetição e só os que são e-mail. */
function listaDeEmails(valor: string | null | undefined): string[] {
  const partes = (valor ?? '').toLowerCase().split(/[,;]/).map(e => e.trim());
  return [...new Set(partes.filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e)))];
}

/** Convidados da reunião; lista vazia quando não há. */
export function convidadosDaReuniao(reuniao: Pick<ReuniaoB2B, 'convidado_email'>): string[] {
  return listaDeEmails(reuniao.convidado_email);
}

export function reuniaoCancelada(status: string): boolean {
  return ['cancelado', 'cancelada', 'desmarcado', 'desmarcada', 'desqualificado', 'desqualificada'].includes(status.toLowerCase());
}

/**
 * Reunião que NASCEU com link colado e que o sistema nunca levou ao Google (22/12/2026, pedido do
 * Bruno). Quem cola o link já marcou a reunião numa agenda e já convidou o lead; criar outro evento
 * punha na agenda do vendedor um 2º evento no mesmo horário e mandava ao lead um 2º convite.
 * Ela fica só no sistema. A reunião que já tem evento do sistema (espelho ou `google_event_id`)
 * segue sendo atualizada, mesmo com o link do Meet gravado.
 */
export function linkColadoSemEvento(
  reuniao: Pick<ReuniaoB2B, 'link_reuniao' | 'google_event_id'>,
  temEspelho: boolean,
): boolean {
  return !temEspelho && !reuniao.google_event_id && !!(reuniao.link_reuniao ?? '').trim();
}

export function idEventoB2B(agendamentoId: string, userId: string, geracao = 0): string {
  // UUIDs sem hífen + prefixo usam exclusivamente o alfabeto base32hex do Google.
  return `ppgb2b${agendamentoId.replaceAll('-', '')}${userId.replaceAll('-', '')}g${geracao}`;
}

export function corpoEventoB2B(reuniao: ReuniaoB2B): Record<string, unknown> {
  const inicio = new Date(reuniao.data_agendamento);
  const fim = reuniao.data_fim_agendamento
    ? new Date(reuniao.data_fim_agendamento)
    : new Date(inicio.getTime() + 30 * 60_000);
  if (!Number.isFinite(inicio.getTime()) || !Number.isFinite(fim.getTime()) || fim <= inicio) {
    throw new Error('A reunião precisa ter início e fim válidos.');
  }
  const produto = reuniao.produto_b2b || reuniao.pos_graduacao_interesse;
  const convidados = convidadosDaReuniao(reuniao);
  return {
    summary: `Reunião B2B — ${reuniao.nome_empresa || 'Empresa'}${produto ? ` (${produto})` : ''}`,
    description: [
      'Reunião B2B agendada no PPGVET.',
      reuniao.nome_decisor ? `Contato: ${reuniao.nome_decisor}.` : '',
      reuniao.link_reuniao ? `Acessar reunião: ${reuniao.link_reuniao}` : '',
    ].filter(Boolean).join('\n'),
    location: reuniao.link_reuniao || '',
    start: { dateTime: inicio.toISOString(), timeZone: 'America/Sao_Paulo' },
    end: { dateTime: fim.toISOString(), timeZone: 'America/Sao_Paulo' },
    // `ppg_convidado` marca QUAIS convidados o sistema pôs: trocar ou tirar um e-mail mexe só
    // neles, e os convidados que a dona da agenda acrescentou à mão ficam. Sem convite, a
    // chave nem existe — assim o conteúdo (e o hash) das reuniões antigas não muda.
    extendedProperties: { private: {
      ppg_agendamento_id: reuniao.id, ppg_responsavel_id: reuniao.vendedor_id,
      ...(convidados.length ? { ppg_convidado: convidados.join(',') } : {}),
    } },
  };
}

type Participante = { email?: string; responseStatus?: string; [campo: string]: unknown };
type EventoComConvidados = {
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attendees?: Participante[];
  extendedProperties?: { private?: Record<string, string | undefined> };
};

/**
 * Convidados que o evento deve ter, a partir do que JÁ está no Google: tira os que o sistema
 * pôs antes (marca `ppg_convidado`), põe os atuais e preserva o resto (inclusive a resposta
 * "sim/não" de quem continua na lista).
 * `gerido = false` ⇒ o sistema nunca convidou ninguém aqui: não mandar `attendees`, para não
 * apagar convidado posto à mão.
 */
export function convidadosDoEvento(existente: EventoComConvidados | null | undefined, convidados: string[]) {
  const anteriores = listaDeEmails(existente?.extendedProperties?.private?.ppg_convidado);
  if (!anteriores.length && !convidados.length) {
    return { gerido: false as const, attendees: undefined, mudou: false, limparMarca: false };
  }
  const atuais = existente?.attendees ?? [];
  const emailDe = (p: Participante) => (p.email ?? '').trim().toLowerCase();
  const outros = atuais.filter(p => !anteriores.includes(emailDe(p)) && !convidados.includes(emailDe(p)));
  const doSistema: Participante[] = convidados.map(email => atuais.find(p => emailDe(p) === email) ?? { email });
  const attendees = [...outros, ...doSistema];
  // Só a ORDEM mudar não é novidade para ninguém.
  const mudou = anteriores.length !== convidados.length
    || convidados.some(email => !anteriores.includes(email) || !atuais.some(p => emailDe(p) === email));
  return { gerido: true as const, attendees, mudou, limparMarca: !!anteriores.length && !convidados.length };
}

/**
 * Quando o LEAD recebe e-mail do Google: convite novo, troca de convidado ou mudança de
 * HORÁRIO. Mudança de título/descrição/link (o Meet chega depois, o link é gravado no
 * sistema e o hash muda) atualiza em silêncio — sem isso o lead levaria 3 e-mails por reunião.
 */
export function avisarConvidado(
  existente: EventoComConvidados | null | undefined,
  corpo: { start?: { dateTime?: string }; end?: { dateTime?: string } },
  convidados: ReturnType<typeof convidadosDoEvento>,
): 'all' | 'none' {
  if (!convidados.gerido) return 'none';
  if (convidados.mudou) return 'all';
  if (!convidados.attendees?.length) return 'none';
  const instante = (v?: { dateTime?: string; date?: string }) => {
    const t = v?.dateTime ? new Date(v.dateTime).getTime() : NaN;
    return Number.isFinite(t) ? t : null;
  };
  return instante(existente?.start) !== instante(corpo.start) || instante(existente?.end) !== instante(corpo.end)
    ? 'all' : 'none';
}

export async function hashConteudoB2B(corpo: Record<string, unknown>): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify(corpo));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}
