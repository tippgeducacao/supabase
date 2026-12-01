// PDF do Relatório do time comercial: o arquivo que vai no WhatsApp e que o Welinton encaminha ao
// João. Mesma ordem do modelo dele (28/11/2026): dados gerais, vendedores, SDRs por função, raio-x
// individual e, no semanal, quem precisa da validação do gestor.
//
// jsPDF e autoTable entram por parâmetro (padrão do generate-cronograma-aluno-pdf): a edge importa
// de `npm:jspdf@4.2.1`, o teste (vitest) do node_modules. Fonte padrão (Helvetica/WinAnsi): acento
// sai, mas "→", "—", "≥" e emoji não existem nela, e um caractere desses espaça a linha INTEIRA.
// Todo texto passa por `paraPdf` (inclusive o da IA). As taxas são "Lead>Agend.".
// Nada de addImage/addFont aqui (CVE-2025-68428 no build Node do jsPDF).
import {
  ATENCAO_COMPARECIMENTO_PCT, ATENCAO_CONVERSAO_PCT, BASE_MINIMA_ALERTA, LEGENDA_NUMEROS, LEGENDA_QUADRO, PCT_MINIMO_PREMIO, ROTULO_SELO,
  colunasQuadro, fmtDec, fmtInt, fmtMoeda, fmtPct, fmtTempo, nomeArquivoPdf, nomeCurto, paraPdf, textoMeta, tituloPeriodo,
  type CelulaQuadro, type ColunaAlerta, type LinhaRelatorio, type Selo, type SnapshotRelatorio, type TextosIa,
} from "./relatorioTime.ts";

export interface DepsPdf {
  // deno-lint-ignore no-explicit-any
  jsPDF: new (opts: { unit: "pt"; format: "a4"; orientation: "landscape"; compress?: boolean }) => any;
  // deno-lint-ignore no-explicit-any
  autoTable: (doc: any, opts: any) => unknown;
}

export interface PdfRelatorio {
  bytes: Uint8Array<ArrayBuffer>;
  nomeArquivo: string;
  paginas: number;
}

type Rgb = [number, number, number];
const ROXO: Rgb = [123, 45, 114];
const VERDE: Rgb = [34, 130, 116];
const VERMELHO: Rgb = [180, 58, 42];
const AMBAR: Rgb = [150, 100, 10];
const TEXTO: Rgb = [38, 34, 32];
const CINZA: Rgb = [110, 104, 98];
const BEGE: Rgb = [245, 238, 228];
const BEGE_ESCURO: Rgb = [236, 225, 210];
const LINHA: Rgb = [220, 210, 196];
const LARANJA: Rgb = [192, 94, 40];

/** Quadro vendedor a vendedor: verde melhorou, laranja piorou (as cores do quadro manual de 30/11). */
const COR_COMPARACAO: Record<"melhorou" | "piorou", Rgb> = { melhorou: VERDE, piorou: LARANJA };

const MARGEM = 28;

const pdf = paraPdf;

const COR_SELO: Record<Selo, Rgb> = {
  bateu: VERDE, faixa: AMBAR, abaixo: VERMELHO, parcial: CINZA, sem_meta: CINZA,
};

interface Coluna {
  titulo: string;
  valor: (l: LinhaRelatorio) => string;
  alerta?: ColunaAlerta;
}

