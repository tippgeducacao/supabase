import { conferir, cabecalhosAssinados } from "../_shared/sacTalentosAssinatura.ts";

const tipos = new Set(["atendimento.solicitado", "mensagem.criada", "atendimento.transferido", "atendimento.encerrado", "atendimento.removido"]);
const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const campo = (v: unknown, max = 4000) => typeof v === "string" && v.length > 0 && [...v].length <= max;
const data = (v: unknown) => typeof v === "string" && Number.isFinite(Date.parse(v)) && v.endsWith("Z");
const opcional = (v: unknown) => v == null || (typeof v === "string" && v.length <= 500);
function mensagem(m: unknown) {
  return obj(m) && uuid(m.id) && campo(m.corpo) && data(m.criada_em) &&
    ["pessoa","sistema","assistente","equipe"].includes(String(m.autoria)) &&
    (m.artigos === undefined || (Array.isArray(m.artigos) && m.artigos.length <= 5 &&
      m.artigos.every(a => obj(a) && typeof a.id === "string" && /^[a-z0-9-]{1,80}$/.test(a.id))));
}

export function valido(tipo: string, d: Record<string, unknown>) {
  if (tipo === "atendimento.solicitado") {
    const { conversa: c, pessoa: p, historico: h } = d;
    return obj(c) && uuid(c.id) && c.atribuicao === 0 && data(c.passou_em) && campo(c.passou_por, 60) &&
      obj(p) && uuid(p.conta_id) && ["profissional","empresa"].includes(String(p.tipo_de_conta)) &&
      opcional(p.email) && opcional(p.nome) && (p.empresa == null || (obj(p.empresa) && opcional(p.empresa.nome))) &&
      obj(d.contexto_tecnico) && typeof d.historico_truncado === "boolean" && Array.isArray(h) &&
      h.length <= 100 && h.every(mensagem);
  }
  if (!uuid(d.conversa_id)) return false;
  switch (tipo) {
    case "mensagem.criada": return obj(d.mensagem) && d.mensagem.autoria === "pessoa" && mensagem(d.mensagem);
    case "atendimento.transferido": return d.para === "painel" && Number.isSafeInteger(d.atribuicao) && Number(d.atribuicao) > 0;
    case "atendimento.encerrado": return d.origem === "painel";
    case "atendimento.removido": return d.motivo === "conta_excluida";
    default: return false;
  }
}

type Resultado = { http?: number; ok: boolean; codigo?: string; resultado?: string; sac_atendimento_id?: string };
const erro = (status: number, codigo: string) => Response.json({ ok:false, codigo }, { status });
export async function receber(req: Request, segredos: string[], aplicar: (ev: Record<string, unknown>) => Promise<Resultado>) {
  if (req.method !== "POST") return erro(405, "metodo_invalido");
  if (!segredos.length) return erro(503, "sem_configuracao");
  const id = req.headers.get("webhook-id");
  const timestamp = req.headers.get("webhook-timestamp");
  const assinatura = req.headers.get("webhook-signature");
  if (!id || !timestamp || !assinatura) return erro(401, "assinatura_invalida");
  // A solicitação pode trazer 100 mensagens de 4.000 caracteres e os artigos.
  const limite = 3 * 1024 * 1024;
  const leitor = req.body?.getReader();
  if (!leitor) return erro(400,"corpo_invalido");
  const dec = new TextDecoder("utf-8", {fatal:true});
  let corpo = "", bytes = 0;
  try {
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limite) { await leitor.cancel(); return erro(413,"corpo_longo"); }
      corpo += dec.decode(value, { stream:true });
    }
    corpo += dec.decode();
    if (!(await conferir(segredos,{ id,timestamp,assinatura },corpo,Date.now())).ok) return erro(401,"assinatura_invalida");
  } catch { return erro(400, "corpo_invalido"); }

  let ev: unknown;
  try { ev = JSON.parse(corpo); } catch { return erro(400, "corpo_invalido"); }
  if (!obj(ev) || ev.id !== id || !campo(id,100) || !data(ev.ocorrido_em) || !Number.isSafeInteger(ev.sequencia)
      || Number(ev.sequencia)<1 || typeof ev.tipo !== "string" || !campo(ev.tipo,100) || !obj(ev.dados)) return erro(400,"corpo_invalido");
  if (ev.versao !== 1) return erro(400,"versao_desconhecida");
  if (!tipos.has(ev.tipo)) return Response.json({ok:true,resultado:"ignorado"});
  if (!valido(ev.tipo,ev.dados)) return erro(400,"corpo_invalido");
  try {
    const { http = 200, ...resposta } = await aplicar(ev);
    return Response.json(resposta, {status:http});
  } catch { return erro(503,"indisponivel"); }
}

export type Saida = {evento: string; corpo: string; reserva: string};
export async function entregar(item: Saida, segredos: string[], enviar = fetch) {
  const headers = await cabecalhosAssinados(segredos,item.evento,item.corpo,Date.now());
  try {
    const res = await enviar("https://wplmkzdtzpryumzebawu.supabase.co/functions/v1/sac-eventos", {
      method:"POST", headers:{"Content-Type":"application/json",...headers}, body:item.corpo,
      redirect:"error", signal:AbortSignal.timeout(15_000)
    });
    const corpo: unknown = await res.json();
    // Não encerrar/apagar por 404 ou 410 de proxy, nem confirmar uma resposta vazia.
    if (!obj(corpo) || (res.status===410 && corpo.codigo!=="conversa_removida") ||
        (res.status===404 && corpo.codigo!=="conversa_nao_encontrada")) throw new Error("sem_confirmacao");
    return {p_http:res.status,p_retorno:corpo};
  } catch { return {p_http:0,p_retorno:{}}; }
}
