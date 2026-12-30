// FONTE ÚNICA da janela de elegibilidade do ESTUDANTE que ainda cursa a graduação.
//
// Régua (decisão do Gustavo, 29/12/2026): pode se matricular quem conclui a graduação em até
// 3 MESES, contando o mês inteiro. De AGOSTO em diante entra também a turma do fim do ano
// (até 31/01 do ano seguinte), porque quem termina em dezembro ou janeiro é a mesma turma,
// só com a colação de grau do outro lado da virada (caso Milena, 27/08/2026).
//
// ⚠️ Por que só de agosto: até 29/12/2026 valia "3 meses OU 31/01 do ano seguinte" o ano todo.
// Pensada no segundo semestre, em 1º de janeiro ela pulava para 13 meses, e quem se forma em
// dezembro seria chamado para reunião em janeiro.
//
// ⚠️ Por que o mês inteiro: a data lida do lead é o FIM do mês que ele disse. Com o limite no
// dia corrente (29/03), quem termina "em março" era recusado.
//
// ⚠️ A DATA É CALCULADA EM CÓDIGO e entregue pronta ao modelo dentro do contexto temporal
// (contexto.ts → montarContextoTemporal). O LLM erra conta de calendário — foi o caso de
// 2026-07-04, em que ele achou que 07/07 era segunda. Ele só compara a data que o lead
// disse com a data-limite que já recebeu mastigada.
//
// ⚠️ Espelhos: a régua aparece nos prompts das 4 personas, na tool-description do parâmetro
// `contexto_qualificacao` (banco, `lista_tools_claude`) e na rubrica de teste. Mudou aqui →
// reflita lá. Quem REPROVA continua sendo o código (tools.ts, ramo REPROVADO_PRAZO); esta
// função só diz até quando o lead é considerado apto.
//
// ⚠️ 2026-08-13, caso Edinara: a régua acima estava certa e mesmo assim uma estudante do
// 1º ANO foi agendada. O João perguntou "quando fica pronta essa conclusão", ouviu
// **"2 semestre"** e mandou `contexto_qualificacao: "estudante_apto"` — leu a resposta como
// "segundo semestre DE 2026" (dentro do limite) em vez de "estou no 2º semestre do curso"
// (conclusão em ~2029). A matriz aprovou pela ÁREA, que é o único julgamento dela, e a
// reunião foi criada. Ou seja: a decisão de PRAZO estava na mão do modelo, e um número de
// semestre não é uma data — é uma POSIÇÃO NO CURSO, e as duas leituras são legítimas.
// Daí `lerConclusao`/`avaliarConclusao`: quem decide o prazo passa a ser o CÓDIGO, e
// resposta ambígua não vira aprovação — vira uma pergunta de mês/ano ao lead.

const MESES_MINIMOS = 3;
/** Agosto (0 = janeiro): daqui em diante a turma de dezembro e janeiro já pode entrar. */
const MES_DA_TURMA_DO_FIM_DO_ANO = 7;

/** Data-limite de conclusão da graduação para o lead ser elegível AGORA. */
export function limiteFormatura(agora: Date = new Date()): Date {
  // Brasília = UTC-3 fixo (mesma convenção de agoraBrasilia em contexto.ts).
  const br = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  const ano = br.getUTCFullYear();

  const mes = br.getUTCMonth();

  // Último instante do 3º mês à frente. Dia 0 do mês seguinte normaliza a virada de ano sozinho.
  const tresMeses = new Date(Date.UTC(ano, mes + MESES_MINIMOS + 1, 0, 23, 59, 59));
  if (mes < MES_DA_TURMA_DO_FIM_DO_ANO) return tresMeses;

  const fimDaTurma = new Date(Date.UTC(ano + 1, 0, 31, 23, 59, 59));
  return tresMeses > fimDaTurma ? tresMeses : fimDaTurma;
}

/** "31/01/2027" — formato que o lead e o modelo leem. */
export function limiteFormaturaFormatado(agora: Date = new Date()): string {
  const d = limiteFormatura(agora);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
}

// ── Leitura da resposta do lead sobre QUANDO ele conclui ────────────────────