const COLS_FUNIL: Coluna[] = [
  { titulo: "Leads", valor: (l) => fmtInt(l.leads) },
  { titulo: "Capt.", valor: (l) => fmtInt(l.ind.captacoes) },
  { titulo: "Capt./comp.", valor: (l) => fmtDec(l.ind.captacoesComparecimento) },
  { titulo: "Agend.", valor: (l) => fmtInt(l.agendamentos) },
  { titulo: "Lead>Agend.", valor: (l) => fmtPct(l.ind.leadAgendamento) },
  { titulo: "Comp.", valor: (l) => fmtInt(l.comparecimentos) },
  { titulo: "Lead>Comp.", valor: (l) => fmtPct(l.ind.leadComparecimento) },
  { titulo: "Agend.>Comp.", valor: (l) => fmtPct(l.ind.agendamentoComparecimento), alerta: "agendamentoComparecimento" },
];
const COL_NAO_COMP: Coluna = { titulo: "Não comp.", valor: (l) => fmtInt(l.naoCompareceram) };
const COLS_VENDA: Coluna[] = [
  { titulo: "Matr.", valor: (l) => fmtInt(l.matriculas) },
  { titulo: "Comp.>Venda", valor: (l) => fmtPct(l.ind.comparecimentoVenda), alerta: "comparecimentoVenda" },
  { titulo: "Lead>Venda", valor: (l) => fmtPct(l.ind.leadVenda) },
  { titulo: "Custo/matr.", valor: (l) => fmtMoeda(l.ind.cacCentavos) },
];
function colsAtividade(comLeadsDia: boolean): Coluna[] {
  return [
    { titulo: "Tempo lig.", valor: (l) => fmtTempo(l.ligacaoSegundos) },
    { titulo: "Interações", valor: (l) => fmtInt(l.interacoes) },
    { titulo: "Contatados", valor: (l) => fmtInt(l.leadsContatados) },
    { titulo: "Int./lead", valor: (l) => fmtDec(l.ind.mediaInteracoes) },
    ...(comLeadsDia ? [{ titulo: "Leads/dia", valor: (l: LinhaRelatorio) => fmtDec(l.ind.leadsDia) }] : []),
  ];
}

