type ModeloWebhook = {
  assunto: string;
  corpoHtml: string;
  corpoTexto: string | null;
  variaveis: Record<string, string>;
  /** Sem valor e sem fallback: true = sai em branco; false/ausente = barra (webhook). */
  semValorEmBranco?: boolean;
};

/**
 * `{{nome}}` ou `{{nome | fallback:"texto"}}`. A 2ª forma é a que o editor/IA de modelos
 * escreve (no HTML as aspas viram `&quot;`); até 02/10/2026 o envio automático não a
 * reconhecia e barrava TODO contato com "variavel_ausente" — duas vezes: o disparo de
 * Cannabis (28/09) e o "Email para todos da ESCOLA 9:45" (02/10). Sem valor, entra o texto
 * do fallback. Grupos: 1 = nome, 2 = fallback entre aspas, 3 = fallback entre `&quot;`.
 */
export const VARIAVEL_MODELO = /\{\{\s*([\w.]+)\s*(?:\|\s*fallback:\s*(?:"([^"<>{}]*)"|&quot;((?:(?!&quot;)[^<>{}])*)&quot;))?\s*\}\}/g;

/**
 * CSS fecha `@media{.x{…}}` com "}}", que não é variável: em 28/12/2026 isso barrou a cadência inteira
 * como "variavel_ausente". Variável dentro de `<style>` continua proibida em `renderizarEmailWebhook`.
 */
export const semEstilo = (html: string): string => html.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");

function escaparHtml(valor: string): string {
  return valor.replace(/[&<>"']/g, (caractere) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[caractere]!);
}

function decodificarEntidadesDeUrl(valor: string): string {
  return valor.replace(/&(#x[0-9a-f]+|#[0-9]+|colon|Tab|NewLine|amp);?/gi, (entidade, nome: string) => {
    if (nome.startsWith("#")) {
      const hexadecimal = nome[1].toLowerCase() === "x";
      const codigo = Number.parseInt(nome.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
      return codigo > 0 && codigo <= 0x10ffff ? String.fromCodePoint(codigo) : "";
    }
    return ({ colon: ":", tab: "\t", newline: "\n", amp: "&" })[nome.toLowerCase()] ?? entidade;
  });
}

/** Dados de formulários são texto, nunca HTML autorizado pelo editor do modelo. */
export function renderizarEmailWebhook(modelo: ModeloWebhook) {
  for (const [bloco] of modelo.corpoHtml.matchAll(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi)) {
    if (bloco.includes("{{")) throw new Error("Variáveis não podem preencher scripts ou estilos.");
  }
  // O editor usa atributos entre aspas. HTML legado continua válido, mas uma
  // variável externa não pode construir tags, eventos ou atributos sem aspas.
  // `>` dentro de alt/title não encerra a tag: só o delimitador fora das aspas.
  for (const [tag] of modelo.corpoHtml.matchAll(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
    const semAtributosDeTexto = tag.replace(/\b(?:href|src|alt|title)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
    if (/\{\{/.test(semAtributosDeTexto)) {
      throw new Error("Use variáveis no texto ou em links e imagens entre aspas.");
    }
  }
  function renderizar(fonte: string, html: boolean, permitirDescadastro: boolean): string {
    const resultado = fonte.replace(VARIAVEL_MODELO, (_token, nome: string, fbAspas?: string, fbEntidade?: string) => {
      if (nome === "descadastro_url" && permitirDescadastro) return "{{descadastro_url}}";
      if (nome === "descadastro_url") throw new Error("O modelo contém uma variável sem valor.");
      const valor = Object.hasOwn(modelo.variaveis, nome) && typeof modelo.variaveis[nome] === "string" ? modelo.variaveis[nome] : "";
      if (valor.trim()) return html ? escaparHtml(valor) : valor;
      // O fallback é texto do próprio modelo: entre aspas é texto puro; entre `&quot;` já
      // está codificado como HTML (e não aceita `<`, `>` nem chaves).
      if (fbAspas !== undefined) return html ? escaparHtml(fbAspas) : fbAspas;
      if (fbEntidade !== undefined) return fbEntidade;
      if (modelo.semValorEmBranco) return "";
      throw new Error("O modelo contém uma variável sem valor.");
    });
    const semDescadastro = permitirDescadastro ? resultado.replaceAll("{{descadastro_url}}", "") : resultado;
    if (/\{\{|\}\}|\{webhook=/i.test(html ? semEstilo(semDescadastro) : semDescadastro)) {
      throw new Error("O modelo contém uma variável que não foi resolvida.");
    }
    return resultado;
  }

  const assunto = renderizar(modelo.assunto, false, false);
  const corpoHtml = renderizar(modelo.corpoHtml, true, true);
  const corpoTexto = modelo.corpoTexto == null ? null : renderizar(modelo.corpoTexto, false, true);
  if (!assunto.trim() || /[\r\n]/.test(assunto) || !corpoHtml.trim()) {
    throw new Error("O modelo precisa de assunto válido e conteúdo.");
  }
  // Escapar aspas protege atributos, mas não muda o protocolo de uma URL dinâmica.
  for (const atributo of corpoHtml.matchAll(/\b(?:href|src|action|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const valor = [...decodificarEntidadesDeUrl(atributo[1] ?? atributo[2] ?? atributo[3])]
      .filter((caractere) => caractere.charCodeAt(0) > 32 && caractere.charCodeAt(0) !== 127).join("");
    if (/^(?:javascript|vbscript|data|file):/i.test(valor)) {
      throw new Error("O modelo contém um endereço de link ou imagem inválido.");
    }
  }
  return { assunto, corpoHtml, corpoTexto };
}

/**
 * Envio AUTOMÁTICO de modelo ao contato — webhook (11/09/2026) e fluxo de automação
 * (28/09/2026). Os dois recebem o mesmo tratamento: modelo ativo obrigatório, variáveis
 * escapadas, só remetente de disparo verificado, clique rastreado e descadastro visível.
 * Origem nova que mande modelo sozinha deve entrar AQUI, não num `=== "webhook"` a mais —
 * foi o que entrou em 02/10/2026: as automações de funil (CRM V2) e do SAC 2.0.
 */
export function contextoDeAutomacao(contexto: string | undefined): boolean {
  return contexto === "webhook" || contexto === "fluxo"
    || contexto === "automacao_crm" || contexto === "automacao_sac";
}

/**
 * Fluxo de automação e automações de funil/SAC (05/10/2026): variável sem valor sai EM
 * BRANCO (ou com o texto padrão do modelo) e nunca barra o envio. Quem decide quem recebe é
 * o fluxo — a trava "faltou variável" (criada junto com o e-mail do webhook, em 11/09, sem
 * ninguém pedir) segurou o 1º e-mail de uma cadência só porque o contato não tinha curso.
 * Pedido do usuário: "se está sendo chamado pra um fluxo de automação, só tem que respeitar
 * as regras do fluxo de automação". O webhook continua barrando.
 */
export function variavelSemValorSaiEmBranco(contexto: string | undefined): boolean {
  return contextoDeAutomacao(contexto) && contexto !== "webhook";
}

/**
 * Vale descadastro, preferência, limite e trava? No envio automático, SIM por padrão. Só escapa o aviso que a pessoa
 * espera (inscrição, pagamento, TCC): modelo transacional E liberado no banco (`email_templates.aviso_liberado`, 29/12/2026).
 * Antes bastava marcar o modelo como "transacional" para um disparo furar todas as regras. Fluxo é disparo: nunca escapa.
 */
export function emailEhMarketing(contexto: string | undefined, usoModelo: string | null, avisoLiberado = false) {
  if (contexto === "campanha" || contexto === "fluxo") return true;
  return contextoDeAutomacao(contexto) && !(usoModelo === "transacional" && avisoLiberado);
}
