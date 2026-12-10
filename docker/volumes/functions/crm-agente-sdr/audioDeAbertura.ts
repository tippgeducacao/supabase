// Áudio de abertura (10/12/2026, pedido e gravação do Gustavo): na primeira conversa do lead novo de pós ou MBA,
// depois que a IA responde o que ele escreveu, sai um áudio gravado explicando que o atendimento é por reunião no
// Google Meet e que o valor reajusta em 1º de janeiro, e logo em seguida dois horários reais da agenda.
//
// Regras decididas por ele:
//   - só lead que chegou depois que a chave foi ligada (`audio_de_abertura_desde`); quem já estava na base não recebe.
//     "Chegou" = o primeiro template que ele recebeu (`template_inicial_em`) ou, sem template, a primeira mensagem
//     da conversa. `cliente_ppg_leads_sdr.created_at` NUNCA é preenchido (0 de 108 mil linhas em 10/12/2026): a
//     primeira versão lia essa coluna e o áudio não saiu para nenhum lead real (caso do lead final 9774);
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
import { carregarHistorico, gravarMensagem, jidsDoTelefone, type Msg } from './historico.ts';
import { registrarNaJornada } from './fichaAtendimento.ts';
import { parDaConsulta } from './followupToques.ts';
import { opcoesDeAgenda } from './travasDeterministicas.ts';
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
  /** O telefone está na lista de ensaio? Aí a data de cadastro não é conferida. */
  telefoneDeEnsaio: boolean;
  /** Desde quando vale para todos (ISO). Sem data, ninguém fora da lista de ensaio recebe. */
  desde: string | null;
  leadCriadoEm: string | null;
  voz: VozDoAudio | null;
  canal?: string | null;
  /** IA de aula, lead sem pós definida ou recontato de quem faltou: fora do público. */
  foraDoPublico: boolean;
  jaEnviado: boolean;
  agendado: boolean;
  /** A IA já ofereceu horário nesta conversa (por qualquer caminho). */
  horarioJaOfertado: boolean;
};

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
  if (!s.telefoneDeEnsaio) {
    const desde = Date.parse(String(s.desde ?? ''));
    const criado = Date.parse(String(s.leadCriadoEm ?? ''));
    if (!Number.isFinite(desde) || !Number.isFinite(criado) || criado < desde) return nao('lead_antigo');
  }
  return { cabe: true, motivo: 'lead_novo' };
}

/** A mensagem dos horários que segue o áudio: a mesma frase da quebra do valor, com os horários da agenda. */
export function falaDosHorariosDoAudio(horarios: readonly HorarioDaAgenda[], hojeIso: string): string {
  return fechoDaQuebra(horarios, hojeIso);
}

// ── leitura do banco ─────────────────────────────────────────────────────────
// deno-lint-ignore no-explicit-any
type Banco = { from: (tabela: string) => any };

export type ConfigDoAudio = { ligadaParaTodos: boolean; telefoneDeEnsaio: boolean; desde: string | null };

