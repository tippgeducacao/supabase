// Ensaio do follow-up no telefone de teste, SEM envio. O teste com envio real (followup-teste) saiu em
// 03/12/2026 junto com o envio por áudio (ElevenLabs), de que dependia.
// deno-lint-ignore-file no-explicit-any
import { cortar } from './textoSeguro.ts';
import { buscarLead, MARCADOR_FOLLOWUP } from './historico.ts';
import { gerarFollowup, historicoDoFollowup } from './followup.ts';
import { selecionarProvedorDoLead } from './pilotoOpenai.ts';
import { criarTelemetria } from './eventos.ts';

const TELEFONE_TESTE = '5546988166051';
const MAXIMO_PASSOS = 7;
const MAXIMO_IGNORADAS = 200;
// ── Ensaio SEM envio (13/10/2026) ───────────────────────────────────────────
// Gera a sequência de follow-ups do telefone de teste com o modelo e o código de produção, mas não
// envia nada, não grava histórico nem jornada e não mexe na esteira: o histórico e o cadastro são
// lidos uma vez e a sequência anda em memória. Serve para ler as mensagens antes de ligar uma mudança
// (ex.: o follow-up pelo mapa de carreira, `mapa: true`). Não depende do contato de teste no CRM.
export function validarPedidoEnsaioFollowup(body: unknown): { telefone: string; mapa: boolean; semGenericas: boolean; respostaAutomatica: boolean; semRepeticao: boolean; semCatalogo: boolean; roboSequencia: boolean; toques: boolean; passos: number; ignorarUltimas: number } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('pedido_invalido');
  const p = body as Record<string, unknown>;
  if (Object.keys(p).some(k => !['telefone', 'mapa', 'sem_genericas', 'resposta_automatica', 'sem_repeticao', 'sem_catalogo', 'robo_sequencia', 'toques', 'passos', 'ignorar_ultimas'].includes(k))) throw new Error('pedido_invalido');
  const telefone = typeof p.telefone === 'string' ? p.telefone.replace(/\D/g, '') : '';
  if (!['5546988166051', '46988166051', '554688166051', '4688166051'].includes(telefone)) throw new Error('fora_do_telefone_de_teste');
  if (p.mapa !== undefined && typeof p.mapa !== 'boolean') throw new Error('pedido_invalido');
  if (p.sem_genericas !== undefined && typeof p.sem_genericas !== 'boolean') throw new Error('pedido_invalido');
  if (p.resposta_automatica !== undefined && typeof p.resposta_automatica !== 'boolean') throw new Error('pedido_invalido');
  for (const k of ['sem_repeticao', 'sem_catalogo', 'robo_sequencia', 'toques']) if (p[k] !== undefined && typeof p[k] !== 'boolean') throw new Error('pedido_invalido');
  const passos = p.passos === undefined ? 5 : Number(p.passos);
  if (!Number.isInteger(passos) || passos < 1 || passos > MAXIMO_PASSOS) throw new Error('pedido_invalido');
  const ignorarUltimas = p.ignorar_ultimas === undefined ? 0 : Number(p.ignorar_ultimas);
  if (!Number.isInteger(ignorarUltimas) || ignorarUltimas < 0 || ignorarUltimas > MAXIMO_IGNORADAS) throw new Error('pedido_invalido');
  return { telefone: TELEFONE_TESTE, mapa: p.mapa === true, semGenericas: p.sem_genericas === true, respostaAutomatica: p.resposta_automatica === true,
    semRepeticao: p.sem_repeticao === true, semCatalogo: p.sem_catalogo === true, roboSequencia: p.robo_sequencia === true, toques: p.toques === true, passos, ignorarUltimas };
}

/**
 * Ensaia como se a conversa tivesse parado antes: tira as últimas `n` mensagens só da cópia em memória e
 * recua até uma fala do agente (o follow-up só existe depois dela, e um pedido de ferramenta sem a resposta
 * quebraria o histórico). Serve para ler o toque num ponto da conversa de teste sem refazer a conversa.
 */