export function renderRelatorioPdf(
  deps: DepsPdf,
  s: SnapshotRelatorio,
  ia: TextosIa | null,
  /** geradoEm: Date já no relógio de Brasília (os getUTC* leem a hora de Brasília). */
  opts: { geradoEm: Date; comprimir?: boolean; relatorioUrl?: string },
): PdfRelatorio {
  const doc = new deps.jsPDF({ unit: "pt", format: "a4", orientation: "landscape", compress: opts.comprimir ?? true });
  const largura = doc.internal.pageSize.getWidth();
  const altura = doc.internal.pageSize.getHeight();
  const util = largura - 2 * MARGEM;
  let y = MARGEM;

  const texto = (t: string, x: number, yy: number, o: { tam?: number; negrito?: boolean; cor?: Rgb; alinhar?: "left" | "right" | "center"; largura?: number } = {}) => {
    doc.setFont("helvetica", o.negrito ? "bold" : "normal");
    doc.setFontSize(o.tam ?? 9);
    doc.setTextColor(...(o.cor ?? TEXTO));
    const linhas = o.largura ? doc.splitTextToSize(pdf(t), o.largura) : pdf(t);
    doc.text(linhas, x, yy, { align: o.alinhar ?? "left" });
    return Array.isArray(linhas) ? linhas.length : 1;
  };
  const precisa = (h: number) => {
    if (y + h > altura - 40) { doc.addPage(); y = MARGEM + 6; }
  };
  const secao = (titulo: string) => {
    precisa(60);
    y += 14;
    texto(titulo, MARGEM, y, { tam: 12, negrito: true });
    y += 8;
  };
  const caixa = (rotulo: string, corpo: string, cor: Rgb = ROXO) => {
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    const larguraRotulo = doc.getTextWidth(`${pdf(rotulo)} `);
    doc.setFont("helvetica", "normal");
    const corpoPdf = pdf(corpo);
    // A 1ª linha divide espaço com o rótulo; o resto usa a largura toda.
    const primeira: string = doc.splitTextToSize(corpoPdf, util - 20 - larguraRotulo)[0] ?? "";
    const resto = corpoPdf.slice(primeira.length).trim();
    const demais: string[] = resto ? doc.splitTextToSize(resto, util - 20) : [];
    const h = (1 + demais.length) * 11 + 12;
    precisa(h + 6);
    doc.setFillColor(...BEGE);
    doc.roundedRect(MARGEM, y, util, h, 4, 4, "F");
    texto(rotulo, MARGEM + 10, y + 15, { tam: 9, negrito: true, cor });
    texto(primeira, MARGEM + 10 + larguraRotulo, y + 15, { tam: 9 });
    if (demais.length) texto(demais.join("\n"), MARGEM + 10, y + 26, { tam: 9 });
    y += h + 6;
  };

  // ── Cabeçalho ──────────────────────────────────────────────────────────────────────────────
  texto("PPGVET · Comercial", MARGEM, y + 8, { tam: 8.5, negrito: true, cor: ROXO });
  texto("Relatório do time", MARGEM, y + 30, { tam: 20, negrito: true });
  texto(`${s.tipo === "diario" ? "Diário" : "Semanal"} · ${tituloPeriodo(s)}`, MARGEM, y + 46, { tam: 11, cor: CINZA });
  const gerado = opts.geradoEm;
  const quando = `${String(gerado.getUTCDate()).padStart(2, "0")}/${String(gerado.getUTCMonth() + 1).padStart(2, "0")}/${gerado.getUTCFullYear()} ${String(gerado.getUTCHours()).padStart(2, "0")}:${String(gerado.getUTCMinutes()).padStart(2, "0")}`;
  texto(`Gerado automaticamente pelo sistema em ${quando}`, largura - MARGEM, y + 12, { tam: 8, cor: CINZA, alinhar: "right" });
  texto("Diário: seg a sex, 8h · Semanal: quarta, 12h", largura - MARGEM, y + 24, { tam: 8, cor: CINZA, alinhar: "right" });
  texto("Para: gestão comercial", largura - MARGEM, y + 36, { tam: 8, cor: CINZA, alinhar: "right" });
  y += 56;
  doc.setDrawColor(...TEXTO);
  doc.setLineWidth(1);
  doc.line(MARGEM, y, largura - MARGEM, y);

  // ── 1. Dados gerais ────────────────────────────────────────────────────────────────────────
  const g = s.gerais;
  secao("1. Dados gerais");
  const kpis: Array<[string, string]> = [
    [fmtInt(g.matriculas), s.tipo === "diario" ? "matrículas no dia" : "matrículas na semana"],
    [fmtInt(g.reunioes), "reuniões marcadas"],
    [fmtPct(g.comparecimento), "comparecimento"],
    [fmtPct(g.conversao), "conversão de quem compareceu"],
    [fmtInt(g.leadsVendedores), "leads dos vendedores"],
    [fmtInt(g.captacoesSdrs), "captações dos SDRs"],
  ];
  const larguraKpi = util / kpis.length;
  y += 10;
  kpis.forEach(([valor, rotulo], i) => {
    const x = MARGEM + i * larguraKpi;
    texto(valor, x, y + 16, { tam: 17, negrito: true });
    texto(rotulo, x, y + 30, { tam: 8, cor: CINZA });
  });
  y += 50;
  const quebra = [
    g.naoCompareceram !== null ? `${fmtInt(g.naoCompareceram)} não compareceram` : null,
    g.canceladas !== null ? `${fmtInt(g.canceladas)} canceladas` : null,
    g.desqualificadas ? `${fmtInt(g.desqualificadas)} desqualificadas` : null,
    g.semResultado ? `${fmtInt(g.semResultado)} ainda sem resultado marcado` : null,
  ].filter(Boolean).join(", ");
  texto(`Das ${fmtInt(g.reunioes)} reuniões marcadas, ${fmtInt(g.compareceram)} compareceram${quebra ? `; ${quebra}` : ""}.`, MARGEM, y, { tam: 8, cor: CINZA, largura: util });
  y += 10;
  if (ia?.leituraFunil) caixa("Leitura do funil:", ia.leituraFunil);

  // ── Tabelas ────────────────────────────────────────────────────────────────────────────────
  const tabela = (cabecalhoNome: string, cols: Coluna[], blocos: Array<{ titulo?: string; linhas: LinhaRelatorio[] }>, total: LinhaRelatorio | null) => {
    const head = [[cabecalhoNome, ...cols.map((c) => c.titulo)]];
    // deno-lint-ignore no-explicit-any
    const body: any[] = [];
    const alertas: Array<Set<number>> = [];
    for (const b of blocos) {
      if (b.titulo) {
        body.push([{ content: pdf(b.titulo), colSpan: cols.length + 1, styles: { fillColor: BEGE, textColor: ROXO, fontStyle: "bold", fontSize: 7.5 } }]);
        alertas.push(new Set());
      }
      for (const l of b.linhas) {
        body.push([pdf(`${nomeCurto(l.nome)}${l.ativo ? "" : " (inativo)"}`), ...cols.map((c) => pdf(c.valor(l)))]);
        alertas.push(new Set(cols.map((c, i) => (c.alerta && l.alertas.includes(c.alerta) ? i + 1 : -1)).filter((i) => i > 0)));
      }
    }
    if (total) {
      body.push([{ content: pdf(total.nome), styles: { fontStyle: "bold", fillColor: BEGE_ESCURO } },
        ...cols.map((c) => ({ content: pdf(c.valor(total)), styles: { fontStyle: "bold", fillColor: BEGE_ESCURO } }))]);
      alertas.push(new Set());
    }
    precisa(70);
    deps.autoTable(doc, {
      startY: y,
      head,
      body,
      theme: "plain",
      styles: { fontSize: 7.5, cellPadding: { top: 3.5, bottom: 3.5, left: 3, right: 3 }, textColor: TEXTO, lineColor: LINHA, lineWidth: { bottom: 0.4 } },
      headStyles: { fontStyle: "bold", fontSize: 6.8, textColor: CINZA, fillColor: BEGE, halign: "right" },
      columnStyles: { 0: { cellWidth: 118, fontStyle: "bold", halign: "left" } },
      // deno-lint-ignore no-explicit-any
      didParseCell: (h: any) => {
        if (h.section === "head" && h.column.index === 0) h.cell.styles.halign = "left";
        if (h.section === "body" && h.column.index > 0) h.cell.styles.halign = "right";
        if (h.section === "body" && alertas[h.row.index]?.has(h.column.index)) {
          h.cell.styles.textColor = VERMELHO;
          h.cell.styles.fontStyle = "bold";
        }
      },
      margin: { left: MARGEM, right: MARGEM, top: MARGEM, bottom: 40 },
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 8;
  };
  const legenda = (t: string) => {
    doc.setFontSize(7);
    const linhas = doc.splitTextToSize(pdf(t), util);
    precisa(linhas.length * 9 + 4);
    texto(t, MARGEM, y + 6, { tam: 7, cor: CINZA, largura: util });
    y += linhas.length * 9 + 6;
  };

  const comLeadsDia = s.periodo.dias > 1;
  secao("2. Vendedores");
  y += 4;
  tabela("Vendedor", [...COLS_FUNIL, ...COLS_VENDA], [{ linhas: s.vendedores.linhas }], s.vendedores.total);
  tabela("Vendedor · atividade", colsAtividade(comLeadsDia), [{ linhas: s.vendedores.linhas }], s.vendedores.total);
  legenda(LEGENDA);

  // ── Vendedor a vendedor (contra o período anterior) ────────────────────────────────────────
  const q = s.quadro;
  if (q && q.linhas.length) {
    precisa(110);
    y += 10;
    texto(`Vendedor a vendedor, contra ${q.anterior.rotulo}`, MARGEM, y, { tam: 10, negrito: true });
    y += 8;
    const cols = colunasQuadro(q);
    // Cada célula tem duas linhas (o número e o "era"): o autoTable reserva a altura e o texto é
    // desenhado à mão em didDrawCell, para só o número ganhar a cor.
    deps.autoTable(doc, {
      startY: y,
      head: [["Vendedor", ...cols.map((c) => c.titulo)]],
      body: q.linhas.map((l) => [
        pdf(`${nomeCurto(l.nome)}${l.ativo ? "" : " (inativo)"}`),
        ...cols.map((c) => ({ content: "", cel: c.celula(l) })),
      ]),
      theme: "plain",
      styles: { fontSize: 7.5, minCellHeight: 25, cellPadding: { top: 4, bottom: 4, left: 3, right: 4 }, textColor: TEXTO, lineColor: LINHA, lineWidth: { bottom: 0.4 }, valign: "middle" },
      headStyles: { fontStyle: "bold", fontSize: 6.8, textColor: CINZA, fillColor: BEGE, halign: "right", minCellHeight: 0 },
      columnStyles: { 0: { cellWidth: 118, fontStyle: "bold", halign: "left" } },
      rowPageBreak: "avoid",
      showHead: "everyPage",
      // deno-lint-ignore no-explicit-any
      didParseCell: (h: any) => {
        if (h.section === "head" && h.column.index === 0) h.cell.styles.halign = "left";
      },
      // deno-lint-ignore no-explicit-any
      didDrawCell: (h: any) => {
        const cel: CelulaQuadro | undefined = h.cell.raw?.cel;
        if (h.section !== "body" || !cel) return;
        const x = h.cell.x + h.cell.width - 4;
        texto(cel.valor, x, h.cell.y + 11, { tam: 8.5, negrito: true, cor: cel.cor ? COR_COMPARACAO[cel.cor] : TEXTO, alinhar: "right" });
        if (cel.embaixo) texto(cel.embaixo, x, h.cell.y + 20, { tam: 6.5, cor: CINZA, alinhar: "right" });
      },
      margin: { left: MARGEM, right: MARGEM, top: MARGEM, bottom: 40 },
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 8;
    legenda(LEGENDA_QUADRO(q));
  }

  secao("3. SDRs");
  y += 4;
  if (ia?.alertaSdrs) caixa("Alerta:", ia.alertaSdrs, VERMELHO);
  const blocosSdr = s.sdrs.grupos.map((gr) => ({ titulo: gr.titulo, linhas: gr.linhas }));
  tabela("SDR", [...COLS_FUNIL, COL_NAO_COMP, ...COLS_VENDA], blocosSdr, s.sdrs.total);
  tabela("SDR · atividade", colsAtividade(comLeadsDia), blocosSdr, s.sdrs.total);
  legenda(`O total soma só as pessoas: a IA SDR fica na própria linha, para não esconder o que o time fez, e nela as taxas sobre leads ficam sem valor (ela agenda os leads dos outros). ${s.cpl.centavos === null ? "" : `Custo médio por lead do Marketing no período: ${fmtMoeda(s.cpl.centavos)}.`}`.trim());

  // ── 4. Raio-x individual ───────────────────────────────────────────────────────────────────
  secao("4. Raio-x individual");
  y += 4;
  // deno-lint-ignore no-explicit-any
  const corpoPessoas: any[] = s.pessoas.map((p) => {
    const t = ia?.pessoas[p.id];
    const partes = [p.numeros, textoMeta(p.meta, s.semana.emAndamento)];
    if (t?.leitura) partes.push(t.leitura);
    if (t?.sugestao) partes.push(`Sugestão da IA: ${t.sugestao}`);
    return [pdf(`${nomeCurto(p.nome)}\n${p.rotulo}`), { content: ROTULO_SELO[p.selo], selo: p.selo }, pdf(partes.join("\n"))];
  });
  if (s.zerados.length) {
    corpoPessoas.push([
      "Sem atividade no período",
      { content: "Sem atividade", selo: "sem_meta" },
      pdf(`${s.zerados.map((z) => `${nomeCurto(z.nome)} (${z.papel === "sdr" ? "SDR" : "vendas"}, ${fmtInt(z.leads)} ${z.leads === 1 ? "lead recebido" : "leads recebidos"})`).join("; ")}. Nenhuma reunião, matrícula, captação, mensagem ou ligação registrada no sistema. Conferir no cadastro a situação e a função de cada pessoa.`),
    ]);
  }
  if (!ia) corpoPessoas.push(["Textos da IA", "", "Indisponíveis neste envio. Os números acima continuam valendo."]);
  precisa(60);
  deps.autoTable(doc, {
    startY: y,
    body: corpoPessoas,
    theme: "plain",
    // O cartão de uma pessoa nunca quebra entre páginas.
    rowPageBreak: "avoid",
    styles: { fontSize: 8, cellPadding: 6, textColor: TEXTO, valign: "top", lineColor: LINHA, lineWidth: { bottom: 0.4 } },
    columnStyles: { 0: { cellWidth: 150, fontStyle: "bold" }, 1: { cellWidth: 92, fontStyle: "bold" }, 2: { cellWidth: "auto" } },
    // deno-lint-ignore no-explicit-any
    didParseCell: (h: any) => {
      const selo: Selo | undefined = h.cell.raw?.selo;
      if (h.section === "body" && h.column.index === 1 && selo) h.cell.styles.textColor = COR_SELO[selo];
    },
    margin: { left: MARGEM, right: MARGEM, top: MARGEM, bottom: 40 },
  });
  y = (doc.lastAutoTable?.finalY ?? y) + 8;

  // ── 5. Validação do gestor (semanal) ───────────────────────────────────────────────────────
  if (s.tipo === "semanal") {
    const abaixo = s.validacao
      .map((id) => ({ id, ...(s.nomesValidacao?.[id] ?? { nome: "", meta: null }) }))
      .filter((p) => p.nome);
    // Título, frase e as primeiras linhas juntos: o cabeçalho da tabela não fica sozinho no pé.
    precisa(110 + 18 * Math.min(abaixo.length, 4));
    secao("5. Validação do gestor");
    y += 6;
    if (!abaixo.length) {
      texto(`Ninguém ficou abaixo de ${PCT_MINIMO_PREMIO}% da meta nesta semana.`, MARGEM, y + 4, { tam: 9 });
      y += 14;
    } else {
      texto(`Ficaram abaixo de ${PCT_MINIMO_PREMIO}% da meta (sem prêmio na semana). Para cada pessoa, o gestor registra na tela: OK, alinhado com a pessoa; o resumo do alinhamento; e se entrou no plano de recuperação de metas.`, MARGEM, y + 4, { tam: 8.5, cor: CINZA, largura: util });
      y += 26;
      deps.autoTable(doc, {
        startY: y,
        head: [["Pessoa", "Pontos", "Meta", "Atingimento", "OK, alinhado", "Plano de recuperação"]],
        body: abaixo.map((p) => [pdf(nomeCurto(p.nome)), fmtDec(p.meta?.pontos ?? null), fmtDec(p.meta?.meta ?? null), pdf(fmtPct(p.meta?.pct ?? null)), "[   ]", "[   ]"]),
        theme: "plain",
        showHead: "everyPage",
        rowPageBreak: "avoid",
        styles: { fontSize: 8, cellPadding: 4, textColor: TEXTO, lineColor: LINHA, lineWidth: { bottom: 0.4 } },
        headStyles: { fontStyle: "bold", fontSize: 7, textColor: CINZA, fillColor: BEGE },
        columnStyles: { 0: { cellWidth: 200, fontStyle: "bold" } },
        margin: { left: MARGEM, right: MARGEM, top: MARGEM, bottom: 40 },
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 8;
    }
    if (opts.relatorioUrl) texto(`Validar na tela: ${opts.relatorioUrl}`, MARGEM, y + 6, { tam: 8, cor: ROXO });
    y += 12;
  }

  if (s.avisos.length) {
    secao("Observações");
    y += 2;
    for (const a of s.avisos) legenda(`· ${a}`);
  }

  // ── Rodapé em todas as páginas ─────────────────────────────────────────────────────────────
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    texto(`PPGVET · Relatório do time · ${tituloPeriodo(s)}`, MARGEM, altura - 18, { tam: 7, cor: CINZA });
    texto(`página ${i} de ${total}`, largura - MARGEM, altura - 18, { tam: 7, cor: CINZA, alinhar: "right" });
  }

  return {
    bytes: new Uint8Array(doc.output("arraybuffer") as ArrayBuffer),
    nomeArquivo: nomeArquivoPdf(s),
    paginas: total,
  };
}

export const LEGENDA = `${LEGENDA_NUMEROS} Em vermelho: Agend.>Comp. abaixo de ${fmtDec(ATENCAO_COMPARECIMENTO_PCT)}% e Comp.>Venda abaixo de ${fmtDec(ATENCAO_CONVERSAO_PCT)}% (limites de atenção da pauta comercial), com pelo menos ${BASE_MINIMA_ALERTA} reuniões na base.`;
