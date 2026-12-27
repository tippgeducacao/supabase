// A parte pura do relatório da semana (testável sem Deno): a semana, os números e o pedido à IA.
import {
  FAIXAS, PISO_LEADS, comparar, fmt2, inteiro, porContexto, porFaixa, porMensagem, rotuloAngulo,
  rotuloContexto, taxas, total, veredito,
  type LinhaFaixa, type LinhaGatilho, type LinhaIdeia, type Soma,
} from "../_shared/ideiasContexto.ts";

const DIA = 864e5;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** A semana fechada (segunda a domingo) antes do dia dado (data de São Paulo, AAAA-MM-DD). */
export function semanaFechadaAntes(hojeSp: string): { inicio: string; fim: string } {
  const t = Date.parse(`${hojeSp}T12:00:00Z`);
  const dow = new Date(t).getUTCDay(); // 0 domingo … 6 sábado
  const desdeSegunda = (dow + 6) % 7; // segunda = 0
  const segundaDestaSemana = t - desdeSegunda * DIA;
  return { inicio: iso(segundaDestaSemana - 7 * DIA), fim: iso(segundaDestaSemana - DIA) };
}

/** A semana (segunda a domingo) que começa no dia dado; o dia precisa ser segunda. */
export function semanaQueComeca(inicio: string): { inicio: string; fim: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) return null;
  const t = Date.parse(`${inicio}T12:00:00Z`);
  if (!Number.isFinite(t) || new Date(t).getUTCDay() !== 1) return null;
  return { inicio, fim: iso(t + 6 * DIA) };
}

export const semanaAnterior = (s: { inicio: string }) => ({
  inicio: iso(Date.parse(`${s.inicio}T12:00:00Z`) - 7 * DIA),
  fim: iso(Date.parse(`${s.inicio}T12:00:00Z`) - DIA),
});

const resumoSoma = (s: Soma) => {
  const t = taxas(s);
  return {
    disparos: s.disparos, leads: s.leads, respostas: s.respostas, reunioes: s.reunioes,
    compareceram: s.compareceram, vendas: s.vendas,
    taxa_resposta: t.resposta, reunioes_por_mil: t.reuniaoPorMil, comparecimento: t.comparecimento, venda_por_reuniao: t.vendaPorReuniao,
  };
};

export interface DadosSemana {
  semana: { inicio: string; fim: string };
  anterior: { inicio: string; fim: string };
  total: ReturnType<typeof resumoSoma>;
  total_anterior: ReturnType<typeof resumoSoma>;
  contextos: Array<{ contexto: string | null; rotulo: string; veredito: string; atual: ReturnType<typeof resumoSoma>; anterior: ReturnType<typeof resumoSoma>; delta_por_mil: number | null }>;
  melhores_mensagens: Array<{ contexto: string; gancho: string | null; amostra: string; templates: string[]; numeros: ReturnType<typeof resumoSoma> }>;
  sem_resultado: Array<{ contexto: string; gancho: string | null; amostra: string; templates: string[]; numeros: ReturnType<typeof resumoSoma> }>;
  /** Por tempo do lead (27/12): o que agendou em cada fase. Ausente nos relatórios antigos. */
  faixas?: Array<{
    faixa: string; rotulo: string; total: ReturnType<typeof resumoSoma>;
    angulos: Array<{ rotulo: string; numeros: ReturnType<typeof resumoSoma> }>;
    melhores_mensagens: Array<{ angulo: string; amostra: string; numeros: ReturnType<typeof resumoSoma> }>;
    gatilhos: Array<{ rotulo: string; reunioes: number; vendas: number; exemplos: string[] }>;
    reunioes_lidas: number;
  }>;
  /** O que o relatório da semana anterior mandou repetir e testar, para conferir se se sustentou. */
  recomendado_antes?: { repetir: ItemTexto[]; testar: ItemTexto[] } | null;
}

