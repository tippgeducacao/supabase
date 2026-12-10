// A trava de "uma vez só" do áudio de abertura (10/12/2026, pedido do Gustavo: "não deve ser repetido para esse
// lead novamente nunca mais").
//
// A marca na jornada do lead não basta: ela mora num campo que outras partes regravam, some quando o lead é
// apagado e recriado, é gravada depois do envio e não segura duas rodadas ao mesmo tempo. Aqui quem garante é o
// banco: a tabela `sdr_audio_de_abertura_envios` tem UMA linha por telefone (chave primária). A rodada RESERVA a
// linha antes de mandar; quem não conseguiu reservar não manda.
//
//   reservar  → insere a linha. Já existe = não manda. (Reserva sem envio há mais de 10 minutos é de uma rodada
//               que morreu no meio: pode ser retomada, uma vez, por quem chegar.)
//   confirmar → a Meta aceitou o áudio: grava `enviado_em`. Daí em diante a linha nunca mais sai.
//   soltar    → a Meta recusou: apaga a reserva (só reserva sem envio), para o lead não ficar sem áudio nenhum.
//
// Só o /limpar dos telefones de teste apaga uma linha enviada (limparTeste.ts).

// deno-lint-ignore no-explicit-any
type Banco = { from: (tabela: string) => any };

export const TABELA_DA_TRAVA = 'sdr_audio_de_abertura_envios';
export const RESERVA_VENCE_EM_MS = 10 * 60_000;

/** Uma forma só por pessoa: DDI 55 + DDD + 8 dígitos (sem o 9º). Com e sem o 9, com e sem o 55, dá o mesmo. */
export function telefoneDaTrava(raw: string): string {
  let d = String(raw ?? '').split('@')[0].replace(/\D/g, '');
  if (d.startsWith('55') && d.length >= 12) d = d.replace(/^55/, '');
  if (d.length === 11 && d[2] === '9') d = d.replace(/^(\d{2})9/, '$1');
  return d ? `55${d}` : '';
}

/** O áudio já foi (ou está sendo) mandado para este telefone? Falha de leitura = sim: na dúvida, não manda. */
export async function audioJaReservado(supabase: Banco, telefone: string, agora = Date.now()): Promise<boolean> {
  const chave = telefoneDaTrava(telefone);
  if (!chave) return true;
  try {
    const { data, error } = await supabase.from(TABELA_DA_TRAVA).select('enviado_em, reservado_em').eq('telefone', chave).maybeSingle();
    if (error) return true;
    if (!data) return false;
    if (data.enviado_em) return true;
    return agora - Date.parse(String(data.reservado_em)) < RESERVA_VENCE_EM_MS;
  } catch { return true; }
}

/** Reserva a vez deste telefone. `true` = pode mandar; `false` = já foi (ou outra rodada está mandando). */
export async function reservarAudio(supabase: Banco, o: {
  telefone: string; remotejid: string; waAccountId: string | null; voz: string; roteiro: string; agora?: number;
}): Promise<boolean> {
  const chave = telefoneDaTrava(o.telefone);
  if (!chave) return false;
  const agora = o.agora ?? Date.now();
  const linha = { telefone: chave, remotejid: o.remotejid, wa_account_id: o.waAccountId, voz: o.voz, roteiro: o.roteiro, reservado_em: new Date(agora).toISOString() };
  const { error } = await supabase.from(TABELA_DA_TRAVA).insert(linha);
  if (!error) return true;
  if (error.code !== '23505') throw new Error(`trava do áudio de abertura: ${error.message}`);
  // Já existe. Só uma reserva vencida e sem envio pode ser retomada; o UPDATE condicional deixa passar uma rodada só.
  const vencida = new Date(agora - RESERVA_VENCE_EM_MS).toISOString();
  const { data, error: erroRetomada } = await supabase.from(TABELA_DA_TRAVA)
    .update({ remotejid: linha.remotejid, wa_account_id: linha.wa_account_id, voz: linha.voz, roteiro: linha.roteiro, reservado_em: linha.reservado_em })
    .eq('telefone', chave).is('enviado_em', null).lt('reservado_em', vencida).select('telefone');
  if (erroRetomada) throw new Error(`trava do áudio de abertura: ${erroRetomada.message}`);
  return Array.isArray(data) && data.length > 0;
}

/** A Meta aceitou o áudio: a linha vira definitiva. */
export async function confirmarAudio(supabase: Banco, telefone: string, agora = Date.now()): Promise<void> {
  const { error } = await supabase.from(TABELA_DA_TRAVA).update({ enviado_em: new Date(agora).toISOString() }).eq('telefone', telefoneDaTrava(telefone));
  if (error) throw new Error(`trava do áudio de abertura (confirmar): ${error.message}`);
}

/** A Meta recusou o áudio: devolve a vez. Nunca apaga linha já enviada. */
export async function soltarAudio(supabase: Banco, telefone: string): Promise<void> {
  const { error } = await supabase.from(TABELA_DA_TRAVA).delete().eq('telefone', telefoneDaTrava(telefone)).is('enviado_em', null);
  if (error) throw new Error(`trava do áudio de abertura (soltar): ${error.message}`);
}
