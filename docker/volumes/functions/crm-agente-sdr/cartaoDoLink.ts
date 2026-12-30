// O link dos nossos sites vai como imagem grande com botão, não como texto (30/12/2026, pedido do Gustavo).
//
// A prévia que o WhatsApp mostra do link mandado pela API sai pequena e borrada, mesmo com a imagem do site boa. Testado
// no número dele: imagem no cabeçalho + botão que abre o site ("com botão ficou bom").
//
// O texto da conversa não muda: o histórico da IA e o chat continuam com o endereço escrito, porque é por ele que se sabe
// que o link já foi mandado. Número que não aceita botão (WhatsApp Web) ou recusa da Meta: vai o texto de antes.

type Site = { endereco: RegExp; imagem: string; botao: string };
// A ordem importa: a Escola mora dentro do endereço da Academy.
const SITES: Site[] = [
  { endereco: /^https:\/\/centraldetalentos\.ppgvet\.com\.br\/?$/i, botao: 'Ver vagas',
    imagem: 'https://centraldetalentos.ppgvet.com.br/og/central-de-talentos-v2.png' },
  { endereco: /^https:\/\/academy\.ppgvet\.com\.br\/escola(?:[/?#]\S*)?$/i, botao: 'Entrar na Escola',
    imagem: 'https://academy.ppgvet.com.br/escola/og/home.jpg?v=5' },
  { endereco: /^https:\/\/academy\.ppgvet\.com\.br\/?$/i, botao: 'Ver cursos',
    imagem: 'https://academy.ppgvet.com.br/previa/ppgvet-academy-v3.jpg' },
];
const siteDe = (link: string) => SITES.find((s) => s.endereco.test(link));
/** Limite da Meta para o texto do cartão. */
const LIMITE_DO_CORPO = 1024;

/** O pedido do cartão ao crm-whatsapp-send, ou null quando o texto não é "frase: link" de um site nosso. */
export function cartaoDoLink(texto: string): Record<string, unknown> | null {
  const m = String(texto ?? '').trim().match(/^([\s\S]*:)\s+(https:\/\/\S+)$/);
  const site = m && siteDe(m[2]);
  if (!m || !site || m[1].length > LIMITE_DO_CORPO || /https?:\/\//i.test(m[1])) return null;
  return {
    tipo: 'interactive', interactive_tipo: 'cta_url', conteudo: m[1],
    interactive_url: m[2], interactive_url_botao: site.botao, interactive_imagem: site.imagem,
  };
}

/** Uma mensagem a enviar: os balões de texto e, quando dá, o cartão que vai no lugar deles. */
export type Balao = { textos: string[]; cartao: Record<string, unknown> | null };

/** Junta "a Central de Talentos…:" com o link do balão seguinte. O resto segue como estava. */
export function comCartoes(baloes: string[]): Balao[] {
  const saida: Balao[] = [];
  for (let i = 0; i < baloes.length; i++) {
    const par = i + 1 < baloes.length && siteDe(baloes[i + 1].trim()) ? cartaoDoLink(`${baloes[i]}\n\n${baloes[i + 1]}`) : null;
    if (par) saida.push({ textos: [baloes[i], baloes[++i]], cartao: par });
    else saida.push({ textos: [baloes[i]], cartao: cartaoDoLink(baloes[i]) });
  }
  return saida;
}

/** O envio foi RECUSADO (4xx: nada saiu)? Só então o texto vai no lugar; sem resposta, repetir mandaria em dobro. */
export const foiRecusado = (status: number): boolean => status >= 400 && status < 500;
