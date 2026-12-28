// Áudio de abertura (10/12/2026, pedido e gravação do Gustavo): na primeira conversa do lead novo de pós ou MBA,
// depois que a IA responde o que ele escreveu, sai um áudio gravado explicando que o atendimento é por reunião no
// Google Meet e que o valor reajusta em 1º de janeiro, e logo em seguida dois horários reais da agenda.
//
// Regras decididas por ele:
//   - todo lead que fala com a IA de agora em diante, novo ou antigo (decisão de 10/12 às 16h40: "receber uma vez
//     não tem problema, porque é verdade: as pós vão sofrer reajuste"), desde que ainda não tenha recebido o áudio,
//     não tenha reunião marcada e não esteja com um horário oferecido ainda por vencer (negociação em andamento).
//     A primeira regra era "só lead novo": deixou de fora quem respondia a um disparo (caso do lead final 9119);
//   - uma vez por telefone, para sempre: quem garante é a tabela da trava (audioDeAberturaTrava.ts); a marca em
//     `jornada.audio_abertura` é só o que a ficha mostra à IA;
//   - o que o áudio diz entra no histórico da conversa em palavras (registroDoAudioNoHistorico), para a IA saber
//     que o convite pro meet e o aviso do reajuste já foram feitos;
//   - a voz é a do número (`crm_whatsapp_accounts.voz_do_audio`); número sem voz não manda (o do diretor ficou de fora);
//   - são dois roteiros (A e B), metade dos leads em cada, para comparar qual marca mais reunião;
//   - o áudio fala em "valor de 2026" e "1º de janeiro": vence em 31/12/2026 e para de sair sozinho.
//
// O áudio promete "já vou te mandar os horários aqui embaixo": por isso a agenda é consultada ANTES de ele sair.
// Sem horário na agenda o áudio não sai, e a rodada seguinte tenta de novo.
import { fechoDaQuebra, horariosDaQuebra } from './pedidoDeValor.ts';
import type { HorarioDaAgenda } from './horarioNoEnvio.ts';
import { carregarHistorico, gravarMensagem, type Msg } from './historico.ts';
import { registrarNaJornada } from './fichaAtendimento.ts';
import { parDaConsulta } from './followupToques.ts';
import { opcoesDeAgenda } from './travasDeterministicas.ts';
import { pediuAgoraNestaRodada } from './etapa.ts';
import { audioJaReservado, confirmarAudio, reservarAudio, soltarAudio } from './audioDeAberturaTrava.ts';
import { registroDoAudioNoHistorico } from './audioDeAberturaFicha.ts';

export { linhaDoAudioDeAbertura, RESUMO_DO_AUDIO } from './audioDeAberturaFicha.ts';

export const CHAVE_AUDIO_DE_ABERTURA = 'audio_de_abertura';
/** 01/01/2027 00h00 em São Paulo. Depois disso o áudio não sai: ele fala no valor de 2026. */
export const AUDIO_DE_ABERTURA_VALE_ATE = '2027-01-01T03:00:00.000Z';
export const ESPERA_ANTES_DOS_HORARIOS_MS = 4000;

export type VozDoAudio = 'masculina' | 'feminina';
export type RoteiroDoAudio = 'A' | 'B';
export type AudioPrevisto = { voz: VozDoAudio; roteiro: RoteiroDoAudio };

const PASTA_NO_STORAGE = 'materiais-comerciais/audio-de-abertura';
const BASE_PUBLICA = 'https://api.ppgeducacao.site/storage/v1/object/public';

/** Roteiro A abre com "deixa eu te falar" e cita as cinco bolsas; o B abre com "deixa eu te explicar". */
export const ARQUIVO_DO_AUDIO: Record<VozDoAudio, Record<RoteiroDoAudio, string>> = {
  masculina: { A: 'abertura-masculina-a.ogg', B: 'abertura-masculina-b.ogg' },
  feminina: { A: 'abertura-feminina-a.ogg', B: 'abertura-feminina-b.ogg' },
};

/** Metade dos leads em cada roteiro, sempre o mesmo para o mesmo telefone. */
export function roteiroDoLead(telefone: string): RoteiroDoAudio {
  const fim = Number(String(telefone ?? '').replace(/\D/g, '').slice(-1) || '0');
  return fim % 2 === 0 ? 'A' : 'B';
}

export function vozValida(v: unknown): VozDoAudio | null {
  return v === 'masculina' || v === 'feminina' ? v : null;
}

