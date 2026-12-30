/**
 * Grava a mensagem que JÁ SAIU no WhatsApp, e insiste quando o banco está ocupado (30/12/2026).
 *
 * Em 30/12 duas rotinas moveram cards em lote e seguraram o banco por ~40 s por minuto. O PostgREST desiste em 8 s
 * (`statement_timeout`/`lock_timeout` do `authenticator`), a edge só escrevia o erro no log e respondia sucesso: 15
 * mensagens da IA chegaram a 10 leads e nunca apareceram no SAC. Aqui a gravação é repetida em segundo plano, com a
 * hora real do envio. NADA é reenviado ao lead: só a linha do banco. `wa_message_id` é único, então a repetição
 * não duplica (23505 = já estava gravada).
 */
import { emSegundoPlano } from "./midiaComJanela.ts";

export type ErroBanco = { code?: string; message?: string };
type Banco = {
  from(tabela: string): { insert(linha: Record<string, unknown>): PromiseLike<{ error: ErroBanco | null }> };
};

/** Esperas entre as tentativas. Com até 8 s por tentativa, cobre perto de 2 min, dentro do que o worker aguenta. */
export const ESPERAS_MS = [3_000, 10_000, 20_000, 40_000];

const JA_GRAVADA = "23505";
/** O banco desfez a gravação por espera, disputa ou falta de conexão: repetir é seguro e tende a passar. */
const BANCO_OCUPADO = new Set([
  "57014", "55P03", "40P01", "40001", "53300", "57P01", "57P03", "PGRST000", "PGRST001", "PGRST002", "PGRST003",
]);

export function valeRepetir(erro: ErroBanco, temIdentificador: boolean): boolean {
  if (erro.code && BANCO_OCUPADO.has(erro.code)) return true;
  // Sem código = a resposta do banco se perdeu e a linha PODE ter entrado: só repete se o índice único protege.
  return !erro.code && temIdentificador;
}

export async function gravarMensagemDeSaida(
  banco: unknown,
  linha: Record<string, unknown>,
  opts: {
    enviadaEm: string;
    rotulo: string;
    /** A linha já existia (eco da linha Web ou tentativa anterior que passou). */
    jaGravada?: (erro: ErroBanco) => Promise<void>;
    segundoPlano?: (trabalho: Promise<unknown>) => void;
    esperar?: (ms: number) => Promise<void>;
  },
): Promise<void> {
  const aviso = `[crm-whatsapp-send] ${opts.rotulo}`;
  const esperar = opts.esperar ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));

  /** Devolve o erro que ainda vale repetir, ou null quando terminou (gravada, já existia ou recusada de vez). */
  const tentar = async (dados: Record<string, unknown>): Promise<ErroBanco | null> => {
    let erro: ErroBanco | null;
    try {
      erro = (await (banco as Banco).from("crm_whatsapp_messages").insert(dados)).error;
    } catch (e) {
      erro = { message: e instanceof Error ? e.message : String(e) };
    }
    if (!erro) return null;
    if (erro.code === JA_GRAVADA) {
      try { await opts.jaGravada?.(erro); } catch { console.error(`${aviso}: autoria do eco não sincronizada`); }
      return null;
    }
    console.error(`${aviso} erro:`, erro.code ?? "", erro.message);
    return valeRepetir(erro, !!dados.wa_message_id) ? erro : null;
  };

  if (!(await tentar(linha))) return;

  // Quem chamou não espera: a mensagem já saiu. A hora é a do envio, senão ela entraria na conversa fora de ordem.
  const atrasada = { ...linha, created_at: opts.enviadaEm };
  (opts.segundoPlano ?? emSegundoPlano)((async () => {
    for (const [i, ms] of ESPERAS_MS.entries()) {
      await esperar(ms);
      if (!(await tentar(atrasada))) {
        console.log(`${aviso}: gravação repetida terminou na tentativa ${i + 2}`);
        return;
      }
    }
    console.error(`${aviso}: MENSAGEM ENVIADA E NÃO GRAVADA após ${ESPERAS_MS.length + 1} tentativas:`, linha.wa_message_id);
  })());
}