export function historicoAte(history: any[], ignorarUltimas: number): any[] {
  const corte = history.slice(0, Math.max(0, history.length - ignorarUltimas));
  const falaDoAgente = (m: any) => m?.role === 'assistant' && (typeof m.content === 'string'
    ? m.content.trim() !== ''
    : Array.isArray(m.content) && m.content.length > 0 && m.content.every((b: any) => b?.type === 'text'));
  while (corte.length && !falaDoAgente(corte[corte.length - 1])) corte.pop();
  return corte;
}

export async function ensaiarFollowupSemEnvio(supabase: any, body: unknown) {
  const { telefone, mapa, semGenericas, respostaAutomatica, semRepeticao, semCatalogo, roboSequencia, toques, passos, ignorarUltimas } = validarPedidoEnsaioFollowup(body);
  const remotejid = telefone + '@s.whatsapp.net';
  const lead = await buscarLead(supabase, remotejid);
  if (!lead) throw new Error('lead_indisponivel_para_teste');
  const provedor = await selecionarProvedorDoLead(supabase, telefone);
  // O ensaio roda com o provedor que a produção escolheria para este lead (Luna ou, pela nota, o Claude).
  // Até 04/12/2026 ele exigia a Luna e recusava o telefone de teste quando a nota dele caía no Claude.
  if (!provedor) throw new Error('provedor_indisponivel');
  const completo = await historicoDoFollowup(supabase, remotejid, null, respostaAutomatica);
  const history = ignorarUltimas > 0 ? historicoAte(completo, ignorarUltimas) : completo;
  if (!history.length) throw new Error('historico_vazio_no_corte');
  // Onde a conversa parou no ensaio: a última fala antes do primeiro toque (só do telefone de teste).
  const mensagensNoEnsaio = history.length;
  const ultima = history[history.length - 1]?.content;
  const parouEm = cortar(String(typeof ultima === 'string' ? ultima : (Array.isArray(ultima) ? ultima.map((b: any) => b?.text ?? '').join(' ') : '')), 200);
  const local = { ...lead, jornada: { ...(lead.jornada ?? {}) } };
  const resultados: Record<string, unknown>[] = [];
  for (let passo = 1; passo <= passos; passo++) {
    const tel = criarTelemetria(supabase, remotejid);
    const contexto = '\n\nDADOS JÁ COLETADOS (não perguntar de novo): ' + JSON.stringify(local.jornada?.coleta ?? {});
    const gerada = await gerarFollowup(supabase, local, passo, tel, history, '', { provedor, contexto, mapa, semGenericas, semRepeticao, semCatalogo, roboSequencia, ...(toques ? { toques: true } : {}) });
    resultados.push({ passo, texto: gerada.message, rotulo: gerada.final_answer, pergunta: gerada.perguntaCarreira ?? null, provedor: gerada.provedorResposta });
    if (!gerada.message) break;
    // A sequência anda só em memória: o marcador conta a tentativa e a fala entra como dita.
    // Os horários do toque entram como na produção (a consulta antes da fala): o toque seguinte os reconhece.
    history.push({ role: 'user', content: MARCADOR_FOLLOWUP }, ...(gerada.consultaAgenda ?? []), { role: 'assistant', content: [{ type: 'text', text: gerada.message }] } as any);
    if (gerada.perguntaCarreira) {
      local.jornada.followup_carreira = [...(Array.isArray(local.jornada.followup_carreira) ? local.jornada.followup_carreira : []),
        { ...gerada.perguntaCarreira, enviado_em: new Date().toISOString() }];
    }
  }
  return { ok: true, sem_envio: true, mapa, toques, ignorar_ultimas: ignorarUltimas, mensagens_no_ensaio: mensagensNoEnsaio, parou_em: parouEm, sem_genericas: semGenericas, resposta_automatica: respostaAutomatica, resultados };
}