export type SituacaoDoAudio = {
  agora: number;
  /** A chave está ligada para todos? */
  ligadaParaTodos: boolean;
  /** O telefone está na lista de ensaio? Recebe mesmo com a chave desligada para todos. */
  telefoneDeEnsaio: boolean;
  voz: VozDoAudio | null;
  canal?: string | null;
  /** IA de aula, lead sem pós definida ou recontato de quem faltou: fora do público. */
  foraDoPublico: boolean;
  jaEnviado: boolean;
  agendado: boolean;
  /** Há horário oferecido nesta conversa que ainda não venceu: a negociação está em andamento. */
  horarioJaOfertado: boolean;
  /**
   * A leitura da conversa (roteadorDeEtapa.ts, `cabe_convite_agora`) disse que o convite NÃO cabe agora: o lead
   * recusou, adiou, faz outra pós ou ainda é estudante. O áudio é o convite: espera a vez e sai na rodada em que couber.
   */
  conviteNaoCabe?: boolean;
};

/** O motivo de o áudio esperar a vez: a fala do lead não é hora de convite. Vai para a telemetria. */
export const MOTIVO_CONVITE_NAO_CABE = 'convite_nao_cabe_agora';

/** O áudio cabe nesta conversa? O motivo vai para a telemetria. */
export function cabeAudioDeAbertura(s: SituacaoDoAudio): { cabe: boolean; motivo: string } {
  const nao = (motivo: string) => ({ cabe: false, motivo });
  if (!s.ligadaParaTodos && !s.telefoneDeEnsaio) return nao('chave_desligada');
  if (s.agora >= Date.parse(AUDIO_DE_ABERTURA_VALE_ATE)) return nao('audio_vencido');
  if (s.canal === 'webchat' || s.foraDoPublico) return nao('fora_do_publico');
  if (!s.voz) return nao('numero_sem_voz');
  if (s.jaEnviado) return nao('ja_enviado');
  if (s.agendado) return nao('reuniao_marcada');
  if (s.horarioJaOfertado) return nao('horario_ja_ofertado');
  if (s.conviteNaoCabe) return nao(MOTIVO_CONVITE_NAO_CABE);
  return { cabe: true, motivo: 'abertura' };
}

/** A mensagem dos horários que segue o áudio: a mesma frase da quebra do valor, com os horários da agenda. */
export function falaDosHorariosDoAudio(horarios: readonly HorarioDaAgenda[], hojeIso: string): string {
  return fechoDaQuebra(horarios, hojeIso);
}

// ── leitura do banco ─────────────────────────────────────────────────────────
// deno-lint-ignore no-explicit-any
type Banco = { from: (tabela: string) => any };

export type ConfigDoAudio = { ligadaParaTodos: boolean; telefoneDeEnsaio: boolean };

export async function lerConfigDoAudio(supabase: Banco, telefone: string): Promise<ConfigDoAudio> {
  const desligada: ConfigDoAudio = { ligadaParaTodos: false, telefoneDeEnsaio: false };
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config')
      .select('audio_de_abertura, audio_de_abertura_telefones').eq('id', 1).maybeSingle();
    if (error || !data) return desligada;
    const fim = String(telefone ?? '').replace(/\D/g, '').slice(-8);
    const lista: unknown[] = Array.isArray(data.audio_de_abertura_telefones) ? data.audio_de_abertura_telefones : [];
    return {
      ligadaParaTodos: data.audio_de_abertura === true,
      telefoneDeEnsaio: fim.length === 8 && lista.some((t) => String(t).replace(/\D/g, '').slice(-8) === fim),
    };
  } catch { return desligada; }
}

export async function vozDoNumero(supabase: Banco, waAccountId: string | null): Promise<VozDoAudio | null> {
  if (!waAccountId) return null;
  try {
    const { data, error } = await supabase.from('crm_whatsapp_accounts').select('voz_do_audio').eq('id', waAccountId).maybeSingle();
    return error ? null : vozValida(data?.voz_do_audio);
  } catch { return null; }
}

/** Algum horário oferecido nesta conversa ainda não venceu? (data e hora da agenda, em Brasília) */
export function temHorarioEmAberto(historico: readonly Msg[], agora: number): boolean {
  return (opcoesDeAgenda(historico) ?? []).some((o) => Date.parse(`${o.data}T${o.horario}:00-03:00`) > agora);
}

