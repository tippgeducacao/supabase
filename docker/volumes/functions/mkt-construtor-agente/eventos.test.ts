import { describe, expect, it } from "vitest";
import { branchNovo, estado, paraTela, passo, pendentes, type Ev } from "./eventos";

const ev = (o: Partial<Ev> & { type: string }, id = Math.random().toString(36)): Ev => ({ id, ...o }) as Ev;

describe("eventos do agente na tela", () => {
  it("fala da pessoa e do agente; o comando PUBLICAR some", () => {
    expect(paraTela(ev({ type: "user.message", content: [{ type: "text", text: "troca o título" }] }, "a"))).toEqual({ id: "a", papel: "pessoa", texto: "troca o título" });
    expect(paraTela(ev({ type: "user.message", content: [{ type: "text", text: "PUBLICAR" }] }))).toBeNull();
    expect(paraTela(ev({ type: "agent.message", content: [{ type: "text", text: "Feito." }] }))?.papel).toBe("ia");
  });

  it("passos em português curto", () => {
    expect(passo("bash", { command: "npm run build\nnpm test" })).toBe("rodando: npm run build");
    expect(passo("edit", { path: "/workspace/site/src/routes/index.tsx" })).toBe("editando src/routes/index.tsx");
    expect(passo("entregar", { resumo: "x" })).toContain("prévia");
  });

  it("teto de gasto vira aviso", () => {
    expect(paraTela(ev({ type: "session.status_idle", stop_reason: { type: "budget_reached" } }))?.papel).toBe("aviso");
    expect(paraTela(ev({ type: "session.status_idle", stop_reason: { type: "end_turn" } }))).toBeNull();
  });

  it("acha ferramenta sem resultado e permissão sem resposta", () => {
    const evs = [
      ev({ type: "agent.custom_tool_use", name: "entregar" }, "t1"),
      ev({ type: "user.custom_tool_result", custom_tool_use_id: "t1" }),
      ev({ type: "agent.custom_tool_use", name: "pronto_para_publicar" }, "t2"),
      ev({ type: "agent.tool_use", name: "bash", evaluated_permission: "ask" }, "b1"),
      ev({ type: "agent.tool_use", name: "bash", evaluated_permission: "allow" }, "b2"),
    ];
    const p = pendentes(evs);
    expect(p.ferramentas.map((e) => e.id)).toEqual(["t2"]);
    expect(p.permissoes.map((e) => e.id)).toEqual(["b1"]);
  });

  it("estado pelo último status", () => {
    expect(estado([ev({ type: "session.status_running" })])).toBe("trabalhando");
    expect(estado([ev({ type: "session.status_running" }), ev({ type: "session.status_idle" })])).toBe("esperando");
    expect(estado([])).toBe("trabalhando");
  });

  it("branch novo com site, data e sorteio", () => {
    expect(branchNovo("trilhas-ppgvet", new Date("2026-12-02T14:05:00Z"), 0.123456)).toMatch(/^construtor\/trilhas-ppgvet-20261202-1405-[a-z0-9]{4}$/);
  });
});
