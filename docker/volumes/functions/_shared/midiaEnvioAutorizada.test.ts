import { describe, expect, it, vi } from "vitest";
import { arquivoDeAutomacaoPermitido, criarMidiaEnvio, ehEnvioAutomatico, type ReferenciaMidia } from "./midiaEnvioAutorizada";

const usuario = { tipo: "usuario" as const, usuarioId: "usuario", token: "jwt-do-usuario", papel: "authenticated" as const };
const url = (bucket: string, caminho = "pasta/arquivo.pdf") => `https://api.ppgeducacao.site/storage/v1/object/public/${bucket}/${caminho}`;
const resposta = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const origem = { tabela: "crm_whatsapp_messages", id: "11111111-1111-4111-8111-111111111111" };
function preparar(fetchImpl: typeof fetch, referencia?: ReferenciaMidia, servico = false) {
  const conferirExterna = vi.fn(async (_url: string) => {});
  const midia = criarMidiaEnvio(servico ? { tipo: "servico" } : usuario, {
    base: "http://kong:8000", publico: "https://api.ppgeducacao.site", chaveAnon: "anon",
    chaveServico: "servico", fetchImpl, conferirExterna,
  }, referencia);
  return { midia, conferirExterna };
}

describe("arquivo do envio precisa ser autorizado para o solicitante", () => {
  it("nega Storage sem acesso e nunca tenta baixar o arquivo", async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta({}, 403));
    const { midia } = preparar(fetchImpl);
    await expect(midia.baixar(url("gt-doc-assets"))).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer jwt-do-usuario" });
  });

  it("assina upload autorizado com JWT, e entrega host público para a Meta", async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta({ signedURL: "/object/sign/whatsapp-anexos/pasta/arquivo.pdf?token=teste" }));
    const { midia } = preparar(fetchImpl);
    expect(await midia.paraTerceiros(url("whatsapp-anexos"))).toBe("https://api.ppgeducacao.site/storage/v1/object/sign/whatsapp-anexos/pasta/arquivo.pdf?token=teste");
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer jwt-do-usuario" });
  });

  it("não aceita mídia recebida sem mensagem de origem, nem token de URL como autorização", async () => {
    const fetchImpl = vi.fn();
    const { midia } = preparar(fetchImpl);
    await expect(midia.conferir(url("whatsapp-recebidos") + "?token=forjado")).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([{ rows: [] }, { rows: [{ anexos: [{ url: url("whatsapp-recebidos", "outro.pdf") }] }] }])("não assina quando RLS oculta mensagem ou caminho difere", async ({ rows }) => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta(rows));
    const { midia } = preparar(fetchImpl, origem);
    await expect(midia.conferir(url("whatsapp-recebidos"))).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer jwt-do-usuario" });
  });

  it("recebido: confere mensagem como usuário antes de assinar o caminho exato como serviço", async () => {
    const fetchImpl = vi.fn(async (alvo: RequestInfo | URL, _init?: RequestInit) => String(alvo).includes("/rest/v1/")
      ? resposta([{ anexos: [{ url: url("whatsapp-recebidos") }] }])
      : resposta({ signedURL: "/object/sign/whatsapp-recebidos/pasta/arquivo.pdf?token=teste" }));
    const { midia } = preparar(fetchImpl, origem);
    await midia.paraTerceiros(url("whatsapp-recebidos"));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer jwt-do-usuario" });
    expect(fetchImpl.mock.calls[1][1]?.headers).toMatchObject({ Authorization: "Bearer servico" });
  });

  it("automação com credencial interna continua assinando sem sessão humana", async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta({ signedURL: "/object/sign/whatsapp-anexos/pasta/arquivo.pdf?token=teste" }));
    const { midia } = preparar(fetchImpl, undefined, true);
    await midia.conferir(url("whatsapp-anexos"));
    expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer servico" });
  });

  describe("envio automático (fila, fluxo, automação) só abre o acervo das automações — 28/11/2026", () => {
    function automatico(fetchImpl: typeof fetch) {
      const conferirExterna = vi.fn(async (_url: string) => {});
      const midia = criarMidiaEnvio({ tipo: "servico" }, {
        base: "http://kong:8000", publico: "https://api.ppgeducacao.site", chaveAnon: "anon",
        chaveServico: "servico", fetchImpl, conferirExterna, soAcervoDeAutomacao: true,
      });
      return { midia, conferirExterna };
    }
    const assinado = (caminho: string) => vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta({ signedURL: `/object/sign/whatsapp-anexos/${caminho}?token=t` }));

    it.each(["template-headers/capa.jpg", "fluxos/material.pdf", "integracao-aluno/cronograma.pdf"])("assina arquivo de %s", async (caminho) => {
      const fetchImpl = assinado(caminho);
      const { midia } = automatico(fetchImpl);
      expect(await midia.conferir(url("whatsapp-anexos", caminho))).toContain(`/object/sign/whatsapp-anexos/${caminho}`);
      expect(fetchImpl.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer servico" });
    });

    it.each([
      url("whatsapp-recebidos", "5511999990000/documento.pdf"),
      url("whatsapp-anexos", "chat/de-outro-atendente.pdf"),
      url("whatsapp-anexos", "template-headersX/arquivo.pdf"),
      url("gt-doc-assets", "contrato.pdf"),
      url("gt-chat-media", "foto.jpg"),
    ])("não assina arquivo de conversa nem do Gestor, e não faz pedido de rede: %s", async (alvo) => {
      const fetchImpl = vi.fn();
      const { midia } = automatico(fetchImpl);
      await expect(midia.conferir(alvo)).rejects.toMatchObject({ status: 403 });
      await expect(midia.componentes([{ type: "header", parameters: [{ type: "document", document: { link: alvo } }] }])).rejects.toMatchObject({ status: 403 });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("bucket público e endereço externo seguem como sempre", async () => {
      const fetchImpl = vi.fn();
      const { midia, conferirExterna } = automatico(fetchImpl);
      const pdf = url("ementas", "producao-suinos.pdf");
      expect(await midia.conferir(pdf)).toBe(pdf);
      expect(await midia.conferir(url("materiais-comerciais", "folder.pdf"))).toBe(url("materiais-comerciais", "folder.pdf"));
      expect(await midia.conferir("https://site-externo.example/arquivo.pdf")).toBe("https://site-externo.example/arquivo.pdf");
      expect(conferirExterna).toHaveBeenCalledWith("https://site-externo.example/arquivo.pdf");
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("travessia para fora da pasta permitida é recusada antes de tudo", async () => {
      const { midia } = automatico(vi.fn());
      await expect(midia.conferir(url("whatsapp-anexos", "template-headers/../chat/x.pdf"))).rejects.toThrow();
      await expect(midia.conferir(url("whatsapp-anexos", "template-headers/%2e%2e/chat/x.pdf"))).rejects.toThrow();
    });

    it("sem a marca de envio automático (agentes, crons), a chave de serviço segue como antes", async () => {
      const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta({ signedURL: "/object/sign/whatsapp-recebidos/x/doc.pdf?token=t" }));
      const { midia } = preparar(fetchImpl, undefined, true);
      expect(await midia.conferir(url("whatsapp-recebidos", "x/doc.pdf"))).toContain("/object/sign/whatsapp-recebidos/");
    });

    it("o que marca um envio como automático", () => {
      expect(ehEnvioAutomatico({ mensagem_agendada_id: "fila-1" })).toBe(true);
      expect(ehEnvioAutomatico({ fluxo_id: "f-1", anexo_url: "x" })).toBe(true);
      expect(ehEnvioAutomatico({ automacao_id: "a-1" })).toBe(true);
      for (const b of [{}, null, undefined, "x", { fluxo_id: "" }, { fluxo_id: "  " }, { mensagem_agendada_id: null }, { origem: "automacao" }]) {
        expect(ehEnvioAutomatico(b)).toBe(false);
      }
      expect(arquivoDeAutomacaoPermitido({ bucket: "ementas", caminho: "a.pdf" })).toBe(true);
      expect(arquivoDeAutomacaoPermitido({ bucket: "whatsapp-anexos", caminho: "fluxos/a.pdf" })).toBe(true);
      expect(arquivoDeAutomacaoPermitido({ bucket: "whatsapp-anexos", caminho: "fluxos" })).toBe(false);
      expect(arquivoDeAutomacaoPermitido({ bucket: "whatsapp-recebidos", caminho: "template-headers/a.pdf" })).toBe(false);
    });
  });

  it("recusa travessia sem qualquer pedido de rede", async () => {
    const fetchImpl = vi.fn();
    const { midia } = preparar(fetchImpl);
    await expect(midia.conferir(url("whatsapp-recebidos", "%252e%252e%252frh-admissional/x.pdf"))).rejects.toThrow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("confere mídia em componente aninhado de template e preserva o original", async () => {
    const fetchImpl = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => resposta({ signedURL: "/object/sign/whatsapp-anexos/pasta/arquivo.pdf?token=teste" }));
    const { midia } = preparar(fetchImpl);
    const componentes = [{ type: "header", parameters: [{ document: { link: url("whatsapp-anexos") } }] }];
    const saida = await midia.componentes(componentes);
    expect(JSON.stringify(saida)).toContain("/object/sign/");
    expect(JSON.stringify(componentes)).toContain("/object/public/");
  });

  it("media_id no pedido humano não contorna a autorização por URL", async () => {
    const fetchImpl = vi.fn();
    const { midia } = preparar(fetchImpl);
    const componentes = [{ type: "header", parameters: [{ image: { id: "id-copiado-do-cache" } }] }];
    await expect(midia.componentes(componentes)).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).not.toHaveBeenCalled();
    // O handler só libera IDs na montagem final, depois de conferir o pedido original.
    expect(await midia.componentes(componentes, true)).toEqual(componentes);
  });

  it("redirect externo não herda permissão do primeiro endereço", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 302, headers: { Location: "http://localhost/segredo" } }));
    const { midia, conferirExterna } = preparar(fetchImpl);
    conferirExterna.mockImplementation(async (alvo) => { if (String(alvo).includes("localhost")) throw new Error("rede interna"); });
    await expect(midia.baixar("https://cdn.example/x.pdf")).rejects.toThrow("rede interna");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