/**
 * Antes de a IA responder: o áudio vai sair nesta rodada? A ficha da rodada já avisa a IA (linhaDoAudioDeAbertura),
 * para ela responder o que o lead disse e deixar o convite e os horários com o áudio.
 */
export async function prepararAudioDeAbertura(supabase: Banco, o: {
  telefone: string; remotejid: string; waAccountId: string | null; canal?: string | null; foraDoPublico: boolean;
  lead: { agendado?: unknown; jornada?: unknown } | null | undefined; agora?: number;
  /** O fato `cabe_convite_agora` da leitura desta rodada. Sem leitura (null/undefined), o convite cabe. */
  cabeConvite?: boolean | null;
}): Promise<{ previsto: AudioPrevisto | null; motivo: string }> {
  const config = await lerConfigDoAudio(supabase, o.telefone);
  if (!config.ligadaParaTodos && !config.telefoneDeEnsaio) return { previsto: null, motivo: 'chave_desligada' };
  const jornada = (o.lead?.jornada && typeof o.lead.jornada === 'object' ? o.lead.jornada : {}) as { audio_abertura?: { enviado_em?: unknown } };
  const base: SituacaoDoAudio = {
    agora: o.agora ?? Date.now(), ...config,
    voz: 'masculina', canal: o.canal, foraDoPublico: o.foraDoPublico, jaEnviado: Boolean(jornada.audio_abertura?.enviado_em),
    agendado: o.lead?.agendado === true, horarioJaOfertado: false, conviteNaoCabe: o.cabeConvite === false,
  };
  // Primeiro o que não custa consulta; a voz do número e o histórico só são lidos quando o resto já cabe.
  const semConsulta = cabeAudioDeAbertura(base);
  if (!semConsulta.cabe) return { previsto: null, motivo: semConsulta.motivo };
  // A trava do banco (audioDeAberturaTrava.ts) vale mais que a marca da jornada: o lead pode ter sido recriado.
  if (await audioJaReservado(supabase, o.telefone, base.agora)) return { previsto: null, motivo: 'ja_enviado' };
  const voz = await vozDoNumero(supabase, o.waAccountId);
  let horarioJaOfertado = false;
  try { horarioJaOfertado = temHorarioEmAberto(await carregarHistorico(supabase, o.remotejid), base.agora); }
  catch { return { previsto: null, motivo: 'historico_indisponivel' }; }
  const decisao = cabeAudioDeAbertura({ ...base, voz, horarioJaOfertado });
  return decisao.cabe && voz ? { previsto: { voz, roteiro: roteiroDoLead(o.telefone) }, motivo: decisao.motivo } : { previsto: null, motivo: decisao.motivo };
}

// O runtime das edge functions só leva arquivo .ts (10/12/2026: o .ogg na pasta deu "path not found"). Cada áudio
// mora em base64 num módulo próprio, carregado só quando precisa subir para o storage (uma vez por arquivo).
const MODULO_DO_AUDIO: Record<string, () => Promise<{ default: string }>> = {
  'abertura-masculina-a.ogg': () => import('./audios/aberturaMasculinaA.ts'),
  'abertura-masculina-b.ogg': () => import('./audios/aberturaMasculinaB.ts'),
  'abertura-feminina-a.ogg': () => import('./audios/aberturaFemininaA.ts'),
  'abertura-feminina-b.ogg': () => import('./audios/aberturaFemininaB.ts'),
  // O áudio do lead da Escola (audioDaEscola.ts) mora na mesma pasta e sobe pelo mesmo caminho.
  'escola-masculina.ogg': () => import('./audios/escolaMasculina.ts'),
  'escola-feminina.ogg': () => import('./audios/escolaFeminina.ts'),
};
export async function bytesDoAudio(arquivo: string): Promise<Uint8Array> {
  const carregar = MODULO_DO_AUDIO[arquivo];
  if (!carregar) throw new Error(`áudio de abertura desconhecido: ${arquivo}`);
  const binario = atob((await carregar()).default);
  const bytes = new Uint8Array(binario.length);
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i);
  return bytes;
}

// ── o arquivo ────────────────────────────────────────────────────────────────
const jaConferidos = new Set<string>();

/**
 * O endereço público do áudio. Os quatro arquivos moram na pasta `audios/` desta função (em base64); na primeira vez que um
 * é usado, ele sobe para o bucket público `materiais-comerciais` (o mesmo do portfólio), de onde o envio baixa.
 */
