// Telemetria do agente SDR — grava a trilha de execução em crm_agente_sdr_eventos
// (a "visão de execuções" que o n8n dava, agora no banco e na aba de debug do CRM).
// Fire-and-forget: telemetria NUNCA derruba nem atrasa a rodada.

// deno-lint-ignore-file no-explicit-any
import { cortar } from './textoSeguro.ts';
export type Telemetria = {
  rodadaId: string;
  // Só existe durante uma captura opt-in. Guarda o corpo integral, sem ampliar
  // os eventos resumidos que a operação produz para todos os atendimentos.
  capturarEtapa?: (etapa: string, entrada: Record<string, unknown>, saida: Record<string, unknown>) => Promise<void>;
  registrar: (tipo: string, dados?: Record<string, unknown>, duracaoMs?: number, erro?: string) => void;
  // Etapa do atendimento (etapa.ts, 03/12/2026): o que a rodada acrescenta a TODO `rodada_fim`. A rodada
  // fecha em mais de 15 lugares; o acréscimo mora aqui para nenhum deles precisar lembrar. Recebe as falas
  // entregues nesta rodada (os `chunk_enviado` com ok), que ainda não estão no histórico em memória.
  aoFecharRodada?: (falasEnviadas: readonly string[]) => Record<string, unknown>;
};

// `rodadaId` já existente: o agente no n8n faz a rodada em vários pedidos, e a trilha é uma só.
export function criarTelemetria(supabase: any, remotejid: string, rodadaExistente?: string): Telemetria {
  const rodadaId = rodadaExistente ?? crypto.randomUUID();
  const falasEnviadas: string[] = [];
  const tel: Telemetria = {
    rodadaId,
    registrar(tipo, dadosDoEvento = {}, duracaoMs, erro) {
      let dados = dadosDoEvento;
      if (tipo === 'chunk_enviado' && dados.ok === true && typeof dados.texto === 'string') falasEnviadas.push(dados.texto);
      if (tipo === 'rodada_fim' && tel.aoFecharRodada) {
        // Observação nunca derruba a rodada: se a leitura falhar, o `rodada_fim` sai como sempre saiu.
        try { dados = { ...dados, ...tel.aoFecharRodada(falasEnviadas) }; }
        catch (e) { console.log(`[crm-agente-sdr] etapa da rodada não lida: ${(e as Error).message}`); }
      }
      try {
        supabase
          .from('crm_agente_sdr_eventos')
          .insert({
            remotejid,
            rodada_id: rodadaId,
            tipo,
            dados,
            duracao_ms: duracaoMs != null ? Math.round(duracaoMs) : null,
            erro: erro ?? null,
          })
          .then(({ error }: any) => {
            if (error) console.log(`[crm-agente-sdr] telemetria falhou (${tipo}): ${error.message}`);
          });
      } catch (e) {
        console.log(`[crm-agente-sdr] telemetria exception (${tipo}): ${(e as Error).message}`);
      }
    },
  };
  return tel;
}

// Encurta valores grandes pra caber legível na timeline de debug.
export function resumir(v: unknown, max = 1500): unknown {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  if (s == null) return v;
  return s.length > max ? `${cortar(s, max)}… [truncado ${s.length} chars]` : v;
}
