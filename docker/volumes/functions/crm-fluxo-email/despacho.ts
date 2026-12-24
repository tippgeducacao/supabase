/**
 * Um item da fila `crm_fluxo_email_envios` → um envio de modelo de e-mail.
 *
 * A linha da fila É a reserva: o motor do fluxo (`crm_fluxo_exec_acao`, ramo
 * `enviar_email`) a cria com UNIQUE (execução, passagem, ação) — reexecutar o mesmo bloco
 * na mesma passagem não enfileira de novo. Aqui, "reservar" é ASSUMIR a linha
 * (`pendente` → `processando`, atômico): duas rodadas do despachante nunca enviam o mesmo
 * item. Resultado incerto fica em `processando` e não é repetido — mesma régua do webhook.
 *
 * ⚠️ Item recusado ANTES de ser assumido (lead sem e-mail, modelo inativo)
 * precisa sair de `pendente` aqui; senão a próxima rodada o pegaria de novo, para sempre.
 *
 * Desde 02/10/2026 a fila também recebe as automações de FUNIL (CRM V2, `origem='crm_v2'`)
 * e do SAC 2.0 (`origem='sac_v2'`). Elas não têm execução de fluxo: a reserva é a coluna
 * `chave`, gravada pelo motor (`crm_automacao_email_enfileirar`), e o log do fluxo não se
 * aplica — o resultado fica na própria linha e em `emails_enviados`.
 */
import {
  executarEnvioModeloEmail,
  type ContextoEnvioModelo,
  type DependenciasEnvioModelo,
  type ResultadoAcaoEmail,
} from "../crm-lead-webhook/acaoEmail.ts";

/** `webhook` (24/12/2026): toque da cadência adiado pela captação — ver `agendarToqueDaCadencia`. */
export type OrigemFilaEmail = "fluxo" | "crm_v2" | "sac_v2" | "webhook";

export interface ItemFilaEmail {
  id: string;
  /** Ausente nas linhas anteriores a 02/10/2026, que eram todas de fluxo. */
  origem?: OrigemFilaEmail | null;
  /** Só nas linhas de fluxo. */
  fluxo_id: string | null;
  execucao_id: string | null;
  passagem: number;
  no_id: string | null;
  /** Só nas automações (crm_v2/sac_v2): a automação e a reserva única da linha. */
  automacao_id?: string | null;
  chave?: string | null;
  /** O card que disparou a automação de funil — entra no link pessoal do e-mail (27/11/2026). */
  oportunidade_id?: string | null;
  /** `<bloco>:<md5 dos parâmetros>` — um bloco pode ter mais de uma ação de e-mail. */
  acao_ref: string;
  lead_id: string;
  params: unknown;
}

export interface DependenciasFila {
  /** Tudo que o núcleo precisa, exceto reservar/finalizar (que são da fila). */
  nucleo: Omit<DependenciasEnvioModelo, "reservar" | "finalizar">;
  /** `pendente` → `processando`; true só para quem assumiu. */
  assumir(id: string): Promise<boolean>;
  /** Grava o resultado final (só sai de `processando`). */
  concluir(id: string, resultado: ResultadoAcaoEmail): Promise<void>;
  /** Recusa antes de assumir: só sai de `pendente`. */
  descartar(id: string, resultado: ResultadoAcaoEmail): Promise<void>;
  /** Registro no log do fluxo — best-effort. */
  registrarNoFluxo(item: ItemFilaEmail, resultado: ResultadoAcaoEmail): Promise<void>;
}

/**
 * O status que entra em `crm_fluxo_logs` — o vocabulário que a aba de execuções já pinta:
 * "executada" (verde), "erro" (vermelho) e "pulada_<motivo>", o mesmo formato dos pulos
 * de WhatsApp ("pulada_lead_arquivado").
 */
export function statusDoLog(r: ResultadoAcaoEmail): string {
  if (r.status === "enviado") return "executada";
  if (r.status === "erro") return "erro";
  if (r.status === "suprimido") return "pulada_email_suprimido";
  if (r.status === "duplicado") return "pulada_email_duplicado";
  return `pulada_${r.motivo ?? "email_ignorado"}`;
}

/**
 * Processa os itens com no máximo `concorrencia` em voo ao mesmo tempo (06/11/2026). Em série, uma
 * rodada de 40 itens levava ~20 s e a fila andava a ~2 e-mails/s — um disparo de 20 mil pessoas
 * levava a tarde inteira, com o Resend aceitando ~10/s. Cada trabalhador pega o PRÓXIMO item da
 * lista (ordem de chegada preservada) e, antes de pegar, pergunta `deveParar()`: orçamento de
 * tempo estourado ou freio do limite por segundo. O que não começou continua `pendente` (a reserva
 * do item é atômica dentro de `processarItemFila`, então duas rodadas sobrepostas não o duplicam).
 */
