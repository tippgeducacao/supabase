// GitHub dos sites para o agente do Construtor: um repo por chamada (os 6 sites e o construtor-skills).
// Token único GITHUB_TOKEN_SITES (fine-grained, só esses repos; decisão do dono em 02/12/2026).

export type Json = Record<string, unknown>;

export class ErroGitHub extends Error {
  constructor(msg: string, public status: number) { super(msg); }
}

export async function gh(token: string, repo: string, caminho: string, init: RequestInit = {}): Promise<Json> {
  const r = await fetch(`https://api.github.com/repos/${repo}${caminho}`, {
    ...init,
    signal: AbortSignal.timeout(20_000),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "sistema-construtor",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
  });
  if (r.status === 204) return {};
  const corpo = await r.json().catch(() => ({}));
  if (!r.ok) throw new ErroGitHub(`GitHub ${r.status}: ${(corpo as Json).message ?? "erro"}`, r.status);
  return corpo as Json;
}

export async function shaDe(token: string, repo: string, branch: string): Promise<string | null> {
  try {
    return String(((await gh(token, repo, `/git/ref/heads/${branch}`)).object as Json).sha);
  } catch (e) {
    if (e instanceof ErroGitHub && e.status === 404) return null;
    throw e;
  }
}

export const lerTexto = async (token: string, repo: string, caminho: string, ref = "main") => {
  const r = await gh(token, repo, `/contents/${caminho}?ref=${encodeURIComponent(ref)}`);
  return new TextDecoder().decode(Uint8Array.from(atob(String(r.content ?? "").replace(/\n/g, "")), (c) => c.charCodeAt(0)));
};

/** Rascunho novo = branch a partir da main do site. */
export async function criarBranch(token: string, repo: string, branch: string): Promise<string> {
  const main = await shaDe(token, repo, "main");
  if (!main) throw new ErroGitHub("o site não tem main", 404);
  await gh(token, repo, "/git/refs", { method: "POST", body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: main }) });
  return main;
}

/** Versões do rascunho: commits do branch que a main não tem, do mais novo ao mais velho. */
export async function versoes(token: string, repo: string, branch: string) {
  const c = await gh(token, repo, `/compare/main...${encodeURIComponent(branch)}`);
  return ((c.commits as Json[]) ?? []).reverse().map((x) => {
    const commit = x.commit as Json;
    return { sha: String(x.sha), quando: String((commit.author as Json).date), mensagem: String(commit.message).split("\n")[0] };
  });
}

/** Volta = commit novo com a árvore de uma versão antiga (nada se perde: dá para voltar de novo). */
export async function voltar(token: string, repo: string, branch: string, sha: string, mensagem: string): Promise<string> {
  const cabeca = await shaDe(token, repo, branch);
  const arvore = ((await gh(token, repo, `/git/commits/${sha}`)).tree as Json).sha;
  const novo = await gh(token, repo, "/git/commits", { method: "POST", body: JSON.stringify({ message: mensagem, tree: arvore, parents: [cabeca] }) });
  await gh(token, repo, `/git/refs/heads/${branch}`, { method: "PATCH", body: JSON.stringify({ sha: novo.sha }) });
  return String(novo.sha);
}

/** Deploy que a Vercel avisou ao GitHub para um commit: estado e endereço. */
export async function deployDoCommit(token: string, repo: string, sha: string) {
  const deps = (await gh(token, repo, `/deployments?sha=${sha}&per_page=5`)) as unknown as Json[];
  for (const d of deps) {
    const [st] = (await gh(token, repo, `/deployments/${d.id}/statuses?per_page=1`)) as unknown as Json[];
    if (st) return { estado: String(st.state), url: st.environment_url ? String(st.environment_url) : null };
  }
  return { estado: "esperando", url: null as string | null };
}

/** Publica o rascunho: PR + squash na main; o branch volta a apontar para a main nova. */
export async function publicar(token: string, repo: string, branch: string, cabeca: string, titulo: string, corpo: string) {
  // PR que ficou aberto de uma tentativa que falhou no merge: reaproveita em vez de dar 422 para sempre.
  const abertos = (await gh(token, repo, `/pulls?state=open&base=main&head=${repo.split("/")[0]}:${encodeURIComponent(branch)}`)) as unknown as Json[];
  const pr = abertos[0] ?? await gh(token, repo, "/pulls", { method: "POST", body: JSON.stringify({ title: titulo, head: branch, base: "main", body: corpo }) });
  const junta = await gh(token, repo, `/pulls/${pr.number}/merge`, { method: "PUT", body: JSON.stringify({ merge_method: "squash", sha: cabeca }) });
  // Depois do squash o histórico do branch não serve mais: recomeça da main publicada.
  await gh(token, repo, `/git/refs/heads/${branch}`, { method: "PATCH", body: JSON.stringify({ sha: junta.sha, force: true }) });
  return String(junta.sha);
}