export type LeituraConclusao =
  /** Deu pra cravar um instante-limite de conclusão (fim do mês/semestre/ano citado). */
  | { tipo: 'data'; data: Date; via: string; /** A única data dita foi a da colação de grau, não a do fim do curso. */ soColacao?: true }
  /** Disse em que ponto do curso está ("2 semestre", "no 5º período") — NÃO é data. */
  | { tipo: 'posicao_no_curso'; via: string }
  /** Não deu pra entender ("ano que vem", "logo", vazio). */
  | { tipo: 'ilegivel' };

const MESES_PT = [
  'janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
];
/*
  Palavra que É um mês: a abreviação exata ("dez", "dez/2026"), o nome curto inteiro ("maio",
  "março") ou as 5 primeiras letras do nome longo ("agost…", "outub…", tolerando erro depois;
  nos "-mbro" vale "m" ou "n" antes do "b": "dezenbro" é erro comum).

  ⚠️ 25/09/2026: o padrão era "3 letras + qualquer coisa" e casava o começo de QUALQUER palavra.
  "agora em dezembro" virou AGOSTO ("ago" de "agora") de 2027 e a estudante que se forma em
  dezembro/2026 saiu REPROVADO_PRAZO. Mesma armadilha: "mais" (maio), "outro" (outubro),
  "novo"/"nove" (novembro), "janela" (janeiro), "sete" (setembro), "junto" (junho).
*/
const RE_MES = [
  ...MESES_PT.map((m) => {
    if (m.endsWith('mbro')) return `${m.slice(0, 4)}[mn]b[a-z]*`;
    return m.length > 5 ? `${m.slice(0, 5)}[a-z]*` : m;
  }),
  ...MESES_PT.map((m) => m.slice(0, 3)),
].join('|');
/** Mês (1-12) da palavra que casou com RE_MES. */
function mesDaPalavra(palavra: string): number {
  return MESES_PT.findIndex((m) => m.startsWith(palavra.slice(0, 3))) + 1;
}
const NUMERO_PT: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
};
const ORDINAL_PT = 'primeir|segund|terceir|quart|quint|sext|setim|oitav|non|decim|ultim|penultim';

/** Último instante do mês (1-12) — a conclusão pode cair em qualquer dia dele. */
function fimDoMes(ano: number, mes1a12: number): Date {
  return new Date(Date.UTC(ano, mes1a12, 0, 23, 59, 59));
}

