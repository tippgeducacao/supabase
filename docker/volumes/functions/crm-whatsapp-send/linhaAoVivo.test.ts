import { describe, expect, it, vi } from "vitest";
import {
  conferirLinhaAoVivo,
  MSG_LINHA_DESCONECTADA,
  MSG_LINHA_RECONECTANDO,
} from "./linhaAoVivo.ts";

const semLog = () => {};

describe("conferirLinhaAoVivo — envio não confia só no status gravado (incidente Web SDRs, 10/12/2026)", () => {
  it("gravado conectado segue direto, sem perguntar ao provedor", async () => {
    const consultar = vi.fn();
    const gravar = vi.fn();
    expect(await conferirLinhaAoVivo({ statusGravado: "conectado", consultar, gravar })).toEqual({ pode: true, status: "conectado" });
    expect(consultar).not.toHaveBeenCalled();
    expect(gravar).not.toHaveBeenCalled();
  });

  it("gravado conectando, mas a Uazapi já voltou: envia e corrige o banco (o caso das 16:46–17:00)", async () => {
    const gravar = vi.fn().mockResolvedValue(true);
    const r = await conferirLinhaAoVivo({
      statusGravado: "conectando",
      consultar: async () => ({ status: "conectado", numero: "554699121176" }),
      gravar,
    });
    expect(r).toEqual({ pode: true, status: "conectado" });
    expect(gravar).toHaveBeenCalledWith("conectado", "554699121176");
  });

  it("ainda reconectando: recusa com mensagem própria, não com 'desconectada'", async () => {
    const r = await conferirLinhaAoVivo({
      statusGravado: "conectando",
      consultar: async () => ({ status: "conectando" }),
      gravar: vi.fn().mockResolvedValue(false),
    });
    expect(r).toEqual({ pode: false, status: "conectando", mensagem: MSG_LINHA_RECONECTANDO });
  });

  it("caiu de verdade: recusa como desconectada e grava a queda (o banner passa a avisar)", async () => {
    const gravar = vi.fn().mockResolvedValue(true);
    const r = await conferirLinhaAoVivo({
      statusGravado: "conectando",
      consultar: async () => ({ status: "desconectado" }),
      gravar,
    });
    expect(r).toEqual({ pode: false, status: "desconectado", mensagem: MSG_LINHA_DESCONECTADA });
    expect(gravar).toHaveBeenCalledWith("desconectado", null);
  });

  it("provedor fora do ar: vale o gravado e não grava nada", async () => {
    const gravar = vi.fn();
    const r = await conferirLinhaAoVivo({
      statusGravado: "desconectado",
      consultar: async () => { throw new Error("ECONNREFUSED"); },
      gravar,
      log: semLog,
    });
    expect(r).toEqual({ pode: false, status: "desconectado", mensagem: MSG_LINHA_DESCONECTADA });
    expect(gravar).not.toHaveBeenCalled();
  });

  it("provedor lento: desiste no limite e não deixa o envio pendurado", async () => {
    vi.useFakeTimers();
    try {
      const gravar = vi.fn();
      const promessa = conferirLinhaAoVivo({
        statusGravado: "conectando",
        consultar: () => new Promise(() => {}),
        gravar,
        limiteMs: 8000,
        log: semLog,
      });
      await vi.advanceTimersByTimeAsync(8000);
      expect(await promessa).toEqual({ pode: false, status: "conectando", mensagem: MSG_LINHA_RECONECTANDO });
      expect(gravar).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("sem token não há como perguntar: vale o gravado", async () => {
    const r = await conferirLinhaAoVivo({ statusGravado: "desconectado", consultar: null, gravar: vi.fn() });
    expect(r).toEqual({ pode: false, status: "desconectado", mensagem: MSG_LINHA_DESCONECTADA });
  });

  it("falha ao gravar não bloqueia uma linha que o provedor confirmou de pé", async () => {
    const r = await conferirLinhaAoVivo({
      statusGravado: "desconectado",
      consultar: async () => ({ status: "conectado" }),
      gravar: vi.fn().mockRejectedValue(new Error("banco indisponível")),
      log: semLog,
    });
    expect(r).toEqual({ pode: true, status: "conectado" });
  });

  it("status gravado desconhecido é tratado como desconectado", async () => {
    const r = await conferirLinhaAoVivo({ statusGravado: "qualquer", consultar: null, gravar: vi.fn() });
    expect(r).toMatchObject({ pode: false, status: "desconectado" });
  });
});
