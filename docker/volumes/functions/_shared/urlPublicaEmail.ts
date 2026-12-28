/**
 * Links de abertura/descadastro podem usar o domínio de envio sem trocar a URL
 * do Supabase usada por Auth, Storage e consultas internas. O domínio dedicado
 * precisa encaminhar as rotas públicas de e-mail antes de ativar a variável.
 */
export function urlPublicaEmail(lerEnv: (chave: string) => string | undefined): string {
  for (const chave of ["EMAIL_PUBLIC_URL", "SUPABASE_PUBLIC_URL", "PUBLIC_SUPABASE_URL", "SUPABASE_URL"]) {
    const valor = lerEnv(chave)?.trim();
    if (valor) return valor.replace(/\/+$/, "");
  }
  throw new Error("URL pública de e-mail não configurada.");
}

const IMAGENS_DO_STORAGE = /https:\/\/api\.ppgeducacao\.site\/storage\/v1\/object\/public\/email-imagens\/(?=[\w.-]+(?:\/[\w.-]+)*["')?])/g;

/**
 * Imagem do modelo sai pelo domínio de envio (`<EMAIL_PUBLIC_URL>/imagens/…`, rota do proxy em
 * infra/email-publico), e não pelo endereço do Storage. Só com o domínio dedicado configurado: sem ele a
 * rota não existe. Nome de arquivo fora do comum fica como está.
 */
export function imagensPeloDominioPublico(html: string, lerEnv: (chave: string) => string | undefined): string {
  const base = lerEnv("EMAIL_PUBLIC_URL")?.trim().replace(/\/+$/, "");
  return base ? html.replace(IMAGENS_DO_STORAGE, `${base}/imagens/`) : html;
}