/** Minúsculas, sem acento — "2º Semestre" e "2o semestre" viram a mesma string. */
function normalizar(v: unknown): string {
  return String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Interpreta o que o lead respondeu sobre a conclusão da graduação.
 *
 * A ORDEM É A REGRA DE NEGÓCIO, não estilo:
 *   1. tem ANO explícito → é data ("12/2026", "2027.1", "dez/2026", "2028");
 *   2. tem marcador de DURAÇÃO → é data relativa ("conclui em 2 anos", "faltam 6 meses");
 *   3. número + semestre/período/ano/fase SEM ano nem marcador → POSIÇÃO NO CURSO
 *      ("2 semestre", "tô no 5º período", "último ano") → ambíguo, não vira data;
 *   4. mês solto ("dezembro") → esse mês, neste ano ou no próximo se já passou;
 *   5. resto → ilegível.
 *
 * O passo 3 é o caso Edinara e o motivo desta função existir. "2 semestre" tanto pode ser
 * "segundo semestre deste ano" quanto "estou no 2º semestre do curso", e nenhuma das duas
 * leituras é obviamente a certa — então não se escolhe uma: pergunta-se o mês e o ano.
 */
// Colação de grau não é o fim do curso (09/12/2026, Gustavo): "muita gente pode se formar agora em dezembro, mas
// colar grau só em março". A pergunta era "em que mês e ano vc cola grau" e a data lida era a da colação, o que
// descartava quem já tinha terminado as aulas. Agora o que vale é o fim do curso.
const RE_TRECHO_DA_COLACAO = /\b(?:(?:a|minha|nossa)\s+)?(?:colacao|colo|cola|colar|colando)\b[^.;\n]*?(?=[.;\n]|\s(?:mas|porem|so que|todavia)\s|$)/g;
// O lead diz que o curso já acabou e só a colação está por vir (texto já sem acento e em minúsculas).
const RE_CURSO_JA_TERMINOU = new RegExp([
  '(?<!nao\\s)(?<!ainda\\s)\\bja\\s+(?:terminei|conclui|acabei|finalizei|encerrei)\\b',
  '(?<!nao\\s)\\b(?:terminei|conclui|acabei|finalizei)\\s+(?:as\\s+aulas|o\\s+curso|a\\s+faculdade|a\\s+graduacao|tudo)\\b',
  '\\b(?:so|apenas)\\s+falta\\s+(?:a\\s+)?(?:colacao|colar)',
  '\\bfalta\\s+(?:so|apenas)\\s+(?:a\\s+)?(?:colacao|colar)',
  '\\baguardando\\s+(?:a\\s+)?colacao',
].join('|'));
/** Quantos meses, no máximo, a colação fica depois do fim do curso. Acima disso a data da colação já basta para reprovar. */
export const MESES_ENTRE_FIM_E_COLACAO = 6;

/**
 * Lê quando o lead termina a graduação. Se a resposta traz o fim do curso e a colação, o trecho da colação sai e
 * vale o fim do curso. Se só traz a colação, a data volta marcada (`soColacao`) e quem decide é avaliarConclusao.
 */
export function lerConclusao(bruto: unknown, agora: Date = new Date()): LeituraConclusao {
  const texto = normalizar(bruto);
  if (!/\b(?:colacao|colo|cola|colar|colando)\b/.test(texto)) return lerConclusaoDoTexto(texto, agora);
  // "já terminei as aulas, só falta colar grau": o curso acabou, a conclusão é hoje.
  if (RE_CURSO_JA_TERMINOU.test(texto)) return { tipo: 'data', data: agora, via: 'curso_terminado_falta_colacao' };
  const semColacao = texto.replace(RE_TRECHO_DA_COLACAO, ' ').trim();
  if (semColacao) {
    const doCurso = lerConclusaoDoTexto(semColacao, agora);
    if (doCurso.tipo === 'data') return doCurso;
  }
  const daColacao = lerConclusaoDoTexto(texto, agora);
  return daColacao.tipo === 'data' ? { ...daColacao, soColacao: true } : daColacao;
}

function lerConclusaoDoTexto(bruto: unknown, agora: Date): LeituraConclusao {
  // 0. Data de INÍCIO do curso não é conclusão (24/09/2026): "iniciei a faculdade no segundo
  //    semestre de 2024, a faculdade finaliza em 2028" lia o PRIMEIRO ano (2024) como fim, o
  //    estudante de 2028 saiu apto e a reunião foi marcada. O trecho do verbo de início sai
  //    até a próxima vírgula/ponto ou "e"/"mas". Só verbos: "início" é substantivo e aparece
  //    em conclusão ("termino no início de 2027").
  const t = normalizar(bruto).replace(
    /\b(?:iniciei|iniciou|comecei|comecou|entrei|entrou|ingressei|ingressou|matriculei)\b[^,.;]*?(?=[,.;]|\s(?:e|mas|porem|so que)\s|$)/g,
    ' ',
  ).trim();
  if (!t) return { tipo: 'ilegivel' };

  const br = new Date(agora.getTime() - 3 * 60 * 60 * 1000); // Brasília = UTC-3
  const anoAtual = br.getUTCFullYear();

  // 1a. Semestre letivo com ano: "2027.1", "2027/2", "1º semestre de 2027".
  const letivo = t.match(/\b(20\d{2})\s*[./-]\s*([12])\b/)
    ?? t.match(/\b([12])\s*[ºoª°]?\s*(?:semestre|sem)\b[^0-9]{0,12}\b(20\d{2})\b/);
  if (letivo) {
    const [ano, sem] = /^20/.test(letivo[1])
      ? [Number(letivo[1]), Number(letivo[2])]
      : [Number(letivo[2]), Number(letivo[1])];
    return { tipo: 'data', data: fimDoMes(ano, sem === 1 ? 6 : 12), via: 'semestre letivo' };
  }
  // 1a'. O mesmo com o ano em DOIS dígitos: "28.2" = 2º semestre de 2028 (28/09/2026, lead do
  //      Instagram: a IA reperguntou "em que mês e ano?" depois de "28.2"). Só com PONTO — "28/2"
  //      é 28 de fevereiro — e só anos 25–39, para não ler nota ou decimal como formatura.
  const letivoCurto = t.match(/(?:^|[^\d.])(2[5-9]|3\d)\s*\.\s*([12])(?![\d.])/);
  if (letivoCurto) {
    const ano = 2000 + Number(letivoCurto[1]);
    return { tipo: 'data', data: fimDoMes(ano, Number(letivoCurto[2]) === 1 ? 6 : 12), via: 'semestre letivo' };
  }

  // 1b. Mês + ano: "12/2026", "2026-12", "dez/2026", "dezembro de 2026".
  const numerico = t.match(/\b(0?[1-9]|1[0-2])\s*[/-]\s*(20\d{2})\b/)
    ?? t.match(/\b(20\d{2})\s*[/-]\s*(0?[1-9]|1[0-2])\b/);
  if (numerico) {
    const [ano, mes] = /^20/.test(numerico[1])
      ? [Number(numerico[1]), Number(numerico[2])]
      : [Number(numerico[2]), Number(numerico[1])];
    return { tipo: 'data', data: fimDoMes(ano, mes), via: 'mes/ano' };
  }
  const nomeMesAno = t.match(new RegExp(`\\b(${RE_MES})\\b[^0-9]{0,12}\\b(20\\d{2})\\b`));
  if (nomeMesAno) {
    const mes = mesDaPalavra(nomeMesAno[1]);
    return { tipo: 'data', data: fimDoMes(Number(nomeMesAno[2]), mes), via: 'mes por extenso' };
  }

  // 1b'. Mês com o ano em dois dígitos ou como "ano que vem" (30/12/2026): "dezembro de 28", "agosto/27", "12/27",
  //      "dezembro do ano que vem" perdiam o ano e viravam o próximo dezembro. Só anos 25–39, como no "28.2".
  const mesAnoCurto = t.match(new RegExp(`\\b(${RE_MES})\\s*(?:de\\s+|[/-]\\s*)?(2[5-9]|3\\d)\\b(?!\\s*(?:dias?|anos?|meses|/))`))
    ?? t.match(/(?:^|[^\d/])(0?[1-9]|1[0-2])\/(2[5-9]|3\d)(?![\d/])/);
  if (mesAnoCurto) {
    const mes = /^\d/.test(mesAnoCurto[1]) ? Number(mesAnoCurto[1]) : mesDaPalavra(mesAnoCurto[1]);
    return { tipo: 'data', data: fimDoMes(2000 + Number(mesAnoCurto[2]), mes), via: 'mes e ano curto' };
  }
  const mesDoAnoQueVem = t.match(new RegExp(`\\b(${RE_MES})\\s*,?\\s*(?:d?[oe]\\s+)?(?:ano\\s+(?:que|q)\\s+vem|proximo\\s+ano)\\b`));
  if (mesDoAnoQueVem) return { tipo: 'data', data: fimDoMes(anoAtual + 1, mesDaPalavra(mesDoAnoQueVem[1])), via: 'mes do ano que vem' };

  // 1c. Só o ano: "2028", "em 2027".
  const soAno = t.match(/\b(20\d{2})\b/);
  if (soAno) return { tipo: 'data', data: fimDoMes(Number(soAno[1]), 12), via: 'ano' };

  // 2. Duração até concluir — só com marcador explícito, senão "2 semestre" viraria
  //    "faltam 2 semestres" e a ambiguidade voltaria disfarçada de data.
  const dur = t.match(new RegExp(
    `\\b(?:em|daqui|dentro de|falta|faltam|faltando|mais)\\s+(?:mais\\s+)?` +
    `(?:cerca de\\s+|aproximadamente\\s+|uns?\\s+|umas?\\s+)?` +
    `(\\d{1,2}|${Object.keys(NUMERO_PT).join('|')})\\s*(mes|meses|ano|anos|semestre|semestres)\\b`,
  ));
  if (dur) {
    const n = /^\d/.test(dur[1]) ? Number(dur[1]) : NUMERO_PT[dur[1]];
    const meses = dur[2].startsWith('ano') ? n * 12 : dur[2].startsWith('semestre') ? n * 6 : n;
    const d = new Date(br.getTime());
    d.setUTCMonth(d.getUTCMonth() + meses);
    return { tipo: 'data', data: fimDoMes(d.getUTCFullYear(), d.getUTCMonth() + 1), via: 'duracao' };
  }

  /*
    2b. POSIÇÃO **E** CONCLUSÃO na mesma resposta: "10 período, finalizo em novembro".

    Precisa vir ANTES da regra de posição. Sem isto o "10 período" curto-circuitava tudo e a
    data que o lead deu na MESMA frase era jogada fora: o João perguntava o mês/ano de novo,
    e de novo. Caso real de 22/08 — a lead respondeu quatro vezes, escreveu "Já respondi", e
    a conversa só destravou quando o modelo repetiu a data noutro formato.

    ⚠️ Exige um VERBO DE CONCLUSÃO perto do mês. Mês solto ao lado da posição pode ser outra
    coisa ("tô no 3º período, comecei em janeiro"), e aí a regra de posição continua valendo —
    que é o que protege do caso Edinara.
  */
  const conclusaoComMes = t.match(new RegExp(
    `\\b(?:finaliz|termin|conclu|form|colo|colar)[a-z]*\\b[^.;]{0,30}?`
    + `\\b(${RE_MES})\\b`,
  ));
  if (conclusaoComMes) {
    const mes = mesDaPalavra(conclusaoComMes[1]);
    const ano = mes < br.getUTCMonth() + 1 ? anoAtual + 1 : anoAtual;
    return { tipo: 'data', data: fimDoMes(ano, mes), via: 'conclusao com mes' };
  }

  // 2c. Ano/semestre CORRENTE sem número: "me formo no fim do ano", "termino esse ano", "neste
  //     semestre" (25/09/2026, duelo Luna × Sonnet). Não é ambíguo como "2 semestre": aponta para
  //     o calendário de agora. Antes era ilegível e o João perguntava o mês a quem já tinha dito.
  //     "ano que vem"/"q vem"/"próximo" fica de fora (falta o mês) e vem antes da posição no curso:
  //     "último período, me formo no fim do ano" é conclusão. Com MÊS na frase, o mês manda
  //     ("termino no final do ano, e as provas vão até fevereiro" = fevereiro): a regra não se aplica. O trecho
  //     da colação de grau já saiu antes de chegar aqui (lerConclusao).
  if (!/\b(?:que|q)\s+vem\b|\bproxim[oa]\b/.test(t) && !new RegExp(`\\b(?:${RE_MES})\\b`).test(t)) {
    const RE_CORRENTE = (unidade: string) =>
      new RegExp(`\\b(?:fim|final|finalzinho)\\s+d[eo]\\s+${unidade}\\b|\\b[nd]?(?:est|ess)e\\s+${unidade}\\b`);
    if (RE_CORRENTE('ano').test(t)) return { tipo: 'data', data: fimDoMes(anoAtual, 12), via: 'ano corrente' };
    if (RE_CORRENTE('semestre').test(t)) {
      return { tipo: 'data', data: fimDoMes(anoAtual, br.getUTCMonth() + 1 <= 6 ? 6 : 12), via: 'semestre corrente' };
    }
  }

  // 2d. A resposta INTEIRA é uma duração em anos ou meses no plural: "2 anos", "uns 6 meses" (16/12/2026). Caso do
  //     dia: à pergunta "em que mês e ano vc termina a graduação?" o lead respondeu "2 anos". Sem o "em/faltam" da
  //     regra 2, a regra de posição lia "2º ano", a conferência devolvia PRECISA_DATA_CONCLUSAO mesmo com 12/2028
  //     normalizado, a IA disse "não consegui confirmar agora" e, com a formação pendente, o follow-up perguntou
  //     "vc já tem alguma pós?". Posição no curso é sempre singular ("2 ano", "2º ano") e "meses" nunca é posição.
  //     Só vale a resposta sozinha: "tenho 22 anos, estou no 8 período" segue na regra de posição. "2 semestres"
  //     continua posição (trava de 13/08, caso Edinara).
  const soDuracao = t.match(new RegExp(
    `^(?:(?:uns|umas|mais|ainda|so|cerca de|aproximadamente|acho que)\\s+)*`
    + `(\\d{1,2}|${Object.keys(NUMERO_PT).join('|')})\\s*(meses|anos)`
    + `(?:\\s+(?:ainda|e meio|mais ou menos|por ai|no maximo|no minimo))*[\\s.!]*$`,
  ));
  if (soDuracao) {
    const n = /^\d/.test(soDuracao[1]) ? Number(soDuracao[1]) : NUMERO_PT[soDuracao[1]];
    const d = new Date(br.getTime());
    d.setUTCMonth(d.getUTCMonth() + (soDuracao[2] === 'anos' ? n * 12 : n));
    return { tipo: 'data', data: fimDoMes(d.getUTCFullYear(), d.getUTCMonth() + 1), via: 'duracao' };
  }

  // 3. Posição no curso — o caso Edinara.
  if (new RegExp(`\\b(?:\\d{1,2}|${ORDINAL_PT})[a-z]*\\s*[ºoª°]?\\s*(?:semestre|periodo|ano|fase|etapa)s?\\b`).test(t)) {
    return { tipo: 'posicao_no_curso', via: 'numero de semestre/periodo' };
  }

  // 4. Mês solto: "dezembro", "em julho" — esse mês, neste ano ou no próximo se já passou.
  const soMes = t.match(new RegExp(`\\b(${RE_MES})\\b`));
  if (soMes) {
    const mes = mesDaPalavra(soMes[1]);
    const ano = mes < br.getUTCMonth() + 1 ? anoAtual + 1 : anoAtual;
    return { tipo: 'data', data: fimDoMes(ano, mes), via: 'mes sem ano' };
  }

  return { tipo: 'ilegivel' };
}

const falaDaColacao = (bruto: unknown): boolean => /\b(?:colacao|colo|cola|colar|colando)\b/.test(normalizar(bruto));

/** O MM/AAAA que a IA entendeu da conversa. Mês que já passou não é previsão de quem ainda cursa: não vale. */
function dataDaConversa(normalizado: unknown, agora: Date): (LeituraConclusao & { tipo: 'data' }) | null {
  const m = normalizar(normalizado).match(/^(0?[1-9]|1[0-2])\/(20\d{2})$/);
  const data = m ? fimDoMes(Number(m[2]), Number(m[1])) : null;
  return data && data >= agora ? { tipo: 'data', data, via: 'conversa' } : null;
}

export type VereditoConclusao = 'apto' | 'fora_do_prazo' | 'indeterminado';

/**
 * Veredito de PRAZO do estudante, decidido em código.
 *
 * @param bruto        o que o lead respondeu, literal ("2 semestre", "termino em 2028")
 * @param normalizado  o MM/AAAA que o modelo entendeu da conversa inteira; quando existe, vale sobre a frase solta
 *
 * Regra da ambiguidade: se o BRUTO é posição no curso, o veredito é `indeterminado`
 * mesmo com um `normalizado` bonito — foi exatamente assim que a Edinara passou (o modelo
 * converteu "2 semestre" numa data plausível por conta própria).
 */
export function avaliarConclusao(
  bruto: unknown,
  normalizado: unknown,
  agora: Date = new Date(),
): { veredito: VereditoConclusao; leitura: LeituraConclusao; limite: Date; anoAssumido: boolean } {
  const limite = limiteFormatura(agora);
  const doLead = lerConclusao(bruto, agora);
  if (doLead.tipo === 'posicao_no_curso') return { veredito: 'indeterminado', leitura: doLead, limite, anoAssumido: false };

  // 30/12/2026: "ainda não, vou concluir ano que vem" → "em que mês de 2027?" → "no fim do ano". A IA mandou 12/2027 e o
  // código, relendo só a última frase, trocou por 12/2026: estudante aprovado e reunião marcada. Em 288 respostas de
  // 30 dias a data da IA divergiu da frase 31 vezes e estava certa ("Dezembro de 28" virava 12/2026). A IA leu a
  // conversa inteira; a frase solta, não. Então a data completa dela é a que vale, e a frase só decide quando ela falta.
  // Continuam pela frase: posição no curso (acima, caso Edinara) e colação de grau, que não é o fim do curso. Se a frase
  // traz as duas, a data da IA só vale no mesmo mês do fim do curso ("Dezembro mas colo grau só em fevereiro de 2028").
  const dita = dataDaConversa(normalizado, agora);
  const doFimDoCurso = !falaDaColacao(bruto) || (doLead.tipo === 'data' && !doLead.soColacao
    && doLead.via !== 'curso_terminado_falta_colacao' && doLead.data.getUTCMonth() === dita?.data.getUTCMonth());
  const daConversa = doFimDoCurso ? dita : null;
  const leitura: LeituraConclusao = daConversa ?? (doLead.tipo === 'data' ? doLead : lerConclusao(normalizado, agora));
  // Sem a data da IA, o ano de "outubro" foi o código que supôs.
  const anoAssumido = leitura.tipo === 'data' && ['mes sem ano', 'conclusao com mes'].includes(leitura.via);
  if (leitura.tipo !== 'data') return { veredito: 'indeterminado', leitura, limite, anoAssumido: false };
  // Só a colação foi dita: ela é sempre depois do fim do curso. Dentro do prazo, aprova; muito além dele, reprova;
  // no intervalo (até ${MESES_ENTRE_FIM_E_COLACAO} meses depois do limite) o curso pode terminar a tempo, então pergunta o fim do curso.
  if (leitura.soColacao && leitura.data > limite) {
    const teto = new Date(limite.getTime());
    teto.setUTCMonth(teto.getUTCMonth() + MESES_ENTRE_FIM_E_COLACAO);
    if (leitura.data <= teto) return { veredito: 'indeterminado', leitura, limite, anoAssumido: false };
  }
  return { veredito: leitura.data <= limite ? 'apto' : 'fora_do_prazo', leitura, limite, anoAssumido };
}

export type DecisaoPrazo =
  /** Não é estudante, ou conclui dentro da janela: a matriz roda normalmente. */
  | { acao: 'segue' }
  /** Conclui fora da janela: REPROVADO_PRAZO, a matriz nem roda. */
  | { acao: 'reprova' }
  /** Ainda não dá pra saber quando conclui: o João pergunta o mês/ano antes de tudo. */
  | { acao: 'pergunta_data'; porque: 'posicao_no_curso' | 'sem_data' };

/**
 * A decisão de PRAZO inteira, a partir do input cru da tool. Pura de propósito: é ela que o
 * executor real (tools.ts) e o mock do harness (crm-agente-sdr-simular) chamam, para que
 * seja IMPOSSÍVEL um decidir diferente do outro.
 *
 * ⚠️ Essa divergência já aconteceu 4 vezes (consulta_pos_disponiveis, o prazo em 2026-07-16,
 * os slots vencidos, o sábado sem horário) e o padrão é sempre o mesmo: o mock aprova algo
 * que a produção reprova, o teste passa, e o bug vai pro ar com o harness verde.
 *
 * Assimetria proposital: **reprovar nunca exige a data**. Se o modelo já concluiu que o lead
 * está fora do prazo, aceita-se — exigir prova pra recusar só abriria um buraco novo. O que
 * passa a exigir data legível é APROVAR, que é onde o erro custa uma reunião marcada.
 */
export function decidirPrazoEstudante(input: {
  contexto_qualificacao?: unknown;
  conclusao_graduacao?: unknown;
  conclusao_graduacao_bruta?: unknown;
}, agora: Date = new Date()): DecisaoPrazo {
  const ctx = input?.contexto_qualificacao;
  // 13/11/2026: o modelo pode declarar somente o fato (ainda cursa), sem decidir aptidão.
  // Os dois rótulos antigos continuam aceitos por históricos, webchat e integrações legadas.
  if (ctx !== 'estudante' && ctx !== 'estudante_apto' && ctx !== 'estudante_fora_do_prazo') return { acao: 'segue' };

  const { veredito, leitura, anoAssumido } = avaliarConclusao(
    input?.conclusao_graduacao_bruta, input?.conclusao_graduacao, agora,
  );
  if (veredito === 'fora_do_prazo') return { acao: 'reprova' };
  // Reprovar nunca exige data: se o modelo concluiu "fora do prazo" e o único motivo pra aprovar é
  // um ANO que o código assumiu (o lead só disse o mês), vale a reprovação (caso Paulo Renato).
  if (veredito === 'apto' && anoAssumido && ctx === 'estudante_fora_do_prazo') return { acao: 'reprova' };
  if (veredito === 'apto') return { acao: 'segue' };
  // indeterminado
  if (ctx === 'estudante_fora_do_prazo') return { acao: 'reprova' };
  return {
    acao: 'pergunta_data',
    porque: leitura.tipo === 'posicao_no_curso' ? 'posicao_no_curso' : 'sem_data',
  };
}

/** Texto do tool_result quando falta a data — idêntico no executor e no harness. */
export function instrucaoPerguntarConclusao(porque: 'posicao_no_curso' | 'sem_data'): string {
  return 'A checagem NÃO rodou: ainda não dá pra saber quando este lead conclui a graduação. '
    + (porque === 'posicao_no_curso'
      ? 'Ele disse em que ponto do curso está ("2º semestre", "5º período"), e isso NÃO é uma '
        + 'data de conclusão — pode faltar anos. NÃO deduza. '
      : '')
    + 'Pergunte agora, curto e no seu tom, o MÊS e o ANO em que ele termina a graduação (o fim do curso, não a '
    + 'colação de grau, que pode ser meses depois) ("e em que mês e ano vc termina a graduação, mais ou menos?") e só chame esta função de novo '
    + 'quando ele responder. Até lá é PROIBIDO oferecer horário, tratar o lead como apto ou '
    + 'dizer que a formação dele atende. Nunca cite "prazo", "elegibilidade" ou data-limite.';
}

/** Bloco injetado no contexto temporal das 4 personas (e do webchat). */
export function blocoElegibilidadeFormatura(agora: Date = new Date()): string {
  return `**ELEGIBILIDADE DE QUEM AINDA CURSA A GRADUAÇÃO (régua interna, NUNCA cite ao lead):**
Estudante que conclui a graduação **até ${limiteFormaturaFormatado(agora)}** (incluindo TCC) pode ser elegível; quem conclui DEPOIS segue o retorno na formatura.
Na verificação de compatibilidade, envie a previsão de conclusão do jeito que o lead escreveu: o código interpreta a data e decide o prazo.
Criar a reunião exige APROVADO para a mesma pós; horário pode ser mostrado antes. Use ESTA data como referência interna; não calcule outra nem antecipe aprovação.
⚠️ A data-limite **pode cair no ANO QUE VEM** — e quando cai, quem conclui até ela é APTO do
mesmo jeito. "É do ano que vem" NÃO reprova ninguém: o que reprova é concluir DEPOIS da data.
Ex.: com a data-limite em 31/01/2027, "finalizo em janeiro" é APTO; "finalizo em 2027.1", não.

⚠️ **SEMESTRE/PERÍODO NÃO É DATA.** Se vc perguntar quando ele conclui e a resposta for a
POSIÇÃO dele no curso — "2 semestre", "tô no 5º período", "primeiro ano", "última fase" —, vc
AINDA NÃO SABE quando ele termina, e é PROIBIDO deduzir. "2 semestre" pode ser "segundo
semestre deste ano" ou "estou no 2º semestre da faculdade" (ou seja, faltam anos), e as duas
leituras são possíveis. Nesse caso, pergunte o **mês e o ano** antes de decidir qualquer coisa:
> "e em que mês e ano vc termina a graduação, mais ou menos?"
Só conta como data uma resposta com ANO ("2027.1", "dezembro de 2026", "12/2026", "só me formo
em 2028") ou com prazo explícito ("conclui em uns 2 anos", "faltam 6 meses"). Enquanto vc não
tiver isso, NÃO ofereça horário e NÃO trate o lead como apto.

⛔ APROVOU? NÃO COMENTE — vale para QUALQUER lead, formado ou ainda cursando. A checagem roda
em segundo plano: é PROIBIDO dizer ao lead que a formação dele "atende", que ele "pode fazer",
que "dezembro está dentro do prazo" ou qualquer variação — inclusive quando ele mesmo puxa o
assunto ("posso mesmo ainda cursando?") e inclusive logo depois de ele informar a graduação
("sou médica veterinária formada" → NÃO responda "boa, sua formação atende"). Se ele NÃO
perguntou nada (só informou a graduação, o mês ou o ano), não diga NADA sobre a checagem: vá
direto ao próximo passo. Só quando ele mesmo perguntou se pode, responda em meia frase, sem
laudo ("dá sim"), e emende no próximo passo.
> ERRADO: "show, sua formação atende sim, dezembro tá dentro do prazo certinho."
> ERRADO: "tranquilo, dá pra seguir normal." (ele não perguntou nada; isso é laudo disfarçado)
> Certo (ele só respondeu "2026"): vá direto à agenda, sem comentar.
> Certo (ele perguntou "posso mesmo ainda cursando?"): "dá sim." e o próximo passo.`;
}
