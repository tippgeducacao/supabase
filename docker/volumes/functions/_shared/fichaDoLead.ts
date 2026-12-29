// Quem é o lead: UMA regra para o vendedor e para a IA (29/12/2026).
//
// Os fatos vêm de `crm_ficha_montar` (migration 20261230133000), com fonte e data. Aqui se decide qual vale quando duas
// fontes falam do mesmo assunto. Quem usa: o bloco "O que já sabemos" (src/components/vendedor/linhasDaFicha.ts), a aba
// Jornada do Contato 360 (jornadaLead.ts) e a IA do WhatsApp (crm-agente-sdr/fichaDoLead.ts). Mudou a ordem aqui, muda em
// todas. Regra: docs/CRM Comercial.md → "Ficha única do lead".
//
// Ordem de quem vale:
//   Graduação e conclusão: contou à IA · escreveu na conversa · contou no Instagram · formulário
//   Onde trabalha e objetivo: última reunião · contou à IA · escreveu na conversa · cadastro
//   Pós de interesse: a mais nova entre proposta e reunião · memória da IA · cadastro
//   O que trava: motivo e objeção da última reunião · fala na conversa · contagem da IA
// Entre duas falas do lead que se contradizem vale a mais nova, e reunião velha perde para a conversa de agora.

export type FichaDoLead = {
  coleta?: { graduacao?: string; graduacao_concluida?: string; tempo_formacao?: string | null; area_atuacao?: string;
    atua_na_area?: string; possui_pos?: string; qual_pos?: string; atualizado_em?: string };
  profissao_formulario?: string;
  objetivo?: string;
  situacao_trabalho?: string;
  objecoes?: Record<string, number>;
  parcela_desejada?: string;
  cronograma_enviado_em?: string;
  reunioes_anteriores?: { status?: string; resultado?: string | null; data?: string }[];
  nota?: { perfil?: string; interesse?: number };
  ultimo_vendedor?: { nome?: string; em?: string };
  cadastro?: { criado_em?: string; tempo_formacao?: string; local_trabalho?: string; curso_interesse?: string; curso_ia?: string;
    /** Aluno ou contato de empresa: não há venda de pós a fazer. */
    sem_venda?: boolean;
    /** `leads.area_interesse` guarda a formação, e não uma área de interesse. */
    area_e_formacao?: boolean };
  extraido?: FichaTiradaDaConversa | null;
  instagram?: { situacao?: string; area?: string; data_formacao?: string; em?: string };
  reunioes?: ReuniaoDaFicha[];
  proposta?: PropostaDaFicha;
  material?: { material?: string; canal?: string; em?: string };
};

export type ReuniaoDaFicha = {
  data?: string;
  pos?: string;
  status?: string;
  resultado?: string | null;
  vendedor?: string | null;
  objecoes?: string;
  /** `agendamentos.motivo_nao_compra`: o motivo principal que o vendedor escolheu (12 opções desde 22/12/2026). */
  motivo?: string;
  resumo?: string;
  objetivo?: string;
  local_trabalho?: string;
  proposta?: string;
  valor_final?: number;
  parcelas?: number;
  valor_parcela?: number;
};

export type PropostaDaFicha = {
  emitida_em?: string;
  pos?: string;
  valor_final?: number;
  validade_em?: string;
  valor_integral?: number;
  bolsa?: number;
  parcelas?: number;
  valor_parcela?: number;
};

/** Um dado que a leitura da conversa achou, com a fala do lead que o prova. */
export type ValorTirado = { valor?: string; trecho?: string; /** O dia em que ele disse. Falta quando o trecho é curto demais ("Sim"). */ em?: string };
export type CampoTirado =
  | "graduacao" | "situacao_graduacao" | "previsao_conclusao" | "onde_trabalha" | "area_atuacao"
  | "atua_na_area" | "possui_pos" | "qual_pos" | "objetivo" | "parcela_que_cabe" | "quem_decide" | "quando_comecar";
/** O que o lead já escreveu no WhatsApp e ninguém salvou: lido pela IA (edge `crm-ficha-extracao`). */
export type FichaTiradaDaConversa = {
  /** Quando o robô LEU. Não é a data da fala: na carga de 10/12 a conversa era, na mediana, 50 dias mais velha. */
  em?: string;
  /** A última fala que ele leu: o dado sem data própria foi dito até este dia. */
  fala_em?: string;
  campos?: Partial<Record<CampoTirado, ValorTirado>>;
  objecoes?: { objecao?: string; trecho?: string; em?: string }[];
};

/** O que a regra precisa saber. A Jornada já tem este formato; a ficha vira ele em `dadosDaFicha`. */
export type DadosDoLead = {
  lead: { curso_interesse?: string; profissao?: string; tempo_formacao?: string; local_trabalho?: string };
  ficha?: FichaDoLead;
  /** Só preenche o que está vazio ou o que a própria pessoa corrigiu depois. */
  extraido?: FichaTiradaDaConversa | null;
  elegibilidade?: { decisao?: string };
  reunioes?: ReuniaoDaFicha[];
  proposta?: PropostaDaFicha;
};

