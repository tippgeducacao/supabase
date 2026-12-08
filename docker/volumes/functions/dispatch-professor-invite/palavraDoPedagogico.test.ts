import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  aposUltimaCobranca, envioQueBloqueia, filtroAutomaticoPostgrest, idsConfirmados, precisaConfirmacao,
  STATUS_AUTOMATICOS,
} from "./palavraDoPedagogico";

describe("o que espera o Pedagógico", () => {
  it("pós-aula e cobrança esperam; 1ª mensagem aprovada, lembretes e link saem", () => {
    expect(precisaConfirmacao("pos_aula_realizada", 0)).toBe(true);
    expect(precisaConfirmacao("fase1_titular_aguardando", 1)).toBe(true);
    expect(precisaConfirmacao("fase1b_reserva_aguardando", 8)).toBe(true);
    expect(precisaConfirmacao("fase1_titular_aguardando", 0)).toBe(false);
    expect(precisaConfirmacao("fase1b_reserva_aguardando", null)).toBe(false);
    for (const s of STATUS_AUTOMATICOS) expect(precisaConfirmacao(s, 3)).toBe(false);
  });

  it("o filtro do cron no banco não lê pós-aula e só lê a fase 1 sem cobrança", () => {
    const f = filtroAutomaticoPostgrest();
    expect(f).not.toContain("pos_aula");
    expect(f).toContain("and(status.in.(fase1_titular_aguardando,fase1b_reserva_aguardando),followup_count.eq.0)");
    expect(f).toContain("dia_aula_link_enviado");
  });

  it("depois da última cobrança para, sem trocar para o reserva", () => {
    expect(aposUltimaCobranca("fase1_titular_aguardando").status).toBe("esgotado_sem_titular");
    expect(aposUltimaCobranca("fase1b_reserva_aguardando").status).toBe("esgotado_sem_titular_nem_reserva");
  });
});

describe("guard anti-repetição por data da aula", () => {
  const ev = (aula_data?: string) => ({ created_at: "2026-11-10T21:00:00Z", payload: aula_data ? { aula_data } : {} });
  it("aula remarcada: o link da data antiga não bloqueia o da nova", () => {
    expect(envioQueBloqueia([ev("2026-11-10")], "dia_aula_link", "2026-11-11")).toBeNull();
  });
  it("mesma data bloqueia, mesmo com um envio de outra data mais recente", () => {
    expect(envioQueBloqueia([ev("2026-11-10"), ev("2026-11-11")], "dia_aula_link", "2026-11-11")).not.toBeNull();
  });
  it("envio antigo sem data gravada continua bloqueando", () => {
    expect(envioQueBloqueia([ev()], "dia_aula_link", "2026-11-11")).not.toBeNull();
  });
  it("cobrança não depende da data: bloqueia sempre", () => {
    expect(envioQueBloqueia([ev("2026-11-10")], "followup_dia_2", "2026-11-11")).not.toBeNull();
  });
  it("sem envio, libera", () => expect(envioQueBloqueia([], "dia_aula_link", "2026-11-11")).toBeNull());
});

describe("ids confirmados", () => {
  const a = "11111111-1111-4111-8111-111111111111";
  it("só uuid, sem repetir e com teto", () => {
    expect(idsConfirmados([a, a, "x", 3, null])).toEqual([a]);
    expect(idsConfirmados("x")).toEqual([]);
    expect(idsConfirmados(Array.from({ length: 80 }, (_, i) => a.slice(0, -2) + String(10 + i)), 50)).toHaveLength(50);
  });
});

describe("trava no index.ts", () => {
  const src = readFileSync(resolve(__dirname, "index.ts"), "utf8");
  it("o robô não troca para o reserva", () => {
    expect(src).not.toMatch(/update\.status\s*=\s*"fase1b_reserva_aguardando"/);
    expect(src).not.toMatch(/update\.professor_atual_id/);
  });
  it("toda leitura de convites passa pelo filtro de aula cancelada", () => {
    expect(src.match(/\.not\("aula_gate\.cancelada", "is", true\)/g)).toHaveLength(1);
    expect(src).toContain(".or(filtroAutomaticoPostgrest())");
  });
});
