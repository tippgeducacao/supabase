// acesso: publico — lápide: responde 410 a qualquer chamada e não lê nem grava nada.
// ⚠️ APOSENTADA EM 08/12/2026. Buscava os alunos ativos do EDUQ no n8n
// (auto.ppgeducacao.site/webhook/busca-alunos-ativos-eduq) e gravava em alunos_ativos_cache
// com a chave de serviço. Rodava pelo cron `sync-alunos-ativos-6x-dia`.
//
// Por que virou lápide (pedido do Rafael em 08/12: tirar o n8n do sistema):
// - o n8n parou em 08/10 e a VPS dele foi excluída em 14/10. Desde então o cron levava,
//   6 vezes por dia, 404 "The workflow must be active" — calado;
// - auto.ppgeducacao.site hoje é OUTRO n8n, o do Agente SDR (instância nova do Gustavo, 12/11,
//   na nossa VPS), que não tem esse fluxo. Em 19/10, antes dele, o domínio chegou a responder
//   com o certificado de outra empresa. E a versão antiga respondia a qualquer um, sem
//   credencial, indo bater lá.
// O cron saiu na migration 20261208231837_fin_retira_n8n_eduq.sql. alunos_ativos_cache FICA como
// histórico congelado em 08/10: crm_aluno_recontato_e_aluno ainda a consulta como um dos
// sinais de "este contato é aluno" no CRM (recontato e espelhamento).
//
// O arquivo FICA no repositório de propósito: a versão antiga só existia no servidor (o código
// saiu do repo em 22/05, commit 96879214b), e o deploy-edges.yml só troca as funções que
// existem aqui — sem esta pasta, a versão antiga continuaria no ar e chamável por qualquer um.
// O código original está no histórico do git (96879214b^).
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve((req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  // Chamada residual aparece no log em vez de sumir calada.
  console.warn('[sync-alunos-ativos] chamada a edge aposentada', {
    method: req.method,
    ua: req.headers.get('user-agent'),
  });
  return new Response(
    JSON.stringify({ error: 'Função aposentada em 08/12/2026: a fonte (n8n) foi desligada.' }),
    { status: 410, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
  );
});
