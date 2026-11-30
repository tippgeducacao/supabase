// gmail-download-attachment: baixa do Gmail, salva no storage e retorna URL assinada.
// Dois modos:
//   { anexo_id }                    → { success, url }        (botão do anexo)
//   { mensagem_id, inline: true }   → { success, imagens }    (imagens coladas no corpo: cid → url)
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0';
import { ensureToken, base64UrlDecode } from '../_shared/gmail.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const PUBLIC_SUPABASE_URL = Deno.env.get('PUBLIC_SUPABASE_URL') || 'https://api.ppgeducacao.site';
/** URL interna do Kong → host público (o navegador não enxerga `kong:8000`). Mesma regra de ies-portal-documento. */
const urlPublica = (u: string) => u.replace(/^https?:\/\/(?:supabase-)?kong:8000/i, PUBLIC_SUPABASE_URL);

const SELECT_CAIXA = 'thread:email_threads(caixa_id, caixa:email_caixas_conectadas(*, integ:calendar_integrations(*)))';

type Admin = ReturnType<typeof createClient>;
interface AnexoLinha { id: string; filename: string; mime_type: string | null; size_bytes: number | null; gmail_attachment_id: string | null; storage_path: string | null }

/** Garante o arquivo no bucket (baixa do Gmail só na primeira vez) e devolve o link assinado público. */
async function linkDoAnexo(admin: Admin, token: () => Promise<string>, gmailMessageId: string, caixaId: string, anexo: AnexoLinha, attachmentId?: string): Promise<string> {
  if (!anexo.storage_path) {
    const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${gmailMessageId}/attachments/${attachmentId || anexo.gmail_attachment_id}`, {
      headers: { Authorization: `Bearer ${await token()}` },
    });
    const json = await res.json();
    if (!res.ok) throw new Error('gmail_attach_failed');
    const bytes = base64UrlDecode(json.data);
    const path = `${caixaId}/${anexo.id}/${anexo.filename}`;
    await admin.storage.from('email-anexos').upload(path, bytes, { contentType: anexo.mime_type || 'application/octet-stream', upsert: true });
    await admin.from('email_anexos').update({ storage_path: path }).eq('id', anexo.id);
    anexo.storage_path = path;
  }
  const { data: signed } = await admin.storage.from('email-anexos').createSignedUrl(anexo.storage_path, 3600);
  if (!signed?.signedUrl) throw new Error('signed_url_failed');
  return urlPublica(signed.signedUrl);
}

/** Partes do e-mail que são imagem com Content-ID (as que o HTML chama por `cid:`). */
function partesInline(payload: any): Array<{ cid: string; filename: string; size: number; attachmentId: string }> {
  const out: Array<{ cid: string; filename: string; size: number; attachmentId: string }> = [];
  const walk = (part: any) => {
    if (!part) return;
    if (part.body?.attachmentId && String(part.mimeType || '').toLowerCase().startsWith('image/')) {
      const headers: Array<{ name: string; value: string }> = part.headers || [];
      const h = (n: string) => headers.find(x => x.name?.toLowerCase() === n)?.value;
      const cid = (h('content-id') || h('x-attachment-id') || '').trim().replace(/^<|>$/g, '');
      if (cid) out.push({ cid, filename: part.filename || '', size: part.body.size || 0, attachmentId: part.body.attachmentId });
    }
    if (Array.isArray(part.parts)) part.parts.forEach(walk);
  };
  walk(payload);
  return out;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const responder = (corpo: unknown) => new Response(JSON.stringify(corpo), {
    status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
  try {
    const auth = req.headers.get('Authorization');
    if (!auth) throw new Error('not_authenticated');
    const userClient = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user) throw new Error('not_authenticated');

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE);
    const { anexo_id, mensagem_id, inline } = await req.json();
    const podeVer = async (caixaId: string) => {
      const { data: canSee } = await userClient.rpc('email_caixa_visible', { _caixa_id: caixaId, _user_id: user.id });
      if (!canSee) throw new Error('forbidden');
    };

    // ── Imagens coladas no corpo (cid:) ──────────────────────────────────────
    if (mensagem_id && inline) {
      const { data: msg } = await admin.from('email_mensagens')
        .select(`id, gmail_message_id, ${SELECT_CAIXA}`).eq('id', mensagem_id).maybeSingle();
      if (!msg) throw new Error('mensagem não encontrada');
      const caixaId = (msg as any).thread.caixa_id;
      await podeVer(caixaId);
      const integ = (msg as any).thread.caixa?.integ;
      if (!msg.gmail_message_id || !integ) return responder({ success: true, imagens: {} });

      let tk: string | null = null;
      const token = async () => (tk ??= await ensureToken(admin, integ));
      const res = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${msg.gmail_message_id}?format=full`, {
        headers: { Authorization: `Bearer ${await token()}` },
      });
      const gm = await res.json();
      if (!res.ok) throw new Error('gmail_message_failed');

      const { data: anexos } = await admin.from('email_anexos')
        .select('id, filename, mime_type, size_bytes, gmail_attachment_id, storage_path').eq('mensagem_id', msg.id);
      const livres = [...((anexos || []) as AnexoLinha[])];
      const imagens: Record<string, string> = {};
      for (const p of partesInline(gm.payload)) {
        // Vários "image.png" na mesma mensagem: casa por nome + tamanho; nome sozinho é a reserva.
        let i = livres.findIndex(a => a.filename === p.filename && Number(a.size_bytes) === p.size);
        if (i < 0) i = livres.findIndex(a => a.filename === p.filename);
        if (i < 0) continue;
        const [anexo] = livres.splice(i, 1);
        try {
          imagens[p.cid] = await linkDoAnexo(admin, token, msg.gmail_message_id, caixaId, anexo, p.attachmentId);
        } catch { /* uma imagem que falha não derruba as outras */ }
      }
      return responder({ success: true, imagens });
    }

    // ── Botão do anexo ───────────────────────────────────────────────────────
    const { data: anexo } = await admin
      .from('email_anexos')
      .select(`*, mensagem:email_mensagens(gmail_message_id, ${SELECT_CAIXA})`)
      .eq('id', anexo_id)
      .maybeSingle();
    if (!anexo) throw new Error('anexo não encontrado');

    const caixaId = anexo.mensagem.thread.caixa_id;
    await podeVer(caixaId);
    const url = await linkDoAnexo(admin, () => ensureToken(admin, anexo.mensagem.thread.caixa.integ), anexo.mensagem.gmail_message_id, caixaId, anexo);
    return responder({ success: true, url });
  } catch (e) {
    return responder({ success: false, error: (e as Error).message });
  }
});