export async function processarEmParalelo<T>(
  itens: T[], concorrencia: number, tarefa: (item: T) => Promise<void>, deveParar: () => boolean,
): Promise<void> {
  let proximo = 0;
  const trabalhador = async () => {
    while (!deveParar()) {
      const indice = proximo++;
      if (indice >= itens.length) return;
      await tarefa(itens[indice]);
    }
  };
  const n = Math.max(1, Math.min(Math.floor(concorrencia) || 1, itens.length));
  await Promise.all(Array.from({ length: n }, trabalhador));
}

/**
 * O Resend recusou por requisições por SEGUNDO (`rate_limit_exceeded`) mesmo depois das
 * repetições do `email-send` (06/11/2026). O despachante PARA a rodada: seguir com os outros
 * 39 itens do lote só os queimaria como `erro` contra o mesmo limite (era a rajada de 12–15
 * tentativas por segundo vista nos logs). Os itens que ficam continuam `pendente` e saem na
 * rodada seguinte (a cada 20 s). Cota diária/mensal e a trava do PPGVET têm outro `codigo` e
 * NÃO entram aqui — para elas o comportamento segue o de sempre.
 */
export function ehLimitePorSegundoDoProvedor(resposta: { status: number; corpo: unknown }): boolean {
  if (resposta.status !== 429) return false;
  const corpo = resposta.corpo;
  return !!corpo && typeof corpo === "object" && (corpo as { codigo?: unknown }).codigo === "rate_limit_exceeded";
}

/**
 * De onde veio a linha → o que vai para `emails_enviados.contexto_tipo/contexto_id` e o que
 * compõe a chave de idempotência. O fluxo mantém exatamente o contexto de antes (mudar o
 * namespace invalidaria as reservas existentes).
 */
export function contextoDoItem(item: ItemFilaEmail): ContextoEnvioModelo {
  // Toque adiado da captação: o envio continua sendo "da integração" (contexto, relatório e
  // namespace do webhook); a reserva é a própria linha da fila, cuja chave já é a do webhook.
  if (item.origem === "webhook") {
    return { tipo: "webhook", id: item.automacao_id ?? "", namespace: "crm-webhook-email/v1", partesChave: [item.chave ?? item.id] };
  }
  if (item.origem === "crm_v2" || item.origem === "sac_v2") {
    const crm = item.origem === "crm_v2";
    return {
      tipo: crm ? "automacao_crm" : "automacao_sac",
      id: item.automacao_id ?? "",
      namespace: crm ? "crm-v2-email/v1" : "sac-v2-email/v1",
      partesChave: [item.chave ?? item.id],
    };
  }
  return {
    tipo: "fluxo",
    id: item.fluxo_id ?? "",
    namespace: "crm-fluxo-email/v1",
    partesChave: [item.fluxo_id ?? "", item.execucao_id ?? "", String(item.passagem)],
  };
}

export async function processarItemFila(item: ItemFilaEmail, deps: DependenciasFila): Promise<ResultadoAcaoEmail> {
  let assumiu = false;
  const resultado = await executarEnvioModeloEmail({
    contexto: contextoDoItem(item),
    acao: { id: item.acao_ref, params: item.params },
    leadId: item.lead_id,
    // As variáveis já chegam resolvidas pelo motor do fluxo ({primeiro_nome},
    // {campo:alias}…); não existe payload de webhook aqui.
    dados: null,
  }, {
    ...deps.nucleo,
    reservar: async () => {
      assumiu = await deps.assumir(item.id);
      return assumiu;
    },
    finalizar: async (_chave, r) => deps.concluir(item.id, r),
  });

  if (!assumiu) {
    // "acao_ja_reservada" = outra rodada assumiu primeiro: ela é quem conclui a linha.
    // Os demais (inclusive o mesmo modelo já enviado ao endereço em 24h) saem de `pendente`.
    if (resultado.motivo !== "acao_ja_reservada") await deps.descartar(item.id, resultado);
  }
  try {
    // Automação de funil/SAC não tem execução de fluxo onde registrar.
    if ((item.origem ?? "fluxo") === "fluxo") await deps.registrarNoFluxo(item, resultado);
  } catch {
    /* o log do fluxo é acessório; a fila já guarda o resultado */
  }
  return resultado;
}
