/**
 * E-MAIL CURTO NA MOLDURA A — para avisos montados em código (Embaixadores, Portal da IES)
 * e para os modelos automáticos refeitos em blocos (limpeza de 24/12/2026).
 *
 * Não há HTML próprio aqui: tudo vira um `DocumentoEmail` e passa pelo `compilarDocumento`,
 * então topo, rodapé, botão teal e text/plain são os mesmos do construtor. Regras visuais:
 * pacote sites, `conhecimento/email.md` ("Moldura visual"): rótulo pequeno em caixa alta
 * na cor da marca, título 26px/800, texto 16px `#3D3541`. Corpo todo branco: nada de faixa colorida
 * de ponta a ponta (decisão do dono, 24/12/2026). Destaque = UM cartão só, o mesmo da citação da
 * newsletter (fundo `#FBF1F8`, faixa de 5px `#D24BA8` à esquerda, canto 12px); passos e números
 * podem ir num cartão branco de borda fina `#EEE6EE`.
 *
 * ⚠️ Arquivo do diretório FONTE ÚNICA (front + edge + vitest): TypeScript puro.
 */
import { compilarDocumento, gerarTextoSimples } from "./compile.ts";
import { escaparHtml as esc } from "./mergeTags.ts";
import { MARCAS, type MarcaEmail, type ProdutoEmail } from "./moldura.ts";
import { type Bloco, type DocumentoEmail, GLOBAIS_PADRAO, type Linha } from "./types.ts";

/** Cartão de destaque (igual à citação da newsletter de episódio) e cartão de borda fina. */
export const CARTAO = { fundo: "#fbf1f8", faixa: "#d24ba8", borda: "#eee6ee" };
const FONTE_CARTAO = "Arial, Helvetica, sans-serif";

let seq = 0;
const id = (p: string) => `${p}_${++seq}`;
const pad = (topo: number, baixo: number) => ({ topo, direita: 0, baixo, esquerda: 0 });

export function blocoRotulo(texto: string, marca: MarcaEmail = "ppgvet"): Bloco {
  return { id: id("rot"), tipo: "texto", props: { texto: texto.toUpperCase() },
    estilo: { corTexto: MARCAS[marca].rodape, tamanhoFonte: 12, pesoFonte: 800, padding: pad(0, 8) } };
}
export function blocoTitulo(texto: string, tamanho = 26): Bloco {
  return { id: id("tit"), tipo: "texto", props: { texto },
    estilo: { tamanhoFonte: tamanho, pesoFonte: 800, alturaLinha: 1.25, padding: pad(0, 16) } };
}
/** Parágrafo com HTML curto (aceita `<strong>`). Quem chama escapa o dado de fora. */
export function blocoParagrafo(html: string, o: { tamanho?: number; cor?: string; peso?: number; baixo?: number } = {}): Bloco {
  return { id: id("par"), tipo: "texto-composto", props: { html },
    estilo: { tamanhoFonte: o.tamanho ?? 16, corTexto: o.cor, pesoFonte: o.peso, padding: pad(0, o.baixo ?? 14) } };
}
export function blocoLista(itens: string[]): Bloco {
  return { id: id("lis"), tipo: "lista", props: { itens, ordenada: false }, estilo: { padding: pad(0, 14) } };
}
/** Botão sem cor: o compilador põe o teal da moldura e o canto de 12px. */
export function blocoBotao(texto: string, href: string): Bloco {
  return { id: id("bot"), tipo: "botao", props: { texto, href, alvo: "_blank" },
    estilo: { alinhamento: "left", pesoFonte: 700, padding: { topo: 14, direita: 26, baixo: 14, esquerda: 26 } } };
}
export function blocoEspaco(altura = 16): Bloco {
  return { id: id("esp"), tipo: "espacador", props: { altura } };
}

/**
 * Cartão de destaque com rótulo, título e parágrafos (HTML curto; dado de fora já escapado).
 * É um bloco HTML porque a faixa só à esquerda não existe no estilo de coluna do construtor.
 */
