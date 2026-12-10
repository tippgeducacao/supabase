// Antes de recusar um envio por "linha desconectada", confere a linha NA HORA no provedor.
//
// Incidente de 10/12/2026 (linha "Web SDRs"): às 16:45 o wa-uazapi-monitor (cron de 15 min)
// pegou a Uazapi em "conectando" e gravou isso. O envio só confiava no status gravado, então
// recusou tudo com "linha desconectada" até a rodada das 17:00:40, embora a linha já recebesse
// mensagem às 17:00:21. Foram 8 recusas (3 pessoas) e nenhum aviso de queda, porque
// "conectando" não é "desconectado". Agora: gravado "conectado" segue direto (sem custo); fora
// isso, pergunta à Uazapi, grava o que ela disser e só recusa se ela confirmar que não está de pé.
import type { WaStatus } from "../_shared/waProviders.ts";

export const MSG_LINHA_DESCONECTADA = "linha desconectada — reconecte o número antes de enviar";
export const MSG_LINHA_RECONECTANDO =
  "a linha está reconectando ao WhatsApp — aguarde alguns instantes e tente de novo";

/** Limite da consulta ao vivo: quem está enviando espera, e a Uazapi lenta não pode travar o envio. */
export const LIMITE_CONSULTA_MS = 8000;

export type ResultadoLinha =
  | { pode: true; status: "conectado" }
  | { pode: false; status: WaStatus; mensagem: string };

interface StatusAoVivo {
  status: WaStatus;
  numero?: string | null;
}

function normalizar(s: string | null | undefined): WaStatus {
  return s === "conectado" || s === "conectando" ? s : "desconectado";
}

function recusa(status: WaStatus): ResultadoLinha {
  return {
    pode: false,
    status,
    mensagem: status === "conectando" ? MSG_LINHA_RECONECTANDO : MSG_LINHA_DESCONECTADA,
  };
}

export async function conferirLinhaAoVivo(p: {
  statusGravado: string | null | undefined;
  /** null quando não há token: não dá para perguntar ao provedor. */
  consultar: (() => Promise<StatusAoVivo>) | null;
  gravar: (status: WaStatus, numero: string | null) => Promise<unknown>;
  limiteMs?: number;
  log?: (msg: string) => void;
}): Promise<ResultadoLinha> {
  const gravado = normalizar(p.statusGravado);
  if (gravado === "conectado") return { pode: true, status: "conectado" };
  if (!p.consultar) return recusa(gravado);

  const log = p.log ?? ((msg: string) => console.log(msg));
  let timer: ReturnType<typeof setTimeout> | undefined;
  let aoVivo: StatusAoVivo;
  try {
    aoVivo = await Promise.race([
      p.consultar(),
      new Promise<never>((_, rejeitar) => {
        timer = setTimeout(() => rejeitar(new Error("consulta ao provedor passou do limite")), p.limiteMs ?? LIMITE_CONSULTA_MS);
      }),
    ]);
  } catch (e) {
    // Sem resposta do provedor, fica valendo o que está gravado.
    log(`[crm-whatsapp-send] status ao vivo falhou: ${e instanceof Error ? e.message : String(e)}`);
    return recusa(gravado);
  } finally {
    if (timer) clearTimeout(timer);
  }

  const status = normalizar(aoVivo.status);
  try {
    // Grava para o resto do sistema (banner, seletores) ver o mesmo que o envio viu.
    await p.gravar(status, aoVivo.numero ?? null);
  } catch (e) {
    // Falha ao gravar não impede o envio de uma linha que o provedor confirmou de pé.
    log(`[crm-whatsapp-send] gravar status ao vivo falhou: ${e instanceof Error ? e.message : String(e)}`);
  }
  return status === "conectado" ? { pode: true, status } : recusa(status);
}
