// O áudio do lead da Escola de Especialização (gravação entregue pelo Gustavo em 21/12/2026).
//
// O lead clica no botão do template e recebe, nesta ordem: este áudio, o portfólio e a pergunta de qual pós chama a
// atenção (cadastroNaEscola.ts). O áudio dá os parabéns pela inscrição, conta que há pós-graduação e avisa que o
// portfólio vem em seguida.
//
//   - a voz é a do número (`crm_whatsapp_accounts.voz_do_audio`); hoje só há gravação masculina. Número sem gravação
//     da sua voz segue sem áudio: o portfólio e a pergunta saem do mesmo jeito. O telefone de teste recebe a gravação
//     que existir em qualquer linha, para o fluxo inteiro poder ser conferido na linha com a janela aberta;
//   - uma vez por conversa: o que ele diz fica no histórico, e é o histórico que diz que já foi (como no portfólio);
//   - a marca no histórico é PRÓPRIA. A do áudio de abertura quer dizer "o convite pro meet já foi feito"
//     (aberturaMapa.ts), e este áudio não convida;
//   - é o único áudio do lead da Escola: o de abertura, que leva os horários junto, não sai para ele (index.ts).
import { mandarAudioGravado, urlDoAudioGravado, vozDoNumero, type VozDoAudio } from './audioDeAbertura.ts';
import { gravarMensagem, type Msg } from './historico.ts';
import { ehTelefoneDeTeste } from './limparTeste.ts';

export const ARQUIVO_DO_AUDIO_DA_ESCOLA: Partial<Record<VozDoAudio, string>> = { masculina: 'escola-masculina.ogg' };
/** Tempo entre o áudio e o portfólio, para chegarem na ordem. */
export const ESPERA_ANTES_DO_PORTFOLIO_MS = 4000;

export const MARCA_DO_AUDIO_DA_ESCOLA = '[áudio da Escola de Especialização enviado ao lead]';
/** O que o áudio diz, palavra por palavra: a IA não ouve o arquivo. */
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

/** Manda o áudio e registra o que ele diz. Falha aqui nunca segura o portfólio. */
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
    const voz = await o.voz();
    const arquivo = (voz ? ARQUIVO_DO_AUDIO_DA_ESCOLA[voz] : undefined)
      ?? (await o.telefoneDeTeste() ? Object.values(ARQUIVO_DO_AUDIO_DA_ESCOLA)[0] : undefined);
    if (!arquivo) return { enviado: false, motivo: voz ? 'sem_gravacao_na_voz_do_numero' : 'numero_sem_voz' };
    if (!await o.enviarAudio(await o.url(arquivo), arquivo)) return { enviado: false, motivo: 'audio_nao_saiu' };
  } catch (e) {
    const erro = (e as Error)?.message ?? String(e);
    console.error('[crm-agente-sdr] áudio da Escola:', erro);
    return { enviado: false, motivo: 'erro', erro };
  }
  // O lead já tem o áudio: falha no registro não desfaz o envio.
  try { await o.registrarAudio(`${MARCA_DO_AUDIO_DA_ESCOLA} ${TRANSCRICAO_DO_AUDIO_DA_ESCOLA}`); }
  catch (e) { console.error('[crm-agente-sdr] áudio da Escola (histórico):', (e as Error)?.message ?? e); }
  await (o.esperar ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(ESPERA_ANTES_DO_PORTFOLIO_MS);
  return { enviado: true };
}

/** O que o index.ts chama, logo antes do portfólio da abertura da Escola. */
export async function executarAudioDaEscola(supabase: Parameters<typeof vozDoNumero>[0], o: {
  ctx: Parameters<typeof mandarAudioGravado>[0]; remotejid: string; historico: readonly Msg[];
}): Promise<ResultadoDoAudioDaEscola> {
  return await enviarAudioDaEscola({
    historico: o.historico,
    voz: () => vozDoNumero(supabase, o.ctx.waAccountId),
    telefoneDeTeste: () => ehTelefoneDeTeste(supabase, o.ctx.telefone),
    url: urlDoAudioGravado,
    enviarAudio: (url, arquivo) => mandarAudioGravado(o.ctx, url, arquivo),
    registrarAudio: (texto) => gravarMensagem(supabase as never, o.remotejid, { role: 'assistant', content: [{ type: 'text', text: texto }] } as Msg),
  });
}