export function blocoCartao(c: { rotulo?: string; titulo?: string; paragrafos?: string[]; marca?: MarcaEmail }): Bloco {
  const t = (css: string, html: string) => `<div style="margin:0;font-family:${FONTE_CARTAO};color:#3d3541;${css}">${html}</div>`;
  const dentro = [
    c.rotulo ? t(`font-size:12px;font-weight:800;line-height:1.5;color:${MARCAS[c.marca ?? "ppgvet"].rodape};padding:0 0 6px;`, c.rotulo.toUpperCase()) : "",
    c.titulo ? t("font-size:22px;font-weight:800;line-height:1.3;padding:0 0 8px;", c.titulo) : "",
    ...(c.paragrafos ?? []).map((p, i, a) => t(`font-size:15px;line-height:1.55;padding:0 0 ${i === a.length - 1 ? 0 : 10}px;`, p)),
  ].join("");
  return { id: id("car"), tipo: "html", estilo: { padding: pad(4, 18) }, props: { html:
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${CARTAO.fundo};border-radius:12px;"><tr>`
    + `<td style="border-left:5px solid ${CARTAO.faixa};border-radius:12px;padding:18px 20px;">${dentro}</td></tr></table>` } };
}

/** Cartão branco de borda fina, para passos e números. Recebe HTML pronto. */
export function blocoCartaoBorda(html: string): Bloco {
  return { id: id("cab"), tipo: "html", estilo: { padding: pad(4, 18) }, props: { html:
    // Borda numa <div>: o reset do compilador põe border-collapse na tabela, e aí o canto não arredonda.
    `<div style="border:1px solid ${CARTAO.borda};border-radius:12px;padding:16px 12px;">${html}</div>` } };
}

/** Uma linha do miolo: sempre branca, com a margem lateral da moldura. */
export function linhaMiolo(blocos: Bloco[], o: { topo?: number; baixo?: number } = {}): Linha {
  return {
    id: id("lin"),
    estilo: { corFundo: "#ffffff", padding: { topo: o.topo ?? 0, direita: 32, baixo: o.baixo ?? 0, esquerda: 32 } },
    colunas: [{ id: id("col"), larguraPct: 100, blocos }],
  };
}

export interface OpcoesDocMoldura {
  nome: string;
  assunto?: string;
  preheader?: string;
  motivo: string;
  marca?: MarcaEmail;
  produto?: ProdutoEmail;
}

/** Documento com os globais da moldura: Arial (reserva da Montserrat), texto `#3D3541`. */
export function docNaMoldura(linhas: Linha[], o: OpcoesDocMoldura): DocumentoEmail {
  // Respiro de 32px entre o topo da moldura e o primeiro bloco.
  const [primeira, ...resto] = linhas;
  const abre = primeira
    ? [{ ...primeira, estilo: { ...primeira.estilo, padding: { ...primeira.estilo!.padding!, topo: Math.max(32, primeira.estilo?.padding?.topo ?? 0) } } }]
    : [];
  return {
    versao: 1, nome: o.nome, assunto: o.assunto, preheader: o.preheader,
    globais: { ...GLOBAIS_PADRAO, marca: o.marca ?? "ppgvet", produto: o.produto ?? "", motivo: o.motivo },
    linhas: [...abre, ...resto],
  };
}

export interface EmailCurto extends OpcoesDocMoldura {
  rotulo?: string;
  titulo: string;
  /** HTML curto por parágrafo (aceita `<strong>`); dado de fora já escapado. */
  paragrafos: string[];
  botao?: { texto: string; href: string };
  /** Validade, "se não foi você" etc. Texto puro. */
  nota?: string;
}

/**
 * Aviso transacional curto (link de acesso, nova senha). O endereço do botão também sai
 * por extenso embaixo dele, para copiar quando o botão não abre.
 */
export function emailCurtoNaMoldura(e: EmailCurto): { html: string; texto: string } {
  const blocos: Bloco[] = [];
  if (e.rotulo) blocos.push(blocoRotulo(e.rotulo, e.marca));
  blocos.push(blocoTitulo(e.titulo));
  for (const p of e.paragrafos) blocos.push(blocoParagrafo(p));
  if (e.botao) {
    blocos.push(blocoEspaco(4), blocoBotao(e.botao.texto, e.botao.href), blocoEspaco(14));
    blocos.push(blocoParagrafo(
      // Endereço em texto, sem <a>: link com a URL crua como texto é o que a regra de
      // acessibilidade da Resend proíbe; aqui ele só serve para copiar.
      `Se o botão não abrir, copie este endereço no navegador:<br /><span style="color:${MARCAS[e.marca ?? "ppgvet"].rodape};word-break:break-all;">${esc(e.botao.href)}</span>`,
      { tamanho: 13 },
    ));
  }
  if (e.nota) blocos.push(blocoParagrafo(esc(e.nota), { tamanho: 13 }));
  const doc = docNaMoldura([linhaMiolo(blocos, { baixo: 8 })], e);
  const opcoes = { uso: "transacional" as const };
  return { html: compilarDocumento(doc, opcoes).html, texto: gerarTextoSimples(doc, opcoes) };
}
