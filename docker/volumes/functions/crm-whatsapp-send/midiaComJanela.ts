/**
 * Mídia grande pela linha Web termina em segundo plano (15/12/2026).
 *
 * Os PDFs de apresentação das pós (`materiais-comerciais/pos_*.pdf`) têm 20 a 31 MB. A Uazapi só responde
 * depois de baixar o arquivo, cifrar e subir ao WhatsApp: o `pos_fitoterapia.pdf` (25,75 MB) da Flávia levou
 * 63 s em 15/12 (chamada às 17:11:24, saiu às 17:12:27 e o lead leu). O adapter desistia aos 20 s: a tela
 * dizia «tempo esgotado», a mensagem saía mesmo assim e NÃO ficava gravada no chat; quem reenviava mandava
 * em dobro. Em 30 dias, 23 chamadas pararam exatamente nos 20 s.
 *
 * Esperar na mesma requisição não resolve: o Kong corta em ~60 s. Então a Uazapi ganha até
 * `PRAZO_MIDIA_UAZAPI_MS`, quem chamou espera só a janela, e o resto do envio (com a gravação da mensagem)
 * continua depois da resposta (`EdgeRuntime.waitUntil`). Esperar rede não gasta CPU do worker.
 */

/** Quanto a Uazapi pode levar para mandar uma mídia (download + cifra + upload ao WhatsApp). */
export const PRAZO_MIDIA_UAZAPI_MS = 150_000;
/** Quanto o chamador espera hoje pela mídia: a resposta para fila, automação e edges não muda. */
export const JANELA_MIDIA_MS = 20_000;
/** A tela de anexo aceita "em andamento" e espera um pouco mais pela confirmação (bem abaixo dos ~60 s do Kong). */
export const JANELA_MIDIA_TELA_MS = 25_000;

export type Corrida<T> = { pronto: true; valor: T } | { pronto: false };

/** Trabalho que continua depois da resposta; sem o runtime (teste), a promessa segue sozinha. */
export function emSegundoPlano(trabalho: Promise<unknown>): void {
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  runtime?.waitUntil?.(trabalho);
}

/**
 * Espera `envio` até `janelaMs`. Ficou pronto: devolve o resultado e quem chamou grava como sempre.
 * Passou da janela: NÃO cancela o envio, agenda `gravar(resultado)` para quando ele terminar e devolve
 * `{ pronto: false }`. Falha dentro da janela sobe para quem chamou (o tratamento de hoje); falha depois
 * dela só vai para o log, porque ninguém mais espera a resposta.
 */
export async function midiaComJanela<T>(opts: {
  envio: Promise<T>;
  janelaMs: number;
  gravar: (resultado: T) => Promise<unknown>;
  rotulo: string;
  segundoPlano?: (trabalho: Promise<unknown>) => void;
}): Promise<Corrida<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<{ pronto: false }>((resolve) => {
    timer = setTimeout(() => resolve({ pronto: false }), opts.janelaMs);
  });
  try {
    const corrida = await Promise.race([
      opts.envio.then((valor) => ({ pronto: true as const, valor })),
      limite,
    ]);
    if (!corrida.pronto) {
      const resto = opts.envio
        .then((valor) => opts.gravar(valor))
        .catch((e) => {
          console.error(`[crm-whatsapp-send] ${opts.rotulo}: envio em segundo plano falhou:`, (e as Error)?.name, (e as Error)?.message);
        });
      (opts.segundoPlano ?? emSegundoPlano)(resto);
    }
    return corrida;
  } finally {
    clearTimeout(timer);
  }
}
