// Régua PURA da conferência dos grupos (testada em regras.test.ts, sem rede).
// Resposta da Uazapi `POST /group/inviteInfo` (doc oficial: docs.uazapi.com/reference/getGroupInviteInfo):
//   200 → { response, group: { JID, Name, Participants: [...], ParticipantCount? } }
//   400 → { error: "invalid invite code" } · 500 → { error: "error getting group info: <motivo>" }

export type Conferencia =
  | { situacao: "ok"; nome: string | null; participantes: number | null }
  /** O WhatsApp disse que o convite não vale mais: o site para de usar. */
  | { situacao: "quebrado"; erro: string }
  /** Não deu para saber (linha fora, limite de uso, rede): nada muda no grupo, tenta de novo depois. */
  | { situacao: "falhou"; erro: string };

// shortcut: o motivo vem em texto livre do whatsmeow ("invite link has been revoked", "not valid",
// item-not-found); se a Uazapi mudar a frase, o grupo cai em "falhou" (não some do site). Revisar se
// um convite revogado aparecer como "falhou" na tela.
const CONVITE_MORTO = /revoked|not valid|invalid|item-not-found|\bgone\b|\b410\b|\b406\b/i;

type Grupo = { JID?: unknown; Name?: unknown; Participants?: unknown; ParticipantCount?: unknown };

export function lerInviteInfo(status: number, corpo: unknown): Conferencia {
  const j = (corpo ?? {}) as { group?: Grupo; error?: unknown; message?: unknown } & Grupo;
  if (status >= 200 && status < 300) {
    const g: Grupo = j.group ?? j;
    const nome = typeof g.Name === "string" && g.Name.trim() ? g.Name.trim() : null;
    const lista = Array.isArray(g.Participants) ? g.Participants.length : null;
    const contagem = typeof g.ParticipantCount === "number" && g.ParticipantCount >= 0 ? g.ParticipantCount : null;
    if (!nome && !g.JID) return { situacao: "falhou", erro: "Resposta da Uazapi sem o grupo" };
    return { situacao: "ok", nome, participantes: contagem ?? lista };
  }
  const erro = String(j.error ?? j.message ?? `HTTP ${status}`).slice(0, 300);
  if ((status === 400 || status === 500) && CONVITE_MORTO.test(erro)) return { situacao: "quebrado", erro };
  return { situacao: "falhou", erro };
}

export type LinhaDeConsulta = {
  id: string; numero_display: string | null; server_url: string | null; status_conexao: string | null;
  ativo: boolean | null; token: string | null;
};

/**
 * A linha que lê os convites: a preferida (Web SDRs) se estiver conectada; senão a primeira conectada da lista
 * (a edge manda em ordem de status mais recente). null = nenhuma serve. Só consulta: não entra nem envia
 * (a Web SDRs foi desligada em 15/12/2026 e a conferência parou; dono, 22/12/2026).
 */
export function escolherLinha(linhas: LinhaDeConsulta[], preferida: string): LinhaDeConsulta | null {
  const serve = (l: LinhaDeConsulta) => l.ativo !== false && l.status_conexao === "conectado" && !!l.server_url && !!l.token;
  return linhas.find((l) => l.id === preferida && serve(l)) ?? linhas.find(serve) ?? null;
}
