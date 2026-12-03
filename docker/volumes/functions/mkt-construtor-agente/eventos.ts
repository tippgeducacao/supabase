// Eventos do Managed Agents → o que a aba Construtor mostra, e o que espera resposta do sistema.
// Tipos: shared/managed-agents-events.md (agent.message, agent.tool_use, agent.custom_tool_use,
// user.custom_tool_result, user.tool_confirmation, session.status_idle...).

export type Ev = Record<string, unknown> & { id: string; type: string };
export type NaTela = {
  id: string; papel: "pessoa" | "ia" | "passo" | "aviso"; texto: string;
  /** Quando o evento foi processado (processed_at): data e hora na tela. */
  em?: string;
  /** Entrega do agente: as páginas que a prévia abre (caminhos, ex. "/form-x"). */
  paginas?: string[];
};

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
  const n = paraTelaSemHora(ev);
  return n && typeof ev.processed_at === "string" ? { ...n, em: ev.processed_at } : n;
}

function paraTelaSemHora(ev: Ev): NaTela | null {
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
    case "agent.custom_tool_use": {
      const input = (ev.input as Record<string, unknown>) ?? {};
      const paginas = ev.name === "entregar" && Array.isArray(input.paginas)
        ? input.paginas.map(String).filter((c) => c.startsWith("/")).slice(0, 10)
        : undefined;
      return { id: ev.id, papel: "passo", texto: passo(String(ev.name), input), ...(paginas?.length ? { paginas } : {}) };
    }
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

/**
 * Gasto e tempo de cada resposta, como no Lovable ("trabalhou 16 s · US$ 0,30"): o custo é a diferença entre um
 * `session.usage` (o acumulado, em centavos a preço de tabela, que a sessão manda antes de cada parada) e o anterior;
 * o tempo vai do último pedido da pessoa até esse `session.usage`. Os dois ficam na última fala do agente antes dele.
 */
export function custosPorResposta(evs: Ev[]): Record<string, { centavos: number; segundos: number | null }> {
  const out: Record<string, { centavos: number; segundos: number | null }> = {};
  let antes = 0;
  let ultima: string | null = null;
  let inicio: number | null = null;
  const hora = (e: Ev) => (typeof e.processed_at === "string" ? Date.parse(e.processed_at) : NaN);
  for (const e of evs) {
    if (e.type === "user.message" && Number.isFinite(hora(e))) inicio = hora(e);
    if (e.type === "agent.message") ultima = e.id;
    if (e.type !== "session.usage") continue;
    const agora = Number(((e.usage as Record<string, unknown> | undefined)?.list_cost as Record<string, unknown> | undefined)?.amount ?? NaN);
    if (!Number.isFinite(agora)) continue;
    if (ultima && agora > antes) {
      const fim = hora(e);
      const segundos = inicio !== null && Number.isFinite(fim) && fim >= inicio ? Math.round((fim - inicio) / 1000) : null;
      const ja = out[ultima];
      out[ultima] = { centavos: (ja?.centavos ?? 0) + (agora - antes), segundos: segundos ?? ja?.segundos ?? null };
    }
    antes = Math.max(antes, agora);
  }
  return out;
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
