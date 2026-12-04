// @vitest-environment node
// Dados inventados.
import { describe, expect, it, vi } from "vitest";
import { aplicarDescoberta, materialParaIA, validarDescoberta, type Descoberta } from "./descoberta.ts";
import { gerarDescoberta } from "./ia.ts";
import { processarReuniao, type Repo } from "./processar.ts";
import { montarRegistro } from "./registro.ts";

const PAYLOAD = {
  session_id: "S1",
  trigger: "meeting_end",
  title: "Reunião B2B — ZZ Teste",
  owner: { name: "Bruno", email: "bruno@wisenetix.com.br" },
  participants: [{ name: "Maria Cliente", email: "maria@clienteexemplo.com.br" }],
  summary: "Resumo padrão do Read.",
  report_url: "https://app.read.ai/analytics/meetings/S1",
  transcript: {
    speaker_blocks: [
      { words: "Queremos treinar a equipe. ".repeat(80), speaker: { name: "Maria Cliente" } },
      { words: "Posso enviar a proposta.", speaker: { name: "UNKNOWN_SPEAKER" } },
    ],
  },
};

const DESCOBERTA: Descoberta = {
  contexto: "Maria <diretora> conheceu a proposta.",
  desafios: [{ titulo: "Equipe sem treino", detalhe: "Precisa capacitar." }],
  solucoes: [{ titulo: "Curso fechado", detalhe: "Turma só da empresa." }],
  proximos_passos: ["Bruno envia a proposta."],
};

const respostaDaIA = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status });
const ok = () => respostaDaIA({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(DESCOBERTA) }] });
const deps = (buscar: typeof fetch) => ({ modelo: "m", lerChave: async () => "chave-falsa", buscar });

function repo(extra: Partial<Repo> = {}) {
  let linha: Awaited<ReturnType<Repo["registroDaSessao"]>> = null;
  return {
    agendamentosPorMeet: vi.fn<Repo["agendamentosPorMeet"]>(async () => []),
    empresasPorEmail: vi.fn<Repo["empresasPorEmail"]>(async () => ["E1"]),
    emailsDosContatos: vi.fn<Repo["emailsDosContatos"]>(async () => []),
    registroDaSessao: vi.fn<Repo["registroDaSessao"]>(async () => linha),
    criar: vi.fn<Repo["criar"]>(async (l) => {
      linha = { id: "atv-1", empresa_id: l.empresa_id, metadata: l.metadata };
      return "atv-1";
    }),
    atualizar: vi.fn<Repo["atualizar"]>(async () => {}),
    ...extra,
  };
}

describe("formato Vendas - Descoberta", () => {
  it("manda para a IA as falas com o nome de quem disse; conversa curta não vai", () => {
    const material = materialParaIA(PAYLOAD)!;
    expect(material).toContain("Maria Cliente: Queremos treinar");
    expect(material).toContain("Não identificado: Posso enviar");
    expect(materialParaIA({ ...PAYLOAD, transcript: { speaker_blocks: [{ words: "oi" }] } })).toBeNull();
    expect(materialParaIA({ ...PAYLOAD, transcript: undefined })).toBeNull();
  });

  it("mostra as quatro seções, escapadas, com o link do relatório e sem o resumo padrão", () => {
    const r = aplicarDescoberta(montarRegistro(PAYLOAD)!, DESCOBERTA);
    for (const trecho of ["Contexto", "Principais desafios", "Soluções", "Próximos passos", "&lt;diretora&gt;", "Ver relatório"]) {
      expect(r.corpo).toContain(trecho);
    }
    expect(r.corpo).not.toContain("Resumo padrão");
    expect(r.metadata).toMatchObject({ formato_recap: "vendas_descoberta", proximos_passos: "Bruno envia a proposta." });
  });

  it("não aceita resposta vazia", () => {
    expect(validarDescoberta({ contexto: "x", desafios: [], solucoes: [], proximos_passos: [] })).toBeNull();
    expect(validarDescoberta(null)).toBeNull();
  });
});

describe("chamada à IA", () => {
  it("devolve as seções; erro, recusa ou rede caída devolvem nulo", async () => {
    expect(await gerarDescoberta(PAYLOAD, deps(vi.fn(async () => ok())))).toEqual(DESCOBERTA);
    const falhas = [
      vi.fn(async () => respostaDaIA({ error: "x" }, 529)),
      vi.fn(async () => respostaDaIA({ stop_reason: "refusal", content: [] })),
      vi.fn(async () => Promise.reject(new Error("rede"))),
    ];
    for (const f of falhas) expect(await gerarDescoberta(PAYLOAD, deps(f))).toBeNull();
  });

  it("sem a reserva automática na conta, repete sem ela", async () => {
    const buscar = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(respostaDaIA({ error: { message: "fallbacks not available" } }, 400))
      .mockResolvedValueOnce(ok());
    expect(await gerarDescoberta(PAYLOAD, deps(buscar))).toEqual(DESCOBERTA);
    expect(String(buscar.mock.calls[1][1]?.body)).not.toContain("fallbacks");
  });
});

describe("na ficha da empresa", () => {
  it("grava primeiro o padrão e depois troca pela descoberta", async () => {
    const r = repo();
    expect((await processarReuniao(PAYLOAD, r, async () => DESCOBERTA)).situacao).toBe("criada");
    expect(r.criar.mock.calls[0][0].corpo).toContain("Resumo padrão");
    expect(r.atualizar.mock.calls[0][1].corpo).toContain("Principais desafios");
    expect(r.atualizar.mock.calls[0][1].metadata).toMatchObject({ empresa_achada_por: "email" });
  });

  it("IA quebrada não derruba o registro", async () => {
    const r = repo();
    const quebrada = async () => Promise.reject(new Error("caiu"));
    expect((await processarReuniao(PAYLOAD, r, quebrada)).situacao).toBe("criada");
    expect(r.atualizar).not.toHaveBeenCalled();
  });

  it("não chama a IA para reunião sem empresa", async () => {
    const recapitular = vi.fn(async () => DESCOBERTA);
    await processarReuniao(PAYLOAD, repo({ empresasPorEmail: vi.fn(async () => []) }), recapitular);
    expect(recapitular).not.toHaveBeenCalled();
  });

  it("reenvio sem IA não volta ao formato antigo, e edição à mão fica", async () => {
    const existente = { id: "a", empresa_id: "E1", metadata: { formato_recap: "vendas_descoberta" } };
    const semIA = repo({ registroDaSessao: vi.fn(async () => existente) });
    await processarReuniao(PAYLOAD, semIA);
    expect(semIA.atualizar).not.toHaveBeenCalled();

    const recapitular = vi.fn(async () => DESCOBERTA);
    const editado = repo({
      registroDaSessao: vi.fn(async () => ({ ...existente, metadata: { editado_por_nome: "Eduarda" } })),
    });
    expect((await processarReuniao(PAYLOAD, editado, recapitular)).situacao).toBe("mantida_editada");
    expect(recapitular).not.toHaveBeenCalled();
  });
});
