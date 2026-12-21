import { afterEach, describe, expect, it, vi } from "vitest";
import {
  anexosParaLog, buildRFC2822, bytesDoBase64, enviarRfcAoGmail, GMAIL_ENVIO_URL, LIMITE_ANEXOS_BYTES, totalAnexosBytes,
} from "./gmail";

const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");

describe("envio pelo Gmail com anexo grande (21/12/2026: PDF de 8,94 MB derrubava o worker)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("manda a mensagem crua para o endpoint de upload, sem recodificar em base64url", async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ id: "g1", threadId: "t1" })));
    vi.stubGlobal("fetch", fetcher);
    const rfc = buildRFC2822({
      fromEmail: "tcc@exemplo.com", fromName: "TCC", to: "Aluna <aluna@exemplo.com>", subject: "Correção 1ª rodada",
      html: "<p>Olá</p>", anexos: [{ filename: "TCC - V1.pdf", content_base64: b64(9 * 1024 * 1024), content_type: "application/pdf" }],
    });
    await enviarRfcAoGmail(rfc, "tok");
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe(GMAIL_ENVIO_URL);
    expect(url).toContain("/upload/gmail/v1/users/me/messages/send?uploadType=media");
    expect(new Headers(init?.headers).get("Content-Type")).toBe("message/rfc822");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer tok");
    // O corpo É a mensagem (mesma string), não um JSON com `raw` dentro.
    expect(init?.body).toBe(rfc);
    expect(rfc).toContain('Content-Disposition: attachment; filename="TCC - V1.pdf"');
  });

  it("log guarda nome, tipo e tamanho, nunca o arquivo", () => {
    const log = anexosParaLog([{ filename: "a.pdf", content_base64: b64(1000), content_type: "application/pdf" }]);
    expect(log).toEqual([{ filename: "a.pdf", content_type: "application/pdf", tamanho_bytes: 1000 }]);
    expect(JSON.stringify(log)).not.toContain(b64(1000).slice(0, 40));
    expect(anexosParaLog(undefined)).toEqual([]);
  });

  it("tamanho do arquivo sai do base64 sem decodificar, com e sem preenchimento", () => {
    for (const n of [0, 1, 2, 3, 1000, 9_374_000]) expect(bytesDoBase64(b64(n))).toBe(n);
    expect(totalAnexosBytes([{ filename: "a", content_base64: b64(10) }, { filename: "b", content_base64: b64(5) }])).toBe(15);
  });

  it("o PDF do caso real (8,94 MB + 0,11 MB) cabe no teto; 19 MB não", () => {
    const real = [{ filename: "TCC - V1.pdf", content_base64: b64(9_374_000) }, { filename: "r.docx", content_base64: b64(115_000) }];
    expect(totalAnexosBytes(real)).toBeLessThan(LIMITE_ANEXOS_BYTES);
    expect(totalAnexosBytes([{ filename: "x", content_base64: b64(19 * 1024 * 1024) }])).toBeGreaterThan(LIMITE_ANEXOS_BYTES);
  });
});
