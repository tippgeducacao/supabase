/**
 * Links de abertura/descadastro podem usar o domínio de envio sem trocar a URL
 * do Supabase usada por Auth, Storage e consultas internas. O domínio dedicado
 * precisa encaminhar as rotas públicas de e-mail antes de ativar a variável.
 */
/**
 * Domínio de envio com base própria para os links de clique, abertura e descadastro (02/12/2026):
 * a newsletter do blog sai de blog@news.ppgvet.com.br e leva esses links pelo blog
 * (rota /email/functions/v1/* do blogppgvet, que repassa só as três funções), porque o
 * email.ppgeducacao.com está com reputação baixa no Gmail e derrubava o e-mail no spam.
 */
const BASE_POR_DOMINIO: Record<string, string> = {
  "news.ppgvet.com.br": "https://blog.ppgvet.com.br/email",
};

export function urlPublicaEmail(lerEnv: (chave: string) => string | undefined, remetente?: string | null): string {
  const dominio = remetente?.split("@")[1]?.trim().toLowerCase();
  if (dominio && BASE_POR_DOMINIO[dominio]) return BASE_POR_DOMINIO[dominio];
  for (const chave of ["EMAIL_PUBLIC_URL", "SUPABASE_PUBLIC_URL", "PUBLIC_SUPABASE_URL", "SUPABASE_URL"]) {
    const valor = lerEnv(chave)?.trim();
    if (valor) return valor.replace(/\/+$/, "");
  }
  throw new Error("URL pública de e-mail não configurada.");
}
