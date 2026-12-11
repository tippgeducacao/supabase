// Figurinha no primeiro toque do follow-up (11/12/2026, pedido do Gustavo; chave de ensaio `followup_figurinha`).
//
// O primeiro toque depois do silêncio do lead passa a ser uma figurinha ("tem gente aí", o cavalo espiando pela
// janela), no lugar de um texto. Quebra o padrão de mensagem de vendedor e pede só um sinal de vida.
//
//  · A figurinha é um toque a mais, na frente: a sequência de sempre (horário, pergunta, carreira…) começa
//    inteira depois dela (ehRegistroDeFigurinha).
//  · "Primeiro toque" é a primeira tentativa REAL do ciclo (nenhum marcador de follow-up depois da última fala do
//    lead), e não o estágio 1: o estágio pula quando a esteira atrasa.
//  · A figurinha sai uma vez por lead (jornada.figurinhas_followup). No ciclo seguinte o primeiro toque volta a
//    ser o de texto: figurinha repetida vira ruído.
//  · A IA não enxerga a imagem. O que ela mostra entra no histórico em palavras (a descrição da tabela), como o
//    áudio de abertura: se o lead responder "kkkk" ou "tô aqui", a IA sabe do que ele está falando.
//  · O arquivo e a descrição ficam em `sdr_followup_figurinhas` (trocar a arte ou a descrição não pede deploy).
//  · Ela passa pelo portão dos toques (followup.ts, portaoDoToque): quem recusou, se despediu ou pediu para
//    parar não recebe. Fica de fora também a persona de aula e quem só mandou resposta automática de empresa.
//  · Não saiu (arquivo sumiu, Meta recusou): o toque de texto de sempre assume, na mesma passada.
import type { Msg } from './historico.ts';

export const CHAVE_FOLLOWUP_FIGURINHA = 'followup_figurinha';
/** A figurinha do primeiro toque. */
export const FIGURINHA_DO_PRIMEIRO_TOQUE = 'tem_gente_ai';
const BUCKET = 'whatsapp-anexos';
// O mesmo endereço que a tela usa ao mandar uma figurinha salva (e o do áudio de abertura).
const BASE_PUBLICA = 'https://api.ppgeducacao.site/storage/v1/object/public';

export type FigurinhaDoFollowup = { chave: string; storage_path: string; descricao: string };
type Jornada = Record<string, unknown> | null | undefined;

/** As figurinhas de follow-up que este lead já recebeu. */
export function figurinhasJaEnviadas(jornada: Jornada): string[] {
  const lista = jornada && Array.isArray((jornada as Record<string, unknown>).figurinhas_followup)
    ? (jornada as Record<string, unknown>).figurinhas_followup as unknown[] : [];
  return lista.map((f) => String((f as Record<string, unknown>)?.chave ?? '')).filter(Boolean);
}

/**
 * Cabe a figurinha neste toque? Só no toque de 15 minutos (estágio 1), sem nenhuma tentativa antes no ciclo, e só
 * se o lead ainda não a recebeu. Lead que chega aos toques tardios sem nenhuma tentativa é lead cujos toques
 * foram segurados (recusou, pediu para parar): "tem gente aí" com 7 ou 23 horas de silêncio é incômodo.
 */
export function cabeFigurinhaNoToque(o: { stage: number; tentativasNoCiclo: number; jornada: Jornada; chave?: string }): boolean {
  return o.stage === 1 && o.tentativasNoCiclo === 0 && !figurinhasJaEnviadas(o.jornada).includes(o.chave ?? FIGURINHA_DO_PRIMEIRO_TOQUE);
}

const ABRE_O_REGISTRO = '[Figurinha enviada ao lead:';

/** O que entra no histórico no lugar da imagem. */
export function registroDaFigurinhaNoHistorico(f: FigurinhaDoFollowup): Msg {
  return { role: 'assistant', content: [{ type: 'text', text: `${ABRE_O_REGISTRO} ${f.descricao}]` }] } as Msg;
}

/**
 * Esta mensagem do histórico é o registro de uma figurinha? A figurinha é um toque A MAIS, na frente: ela não
 * conta como tentativa da sequência (followup.ts, contarTentativasDoCiclo). Contando, o toque de horário, que é
 * o primeiro da sequência, era pulado e só voltava com 4 horas de silêncio.
 */
export function ehRegistroDeFigurinha(m: Msg | null | undefined): boolean {
  if (m?.role !== 'assistant') return false;
  const texto = typeof m.content === 'string' ? m.content
    : Array.isArray(m.content) ? m.content.filter((b: any) => b?.type === 'text').map((b: any) => String(b.text ?? '')).join('\n') : '';
  return texto.trimStart().startsWith(ABRE_O_REGISTRO);
}

/** A jornada com a figurinha marcada como enviada. */
export function jornadaComFigurinha<T extends Record<string, unknown>>(jornada: T, chave: string, quando: string): T {
  const antes = Array.isArray(jornada.figurinhas_followup) ? jornada.figurinhas_followup as unknown[] : [];
  return { ...jornada, figurinhas_followup: [...antes.filter((f) => (f as Record<string, unknown>)?.chave !== chave), { chave, enviado_em: quando }] };
}

/** O endereço do arquivo como o envio espera (o bucket é fechado: quem baixa é a função de envio, com a chave dela). */
export function urlDaFigurinha(storagePath: string): string {
  return `${BASE_PUBLICA}/${BUCKET}/${storagePath.split('/').map(encodeURIComponent).join('/')}`;
}

/** A figurinha ativa com esta chave. null = não cadastrada, desligada ou erro de leitura. */
export async function carregarFigurinha(supabase: { from: (tabela: string) => any }, chave = FIGURINHA_DO_PRIMEIRO_TOQUE): Promise<FigurinhaDoFollowup | null> {
  try {
    const { data, error } = await supabase.from('sdr_followup_figurinhas').select('chave, storage_path, descricao').eq('chave', chave).eq('ativa', true).maybeSingle();
    if (error || !data?.storage_path || !String(data.descricao ?? '').trim()) return null;
    return { chave: String(data.chave), storage_path: String(data.storage_path), descricao: String(data.descricao).trim() };
  } catch { return null; }
}

/** Manda a figurinha pela função de envio. true = a Meta aceitou. */
export async function enviarFigurinha(f: FigurinhaDoFollowup, o: {
  telefone: string; waAccountId: string | null; serviceRole: string; sendUrl: string; buscar?: typeof fetch;
}): Promise<{ ok: boolean; erro?: string }> {
  try {
    const res = await (o.buscar ?? fetch)(o.sendUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${o.serviceRole}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        telefone: o.telefone, tipo: 'sticker', origem: 'ia', anexo_url: urlDaFigurinha(f.storage_path),
        filename: 'sticker.webp', mime_type: 'image/webp', conteudo: '', wa_account_id: o.waAccountId, lead_id: null, oportunidade_id: null,
      }),
    });
    const corpo = await res.json().catch(() => null);
    if (res.ok && corpo?.success === true) return { ok: true };
    return { ok: false, erro: `HTTP ${res.status}${corpo?.error ? `: ${String(corpo.error)}` : ''}` };
  } catch (e) {
    return { ok: false, erro: String((e as Error)?.message ?? e) };
  }
}
