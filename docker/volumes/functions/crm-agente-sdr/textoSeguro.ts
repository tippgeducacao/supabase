// Texto que sai do agente nunca leva meio emoji (08/12/2026).
//
// O caso: os leads de final 5190 e 8822 ficaram sem resposta da IA em TODA rodada. A Anthropic recusava o
// pedido: "HTTP 400: The request body is not valid JSON: unexpected end of hex escape". O bloco "perguntas já
// feitas" do prompt (perguntasRecentes.ts) junta as respostas do lead e cortava em 159 caracteres com
// `s.slice(0, n - 1)`. O slice conta unidades UTF-16 e um emoji ocupa duas: nos dois leads havia um emoji
// exatamente nas posições 158 e 159, e sobrou só a primeira metade (um "surrogate" solto). O JSON.stringify
// escreve essa metade como `\ud83d`, e o servidor do modelo não aceita a sequência incompleta. O Postgres
// também recusa (jsonb), então o mesmo corte num evento de telemetria perdia o evento.
//
// A correção tem dois lados:
// - `cortar`: todo corte de texto livre (fala do lead, anotação do vendedor, texto do modelo, erro) passa por
//   aqui e nunca termina no meio de um par.
// - `jsonBemFormado`: a saída para o modelo é serializada por aqui; metade solta que venha de qualquer outro
//   lugar (banco, webhook, ferramenta) é retirada antes de sair. A rodada não morre por causa de um caractere.
//
// Trava: textoSeguro.test.ts (reproduz o caso e reprova corte por tamanho com `.slice(0, …)` fora da lista liberada).

const ALTO_SOLTO_OU_BAIXO_SOLTO = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

const ehMetadeAlta = (codigo: number) => codigo >= 0xd800 && codigo <= 0xdbff;

/** O texto sem metades soltas de emoji (surrogates sem par). Texto bem formado volta igual. */
export function bemFormado(texto: string): string {
  return texto.replace(ALTO_SOLTO_OU_BAIXO_SOLTO, '');
}

/** Os primeiros `max` caracteres, sem terminar no meio de um emoji: se o corte cair entre as duas metades, o emoji inteiro sai. */
export function cortar(texto: string, max: number): string {
  if (texto.length <= max) return texto;
  if (max <= 0) return '';
  return texto.slice(0, ehMetadeAlta(texto.charCodeAt(max - 1)) ? max - 1 : max);
}

/** JSON do pedido ao modelo: todo texto vai bem formado, venha de onde vier. */
export function jsonBemFormado(valor: unknown): string {
  return JSON.stringify(valor, (_chave, v) => (typeof v === 'string' ? bemFormado(v) : v));
}