const curta = (s: string | null, max = 400) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export function montarDados(
  semana: { inicio: string; fim: string },
  atual: LinhaIdeia[],
  anteriorLinhas: LinhaIdeia[],
  extra: { faixas?: LinhaFaixa[]; gatilhos?: LinhaGatilho[]; textoAnterior?: TextoRelatorio | null } = {},
): DadosSemana {
  const tot = total(atual);
  const media = taxas(tot).reuniaoPorMil;
  const contextos = comparar(atual, anteriorLinhas).map((c) => ({
    contexto: c.contexto, rotulo: c.rotulo, veredito: veredito(c.atual, media),
    atual: resumoSoma(c.atual), anterior: resumoSoma(c.anterior), delta_por_mil: c.deltaPorMil,
  }));
  const msgs = porMensagem(atual).filter((m) => m.contexto !== "aluno_cobranca");
  const item = (m: ReturnType<typeof porMensagem>[number]) => ({
    contexto: rotuloContexto(m.contexto), gancho: m.gancho, amostra: curta(m.amostra), templates: m.templates.slice(0, 3), numeros: resumoSoma(m),
  });
  return {
    semana,
    anterior: semanaAnterior(semana),
    total: resumoSoma(tot),
    total_anterior: resumoSoma(total(anteriorLinhas)),
    contextos,
    melhores_mensagens: msgs.filter((m) => m.reunioes > 0).slice(0, 8).map(item),
    sem_resultado: msgs.filter((m) => m.reunioes === 0 && m.leads >= PISO_LEADS).sort((a, b) => b.leads - a.leads).slice(0, 6).map(item),
    ...(extra.faixas?.length ? { faixas: montarFaixas(extra.faixas, extra.gatilhos ?? []) } : {}),
    ...(extra.textoAnterior !== undefined
      ? { recomendado_antes: extra.textoAnterior ? { repetir: extra.textoAnterior.repetir, testar: extra.textoAnterior.testar } : null }
      : {}),
  };
}

/** Por faixa: até 3 ângulos com volume, as 2 mensagens que mais agendaram e os motivos lidos na conversa. */
export function montarFaixas(linhas: LinhaFaixa[], gatilhos: LinhaGatilho[]): NonNullable<DadosSemana["faixas"]> {
  return porFaixa(linhas, gatilhos)
    .filter((g) => g.faixa !== "sem_cadastro")
    .map((g) => ({
      faixa: g.faixa,
      rotulo: g.rotulo,
      total: resumoSoma(g),
      angulos: g.angulos.filter((a) => a.leads >= PISO_LEADS && a.angulo !== "aviso").slice(0, 3)
        .map((a) => ({ rotulo: a.rotulo, numeros: resumoSoma(a) })),
      melhores_mensagens: g.mensagens.filter((m) => m.reunioes > 0 && m.contexto !== "aluno_cobranca").slice(0, 2)
        .map((m) => ({ angulo: rotuloAngulo(m.angulo), amostra: curta(m.amostra, 300), numeros: resumoSoma(m) })),
      gatilhos: g.gatilhos.slice(0, 3).map((x) => ({ rotulo: x.rotulo, reunioes: x.reunioes, vendas: x.vendas, exemplos: x.exemplos.slice(0, 2) })),
      reunioes_lidas: g.gatilhosLidos,
    }));
}

const linhaNumeros = (r: ReturnType<typeof resumoSoma>) =>
  `${inteiro(r.leads)} leads, ${inteiro(r.respostas)} responderam (${fmt2(r.taxa_resposta)}%), ${inteiro(r.reunioes)} reuniões (${fmt2(r.reunioes_por_mil)} por 1.000 leads), ${inteiro(r.compareceram)} compareceram, ${inteiro(r.vendas)} vendas`;

