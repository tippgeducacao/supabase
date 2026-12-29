import { describe, expect, it, vi } from "vitest";
import { agendarToqueDaCadencia, chaveReserva, type DependenciasAgendarToque } from "./acaoEmail.ts";

/** T1 da cadência sai 60 min depois do "Cadastro recebido", pela fila (24/12/2026). */
const INTEGRACAO = "11111111-1111-4111-8111-111111111111";
const LEAD = "22222222-2222-4222-8222-222222222222";
const TEMPLATE = "33333333-3333-4333-8333-333333333333";
const OPORTUNIDADE = "44444444-4444-4444-8444-444444444444";
const AGORA = new Date("2026-12-24T12:00:00.000Z");

const entrada = () => ({
  integrationId: INTEGRACAO, leadId: LEAD, oportunidadeId: OPORTUNIDADE, dados: { nome: "Maria Silva" },
  acao: { id: "email-cadencia-pos-t01-v1", params: { template_id: TEMPLATE, remetente_id: "r", variaveis: { "contato.primeiro_nome": "{webhook=nome}" } } },
});
const dependencias = (toque = true): DependenciasAgendarToque & { fila: unknown[] } => {
  const fila: unknown[] = [];
  return {
    fila,
    carregarLead: vi.fn(async () => ({ id: LEAD, nome: "Maria", email: " MARIA@Example.com ", whatsapp: null, curso_interesse: null })),
    ehToqueDaCadencia: vi.fn(async () => toque),
    jaReservado: vi.fn(async () => false),
    enfileirar: vi.fn(async (l) => { if (fila.length) return false; fila.push(l); return true; }),
    resolverVariavel: (modelo: string, dados: unknown) => modelo === "{webhook=nome}" ? (dados as { nome: string }).nome.split(" ")[0] : modelo,
  };
};

describe("agendarToqueDaCadencia", () => {
  it("toque da cadência vai para a fila com 60 min, variáveis resolvidas e a chave do webhook", async () => {
    const deps = dependencias();
    const r = await agendarToqueDaCadencia(entrada(), deps, AGORA);
    expect(r).toEqual({ acao_id: "email-cadencia-pos-t01-v1", status: "agendado", motivo: "toque_da_cadencia_em_60_min" });
    expect(deps.fila[0]).toMatchObject({
      origem: "webhook", automacao_id: INTEGRACAO, lead_id: LEAD, oportunidade_id: OPORTUNIDADE,
      acao_ref: "email-cadencia-pos-t01-v1", disponivel_em: "2026-12-24T13:00:00.000Z",
      chave: await chaveReserva("crm-webhook-email/v1", [INTEGRACAO, "email-cadencia-pos-t01-v1"], "maria@example.com"),
      params: { template_id: TEMPLATE, variaveis: { "contato.primeiro_nome": "Maria" } },
    });
  });

  it("modelo fora da cadência (cadastro recebido) não adia", async () => {
    const deps = dependencias(false);
    expect(await agendarToqueDaCadencia(entrada(), deps, AGORA)).toBeNull();
    expect(deps.enfileirar).not.toHaveBeenCalled();
  });

  it("já reservado pelo envio imediato ou já na fila: não repete", async () => {
    const deps = dependencias();
    deps.jaReservado = vi.fn(async () => true);
    expect(await agendarToqueDaCadencia(entrada(), deps, AGORA)).toMatchObject({ status: "duplicado", motivo: "acao_ja_reservada" });
    const deps2 = dependencias();
    await agendarToqueDaCadencia(entrada(), deps2, AGORA);
    expect(await agendarToqueDaCadencia(entrada(), deps2, AGORA)).toMatchObject({ status: "duplicado" });
  });

  it("falha na fila ou lead sem e-mail: devolve null e o envio imediato decide", async () => {
    const deps = dependencias();
    deps.enfileirar = vi.fn(async () => { throw new Error("fora do ar"); });
    expect(await agendarToqueDaCadencia(entrada(), deps, AGORA)).toBeNull();
    const deps2 = dependencias();
    deps2.carregarLead = vi.fn(async () => ({ id: LEAD, nome: "x", email: null, whatsapp: null, curso_interesse: null }));
    expect(await agendarToqueDaCadencia(entrada(), deps2, AGORA)).toBeNull();
  });

  it("enviar_em: vai para a fila na hora marcada, sem ser toque da cadência", async () => {
    const deps = dependencias(false);
    const e = entrada();
    Object.assign(e.acao.params, { enviar_em: "2027-01-12T12:00:00.000Z", repetir_modelo: true });
    expect(await agendarToqueDaCadencia(e, deps, AGORA)).toMatchObject({ status: "agendado", motivo: "agendado_para_a_hora" });
    expect(deps.fila[0]).toMatchObject({ disponivel_em: "2027-01-12T12:00:00.000Z", params: { repetir_modelo: true } });
    expect((deps.fila[0] as { params: object }).params).not.toHaveProperty("enviar_em");
  });

  it("enviar_em passado, inválido ou com a fila fora do ar: nunca manda na hora", async () => {
    for (const enviar_em of ["2026-12-24T11:00:00.000Z", "amanhã"]) {
      const e = entrada();
      Object.assign(e.acao.params, { enviar_em });
      expect(await agendarToqueDaCadencia(e, dependencias(), AGORA)).toMatchObject({ status: "ignorado", motivo: "hora_do_envio_passou" });
    }
    const deps = dependencias();
    deps.enfileirar = vi.fn(async () => { throw new Error("fora do ar"); });
    const e = entrada();
    Object.assign(e.acao.params, { enviar_em: "2027-01-12T12:00:00.000Z" });
    expect(await agendarToqueDaCadencia(e, deps, AGORA)).toMatchObject({ status: "erro", motivo: "agendamento_falhou" });
  });
});
