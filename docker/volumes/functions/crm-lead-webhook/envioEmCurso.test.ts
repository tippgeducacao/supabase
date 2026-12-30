import { describe, expect, it, vi } from "vitest";
import { acharEnvioAnterior } from "./envioEmCurso.ts";

type Log = { id: string; status: string };

function banco(logs: Log[], erroDaReserva: { code: string } | null = null) {
  const reservas = new Set<string>();
  return {
    from: (tabela: string) => {
      let status: string[] | null = null;
      let recente = false;
      const consulta = {
        select: () => consulta, eq: () => consulta, limit: () => consulta,
        in: (_: string, valores: string[]) => { status = valores; return consulta; },
        order: (_: string, o: { ascending: boolean }) => { recente = !o.ascending; return consulta; },
        maybeSingle: async () => {
          const achados = logs.filter((l) => !status || status.includes(l.status));
          return { data: (recente ? achados.at(-1) : achados[0]) ?? null };
        },
        insert: async (linha: { integration_id: string; id_externo: string }) => {
          expect(tabela).toBe("crm_webhook_envios_em_curso");
          if (erroDaReserva) return { error: erroDaReserva };
          const chave = `${linha.integration_id}|${linha.id_externo}`;
          if (reservas.has(chave)) return { error: { code: "23505" } };
          reservas.add(chave);
          return { error: null };
        },
      };
      return consulta;
    },
  };
}

describe("envio repetido no mesmo segundo", () => {
  it("dois ao mesmo tempo: só o primeiro processa, o segundo espera o log dele", async () => {
    const logs: Log[] = [];
    const admin = banco(logs);
    const esperar = vi.fn(async () => { if (esperar.mock.calls.length === 3) logs.push({ id: "log-1", status: "ok" }); });
    const [a, b] = await Promise.all([
      acharEnvioAnterior(admin, "int", "envio", esperar), acharEnvioAnterior(admin, "int", "envio", esperar),
    ]);
    expect(a).toBeNull();
    expect(b).toMatchObject({ id: "log-1" });
    expect(esperar).toHaveBeenCalledTimes(3);
  });

  it("já processado: devolve o log sem reservar", async () => {
    const admin = banco([{ id: "log-1", status: "duplicado" }], { code: "nao-devia-reservar" });
    expect(await acharEnvioAnterior(admin, "int", "envio")).toMatchObject({ id: "log-1" });
  });

  it("o primeiro terminou em erro: a nova tentativa processa na hora", async () => {
    const logs: Log[] = [];
    const admin = banco(logs);
    await acharEnvioAnterior(admin, "int", "envio");
    logs.push({ id: "log-1", status: "erro" });
    const esperar = vi.fn(async () => {});
    expect(await acharEnvioAnterior(admin, "int", "envio", esperar)).toBeNull();
    expect(esperar).not.toHaveBeenCalled();
  });

  it("o primeiro caiu sem gravar nada: espera, desiste e processa", async () => {
    const admin = banco([]);
    await acharEnvioAnterior(admin, "int", "envio");
    const esperar = vi.fn(async () => {});
    expect(await acharEnvioAnterior(admin, "int", "envio", esperar)).toBeNull();
    expect(esperar).toHaveBeenCalledTimes(15);
  });

  it("reserva fora do ar ou tabela ausente: processa sem esperar", async () => {
    const esperar = vi.fn(async () => {});
    expect(await acharEnvioAnterior(banco([], { code: "42P01" }), "int", "envio", esperar)).toBeNull();
    expect(esperar).not.toHaveBeenCalled();
  });
});
