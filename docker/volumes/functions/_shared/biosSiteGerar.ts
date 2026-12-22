// SEM USO desde 22/12/2026 (só a edge mkt-bios-site-gerar, também sem uso, a importa): os sites mostram a
// bio inteira, sem resumo por IA. Ver docs/Marketing — Portal e Conteúdo.md.
// Geração do resumo da bio para o card do site (≤185 caracteres), com o Claude, só com fatos da bio.
// Usada pela edge mkt-bios-site-gerar (cron e Marketing) e pelo botão "Atualizar sites"
// (mkt-lp-atualizar-sites, 22/12/2026), que gera os pendentes antes de disparar os sites.
// Guarda em mkt_professores_bio_site com o hash da bio de origem; cada professor que passa pelo modelo
// deixa uma linha em mkt_bios_site_tentativas (deu certo ou não, o motivo de cada tentativa e o último texto).
import { bioSiteValida, bioUtil, LIMITE_BIO_SITE, pedidoDaBio } from "./landingPages.ts";

export const MODELO_BIO_SITE = "claude-sonnet-5-5";
const POR_CHAMADA = 30;
const AO_MESMO_TEMPO = 4;

// Só o que as duas edges usam do cliente do Supabase (o createClient vem do esm.sh, fora do vitest).
// deno-lint-ignore no-explicit-any
type Admin = { from: (t: string) => any; rpc: (f: string, a?: Record<string, unknown>) => any };

export type ResultadoBios =
  | { ok: true; feitos: number; falhas: number; motivos: Record<string, number>; restam: boolean }
  | { ok: false; erro: string; status: number };

// Por que o texto do modelo não serve: vai no log e no pedido de reescrita (antes dizia só o tamanho,
// e "ficou com 87 caracteres" não mostrava ao modelo o que errou).
function porQueNaoServe(bruto: string, parada: string | undefined): string {
  const t = bruto.replace(/\s+/g, " ").trim();
  if (!t) return `sem texto (parada: ${parada ?? "?"})`;
  if (t.length < 40) return `curto demais (${t.length} caracteres)`;
  if (t.length > LIMITE_BIO_SITE + 15) return `longo demais (${t.length} caracteres)`;
  if (/[—–]/.test(t)) return "tem travessão";
  return "não termina com ponto";
}

/** Motivo de uma resposta de erro da Anthropic: status + `error.message` do corpo (antes só "anthropic 400",
 *  e a falha de 19 a 21/12/2026 ficou sem causa). Corta em 200 e tira o que pareça chave. */
export async function motivoErroAnthropic(r: Response): Promise<string> {
  let msg = "";
  try {
    const corpo = await r.json();
    msg = typeof corpo?.error?.message === "string" ? corpo.error.message : "";
  } catch { /* corpo sem JSON: fica só o status */ }
  msg = msg.replace(/sk-ant-[\w-]+/g, "[chave]").replace(/\s+/g, " ").trim().slice(0, 200);
  return msg ? `anthropic ${r.status}: ${msg}` : `anthropic ${r.status}`;
}

/** Resume até 30 bios pendentes. `prazoMs`: depois dele não começa professor novo e a chamada ao modelo
 *  não passa do que sobra (o botão espera a resposta); quem ficou de fora segue pendente para o próximo lote. */
