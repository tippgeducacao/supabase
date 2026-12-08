// Texto que sai do agente nunca leva meio emoji (08/12/2026).
//
// O caso: o lead de final 5190 ficou sem resposta da IA em TODA rodada. A Anthropic recusava o pedido:
// "HTTP 400: The request body is not valid JSON: unexpected end of hex escape". Uma fala antiga dele tinha um
// emoji nas posições 159 e 160; a ficha guardava a fala cortada com `.slice(0, 160)`, que conta unidades
// UTF-16 e deixou só a primeira metade do emoji (um "surrogate" solto). O JSON.stringify escreve essa metade
// como `\ud83d`, e o servidor do modelo não aceita a sequência incompleta. O Postgres também recusa (jsonb),
// então o mesmo corte num evento de telemetria perdia o evento.
//
// A correção tem dois lados:
// - `cortar`: todo corte de texto livre (fala do lead, anotação do vendedor, texto do modelo, erro) passa por
//   aqui e nunca termina no meio de um par.
// - `jsonBemFormado`: a saída para o modelo é serializada por aqui; metade solta que venha de qualquer outro
//   lugar (banco, webhook, ferramenta) é retirada antes de sair. A rodada não morre por causa de um caractere.
//
// Trava: textoSeguro.test.ts (inclui a lista dos cortes por número que ainda podem usar `.slice(0, N)`).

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