/** `valor: null` = o sistema não tem esse dado: a Jornada escreve "Não sabemos".
 *  `fonte` = de onde veio e quando, em poucas palavras. `de` = a mesma coisa por extenso, com a fala do lead.
 *  `daConversa` = ninguém registrou; a leitura da conversa achou o lead dizendo isso (a tela marca). */
export type LinhaDeFato = { campo: string; valor: string | null; fonte?: string; de?: string; daConversa?: boolean };

export const dadosDaFicha = (f: FichaDoLead): DadosDoLead => ({
  lead: { ...f.cadastro, profissao: f.profissao_formulario },
  ficha: f, extraido: f.extraido, reunioes: f.reunioes, proposta: f.proposta,
});

// ───────────────────────── formatação ─────────────────────────

const FUSO = "America/Sao_Paulo";
export const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** Uma linha, até `max` letras, sem terminar no meio de um emoji (o pedido ao modelo é recusado com meio emoji). */
export const limpo = (v: unknown, max = 240) =>
  String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Texto que alguém digitou só para passar do campo obrigatório ("." ou "-") não é informação. */
export const textoUtil = (v: unknown): string => {
  const t = limpo(v);
  return (t.match(/[\p{L}\p{N}]/gu) ?? []).length >= 2 ? t : "";
};

