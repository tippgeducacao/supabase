import { describe, expect, it } from "vitest";
import { enderecoPublico, ipInterno, resumoDaPagina, verSiteDeReferencia } from "./leitura";

const dns = (mapa: Record<string, string[]>) => async (h: string, t: "A" | "AAAA") => (t === "A" ? mapa[h] ?? [] : []);

describe("leituras do agente", () => {
  it("nunca abre rede interna, o próprio servidor nem endereço sem https", async () => {
    expect(["127.0.0.1", "10.0.0.5", "172.20.1.1", "192.168.0.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1"].every(ipInterno)).toBe(true);
    expect(ipInterno("8.8.8.8")).toBe(false);
    const r = dns({ "exemplo.com": ["93.184.216.34"], "rebind.com": ["10.0.0.1"] });
    expect(await enderecoPublico("https://exemplo.com/a", r)).not.toBeNull();
    for (const ruim of ["http://exemplo.com", "https://localhost/x", "https://127.0.0.1", "https://rebind.com", "https://api.ppgeducacao.site/rest",
      "https://exemplo.com:8443/", "https://user:x@exemplo.com/", "https://maquina.internal/", "ftp://exemplo.com"]) {
      expect(await enderecoPublico(ruim, r)).toBeNull();
    }
  });

  it("resume a página sem script e sem estilo", () => {
    const html = '<html><head><title>Pós | Site</title><meta name="description" content="Desc"><script>alert(1)</script><style>p{}</style></head>'
      + '<body><h1>Título <b>grande</b></h1><h2>Seção</h2><img alt="Foto da turma"><p>Texto &amp; mais</p></body></html>';
    const r = resumoDaPagina(html);
    expect(r).toContain("Título: Pós | Site");
    expect(r).toContain("Descrição: Desc");
    expect(r).toContain("H1: Título grande");
    expect(r).toContain("Foto da turma");
    expect(r).toContain("Texto & mais");
    expect(r).not.toContain("alert");
  });

  it("redirecionamento para endereço interno é barrado", async () => {
    const buscar = (async () => new Response(null, { status: 302, headers: { location: "https://127.0.0.1/admin" } })) as unknown as typeof fetch;
    const r = await verSiteDeReferencia("https://93.184.216.34/", buscar);
    expect(r).toContain("não pode ser aberto");
  });
});