/** O pedido: só os números já calculados, com 2 casas (a IA não faz conta). */
export function montarPedido(d: DadosSemana): string {
  const partes = [
    `Semana de ${d.semana.inicio} a ${d.semana.fim} (comparada com ${d.anterior.inicio} a ${d.anterior.fim}).`,
    `TOTAL da semana: ${linhaNumeros(d.total)}.`,
    `TOTAL da semana anterior: ${linhaNumeros(d.total_anterior)}.`,
    "",
    "POR CONTEXTO DA MENSAGEM (veredito calculado pelo sistema contra a média da semana):",
    ...d.contextos.map((c) =>
      `- ${c.rotulo} [${c.veredito}]: ${linhaNumeros(c.atual)}. Semana anterior: ${linhaNumeros(c.anterior)}.` +
      (c.delta_por_mil != null ? ` Variação: ${fmt2(c.delta_por_mil)} reuniões por 1.000 leads.` : ""),
    ),
    "",
    "MENSAGENS QUE MAIS AGENDARAM:",
    ...d.melhores_mensagens.map((m, i) => `${i + 1}. [${m.contexto}] ${m.gancho ? `Gancho: ${m.gancho}. ` : ""}Números: ${linhaNumeros(m.numeros)}. Texto: "${m.amostra}"`),
    "",
    `MENSAGENS COM VOLUME (${PISO_LEADS} leads ou mais) E NENHUMA REUNIÃO:`,
    ...(d.sem_resultado.length ? d.sem_resultado.map((m, i) => `${i + 1}. [${m.contexto}] Números: ${linhaNumeros(m.numeros)}. Texto: "${m.amostra}"`) : ["(nenhuma)"]),
  ];
  if (d.faixas?.length) {
    partes.push("", "POR TEMPO DO LEAD (dias desde o primeiro cadastro do telefone, no dia do disparo):");
    for (const f of d.faixas) {
      partes.push(`- ${f.rotulo}: ${linhaNumeros(f.total)}.`);
      for (const a of f.angulos) partes.push(`  · Ângulo ${a.rotulo}: ${linhaNumeros(a.numeros)}.`);
      for (const m of f.melhores_mensagens) partes.push(`  · Mensagem que mais agendou (${m.angulo}): ${linhaNumeros(m.numeros)}. Texto: "${m.amostra}"`);
      if (f.reunioes_lidas) {
        partes.push(`  · Por que agendaram (${inteiro(f.reunioes_lidas)} conversas lidas): ` +
          f.gatilhos.map((g) => `${g.rotulo} ${inteiro(g.reunioes)} (${inteiro(g.vendas)} vendas)${g.exemplos.length ? `, ex.: "${g.exemplos.join('"; "')}"` : ""}`).join(" | "));
      }
    }
  }
  if (d.recomendado_antes) {
    partes.push("", "O QUE O RELATÓRIO DA SEMANA ANTERIOR RECOMENDOU (confira com os números desta semana):");
    for (const r of d.recomendado_antes.repetir) partes.push(`- Repetir: ${r.titulo}. ${r.porque}`);
    for (const r of d.recomendado_antes.testar) partes.push(`- Testar: ${r.titulo}. ${r.porque}`);
  }
  return partes.join("\n");
}

export const SISTEMA = `Você escreve o relatório semanal de disparos de WhatsApp para o líder comercial da PPGVET (pós-graduação em medicina veterinária, zootecnia e agronegócio). O líder lê no celular, na segunda de manhã, e decide os disparos da semana.

Regras:
- Use SÓ os números do pedido, exatamente como vieram (2 casas decimais com vírgula; contagem inteira). Não calcule número novo.
- Reunião por disparo é associação, não causa: escreva "agendou mais", nunca "causou".
- Frases curtas, português do Brasil, sem travessão, sem jargão de marketing.
- deu_certo: o que agendou acima da média, com o porquê provável lido no texto da mensagem (gancho, pergunta, quem assina).
- nao_deu: o que teve volume e agendou bem abaixo da média.
- sem_resultado: o que gastou envio e não trouxe reunião nenhuma (pare ou mude).
- repetir: até 4 ações concretas para esta semana, cada uma dizendo qual mensagem ou contexto usar e para quem.
- testar: até 3 testes pequenos (uma mudança de cada vez) para a semana.
- por_tempo: um item por tempo do lead que veio no pedido (use o código da faixa: ${FAIXAS.join(", ")}): o que mais agendou naquela fase (ângulo e mensagem) e por que as pessoas agendaram, quando houver conversas lidas. Diga o que mandar para quem está naquela fase.
- aprendizado: até 3 itens dizendo se o que a semana anterior recomendou se sustentou nos números desta semana (só se o pedido trouxer as recomendações; senão, lista vazia).
- Cada item tem titulo (até 80 caracteres) e porque (até 280 caracteres, citando os números).
- titulo do relatório: até 90 caracteres. resumo: até 400 caracteres, a frase que vai no aviso do sino.`;