export const dataValida = (iso?: string | null): Date | null => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** O dia no calendário de São Paulo, `yyyy-MM-dd`: para comparar dias sem cair no fuso do navegador. */
export function diaSP(iso?: string | null): string {
  const d = dataValida(iso);
  if (!d) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: FUSO, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "24/08"; com o ano ("24/08/25") quando não é o ano corrente. */
export function dia(iso?: string | null, agora: Date = new Date()): string {
  const d = dataValida(iso);
  if (!d) return "";
  const mesmoAno = diaSP(iso).slice(0, 4) === diaSP(agora.toISOString()).slice(0, 4);
  return d.toLocaleDateString("pt-BR", {
    timeZone: FUSO, day: "2-digit", month: "2-digit", ...(mesmoAno ? {} : { year: "2-digit" }),
  });
}

/** R$ sempre com 2 casas (regra 5 do CLAUDE.md). */
export const reais = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ");
export const porcento = (v: number) => `${v.toFixed(2).replace(".", ",")}%`;
export const plural = (q: number, um: string, varios: string) => `${q} ${q === 1 ? um : varios}`;

/** Tira o prefixo do agendamento: "PÓS | SANIDADE AVÍCOLA" → "SANIDADE AVÍCOLA". */
export const nomeDaPos = (pos?: string) => limpo(pos).replace(/^p[óo]s\s*\|\s*/i, "");
const MINUSCULAS = new Set(["de", "da", "do", "das", "dos", "e", "em", "com", "a", "o", "para", "no", "na"]);
/** "SANIDADE AVÍCOLA" → "Sanidade Avícola": o nome da pós vem em maiúsculas do agendamento. */
export const posNatural = (pos: string) =>
  pos === pos.toUpperCase()
    ? pos.toLowerCase().split(" ").map((p, i) => (p === "mba" ? "MBA" : i > 0 && MINUSCULAS.has(p) ? p : maiuscula(p))).join(" ")
    : pos;

// ───────────────────────── reuniões ─────────────────────────

const COMPARECEU = new Set(["compareceu_nao_comprou", "comprou", "reuniao_desqualificada"]);
export const compareceu = (r: ReuniaoDaFicha) => COMPARECEU.has(r.resultado ?? "");
export const faltou = (r: ReuniaoDaFicha) => r.resultado === "nao_compareceu";
export const cancelada = (r: ReuniaoDaFicha) => r.status === "cancelado" || r.status === "remarcado";
/** Da mais antiga para a mais nova. */
export const emOrdem = <R extends ReuniaoDaFicha>(reunioes?: R[]): R[] =>
  [...(reunioes ?? [])].sort((a, b) => String(a.data ?? "").localeCompare(String(b.data ?? "")));
const daMaisNova = (d: DadosDoLead) => emOrdem(d.reunioes).reverse();
const ultimaSemCompra = (d: DadosDoLead) => {
  const ultima = daMaisNova(d).find(compareceu);
  return ultima?.resultado === "compareceu_nao_comprou" ? ultima : undefined;
};

/** Rótulo do motivo na tela (os mesmos 12 do MarcarNaoComprouDialog). */
export const MOTIVO_NAO_COMPRA: Record<string, string> = {
  achou_caro: "Achou caro",
  sem_orcamento: "Sem orçamento",
  forma_pagamento: "Forma de pagamento",
  decisor: "Precisa falar com quem decide",
  empresa_custeio: "Depende de a empresa custear",
  falta_tempo: "Falta de tempo",
  nao_e_momento: "Não é o momento",
  conteudo_formato: "Conteúdo ou formato",
  comparando: "Comparando com outras opções",
  precisa_pensar: "Precisa pensar",
  so_conhecer: "Só queria conhecer",
  outros: "Outros",
};

// ───────────────────────── de onde veio cada dado ─────────────────────────

const comDia = (texto: string, iso: string | null | undefined, agora: Date, ligacao = " · ") => {
  const quando = dia(iso, agora);
  return quando ? `${texto}${ligacao}${quando}` : texto;
};
const fonteIa = (d: DadosDoLead, agora: Date) => comDia("contou à IA", d.ficha?.coleta?.atualizado_em, agora);
/** `datas`: o dia de cada fala usada na linha. Sem nenhuma, só dá para dizer até quando ele falou. */
function fonteConversa(d: DadosDoLead, agora: Date, ...datas: (string | undefined)[]): string {
  const dias = datas.filter((x): x is string => Boolean(dataValida(x))).sort();
  if (!dias.length) return comDia("escreveu no WhatsApp", d.extraido?.fala_em, agora, " até ");
  const [de, ate] = [dia(dias[0], agora), dia(dias[dias.length - 1], agora)];
  return `escreveu no WhatsApp ${de === ate ? `em ${ate}` : `entre ${de} e ${ate}`}`;
}
const fonteReuniao = (r: ReuniaoDaFicha, agora: Date) => comDia("reunião", r.data, agora, " de ");
/** Quem agenda, a IA e o pós-reunião gravam nestes campos: a origem diz a reunião, sem atribuir a alguém. */
const registradoNaReuniao = (r: ReuniaoDaFicha, agora: Date) => `Registrado na ${fonteReuniao(r, agora)}.`;

const tirado = (d: DadosDoLead, campo: CampoTirado) => {
  const c = d.extraido?.campos?.[campo];
  const valor = limpo(c?.valor, 300);
  return valor ? { valor, trecho: limpo(c?.trecho, 200), em: c?.em } : null;
};
/** A prova que acompanha todo dado tirado da conversa: a fala do lead, entre aspas. */
const prova = (...trechos: (string | undefined)[]) => {
  const falas = [...new Set(trechos.map((t) => limpo(t, 200)).filter(Boolean))];
  return falas.length ? `O lead escreveu: ${falas.map((f) => `"${f}"`).join(" · ")}.` : "";
};

const DIA_MS = 86_400_000;
const depois = (a?: string, b?: string, dias = 1) =>
  (dataValida(a)?.getTime() ?? 0) > (dataValida(b)?.getTime() ?? Infinity) + dias * DIA_MS;
/** A pessoa voltou a falar disso depois do que a IA registrou. */
const falouDepoisDaIa = (d: DadosDoLead, em?: string) => depois(em ?? d.extraido?.fala_em, d.ficha?.coleta?.atualizado_em);
/** Mais de 60 dias antes da última conversa: a pessoa voltou a falar depois, e isso já pode ter mudado. */
const velho = (d: DadosDoLead, em?: string) => depois(d.extraido?.fala_em, em, 60);

/** A formação do formulário. O banco já escolheu entre as duas colunas (`crm_lead_formacao`). */
function formacaoDoFormulario(d: DadosDoLead): string {
  const f = limpo(textoUtil(d.ficha?.profissao_formulario || d.lead.profissao), 80);
  return /^n[ãa]o informad[oa]$/i.test(f) ? "" : f;
}
const ESTUDANTE = /^(na faculdade|estudante)/i;
/** O formulário grava "mais_de_três_anos". Para profissional é há quanto tempo se formou; para estudante, quanto falta. */
function tempoDoFormulario(d: DadosDoLead): string {
  const t = limpo(d.lead.tempo_formacao, 60);
  if (!t.includes("_")) return t;
  return ESTUDANTE.test(formacaoDoFormulario(d)) ? "" : `há ${t.replace(/_/g, " ")}`;
}

/** "med vet" no campo do local é a profissão de novo, não onde trabalha. */
const lugar = (v: unknown) => (/^(m[ée]d\w*\.? ?vet\w*|veterin[áa]ri[oa]|zootecnista|agr[ôo]nom[oa])\.?$/i.test(textoUtil(v)) ? "" : textoUtil(v));

// ───────────────────────── quem é ─────────────────────────

const SITUACAO_TIRADA: Record<string, string> = { concluida: "Sim", cursando: "Ainda cursando", nao_tem: "Não tem graduação" };
const CONCLUSAO: Record<string, string> = { sim: "Sim", cursando: "Ainda cursando", nao: "Não concluiu" };
const MESMA_CONCLUSAO: Record<string, string> = { sim: "concluida", cursando: "cursando", nao: "nao_tem" };

/** A graduação que vale. */
export function linhaDaGraduacao(d: DadosDoLead, agora: Date = new Date()): LinhaDeFato {
  const campo = "Graduação";
  const formulario = formacaoDoFormulario(d);
  const noFormulario = formulario ? `No formulário: ${formulario}.` : "";
  const c = d.ficha?.coleta;
  const daIa = limpo(c?.graduacao, 80);
  if (daIa) {
    return { campo, valor: daIa, fonte: fonteIa(d, agora), de: [`${comDia("Contou à IA", c?.atualizado_em, agora, " em ")}.`, noFormulario].filter(Boolean).join(" ") };
  }
  const t = tirado(d, "graduacao");
  if (t) return { campo, valor: limpo(t.valor, 80), fonte: fonteConversa(d, agora, t.em), de: [prova(t.trecho), noFormulario].filter(Boolean).join(" "), daConversa: true };
  const ig = d.ficha?.instagram;
  if (textoUtil(ig?.area)) {
    return { campo, valor: maiuscula(limpo(ig?.area, 80)), fonte: comDia("contou no Instagram", ig?.em, agora), de: [`${comDia("Contou no direct do Instagram", ig?.em, agora, " em ")}.`, noFormulario].filter(Boolean).join(" ") };
  }
  if (!formulario) return { campo, valor: null };
  return { campo, valor: formulario, fonte: "formulário", de: d.elegibilidade?.decisao ? "Do formulário." : "Do formulário. Ninguém conferiu na conversa." };
}

function linhaDaConclusao(d: DadosDoLead, agora: Date): LinhaDeFato {
  const campo = "Concluiu";
  const c = d.ficha?.coleta ?? {};
  const doFormulario = tempoDoFormulario(d);
  const noFormulario = doFormulario ? `No formulário: ${doFormulario}.` : "";
  const situacao = tirado(d, "situacao_graduacao");
  const previsao = tirado(d, "previsao_conclusao");
  const daIa = CONCLUSAO[c.graduacao_concluida ?? ""];
  const mudou = situacao && situacao.valor !== MESMA_CONCLUSAO[c.graduacao_concluida ?? ""] && falouDepoisDaIa(d, situacao.em);
  if (daIa && !mudou) {
    const tempo = limpo(c.tempo_formacao, 60);
    // "formado(a)" repete o "Sim"; o resto ("formou-se neste semestre", "julho/2027") ajuda
    return { campo, valor: [daIa, /^formad[oa]s?$/i.test(tempo) ? "" : tempo].filter(Boolean).join(" · "), fonte: fonteIa(d, agora), de: ["Contou à IA.", noFormulario].filter(Boolean).join(" ") };
  }
  if (situacao || previsao) {
    return {
      campo,
      valor: [SITUACAO_TIRADA[situacao?.valor ?? ""], limpo(previsao?.valor, 60)].filter(Boolean).join(" · "),
      fonte: fonteConversa(d, agora, situacao?.em, previsao?.em),
      de: [prova(situacao?.trecho, previsao?.trecho), noFormulario].filter(Boolean).join(" "),
      daConversa: true,
    };
  }
  const ig = d.ficha?.instagram;
  if (ig?.situacao === "formado" || ig?.situacao === "estudante") {
    const [ano, mes] = String(ig.data_formacao ?? "").split("-");
    return {
      campo,
      valor: ig.situacao === "formado" ? "Sim" : ["Ainda cursando", mes ? `conclui em ${mes}/${ano}` : ""].filter(Boolean).join(" · "),
      fonte: comDia("contou no Instagram", ig.em, agora), de: ["Contou no direct do Instagram.", noFormulario].filter(Boolean).join(" "),
    };
  }
  const valor = doFormulario || (ESTUDANTE.test(formacaoDoFormulario(d)) ? "Ainda cursando" : "");
  return valor ? { campo, valor, fonte: "formulário", de: "Do formulário." } : { campo, valor: null };
}

export function quemE(d: DadosDoLead, agora: Date = new Date()): LinhaDeFato[] {
  const c = d.ficha?.coleta ?? {};
  const linhas: LinhaDeFato[] = [linhaDaGraduacao(d, agora), linhaDaConclusao(d, agora)];
  const daConversa = (campo: string, valor: string, ...falas: (ValorTirado | null | undefined)[]) =>
    linhas.push({ campo, valor, fonte: fonteConversa(d, agora, ...falas.map((f) => f?.em)), de: prova(...falas.map((f) => f?.trecho)), daConversa: true });

  const reuniao = daMaisNova(d).find((r) => lugar(r.local_trabalho));
  const ondeDito = tirado(d, "onde_trabalha");
  const local = lugar(d.lead.local_trabalho);
  if (reuniao && !(ondeDito && velho(d, reuniao.data) && depois(ondeDito.em ?? d.extraido?.fala_em, reuniao.data))) {
    linhas.push({ campo: "Onde trabalha", valor: textoUtil(reuniao.local_trabalho), fonte: fonteReuniao(reuniao, agora), de: registradoNaReuniao(reuniao, agora) });
  } else if (ondeDito) daConversa("Onde trabalha", limpo(ondeDito.valor, 160), ondeDito);
  else if (local) linhas.push({ campo: "Onde trabalha", valor: local, fonte: "cadastro", de: "Do cadastro." });
  else linhas.push({ campo: "Onde trabalha", valor: null });

  const area = limpo(c.area_atuacao || d.ficha?.situacao_trabalho, 160);
  const areaDita = tirado(d, "area_atuacao");
  const naArea = (v?: string) => (v === "sim" ? "na área da pós" : v === "nao" ? "fora da área da pós" : "");
  const naAreaDita = tirado(d, "atua_na_area");
  if (area) {
    linhas.push({ campo: "Área em que atua", valor: [area, naArea(c.atua_na_area)].filter(Boolean).join(" · "), fonte: fonteIa(d, agora), de: "Contou à IA." });
  } else if (areaDita || naArea(naAreaDita?.valor)) {
    daConversa("Área em que atua", areaDita ? [limpo(areaDita.valor, 160), naArea(naAreaDita?.valor)].filter(Boolean).join(" · ") : maiuscula(naArea(naAreaDita?.valor)), areaDita, naAreaDita);
  } else linhas.push({ campo: "Área em que atua", valor: null });

  const pos = tirado(d, "possui_pos");
  const qual = tirado(d, "qual_pos");
  const posDita = pos?.valor ?? (qual ? "sim" : "");
  const mudou = posDita && posDita !== c.possui_pos && falouDepoisDaIa(d, pos?.em ?? qual?.em);
  const sim = (nome: string) => (nome ? `Sim: ${nome}` : "Sim");
  if ((c.possui_pos === "sim" || c.possui_pos === "nao") && !mudou) {
    linhas.push({ campo: "Já tem pós", valor: c.possui_pos === "sim" ? sim(limpo(c.qual_pos, 80)) : "Não", fonte: fonteIa(d, agora), de: "Contou à IA." });
  } else if (posDita) daConversa("Já tem pós", posDita === "nao" ? "Não" : sim(limpo(qual?.valor, 80)), pos, posDita === "nao" ? undefined : qual);
  else linhas.push({ campo: "Já tem pós", valor: null });
  return linhas;
}

// ───────────────────────── o que quer ─────────────────────────

function linhaDaPos(d: DadosDoLead, agora: Date): LinhaDeFato {
  const campo = "Pós de interesse";
  const r = daMaisNova(d).find((x) => nomeDaPos(x.pos) && !cancelada(x));
  const daProposta = limpo(d.proposta?.pos, 120);
  const memoria = limpo(d.ficha?.cadastro?.curso_ia, 120);
  const cadastro = limpo(d.lead.curso_interesse, 120);
  const linha = (pos: string, fonte: string, de: string): LinhaDeFato => ({ campo, valor: posNatural(nomeDaPos(pos)), fonte, de });
  if (daProposta && !(r && depois(r.data, d.proposta?.emitida_em))) {
    return linha(daProposta, comDia("proposta", d.proposta?.emitida_em, agora, " de "), "Da proposta formalizada.");
  }
  // Reunião antiga e a pessoa voltou por outra porta: a memória da IA e o cadastro são mais novos que ela.
  if (r && !(depois(agora.toISOString(), r.data, 60) && (memoria || cadastro))) {
    const daMesma = emOrdem(d.reunioes).filter((x) => nomeDaPos(x.pos) === nomeDaPos(r.pos)).length;
    return linha(r.pos ?? "", fonteReuniao(r, agora), daMesma > 1 ? `As ${daMesma} reuniões foram para esta pós.` : "Da reunião marcada.");
  }
  if (memoria) return linha(memoria, "cadastro", "Da conversa com a IA e do último formulário.");
  return cadastro ? linha(cadastro, "cadastro", "Do cadastro.") : { campo, valor: null };
}

export function oQueQuer(d: DadosDoLead, agora: Date = new Date()): LinhaDeFato[] {
  const linhas: LinhaDeFato[] = [linhaDaPos(d, agora)];
  const campo = "Objetivo ou dor";
  const reuniao = daMaisNova(d).find((r) => textoUtil(r.objetivo));
  const daIa = limpo(d.ficha?.objetivo, 300);
  const dito = tirado(d, "objetivo");
  if (reuniao && !((daIa || dito) && velho(d, reuniao.data))) {
    linhas.push({ campo, valor: textoUtil(reuniao.objetivo), fonte: fonteReuniao(reuniao, agora), de: registradoNaReuniao(reuniao, agora) });
  } else if (daIa) linhas.push({ campo, valor: daIa, fonte: fonteIa(d, agora), de: "Contou à IA." });
  else if (dito) linhas.push({ campo, valor: dito.valor, fonte: fonteConversa(d, agora, dito.em), de: prova(dito.trecho), daConversa: true });
  else linhas.push({ campo, valor: null, de: "Ninguém registrou: nem a IA, nem o vendedor na reunião." });

  const quando = tirado(d, "quando_comecar");
  linhas.push(quando
    ? { campo: "Quando quer começar", valor: limpo(quando.valor, 120), fonte: fonteConversa(d, agora, quando.em), de: prova(quando.trecho), daConversa: true }
    : { campo: "Quando quer começar", valor: null });
  return linhas;
}

// ───────────────────────── o que trava ─────────────────────────

const OBJECAO_IA: Record<string, string> = {
  pergunta_condicao: "perguntou preço ou condição",
  objecao_financeira: "dinheiro",
  objecao_tempo: "tempo",
  objecao_canal: "prefere resolver pelo WhatsApp",
  objecao_duvida: "dúvida sobre a pós",
  objecao_adiamento: "quer deixar para depois",
};
/** "Não consigo às 18h" e "estou com bebê, prefiro áudio" são da marcação da conversa, não motivo para não fazer a pós. */
const SOBRE_A_MARCACAO = /horario|conversa (agora|hoje)|conversar (agora|hoje)|tempo (hoje|para a conversa)|viagem|\bcall\b|audio|ligacao|reuniao|notificad|telefone|trabalhando/;
const SOBRE_A_POS = /\bpos\b|\baulas?\b|\bcurso\b/;

/** O que ele escreveu como motivo para não avançar: `daPos` trava a compra, `daConversa` só atrapalha marcar. */
function objecoesDitas(d: DadosDoLead) {
  const todas = (d.extraido?.objecoes ?? [])
    .map((o) => ({ objecao: limpo(o?.objecao, 80), trecho: limpo(o?.trecho, 140), em: o?.em }))
    .filter((o) => o.objecao);
  const daConversa = todas.filter((o) => SOBRE_A_MARCACAO.test(semAcento(o.objecao)) && !SOBRE_A_POS.test(semAcento(o.objecao)));
  return { daPos: todas.filter((o) => !daConversa.includes(o)).slice(0, 4), daConversa: daConversa.slice(0, 3) };
}

export function oQueTrava(d: DadosDoLead, agora: Date = new Date()): LinhaDeFato[] {
  const linhas: LinhaDeFato[] = [];
  const semCompra = ultimaSemCompra(d);
  const motivo = semCompra?.motivo === "outros" ? "" : MOTIVO_NAO_COMPRA[semCompra?.motivo ?? ""];
  if (motivo) linhas.push({ campo: "Por que não comprou", valor: motivo, fonte: fonteReuniao(semCompra!, agora), de: `Escolhido pelo vendedor na ${fonteReuniao(semCompra!, agora)}.` });

  const comObjecao = daMaisNova(d).find((r) => textoUtil(r.objecoes));
  linhas.push(comObjecao ? {
    campo: "Objeção na reunião",
    valor: `"${limpo(comObjecao.objecoes, 240)}"`,
    fonte: fonteReuniao(comObjecao, agora),
    de: `Registrado ${comObjecao.vendedor ? `por ${limpo(comObjecao.vendedor, 40)}` : "pelo vendedor"} em ${dia(comObjecao.data, agora)}.`,
  } : { campo: "Objeção na reunião", valor: null });

  const contadas = Object.entries(d.ficha?.objecoes ?? {})
    .filter(([, q]) => n(q) > 0)
    .map(([tipo, q]) => `${OBJECAO_IA[tipo] ?? tipo.replace(/_/g, " ")} (${plural(n(q), "vez", "vezes")})`);
  // O que o lead escreveu como motivo para não avançar. Não substitui a contagem da IA: são leituras diferentes.
  const { daPos: ditas, daConversa } = objecoesDitas(d);
  if (contadas.length) linhas.push({ campo: "Objeções com a IA", valor: contadas.join(" · "), fonte: "contadas pela IA", de: "Contadas pela IA durante a conversa." });
  else if (!ditas.length) linhas.push({ campo: "Objeções com a IA", valor: null });
  if (ditas.length) {
    linhas.push({ campo: "Objeções na conversa", valor: ditas.map((o) => o.objecao).join(" · "), fonte: fonteConversa(d, agora, ...ditas.map((o) => o.em)), de: prova(...ditas.map((o) => o.trecho)), daConversa: true });
  }
  if (daConversa.length) {
    linhas.push({ campo: "Para marcar a conversa", valor: daConversa.map((o) => o.objecao).join(" · "), fonte: fonteConversa(d, agora, ...daConversa.map((o) => o.em)), de: prova(...daConversa.map((o) => o.trecho)), daConversa: true });
  }

  const p = d.proposta;
  const comProposta = daMaisNova(d).find((r) => n(r.valor_final) > 0 || textoUtil(r.proposta));
  const emParcelas = (x: { parcelas?: number; valor_parcela?: number }) =>
    n(x.parcelas) > 0 && n(x.valor_parcela) > 0 ? `em ${n(x.parcelas)}x de ${reais(n(x.valor_parcela))}` : "";
  if (p?.emitida_em && n(p.valor_final) > 0) {
    const valor = n(p.valor_integral) > 0 && n(p.bolsa) > 0 ? `${reais(n(p.valor_integral))} com bolsa de ${porcento(n(p.bolsa))}: ${reais(n(p.valor_final))}` : reais(n(p.valor_final));
    linhas.push({
      campo: "Proposta feita", valor: [valor, emParcelas(p)].filter(Boolean).join(", "), fonte: comDia("proposta", p.emitida_em, agora, " de "),
      de: `Proposta formalizada em ${dia(p.emitida_em, agora)}${p.validade_em ? `, válida até ${dia(`${p.validade_em}T12:00:00-03:00`, agora)}` : ""}.`,
    });
  } else if (comProposta) {
    const valor = n(comProposta.valor_final) > 0 ? [reais(n(comProposta.valor_final)), emParcelas(comProposta)].filter(Boolean).join(", ") : textoUtil(comProposta.proposta);
    linhas.push({ campo: "Proposta feita", valor, fonte: fonteReuniao(comProposta, agora), de: `Registrado na reunião de ${dia(comProposta.data, agora)}.` });
  } else linhas.push({ campo: "Proposta feita", valor: null });

  const parcela = limpo(d.ficha?.parcela_desejada, 40);
  const parcelaDita = tirado(d, "parcela_que_cabe");
  if (parcela) linhas.push({ campo: "Parcela que cabe", valor: parcela, fonte: "disse à IA", de: "Disse à IA." });
  else if (parcelaDita) linhas.push({ campo: "Parcela que cabe", valor: limpo(parcelaDita.valor, 80), fonte: fonteConversa(d, agora, parcelaDita.em), de: prova(parcelaDita.trecho), daConversa: true });
  else linhas.push({ campo: "Parcela que cabe", valor: null });

  const quem = tirado(d, "quem_decide");
  if (quem) linhas.push({ campo: "Quem decide junto", valor: limpo(quem.valor, 120), fonte: fonteConversa(d, agora, quem.em), de: prova(quem.trecho), daConversa: true });
  else linhas.push({ campo: "Quem decide junto", valor: null });

  const comResultado = emOrdem(d.reunioes).filter((r) => faltou(r) || compareceu(r));
  const faltas = comResultado.filter(faltou);
  if (comResultado.length) {
    const valor = faltas.length === 0
      ? `Compareceu ${comResultado.length === 1 ? "à reunião marcada" : `às ${comResultado.length} reuniões`}`
      : `Faltou a ${faltas.length} ${comResultado.length === 1 ? "reunião" : `das ${comResultado.length} reuniões`}`;
    linhas.push({ campo: "Comparecimento", valor, fonte: "agenda", de: faltas.length ? `Faltas: ${faltas.map((f) => dia(f.data, agora)).join(", ")}.` : undefined });
  }
  return linhas;
}

// ───────────────────────── o que muda a abordagem ─────────────────────────

export type AvisoDeAbordagem = { aviso: string; prova: string; fonte: string };

const FAZENDO_OUTRA = /^(?!.*desist).*\b(fazendo|faco|cursando|finalizando|terminar|terminando|iniciei|matriculad[oa]|contratei|fechei|pagando|em andamento|estou em uma|to no|outra pos)\b/;
const QUER_ESPERAR = /adiar|proxima turma|deixar para|mais (para|pra) (a )?frente|ano que vem|outra oportunidade|nao (e|era) (o )?(melhor )?momento|nao agora|agora nao|por enquanto|nao e prioridade|(nao (quer|vai|pode)( fazer)?|sem interesse|nao tem interesse)( na pos)? (agora|no momento)/;
const COMECA_LOGO = /\b(agora|ja|logo|quanto antes|imediat\w*)\b/;
const OUTRA_PESSOA = /\b(marido|esposa|mulher|mae|pais?|soci[oa]|chefe|patr(ao|oa)|namorad[oa]|noiv[oa]|familia|empresa (paga|custe)\w*)\b/;

const FALAR_COM_ALGUEM = "Precisa falar com alguém antes";

/** Fala que muda a conversa do vendedor: já faz outra pós, quer esperar, decide com alguém. Uma de cada, com a prova.
 *  "Quer esperar" e "falar com alguém" vencem: quem disse isso há mais de 60 dias e voltou a conversar já está em outra. */
export function avisosDeAbordagem(d: DadosDoLead, agora: Date = new Date()): AvisoDeAbordagem[] {
  if (daMaisNova(d).find(compareceu)?.resultado === "comprou") return [];
  const avisos: AvisoDeAbordagem[] = [];
  const por = (aviso: string, prova: string, fonte: string) => avisos.push({ aviso, prova, fonte });
  const dita = (aviso: string, fala: { trecho: string; em?: string }, senao: string) => por(aviso, fala.trecho || senao, fonteConversa(d, agora, fala.em));
  const todas = objecoesDitas(d).daPos;
  const recentes = todas.filter((o) => !velho(d, o.em));
  const ultima = ultimaSemCompra(d);
  const semCompra = ultima && !velho(d, ultima.data) ? ultima : undefined;
  const recente = (campo: CampoTirado) => { const t = tirado(d, campo); return t && !velho(d, t.em) ? t : null; };

  const temPos = quemE(d, agora).find((l) => l.campo === "Já tem pós")?.valor?.startsWith("Sim");
  const pos = tirado(d, "possui_pos") ?? tirado(d, "qual_pos");
  const falaDaPos = [pos?.trecho, tirado(d, "qual_pos")?.valor, limpo(d.ficha?.coleta?.qual_pos)].filter(Boolean).join(" · ");
  const objecaoDaPos = todas.find((o) => /outra pos/.test(semAcento(o.objecao)));
  if (temPos && FAZENDO_OUTRA.test(semAcento(falaDaPos))) por("Já está em outra pós", pos?.trecho || falaDaPos, pos ? fonteConversa(d, agora, pos.em) : fonteIa(d, agora));
  else if (objecaoDaPos) dita("Já está em outra pós", objecaoDaPos, objecaoDaPos.objecao);

  const quando = recente("quando_comecar");
  const esperar = recentes.find((o) => QUER_ESPERAR.test(semAcento(o.objecao)));
  if (quando && !COMECA_LOGO.test(semAcento(quando.valor))) dita("Quer esperar para começar", quando, quando.valor);
  else if (esperar) dita("Quer esperar para começar", esperar, esperar.objecao);
  else if (semCompra?.motivo === "nao_e_momento") por("Quer esperar para começar", textoUtil(semCompra.objecoes) || "Não é o momento", fonteReuniao(semCompra, agora));

  const quem = recente("quem_decide");
  const pessoa = recentes.find((o) => OUTRA_PESSOA.test(semAcento(`${o.objecao} ${o.trecho}`)));
  if (quem) dita(FALAR_COM_ALGUEM, quem, quem.valor);
  else if (pessoa) dita(FALAR_COM_ALGUEM, pessoa, pessoa.objecao);
  else if (semCompra && (semCompra.motivo === "decisor" || semCompra.motivo === "empresa_custeio" || OUTRA_PESSOA.test(semAcento(semCompra.objecoes ?? "")))) {
    por(FALAR_COM_ALGUEM, textoUtil(semCompra.objecoes) || MOTIVO_NAO_COMPRA[semCompra.motivo ?? ""], fonteReuniao(semCompra, agora));
  }
  return avisos;
}

/** O que ainda falta saber, do que mais ajuda a vender para o que menos ajuda. No máximo 3. */
export function faltaPerguntar(d: DadosDoLead, agora: Date = new Date()): string[] {
  const sabe = new Map([...quemE(d, agora), ...oQueQuer(d, agora), ...oQueTrava(d, agora)].map((l) => [l.campo, l.valor]));
  // "a mãe não deixou": quem decide já se sabe, mesmo sem ninguém ter preenchido o campo
  if (avisosDeAbordagem(d, agora).some((a) => a.aviso === FALAR_COM_ALGUEM && OUTRA_PESSOA.test(semAcento(a.prova)))) sabe.set("Quem decide junto", "sim");
  return ([
    ["Graduação", "Qual é a graduação"],
    ["Concluiu", "Se já concluiu a graduação"],
    ["Objetivo ou dor", "Por que quer fazer a pós"],
    ["Onde trabalha", "Onde trabalha hoje"],
    ["Já tem pós", "Se já tem pós"],
    ["Quem decide junto", "Quem decide junto"],
    ["Quando quer começar", "Quando quer começar"],
    ["Parcela que cabe", "Que parcela cabe"],
  ] as const)
    .filter(([campo]) => !sabe.get(campo) && !(campo === "Onde trabalha" && sabe.get("Área em que atua")))
    .map(([, pergunta]) => pergunta)
    .slice(0, 3);
}