export async function lerConfigDoAudio(supabase: Banco, telefone: string): Promise<ConfigDoAudio> {
  const desligada: ConfigDoAudio = { ligadaParaTodos: false, telefoneDeEnsaio: false, desde: null };
  try {
    const { data, error } = await supabase.from('crm_agente_sdr_config')
      .select('audio_de_abertura, audio_de_abertura_telefones, audio_de_abertura_desde').eq('id', 1).maybeSingle();
    if (error || !data) return desligada;
    const fim = String(telefone ?? '').replace(/\D/g, '').slice(-8);
    const lista: unknown[] = Array.isArray(data.audio_de_abertura_telefones) ? data.audio_de_abertura_telefones : [];
    return {
      ligadaParaTodos: data.audio_de_abertura === true,
      telefoneDeEnsaio: fim.length === 8 && lista.some((t) => String(t).replace(/\D/g, '').slice(-8) === fim),
      desde: data.audio_de_abertura_desde ? String(data.audio_de_abertura_desde) : null,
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

/**
 * Quando este lead chegou: o primeiro template que recebeu ou, sem template, a primeira mensagem da conversa.
 * null = não deu para saber (e aí o áudio não sai: na dúvida, é lead antigo).
 */
export async function inicioDoLead(supabase: Banco, remotejid: string): Promise<string | null> {
  try {
    const jids = jidsDoTelefone(remotejid);
    const { data: lead } = await supabase.from('cliente_ppg_leads_sdr').select('template_inicial_em')
      .in('remotejid', jids).order('id', { ascending: false }).limit(1).maybeSingle();
    const { data: msg } = await supabase.from('cliente_ppg_mensagens_sdr').select('timestamp')
      .in('remotejid', jids).order('timestamp', { ascending: true }).limit(1).maybeSingle();
    const datas = [lead?.template_inicial_em, msg?.timestamp].map((d) => Date.parse(String(d ?? ''))).filter(Number.isFinite);
    return datas.length ? new Date(Math.min(...datas)).toISOString() : null;
  } catch { return null; }
}

/**
 * Antes de a IA responder: o áudio vai sair nesta rodada? A ficha da rodada já avisa a IA (linhaDoAudioDeAbertura),
 * para ela responder o que o lead disse e deixar o convite e os horários com o áudio.
 */
export async function prepararAudioDeAbertura(supabase: Banco, o: {
  telefone: string; remotejid: string; waAccountId: string | null; canal?: string | null; foraDoPublico: boolean;
  lead: { agendado?: unknown; jornada?: unknown } | null | undefined; agora?: number;
}): Promise<{ previsto: AudioPrevisto | null; motivo: string }> {
  const config = await lerConfigDoAudio(supabase, o.telefone);
  if (!config.ligadaParaTodos && !config.telefoneDeEnsaio) return { previsto: null, motivo: 'chave_desligada' };
  const jornada = (o.lead?.jornada && typeof o.lead.jornada === 'object' ? o.lead.jornada : {}) as { audio_abertura?: { enviado_em?: unknown } };
  const base: SituacaoDoAudio = {
    agora: o.agora ?? Date.now(), ...config, leadCriadoEm: null,
    voz: 'masculina', canal: o.canal, foraDoPublico: o.foraDoPublico, jaEnviado: Boolean(jornada.audio_abertura?.enviado_em),
    agendado: o.lead?.agendado === true, horarioJaOfertado: false,
  };
  // Primeiro o que não custa consulta; a voz do número e o histórico só são lidos quando o resto já cabe.
  const semConsulta = cabeAudioDeAbertura({ ...base, leadCriadoEm: config.desde });
  if (!semConsulta.cabe) return { previsto: null, motivo: semConsulta.motivo };
  const leadCriadoEm = config.telefoneDeEnsaio ? null : await inicioDoLead(supabase, o.remotejid);
  // A trava do banco (audioDeAberturaTrava.ts) vale mais que a marca da jornada: o lead pode ter sido recriado.
  if (await audioJaReservado(supabase, o.telefone, base.agora)) return { previsto: null, motivo: 'ja_enviado' };
  const voz = await vozDoNumero(supabase, o.waAccountId);
  let horarioJaOfertado = false;
  try { horarioJaOfertado = Boolean(opcoesDeAgenda(await carregarHistorico(supabase, o.remotejid))?.length); }
  catch { return { previsto: null, motivo: 'historico_indisponivel' }; }
  const decisao = cabeAudioDeAbertura({ ...base, leadCriadoEm, voz, horarioJaOfertado });
  return decisao.cabe && voz ? { previsto: { voz, roteiro: roteiroDoLead(o.telefone) }, motivo: decisao.motivo } : { previsto: null, motivo: decisao.motivo };
}

// O runtime das edge functions só leva arquivo .ts (10/12/2026: o .ogg na pasta deu "path not found"). Cada áudio
// mora em base64 num módulo próprio, carregado só quando precisa subir para o storage (uma vez por arquivo).
const MODULO_DO_AUDIO: Record<string, () => Promise<{ default: string }>> = {
  'abertura-masculina-a.ogg': () => import('./audios/aberturaMasculinaA.ts'),
  'abertura-masculina-b.ogg': () => import('./audios/aberturaMasculinaB.ts'),
  'abertura-feminina-a.ogg': () => import('./audios/aberturaFemininaA.ts'),
  'abertura-feminina-b.ogg': () => import('./audios/aberturaFemininaB.ts'),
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

// ── o envio ──────────────────────────────────────────────────────────────────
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
  consultarAgenda: () => Promise<{ situacao: string; horarios: HorarioDaAgenda[]; hoje?: { iso: string } } | null>;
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
    if (agenda?.situacao === 'ok') horarios = horariosDaQuebra(agenda.horarios, o.agora, hojeIso);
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
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const sendUrl = (Deno.env.get('AGENTE_SDR_SEND_URL') ?? `${supabaseUrl}/functions/v1/crm-whatsapp-send`).replace(/\/$/, '');
    const ferramentas = await import('./tools.ts');
    let consultada: Awaited<ReturnType<typeof ferramentas.dadosDisponibilidade>> | null = null;
    const r = await enviarAudioDeAbertura({
      previsto: o.previsto, agora: Date.now(), horariosJaNaResposta,
      consultarAgenda: async () => {
        consultada = await ferramentas.dadosDisponibilidade(supabase, { curso_escolhido: o.curso }, o.ctx as never);
        return consultada as never;
      },
      url: (arquivo) => urlDoAudio(arquivo, { supabaseUrl, serviceRole }),
      enviarAudio: async (url, arquivo) => {
        const res = await fetch(sendUrl, {
          method: 'POST',
          headers: { Authorization: `Bearer ${serviceRole}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            telefone: o.ctx.telefone, tipo: 'audio', origem: 'ia', anexo_url: url, filename: arquivo, mime_type: 'audio/ogg',
            conteudo: '', wa_account_id: o.ctx.waAccountId, lead_id: o.ctx.leadId, oportunidade_id: o.ctx.oportunidadeId,
          }),
        });
        const corpo = await res.json().catch(() => null);
        if (!res.ok || corpo?.success !== true) console.error(`[crm-agente-sdr] áudio de abertura não saiu para ${o.ctx.telefone}: HTTP ${res.status}`);
        return res.ok && corpo?.success === true;
      },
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