export async function urlDoAudio(arquivo: string, deps: {
  supabaseUrl: string; serviceRole: string; buscar?: typeof fetch; ler?: (nome: string) => Promise<Uint8Array>;
}): Promise<string> {
  const publica = `${BASE_PUBLICA}/${PASTA_NO_STORAGE}/${arquivo}`;
  if (jaConferidos.has(arquivo)) return publica;
  const buscar = deps.buscar ?? fetch;
  const base = deps.supabaseUrl.replace(/\/$/, '');
  const existe = await buscar(`${base}/storage/v1/object/public/${PASTA_NO_STORAGE}/${arquivo}`, { method: 'HEAD' });
  if (!existe.ok) {
    const ler = deps.ler ?? bytesDoAudio;
    const bytes = await ler(arquivo);
    const sobe = await buscar(`${base}/storage/v1/object/${PASTA_NO_STORAGE}/${arquivo}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deps.serviceRole}`, 'Content-Type': 'audio/ogg', 'x-upsert': 'true' },
      body: bytes,
    });
    if (!sobe.ok) throw new Error(`áudio de abertura não subiu para o storage (HTTP ${sobe.status})`);
  }
  jaConferidos.add(arquivo);
  return publica;
}

/** O endereço do áudio com as chaves deste ambiente (o arquivo sobe para o storage na primeira vez). */
export function urlDoAudioGravado(arquivo: string): Promise<string> {
  return urlDoAudio(arquivo, { supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '', serviceRole: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '' });
}

/** Manda um áudio gravado ao lead pelo crm-whatsapp-send, como nota de voz. `true` = a Meta aceitou. */
export async function mandarAudioGravado(ctx: {
  telefone: string; waAccountId: string | null; leadId: string | null; oportunidadeId: string | null;
}, url: string, arquivo: string, buscar: typeof fetch = fetch): Promise<boolean> {
  const sendUrl = (Deno.env.get('AGENTE_SDR_SEND_URL') ?? `${Deno.env.get('SUPABASE_URL') ?? ''}/functions/v1/crm-whatsapp-send`).replace(/\/$/, '');
  const res = await buscar(sendUrl, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      telefone: ctx.telefone, tipo: 'audio', origem: 'ia', anexo_url: url, filename: arquivo, mime_type: 'audio/ogg',
      conteudo: '', wa_account_id: ctx.waAccountId, lead_id: ctx.leadId, oportunidade_id: ctx.oportunidadeId,
    }),
  });
  const corpo = await res.json().catch(() => null);
  const saiu = res.ok && corpo?.success === true;
  if (!saiu) console.error(`[crm-agente-sdr] áudio gravado (${arquivo}) não saiu para ${ctx.telefone}: HTTP ${res.status}`);
  return saiu;
}

// ── o envio ──────────────────────────────────────────────────────────────────
type AgendaDoAudio = { situacao: string; horarios: HorarioDaAgenda[]; hoje?: { iso: string }; horarios_do_mesmo_dia?: boolean };

/**
 * A agenda dos horários que seguem o áudio. "Pode me ligar agora?" na primeira mensagem (28/12/2026): a consulta da IA
 * é adiada para depois do áudio, e a daqui não sabia do "agora": saíram 17h30 e 18h às 11h13. O pedido que a IA leu
 * vem junto; sem vaga na próxima hora que ainda dê tempo de oferecer, vale a consulta de sempre.
 */
export async function agendaDoAudio<T extends AgendaDoAudio>(consultar: (pedido: { periodo_desejado?: 'agora' }) => Promise<T>, querAgora: boolean, agora: number): Promise<T> {
  if (querAgora) {
    const d = await consultar({ periodo_desejado: 'agora' });
    const hojeIso = d.hoje?.iso ?? new Date(agora - 3 * 3_600_000).toISOString().split('T')[0];
    if (d.situacao === 'ok' && horariosDaQuebra(d.horarios, agora, hojeIso, false, d.horarios_do_mesmo_dia === true).length) return d;
  }
  return consultar({});
}

export type ResultadoDoAudio =
  | { enviado: false; motivo: string; erro?: string }
  | { enviado: true; horarios: HorarioDaAgenda[]; fala: string; voz: VozDoAudio; roteiro: RoteiroDoAudio; horariosEnviados: boolean };

