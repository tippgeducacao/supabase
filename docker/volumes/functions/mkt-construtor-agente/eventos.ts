// Eventos do Managed Agents → o que a aba Construtor mostra, e o que espera resposta do sistema.
// Tipos: shared/managed-agents-events.md (agent.message, agent.tool_use, agent.custom_tool_use,
// user.custom_tool_result, user.tool_confirmation, session.status_idle...).

export type Ev = Record<string, unknown> & { id: string; type: string };
export type NaTela = { id: string; papel: "pessoa" | "ia" | "passo" | "aviso"; texto: string };

const textoDe = (c: unknown) =>
  (Array.isArray(c) ? c : []).filter((b) => b?.type === "text").map((b) => String(b.text)).join("\n").trim();

const curto = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Um passo do agente em português curto ("rodando: npm run build", "editando src/x.tsx"). */
export function passo(nome: string, input: Record<string, unknown>): string {
  const arq = String(input.path ?? input.file_path ?? "").replace(/^\/workspace\/(site\/)?/, "");
  if (nome === "bash") return `rodando: ${curto(String(input.command ?? "").split("\n")[0])}`;
  if (/^(read|view)$/.test(nome)) return `lendo ${arq}`;
  if (/^(write|create)$/.test(nome)) return `criando ${arq}`;
  if (/^(edit|str_replace|multi_edit)/.test(nome)) return `editando ${arq}`;
  if (/^(glob|grep|search)$/.test(nome)) return `procurando ${curto(String(input.pattern ?? input.query ?? ""), 50)}`;
  if (nome === "entregar") return "guardando a versão e pedindo a prévia";
  if (nome === "pronto_para_publicar") return "conferências feitas: publicando";
  return nome;
}

export function paraTela(ev: Ev): NaTela | null {
  switch (ev.type) {
    case "user.message": {
      const t = textoDe(ev.content);
      // O comando do botão Publicar não aparece como fala da pessoa.
      return t && t !== "PUBLICAR" ? { id: ev.id, papel: "pessoa", texto: t } : null;
    }
    case "agent.message": {
      const t = textoDe(ev.content);
      return t ? { id: ev.id, papel: "ia", texto: t } : null;
    }
    case "agent.tool_use":
    case "agent.custom_tool_use":
      return { id: ev.id, papel: "passo", texto: passo(String(ev.name), (ev.input as Record<string, unknown>) ?? {}) };
    case "session.status_idle": {
      const motivo = (ev.stop_reason as Record<string, unknown> | undefined)?.type;
      return motivo === "budget_reached"
        ? { id: ev.id, papel: "aviso", texto: "A conversa chegou no teto de gasto. Peça ao time de sites para liberar mais, ou comece outra conversa." }
        : null;
    }
    case "session.error":
      return { id: ev.id, papel: "aviso", texto: "O agente teve um erro. Tente de novo; se repetir, avise o time de sites." };
    default:
      return null;
  }
}

/** O que está parado esperando o sistema: ferramenta própria sem resultado e pedido de permissão sem resposta. */
export function pendentes(evs: Ev[]) {
  const respondidos = new Set(
    evs.filter((e) => e.type === "user.custom_tool_result" || e.type === "user.tool_confirmation")
      .map((e) => String(e.custom_tool_use_id ?? e.tool_use_id)),
  );
  return {
    ferramentas: evs.filter((e) => e.type === "agent.custom_tool_use" && !respondidos.has(e.id)),
    permissoes: evs.filter(
      (e) => (e.type === "agent.tool_use" || e.type === "agent.mcp_tool_use") && e.evaluated_permission === "ask" && !respondidos.has(e.id),
    ),
  };
}

/** Estado da conversa pelo último evento de status. */
export function estado(evs: Ev[]): "trabalhando" | "esperando" | "parado" {
  const ultimo = [...evs].reverse().find((e) => e.type.startsWith("session.status_"));
  if (!ultimo || ultimo.type === "session.status_running") return "trabalhando";
  if (ultimo.type === "session.status_terminated") return "parado";
  return "esperando";
}

/** Nome do branch de uma conversa nova: construtor/<site>-<aaaammdd-hhmm>-<4 letras>. */
export function branchNovo(site: string, agora = new Date(), sorte = Math.random()): string {
  const d = agora.toISOString().replace(/[-:]/g, "").slice(0, 13).replace("T", "-");
  return `construtor/${site}-${d}-${sorte.toString(36).slice(2, 6)}`;
}
