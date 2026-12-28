/**
 * Limpeza em lote da cadência por pós e do checkout (24/12/2026, `limpezaCadencia.ts`).
 * As mesmas regras rodam no Postgres pelo rascunho gerado por scripts/email-limpeza-automaticos.mjs.
 */
import { describe, expect, it } from "vitest";
import { limparMioloCadencia } from "./limpezaCadencia.ts";

const P = "font-family:'Poppins','Segoe UI',Arial,Helvetica,sans-serif;";
// Esqueleto reduzido do modelo real (cabeçalho, banner, miolo, faixa, rodapé).
const cadencia = `<html><head><title>{{contato.primeiro_nome}}, já estou com seu cadastro</title></head><body>
<div style="display:none;max-height:0;color:#F2ECF1;">Sou quem acompanha você.&#8204;&nbsp;</div>
<table><tr><td class="px" style="background-color:#FFFFFF;border-radius:18px 18px 0 0;padding:22px 40px 20px 40px;"><img src="logo-ppgvet.png" alt="PPGVET"></td></tr>
<tr><td style="background-color:#7D2F72;"><img src="topo-pos-bov.jpg" alt="Pós"></td></tr>
<tr><td class="px" style="background-color:#FFFFFF;padding:34px 40px 4px 40px;"><p style="${P}color:#241A26;">Olá, tudo bem?</p>
<span style="border:2px solid #AB599D;">&nbsp;</span></td></tr>
<tr><td class="px" style="background-color:#FFFFFF;padding:6px 40px 4px 40px;">
<td align="center" bgcolor="#7D2F72" style="border-radius:10px;background-color:#7D2F72;"><a style="${P}font-weight:600;color:#FFFFFF;text-decoration:none;border-radius:10px;">Agendar comigo</a></td>
<td align="center" style="border:1.5px solid #41B6AA;border-radius:10px;background-color:#FFFFFF;"><a style="${P}font-size:15px;line-height:20px;font-weight:600;color:#1E7D72;text-decoration:none;border-radius:10px;">Ver o cronograma completo</a></td>
<a style="color:#1E7D72;font-weight:600;text-decoration:none;">WhatsApp</a></td></tr>
<tr><td height="4" style="background-color:#41B6AA;">&nbsp;</td></tr>
<tr><td class="px" bgcolor="#2B1129"><img src="logo-ppgvet-branca.png" alt="PPGVET"></td></tr>
<tr><td>Você recebeu este e-mail porque se cadastrou na Pós em Bovinos.<br>Não quer mais receber? <a href="{{descadastro_url}}">Descadastrar</a></td></tr></table></body></html>`;

describe("limparMioloCadencia", () => {
  const r = limparMioloCadencia(cadencia)!;

  it("tira cabeçalho, banner, faixa e rodapé, e mantém o texto do miolo", () => {
    expect(r.miolo).not.toMatch(/logo-ppgvet|topo-pos|#2B1129|height="4"|descadastro/);
    expect(r.miolo).toContain("Olá, tudo bem?");
    expect(r.miolo).toContain("Agendar comigo");
    expect(r.miolo).toContain("Ver o cronograma completo");
  });

  it("botões teal com texto branco e canto 12px; destaques magenta; texto #3D3541", () => {
    expect(r.miolo).toContain('bgcolor="#00857C" style="border-radius:12px;background-color:#00857C;"');
    expect(r.miolo).toContain('style="border-radius:12px;background-color:#00857C;"><a');
    expect(r.miolo).toMatch(/color:#FFFFFF;text-decoration:none;border-radius:12px;">Ver o cronograma/);
    expect(r.miolo).toContain('color:#C2459B;font-weight:600;text-decoration:none;">WhatsApp');
    expect(r.miolo).toContain("solid #D24BA8");
    expect(r.miolo).toContain("color:#3D3541");
    expect(r.miolo).not.toMatch(/#7D2F72|#41B6AA|#1E7D72|#AB599D|#241A26|Poppins|border-radius:10px/i);
  });

  it("guarda título, preheader e o motivo do envio do original", () => {
    expect(r.titulo).toBe("{{contato.primeiro_nome}}, já estou com seu cadastro");
    expect(r.preheader).toBe("Sou quem acompanha você.");
    expect(r.motivo).toBe("Você recebeu este e-mail porque se cadastrou na Pós em Bovinos.");
  });

  it("checkout: a faixa escura com o título vira rótulo magenta e título escuro no branco", () => {
    const checkout = `<title>Pago</title><tr><td class="px" style="background-color:#FFFFFF;border-radius:18px 18px 0 0;padding:22px;">logo</td></tr>
<tr><td class="px" bgcolor="#6A2460" style="background-color:#6A2460;padding:30px 40px 32px 40px;">
<p style="color:#A8E6DC;">Pós-graduação PPGVET</p><p class="h1m" style="font-size:28px;color:#FFFFFF;">Pagamento recebido</p></td></tr>
<tr><td class="px" style="background-color:#FFFFFF;padding:34px 40px 4px 40px;">Recebemos.</td></tr><tr><td height="4">`;
    const c = limparMioloCadencia(checkout)!;
    expect(c.miolo).toContain('<tr><td class="px" style="background-color:#FFFFFF;padding:30px 40px 0 40px;">');
    expect(c.miolo).toContain('<p style="color:#C2459B;">Pós-graduação PPGVET</p>');
    expect(c.miolo).toContain('class="h1m" style="font-size:28px;color:#3D3541;">Pagamento recebido');
    expect(c.miolo).not.toContain("logo");
  });

  it("HTML sem o esqueleto fica de fora (null)", () => {
    expect(limparMioloCadencia("<p>Olá</p>")).toBeNull();
  });
});