/**
 * Consulta a agenda, reserva a vez do telefone, manda o áudio e, em seguida, os horários. A ordem é esta de
 * propósito: sem horário na agenda o áudio não sai (ele promete os horários); sem a reserva na tabela da trava
 * também não (já foi, ou outra rodada está mandando); a Meta recusou, a reserva é devolvida.
 */
export async function enviarAudioDeAbertura(o: {
  previsto: AudioPrevisto;
  agora: number;
  /** `hoje` = o dia de hoje em Brasília, como a agenda o devolve. */
  consultarAgenda: () => Promise<{ situacao: string; horarios: HorarioDaAgenda[]; hoje?: { iso: string }; horarios_do_mesmo_dia?: boolean } | null>;
  url: (arquivo: string) => Promise<string>;
  enviarAudio: (url: string, arquivo: string) => Promise<boolean>;
  /** A trava do banco: `false` = este telefone já recebeu (ou está recebendo) o áudio. */
  reservar: () => Promise<boolean>;
  soltar: () => Promise<unknown>;
  /** O áudio saiu: a reserva vira definitiva e a transcrição entra no histórico. */
  confirmar: () => Promise<unknown>;
  registrarAudio: (texto: string) => Promise<unknown>;
  marcar: (registro: { enviado_em: string; voz: VozDoAudio; roteiro: RoteiroDoAudio }) => Promise<unknown>;
  registrarConsulta: (horarios: HorarioDaAgenda[]) => Promise<unknown>;
  enviarFala: (fala: string) => Promise<boolean>;
  esperar?: (ms: number) => Promise<void>;
  /** A resposta desta rodada já levou horários da agenda (ex.: horário junto do cronograma): o áudio vai, sem repeti-los. */
  horariosJaNaResposta?: boolean;
}): Promise<ResultadoDoAudio> {
  let horarios: HorarioDaAgenda[] = [];
  let hojeIso = new Date(o.agora - 3 * 3_600_000).toISOString().split('T')[0];
  if (!o.horariosJaNaResposta) try {
    const agenda = await o.consultarAgenda();
    if (agenda?.hoje?.iso) hojeIso = agenda.hoje.iso;
    if (agenda?.situacao === 'ok') horarios = horariosDaQuebra(agenda.horarios, o.agora, hojeIso, false, agenda.horarios_do_mesmo_dia === true);
  } catch (e) {
    console.error('[crm-agente-sdr] áudio de abertura (agenda):', (e as Error)?.message ?? e);
    return { enviado: false, motivo: 'agenda_indisponivel' };
  }
  if (!horarios.length && !o.horariosJaNaResposta) return { enviado: false, motivo: 'agenda_sem_horario' };
  if (!await o.reservar()) return { enviado: false, motivo: 'ja_enviado' };
  const arquivo = ARQUIVO_DO_AUDIO[o.previsto.voz][o.previsto.roteiro];
  let aceito = false;
  let erro: string | undefined;
  try { aceito = await o.enviarAudio(await o.url(arquivo), arquivo); }
  catch (e) { erro = String((e as Error)?.message ?? e); console.error('[crm-agente-sdr] áudio de abertura (envio):', erro); }
  if (!aceito) {
    try { await o.soltar(); } catch (e) { console.error('[crm-agente-sdr] áudio de abertura (soltar a trava):', (e as Error)?.message ?? e); }
    return { enviado: false, motivo: 'audio_nao_saiu', ...(erro ? { erro } : {}) };
  }
  // Daqui em diante o lead já tem o áudio: cada registro é tentado por conta própria, e uma falha não desfaz os outros.
  for (const [onde, passo] of [['trava', o.confirmar], ['histórico', () => o.registrarAudio(registroDoAudioNoHistorico(o.previsto.voz, o.previsto.roteiro))]] as const) {
    try { await passo(); } catch (e) { console.error(`[crm-agente-sdr] áudio de abertura (${onde}):`, (e as Error)?.message ?? e); }
  }
  try { await o.marcar({ enviado_em: new Date(o.agora).toISOString(), ...o.previsto }); }
  catch (e) { console.error('[crm-agente-sdr] áudio de abertura (jornada):', (e as Error)?.message ?? e); }
  if (o.horariosJaNaResposta) return { enviado: true, horarios: [], fala: '', ...o.previsto, horariosEnviados: false };
  await (o.esperar ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(ESPERA_ANTES_DOS_HORARIOS_MS);
  const fala = falaDosHorariosDoAudio(horarios, hojeIso);
  // A consulta entra no histórico antes da fala, como numa rodada do agente: é dela que a trava de horário e a
  // criação da reunião leem o que foi oferecido.
  await o.registrarConsulta(horarios);
  const horariosEnviados = await o.enviarFala(fala);
  return { enviado: true, horarios, fala, ...o.previsto, horariosEnviados };
}

// ── a rodada: o que o index.ts chama depois que a resposta da IA saiu ────────
type Registrador = { registrar: (tipo: string, dados?: Record<string, unknown>, ms?: number, erro?: string) => void };

/**
 * Manda o áudio e os horários, grava a consulta e a fala no histórico e marca a jornada. Nunca derruba a rodada:
 * a resposta da IA já saiu, e uma falha aqui só deixa o áudio para a rodada seguinte.
 */
export async function executarAudioDeAbertura(supabase: Banco, o: {
  ctx: { telefone: string; waAccountId: string | null; leadId: string | null; oportunidadeId: string | null };
  remotejid: string; previsto: AudioPrevisto; curso: string; historico: readonly Msg[]; tel: Registrador;
  enviarFala: (fala: string) => Promise<boolean>; pausada: () => Promise<boolean>;
}): Promise<void> {
  try {
    // "Depois do lead falar, tem que ir esse áudio" (Gustavo, 10/12/2026): se a resposta desta rodada já levou
    // horários da agenda (o horário que acompanha o cronograma), o áudio vai do mesmo jeito, sem uma segunda oferta.
    const horariosJaNaResposta = Boolean(opcoesDeAgenda(o.historico)?.length);
    if (await o.pausada()) { o.tel.registrar('audio_de_abertura', { enviado: false, motivo: 'ia_pausada' }); return; }
    const ferramentas = await import('./tools.ts');
    let consultada: Awaited<ReturnType<typeof ferramentas.dadosDisponibilidade>> | null = null;
    const r = await enviarAudioDeAbertura({
      previsto: o.previsto, agora: Date.now(), horariosJaNaResposta,
      consultarAgenda: async () => {
        consultada = await agendaDoAudio((pedido) => ferramentas.dadosDisponibilidade(supabase, { curso_escolhido: o.curso, ...pedido }, o.ctx as never),
          pediuAgoraNestaRodada(o.historico), Date.now());
        return consultada as never;
      },
      url: urlDoAudioGravado,
      enviarAudio: (url, arquivo) => mandarAudioGravado(o.ctx, url, arquivo),
      reservar: () => reservarAudio(supabase, { telefone: o.ctx.telefone, remotejid: o.remotejid, waAccountId: o.ctx.waAccountId, ...o.previsto }),
      soltar: () => soltarAudio(supabase, o.ctx.telefone),
      confirmar: () => confirmarAudio(supabase, o.ctx.telefone),
      registrarAudio: (texto) => gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: [{ type: 'text', text: texto }] } as Msg),
      marcar: (registro) => registrarNaJornada(supabase, o.ctx.telefone, (j) => ({ ...j, audio_abertura: registro })),
      registrarConsulta: async (horarios) => {
        if (!consultada) return;
        const id = `toolu_audio_abertura_${Date.now()}`;
        const saida = ferramentas.saidaDisponibilidade({ ...consultada, horarios: horarios as never, avanco: undefined }, id, true);
        for (const registro of parDaConsulta(o.curso, saida, id)) await gravarMensagem(supabase, o.remotejid, registro);
      },
      enviarFala: async (fala) => {
        const saiu = await o.enviarFala(fala);
        if (saiu) await gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: [{ type: 'text', text: fala }] } as Msg);
        return saiu;
      },
    });
    o.tel.registrar('audio_de_abertura', r.enviado
      ? { enviado: true, voz: r.voz, roteiro: r.roteiro, horarios: r.horarios.map((h) => `${h.data} ${h.horario}`), horarios_enviados: r.horariosEnviados, ...(horariosJaNaResposta ? { horarios_ja_na_resposta: true } : {}) }
      : { enviado: false, motivo: r.motivo }, undefined, r.enviado ? undefined : r.erro);
  } catch (e) {
    console.error('[crm-agente-sdr] áudio de abertura:', (e as Error)?.message ?? e);
    o.tel.registrar('audio_de_abertura', { enviado: false, motivo: 'erro' }, undefined, (e as Error)?.message ?? String(e));
  }
}
