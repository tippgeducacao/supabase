// O áudio do lead da Escola de Especialização (gravações entregues pelo Gustavo: a masculina em 21/12/2026, a feminina
// em 22/12, para o número da Flávia).
//
// Sai na primeira resposta do lead: antes do portfólio, para quem não tem pós definida (cadastroNaEscola.ts), e antes da
// pergunta da formação, para quem já escolheu a pós (escolaNaRodada.ts). O áudio dá os parabéns pela inscrição, conta que
// há pós-graduação, pergunta se ele tem interesse em conhecer e avisa do portfólio. Por perguntar o interesse, ele vem
// antes da pergunta escrita, que por isso é só a da formação. Falar em portfólio e mandar o cronograma é decisão do
// Gustavo (23/12/2026).
//
//   - a voz é a do número (`crm_whatsapp_accounts.voz_do_audio`). Número sem voz cadastrada segue sem áudio: o
//     material sai do mesmo jeito. O telefone de teste recebe, nesse caso, a gravação masculina, para o
//     fluxo inteiro poder ser conferido na linha com a janela aberta;
//   - uma vez por conversa: o que ele diz fica no histórico, e é o histórico que diz que já foi (como no portfólio);
//   - a marca no histórico é PRÓPRIA. A do áudio de abertura quer dizer "o convite pro meet já foi feito"
//     (aberturaMapa.ts), e este áudio não convida;
//   - é o único áudio do lead da Escola: o de abertura, que leva os horários junto, não sai para ele (index.ts).
import { mandarAudioGravado, urlDoAudioGravado, vozDoNumero, type VozDoAudio } from './audioDeAbertura.ts';
import type { Telemetria } from './eventos.ts';
import { gravarMensagem, type Msg } from './historico.ts';
import { ehTelefoneDeTeste } from './limparTeste.ts';

export const ARQUIVO_DO_AUDIO_DA_ESCOLA: Record<VozDoAudio, string> = { masculina: 'escola-masculina.ogg', feminina: 'escola-feminina.ogg' };
/** Tempo entre o áudio e o que vem depois dele, para chegarem na ordem. */
export const ESPERA_DEPOIS_DO_AUDIO_MS = 4000;

export const MARCA_DO_AUDIO_DA_ESCOLA = '[áudio da Escola de Especialização enviado ao lead]';
/** O que o áudio diz: a IA não ouve o arquivo. As duas gravações dizem a mesma coisa. */
export const TRANSCRICAO_DO_AUDIO_DA_ESCOLA = 'Oi, tudo bem? Parabéns, tá? Tô passando aqui para te dar parabéns por ter se inscrito na nossa Escola de Especialização. '
  + 'Quero que você aproveite muito o conteúdo que a gente tem disponível para você, né, com os certificados e tudo mais. '
  + 'E eu quero te falar também que a gente tem mais de 23 programas de pós-graduação. Quero entender contigo, é do teu interesse conhecer? '
  + 'Eu já vou deixar o portfólio aqui para você avaliar. Me retorna qual pós faz mais sentido que eu te explico como é que ela funciona.';

const textoDe = (m: Msg): string => typeof m.content === 'string' ? m.content
  : Array.isArray(m.content) ? m.content.map((b) => ((b as { type?: string; text?: string })?.type === 'text' ? (b as { text?: string }).text ?? '' : '')).join(' ') : '';

export function audioDaEscolaJaEnviado(historico: readonly Msg[]): boolean {
  return historico.some((m) => m?.role === 'assistant' && textoDe(m).includes(MARCA_DO_AUDIO_DA_ESCOLA));
}

export type ResultadoDoAudioDaEscola = { enviado: true } | { enviado: false; motivo: string; erro?: string };

/** Manda o áudio e registra o que ele diz. Falha aqui nunca segura o que vem depois. */
export async function enviarAudioDaEscola(o: {
  historico: readonly Msg[];
  voz: () => Promise<VozDoAudio | null>;
  telefoneDeTeste: () => Promise<boolean>;
  url: (arquivo: string) => Promise<string>;
  enviarAudio: (url: string, arquivo: string) => Promise<boolean>;
  registrarAudio: (texto: string) => Promise<unknown>;
  esperar?: (ms: number) => Promise<void>;
}): Promise<ResultadoDoAudioDaEscola> {
  if (audioDaEscolaJaEnviado(o.historico)) return { enviado: false, motivo: 'ja_enviado' };
  try {
    const voz = await o.voz() ?? (await o.telefoneDeTeste() ? 'masculina' : null);
    if (!voz) return { enviado: false, motivo: 'numero_sem_voz' };
    const arquivo = ARQUIVO_DO_AUDIO_DA_ESCOLA[voz];
    if (!await o.enviarAudio(await o.url(arquivo), arquivo)) return { enviado: false, motivo: 'audio_nao_saiu' };
  } catch (e) {
    const erro = (e as Error)?.message ?? String(e);
    console.error('[crm-agente-sdr] áudio da Escola:', erro);
    return { enviado: false, motivo: 'erro', erro };
  }
  // O lead já tem o áudio: falha no registro não desfaz o envio.
  try { await o.registrarAudio(`${MARCA_DO_AUDIO_DA_ESCOLA} ${TRANSCRICAO_DO_AUDIO_DA_ESCOLA}`); }
  catch (e) { console.error('[crm-agente-sdr] áudio da Escola (histórico):', (e as Error)?.message ?? e); }
  await (o.esperar ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(ESPERA_DEPOIS_DO_AUDIO_MS);
  return { enviado: true };
}

/** O que o index.ts chama na primeira resposta ao lead da Escola. */
export async function executarAudioDaEscola(supabase: Parameters<typeof vozDoNumero>[0], o: {
  ctx: Parameters<typeof mandarAudioGravado>[0]; remotejid: string; historico: readonly Msg[]; tel: Pick<Telemetria, 'registrar'>;
}): Promise<ResultadoDoAudioDaEscola> {
  const audio = await enviarAudioDaEscola({
    historico: o.historico,
    voz: () => vozDoNumero(supabase, o.ctx.waAccountId),
    telefoneDeTeste: () => ehTelefoneDeTeste(supabase, o.ctx.telefone),
    url: urlDoAudioGravado,
    enviarAudio: (url, arquivo) => mandarAudioGravado(o.ctx, url, arquivo),
    registrarAudio: (texto) => gravarMensagem(supabase as never, o.remotejid, { role: 'assistant', content: [{ type: 'text', text: texto }] } as Msg),
  });
  o.tel.registrar('audio_da_escola', audio.enviado ? { enviado: true } : { enviado: false, motivo: audio.motivo }, undefined, audio.enviado ? undefined : audio.erro);
  return audio;
}