const ITEM = {
  type: "object",
  additionalProperties: false,
  required: ["titulo", "porque"],
  properties: { titulo: { type: "string" }, porque: { type: "string" } },
} as const;

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["titulo", "resumo", "deu_certo", "nao_deu", "sem_resultado", "repetir", "testar", "por_tempo", "aprendizado"],
  properties: {
    titulo: { type: "string" },
    resumo: { type: "string" },
    deu_certo: { type: "array", items: ITEM },
    nao_deu: { type: "array", items: ITEM },
    sem_resultado: { type: "array", items: ITEM },
    repetir: { type: "array", items: ITEM },
    testar: { type: "array", items: ITEM },
    por_tempo: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["faixa", "titulo", "porque"],
        properties: { faixa: { type: "string", enum: [...FAIXAS] }, titulo: { type: "string" }, porque: { type: "string" } },
      },
    },
    aprendizado: { type: "array", items: ITEM },
  },
} as const;

export interface ItemTexto { titulo: string; porque: string }
export interface TextoRelatorio {
  titulo: string;
  resumo: string;
  deu_certo: ItemTexto[];
  nao_deu: ItemTexto[];
  sem_resultado: ItemTexto[];
  repetir: ItemTexto[];
  testar: ItemTexto[];
  /** 27/12: uma leitura por tempo do lead e a conferência da semana anterior (ausentes nos antigos). */
  por_tempo?: Array<ItemTexto & { faixa: string }>;
  aprendizado?: ItemTexto[];
}

const limpa = (s: unknown, max: number) => String(s ?? "").replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim().slice(0, max);

export function lerTexto(bruto: Record<string, unknown>): TextoRelatorio {
  const lista = (v: unknown, max: number): ItemTexto[] =>
    (Array.isArray(v) ? v : [])
      .map((x) => ({ titulo: limpa((x as ItemTexto)?.titulo, 80), porque: limpa((x as ItemTexto)?.porque, 280) }))
      .filter((x) => x.titulo)
      .slice(0, max);
  return {
    titulo: limpa(bruto?.titulo, 90) || "Relatório da semana",
    resumo: limpa(bruto?.resumo, 400),
    deu_certo: lista(bruto?.deu_certo, 6),
    nao_deu: lista(bruto?.nao_deu, 6),
    sem_resultado: lista(bruto?.sem_resultado, 6),
    repetir: lista(bruto?.repetir, 4),
    testar: lista(bruto?.testar, 3),
    por_tempo: (Array.isArray(bruto?.por_tempo) ? bruto.por_tempo : [])
      .map((x) => {
        const o = x as Record<string, unknown>;
        return { faixa: String(o?.faixa ?? ""), titulo: limpa(o?.titulo, 80), porque: limpa(o?.porque, 280) };
      })
      .filter((x) => x.titulo && (FAIXAS as readonly string[]).includes(x.faixa))
      .sort((a, b) => FAIXAS.indexOf(a.faixa as typeof FAIXAS[number]) - FAIXAS.indexOf(b.faixa as typeof FAIXAS[number]))
      .slice(0, FAIXAS.length),
    aprendizado: lista(bruto?.aprendizado, 3),
  };
}
