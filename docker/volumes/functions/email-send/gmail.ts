// Envio pelo Gmail (motor `gmail` do email-send) e o que fica guardado dos anexos.
//
// 21/12/2026: um PDF de 8,94 MB no envio da Correção do TCC derrubava o worker em
// todas as tentativas ("memory limit reached for the worker" → toast "O sistema está
// instável agora"). O culpado era o base64url que montava a string byte a byte
// (`str += String.fromCharCode(b)`): 12 MB de mensagem viravam milhões de pedaços de
// string e passavam dos 150 MB do worker. Agora a mensagem vai crua para o endpoint
// de upload do Gmail (message/rfc822): nenhuma cópia a mais, e o Gmail aceita até 35 MB.

export interface AnexoEnvio {
  filename: string;
  content_base64: string;
  content_type?: string;
}

/**
 * Teto do total de anexos (arquivo original, antes do base64). O Gmail recusa mensagem
 * acima de 25 MB e o base64 engorda ~33%: 18 MB de arquivo dão ~24 MB de mensagem.
 * O modal do TCC usa o mesmo número (src/components/gestor-tarefas/tcc/useTccComunicacao.ts).
 */
export const LIMITE_ANEXOS_BYTES = 18 * 1024 * 1024;

/** Tamanho do arquivo original a partir do base64 (sem decodificar). */
export function bytesDoBase64(b64: string): number {
  const limpo = b64.replace(/\s/g, "");
  const sobra = limpo.endsWith("==") ? 2 : limpo.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((limpo.length * 3) / 4) - sobra);
}

export function totalAnexosBytes(anexos?: AnexoEnvio[] | null): number {
  return (anexos ?? []).reduce((soma, a) => soma + bytesDoBase64(a.content_base64 ?? ""), 0);
}

/**
 * O que vai para `emails_enviados.anexos`: nome, tipo e tamanho. O arquivo em si não:
 * cada tentativa gravava 12 MB de base64 no banco (21/12/2026, ~70 tentativas = ~850 MB),
 * e ninguém lê isso de volta (o reenvio do TCC pede o anexo de novo).
 */
export function anexosParaLog(anexos?: AnexoEnvio[] | null) {
  return (anexos ?? []).map((a) => ({
    filename: a.filename,
    content_type: a.content_type ?? null,
    tamanho_bytes: bytesDoBase64(a.content_base64 ?? ""),
  }));
}

export function buildRFC2822({
  fromEmail, fromName, to, subject, html, text, replyTo, anexos,
}: {
  fromEmail: string; fromName: string; to: string; subject: string;
  html: string; text?: string | null; replyTo?: string | null;
  anexos?: AnexoEnvio[];
}): string {
  const boundaryAlt = `alt_${crypto.randomUUID()}`;
  const boundaryMix = `mix_${crypto.randomUUID()}`;
  const encSubject = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(subject)))}?=`;
  const encFromName = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(fromName)))}?=`;
  const headers: string[] = [
    `From: ${encFromName} <${fromEmail}>`,
    `To: ${to}`,
    `Subject: ${encSubject}`,
    "MIME-Version: 1.0",
  ];
  if (replyTo) headers.push(`Reply-To: ${replyTo}`);

  const hasAttachments = !!anexos?.length;
  const altPart = [
    `Content-Type: multipart/alternative; boundary="${boundaryAlt}"`,
    "",
    `--${boundaryAlt}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    text ?? html.replace(/<[^>]+>/g, ""),
    "",
    `--${boundaryAlt}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: 7bit",
    "",
    html,
    "",
    `--${boundaryAlt}--`,
  ].join("\r\n");

  if (!hasAttachments) {
    return [...headers, altPart].join("\r\n");
  }

  const parts = [
    `Content-Type: multipart/mixed; boundary="${boundaryMix}"`,
    "",
    `--${boundaryMix}`,
    altPart,
  ];
  for (const a of anexos!) {
    parts.push(
      `--${boundaryMix}`,
      `Content-Type: ${a.content_type ?? "application/octet-stream"}; name="${a.filename}"`,
      "Content-Transfer-Encoding: base64",
      `Content-Disposition: attachment; filename="${a.filename}"`,
      "",
      a.content_base64.replace(/(.{76})/g, "$1\r\n"),
    );
  }
  parts.push(`--${boundaryMix}--`);
  return [...headers, parts.join("\r\n")].join("\r\n");
}

/** Endpoint de upload: recebe a mensagem crua, sem base64url nem JSON em volta. */
export const GMAIL_ENVIO_URL =
  "https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=media";

export function enviarRfcAoGmail(rfc: string, accessToken: string): Promise<Response> {
  return fetch(GMAIL_ENVIO_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "message/rfc822" },
    body: rfc,
  });
}