export async function gerarResumosPendentes(admin: Admin, opcoes: { prazoMs?: number } = {}): Promise<ResultadoBios> {
  const fim = opcoes.prazoMs ? Date.now() + opcoes.prazoMs : Infinity;
  const { data: chave } = await admin.from("ai_api_keys").select("api_key").eq("provider", "anthropic")
    .eq("is_active", true).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!chave?.api_key) return { ok: false, erro: "Chave da Anthropic não configurada em /ia-config.", status: 503 };

  const { data: pendentes, error } = await admin.rpc("mkt_bios_site_pendentes", { p_limite: POR_CHAMADA });
  if (error) return { ok: false, erro: error.message, status: 500 };
  // Recusa da IA do Pedagógico no lugar da bio não vira resumo (o professor fica fora do site).
  const fila = ((pendentes ?? []) as { professor_id: string; nome: string; bio: string; fonte_hash: string }[]).filter((p) => bioUtil(p.bio));

  let feitos = 0, falhas = 0;
  const motivos: Record<string, number> = {};
  const anotar = (m: string) => { motivos[m] = (motivos[m] ?? 0) + 1; };
  const gravar = async (p: (typeof fila)[number], texto: string, modelo: string) => {
    const { error: e } = await admin.from("mkt_professores_bio_site").upsert({
      professor_id: p.professor_id, fonte_hash: p.fonte_hash, bio_site: texto, modelo, gerada_em: new Date().toISOString(),
    });
    if (e) anotar(`gravar: ${e.message}`.slice(0, 80));
    return !e;
  };
  const resumir = async (p: (typeof fila)[number]) => {
    // Bio que já cabe no card vai como está, sem IA.
    const curta = bioSiteValida(p.bio);
    if (curta && curta.length <= LIMITE_BIO_SITE) {
      if (await gravar(p, curta, "original")) feitos++; else falhas++;
      return;
    }
    // Resumo longo demais volta para o modelo encurtar (ele às vezes ignora o limite na 1ª vez).
    const conversa: { role: "user" | "assistant"; content: string }[] = [{ role: "user", content: pedidoDaBio(p.nome, p.bio) }];
    const tentativas: string[] = [];
    let ultimo = "";
    const falhou = (m: string) => { anotar(m); tentativas.push(m); };
    const registrar = async (ok: boolean) => {
      const { error: e } = await admin.from("mkt_bios_site_tentativas").insert({
        professor_id: p.professor_id, fonte_hash: p.fonte_hash, ok, motivos: tentativas,
        ultimo_texto: ultimo.slice(0, 1000) || null, modelo: MODELO_BIO_SITE,
      });
      if (e) console.error("[bios-site] log:", e.message);
    };
    for (let tentativa = 1; tentativa <= 3; tentativa++) {
      const sobra = fim - Date.now();
      if (sobra < 5000) { falhou("sem tempo"); break; }
      try {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": chave.api_key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          // O Sonnet 5.5 pensa por padrão (esforço "high"): com 1024 tokens o raciocínio gastava tudo e a
          // resposta vinha sem texto (08/12/2026). Resumo curto não precisa de raciocínio longo.
          body: JSON.stringify({ model: MODELO_BIO_SITE, max_tokens: 4096, output_config: { effort: "low" }, messages: conversa }),
          signal: AbortSignal.timeout(Math.min(30000, sobra)),
        });
        if (!r.ok) { falhou(await motivoErroAnthropic(r)); continue; }
        const corpo = await r.json();
        // Modelo novo pode mandar bloco de raciocínio antes: junta só os blocos de texto.
        const bruto = ((corpo?.content ?? []) as { type?: string; text?: string }[])
          .filter((b) => b.type === "text").map((b) => b.text ?? "").join(" ");
        if (bruto.trim()) ultimo = bruto.trim();
        const texto = bioSiteValida(bruto);
        if (!texto) {
          const motivo = porQueNaoServe(bruto, corpo?.stop_reason);
          falhou(motivo);
          // Sem texto não há o que reescrever: repete o pedido do zero.
          if (bruto.trim()) {
            conversa.push({ role: "assistant", content: bruto.trim() }, {
              role: "user",
              content: `Não serve: ${motivo}. Reescreva com 40 a ${LIMITE_BIO_SITE} caracteres contando espaços, uma ou duas frases terminando com ponto, sem travessão. Responda só com o resumo.`,
            });
          }
          continue;
        }
        ultimo = texto;
        if (await gravar(p, texto, MODELO_BIO_SITE)) { feitos++; await registrar(true); return; }
        tentativas.push("erro ao gravar");
      } catch (e) {
        falhou(`rede: ${e instanceof Error ? e.message : String(e)}`.slice(0, 80));
      }
    }
    falhas++; // fica pendente: o site usa a 1ª frase até o próximo lote
    await registrar(false);
  };
  let restam = fila.length === POR_CHAMADA;
  for (let i = 0; i < fila.length; i += AO_MESMO_TEMPO) {
    if (fim - Date.now() < 5000) { restam = true; break; }
    await Promise.all(fila.slice(i, i + AO_MESMO_TEMPO).map(resumir));
  }

  console.log(`[bios-site] feitos=${feitos} falhas=${falhas}`, motivos);
  // Lote inteiro falhou: vai ao log das edges como erro (consulta no Logflare, ver docs/Logs do Sistema.md);
  // o detalhe de cada professor fica em mkt_bios_site_tentativas.
  if (falhas > 0 && feitos === 0) console.error(`[bios-site] LOTE INTEIRO FALHOU (${falhas} de ${fila.length})`, motivos);
  return { ok: true, feitos, falhas, motivos, restam };
}
