// Textos-modelo do feedback (Anexo B da especificação do João): a reserva quando a IA não
// responde, responde fora do formato ou cita número que não existe. Mesma estrutura da saída da
// IA, com os números da entrada. Contagem sem casas; o resto com 2 casas (regra de ouro 5).
// Puro: testado em modelos.test.ts.

import { fmt, type Entrada, type IndicadorEntrada, type Unidade } from "./entrada.ts";
import type { Saida } from "./conferir.ts";

type Unidades = Record<string, Unidade>;

function valorTexto(i: IndicadorEntrada, u: Unidades): string {
  const un = u[i.codigo] ?? "dec";
  if (un === "pct") return `${fmt(i.valor, "pct")}%`;
  if (un === "min_dia") return `${fmt(i.valor, "min_dia")} min por dia`;
  if (un === "pts") return `${fmt(i.valor, "pts")} pontos`;
  return fmt(i.valor, un);
}

const n0 = (v: number | undefined) => fmt(v ?? 0, "num");
const n2 = (v: number | undefined) => fmt(v ?? 0, "dec");

/** Reconhecimento (indicador verde). */
function positivo(i: IndicadorEntrada, u: Unidades): string {
  const x = fmt(i.valor, "pct");
  const n = fmt(i.valor, u[i.codigo] ?? "dec");
  const meta = i.meta ? ` (meta ${i.meta})` : "";
  switch (i.codigo) {
    case "I01": return `Você captou ${n} indicações e bateu a meta da semana${meta}. Lead de indicação converte até 3 vezes mais.`;
    case "I02": return `Você recebeu ${n} leads por dia, volume ideal para trabalhar com qualidade.`;
    case "I03": return `${x}% das suas reuniões foram marcadas por você. Você não depende da IA nem do SDR para ter agenda.`;
    case "I04": return `${x}% dos seus agendados compareceram${meta}. A sua confirmação está funcionando.`;
    case "I05": return `Você converteu ${x}% das reuniões. A condução está ótima; agora o foco é ter mais reuniões.`;
    case "I06": return `${n2(i.numerador)} pontos, ${x}% da sua meta. Parabéns!`;
    case "I07": return `Você ligou em média ${fmt(i.valor, "min_dia")} min por dia. A rotina de ligação está firme.`;
    case "I08": return `${n} interações por lead: ninguém ficou sem acompanhamento.`;
    case "I09": return `${n} mensagens por lead, cadência dentro do ideal.`;
    case "I10": return `${x}% dos atendimentos respondidos em até 15 minutos. Velocidade é conversão.`;
    case "I11": return "Nenhum lead ficou sem resposta em 24 horas. Esse é o padrão.";
    case "R02": return `${x}% das janelas viraram reunião${meta}. Você está aproveitando bem a base.`;
    case "R04": return `${x}% das suas reuniões aconteceram. A confirmação está funcionando.`;
    case "R05": return `Média de ${fmt(i.valor, "min_dia")} min de ligação por dia: a meta de ligação foi cumprida.`;
    case "C01": return `${n} leads captados: meta da semana batida.`;
    case "C02": return `${n} reuniões agendadas: meta da semana batida.`;
    case "C03": return `${x}% dos leads captados viraram reunião. Ótima qualificação.`;
    case "C04": return `${fmt(i.valor, "pts")} pontos: meta da semana batida!`;
    default: return `${i.nome}: ${valorTexto(i, u)}${meta}.`;
  }
}

/** Ponto de ação (amarelo ou vermelho): texto e impacto. */
function acao(i: IndicadorEntrada, u: Unidades, e: Entrada): { texto: string; impacto: string } {
  const x = fmt(i.valor, "pct");
  const n = fmt(i.valor, u[i.codigo] ?? "dec");
  const meta = i.meta ?? "";
  const verm = i.cor === "VERMELHO";
  const perdidas = `${n0(i.perdidas)} reuniões não aconteceram.`;
  switch (i.codigo) {
    case "I01": return {
      texto: `Você captou ${n} indicações${i.falta != null ? `; faltaram ${n0(i.falta)}, ou ${n2(i.falta_por_dia)} por dia` : ""}. Peça três nomes em toda reunião, inclusive para quem não fechou, e no pós-matrícula.`,
      impacto: "Lead de indicação converte até 3 vezes mais.",
    };
    case "I02": return i.falta != null
      ? { texto: `Você recebeu ${n} leads por dia, abaixo do volume ideal (${meta}). A gestão vai rever a distribuição; compense com indicações e reativação.`, impacto: "Ação da gestão: fica fora do seu plano." }
      : { texto: `Você recebeu ${n} leads por dia, acima do volume ideal (${meta}). A gestão vai redistribuir para manter a qualidade.`, impacto: "Ação da gestão: fica fora do seu plano." };
    case "I03": return {
      texto: `Só ${x}% das reuniões foram marcadas por você; a meta é ${meta}. Ligue para todo lead novo em até 5 minutos e termine todo contato com dois horários.`,
      impacto: "Menos agenda própria, mais dependência da IA e do SDR.",
    };
    case "I04": return verm
      ? { texto: `Comparecimento de ${x}%: você perdeu ${n0(i.perdidas)} reuniões. Só desligue depois da resposta à confirmação e agende para no máximo 48 horas.`, impacto: perdidas }
      : { texto: `Comparecimento de ${x}% (meta ${meta}). Revise se toda reunião teve confirmação enviada e respondida e se a régua foi seguida.`, impacto: perdidas };
    case "I05": return verm
      ? { texto: `Conversão de ${x}% (meta ${meta}). Grave duas reuniões e revise com o gestor; siga os 5 tempos e mostre o valor antes do preço.`, impacto: "Menos matrículas por reunião realizada." }
      : { texto: `Conversão de ${x}% (meta ${meta}). Vamos alinhar anamnese e pedido de decisão.`, impacto: "Menos matrículas por reunião realizada." };
    case "I06": {
      const c = e.caminho_meta;
      const caminho = c
        ? ` Para ${n2(c.meta_pontos)} pontos na próxima semana: ${n0(c.reunioes)} reuniões e ${n0(c.agendamentos)} agendamentos, cerca de ${n0(c.por_dia)} por dia.`
        : "";
      return { texto: `${n2(i.numerador)} pontos, ${x}% da meta.${caminho}`, impacto: i.falta != null ? `Faltaram ${n2(i.falta)} pontos para a meta.` : "" };
    }
    case "I07": return {
      texto: `Você ligou em média ${fmt(i.valor, "min_dia")} min por dia; a meta é ${meta}. Reserve dois blocos fixos de 30 minutos, com a lista pronta antes.`,
      impacto: "Menos ligação, menos reuniões agendadas.",
    };
    case "I08": return {
      texto: `${n} interações por lead; a meta é ${meta}. Alterne ligação, áudio e mensagem, sempre com uma pergunta ou um horário.`,
      impacto: "Lead com pouco contato esfria antes de agendar.",
    };
    case "I09": return {
      texto: `${n} mensagens por lead; o ideal é ${meta}. Siga a cadência e não deixe a conversa morrer depois da primeira resposta.`,
      impacto: "Conversa que morre cedo não vira reunião.",
    };
    case "I10": return {
      texto: `Só ${x}% respondidos em até 15 minutos; a meta é ${meta}. Painel limpo, leads novos primeiro e fila conferida a cada 15 minutos.`,
      impacto: "Lead que espera esfria e não agenda.",
    };
    case "I11": return {
      texto: `${n} vezes um lead ficou mais de 24 horas sem resposta. Feche o dia com a fila zerada e use "lead quente" para quem combinou retorno.`,
      impacto: "Lead sem resposta esfria e não agenda.",
    };
    case "R02": return {
      texto: `${x}% das janelas viraram reunião${i.falta != null ? `; faltaram ${n0(i.falta)} reuniões para a meta (${meta})` : ` (meta ${meta})`}. Responda toda janela em até 5 minutos, com áudio, e ofereça dois horários.`,
      impacto: i.falta != null ? `${n0(i.falta)} reuniões a menos que a meta.` : "Menos reuniões vindas da base.",
    };
    case "R04": case "C06": return {
      texto: `Comparecimento de ${x}%: ${perdidas} Confirmação respondida ainda na ligação e régua de 2 horas, 30 minutos e 5 minutos.`,
      impacto: perdidas,
    };
    case "R05": return {
      texto: `Média de ${fmt(i.valor, "min_dia")} min de ligação por dia; a meta é ${meta}. Três blocos fixos de 1 hora, com a lista da base pronta antes.`,
      impacto: "Menos ligação, menos janelas convertidas em reunião.",
    };
    case "C01": return {
      texto: `${n} leads captados${i.falta != null ? `; faltaram ${n0(i.falta)}` : ""}. Faça um bloco de captação no começo do dia: 6 leads até as 12h.`,
      impacto: "Menos leads captados, menos reuniões e pontos.",
    };
    case "C02": return {
      texto: `${n} reuniões agendadas; a meta é ${meta}. Qualifique e ofereça dois horários já na primeira conversa.`,
      impacto: "Menos reuniões para o time de vendas.",
    };
    case "C03": return {
      texto: `${x}% dos captados viraram reunião; a meta é ${meta}. Qualifique e ofereça dois horários já na primeira conversa.`,
      impacto: "Menos reuniões para o time de vendas.",
    };
    case "C04": return {
      texto: `${fmt(i.valor, "pts")} pontos${i.falta != null ? `; faltaram ${n2(i.falta)}. Isso equivale a ${n0(i.reunioes_equivalentes)} reuniões que aconteceram` : ""}.`,
      impacto: "Pontuação abaixo da meta da semana.",
    };
    default:
      if (i.mediana_equipe != null) {
        return {
          texto: `${i.nome}: ${n} por atendimento, abaixo da equipe (mediana ${n2(i.mediana_equipe)}). Use ao menos um áudio por atendimento.`,
          impacto: "Atendimento abaixo do ritmo da equipe.",
        };
      }
      return { texto: `${i.nome}: ${valorTexto(i, u)}${meta ? `; a meta é ${meta}` : ""}.`, impacto: "" };
  }
}

/** Ação e frequência do plano por indicador (orientações do Anexo A e exemplos do capítulo 09). */
const PLANO: Record<string, [string, string]> = {
  I01: ["Pedir 3 nomes em toda reunião e no pós-matrícula", "Em toda reunião"],
  I03: ["Ligar para todo lead novo em até 5 minutos e terminar todo contato com dois horários", "Todo dia"],
  I04: ["Só desligar depois da resposta à confirmação; agendar para no máximo 48 horas", "Em todo agendamento"],
  I05: ["Conduzir a reunião como consulta e pedir a decisão no fim de toda reunião", "Em toda reunião"],
  I07: ["Dois blocos fixos de 30 minutos de ligação, manhã e tarde, com a lista pronta antes", "Todo dia"],
  I08: ["Alternar ligação, áudio e mensagem, sempre com uma pergunta ou um horário", "Em todo atendimento"],
  I09: ["Seguir a cadência e não deixar a conversa morrer depois da primeira resposta", "Em todo atendimento"],
  I10: ["Painel limpo, leads novos primeiro e fila conferida a cada 15 minutos", "A cada 15 minutos"],
  I11: ["Fechar o dia com a fila zerada; quem combinou retorno fica em lead quente", "Todo dia"],
  R02: ["Responder toda janela em até 5 minutos, com áudio, e oferecer dois horários", "Em toda janela aberta"],
  R04: ["Confirmação respondida ainda na ligação; régua de 2 horas, 30 minutos e 5 minutos", "Em todo agendamento"],
  R05: ["Três blocos fixos de 1 hora de ligação, com a lista da base pronta antes", "Todo dia"],
  C01: ["Bloco de captação no começo do dia: 6 leads até as 12h", "Todo dia"],
  C02: ["Oferecer dois horários já na primeira conversa", "Em toda conversa"],
  C03: ["Qualificar na primeira conversa (área, formação e momento de carreira) e oferecer dois horários", "Em toda conversa"],
};
const PLANO_INTERACAO: [string, string] = ["Usar ao menos um áudio por atendimento e alternar ligação, áudio e mensagem", "Em todo atendimento"];

function resumo(e: Entrada, u: Unidades, principal: string | undefined): string {
  const verdes = e.indicadores.filter((i) => i.cor === "VERDE");
  const destaque = verdes.find((i) => i.codigo === principal) ?? verdes[0];
  const foco = e.indicadores.find((i) => i.codigo === e.prioridades_plano[0]);
  const partes: string[] = [];
  partes.push(destaque
    ? `${destaque.nome}: ${valorTexto(destaque, u)}, dentro da meta.`
    : `${e.semana} fechada.`);
  if (foco) partes.push(`O foco da próxima semana é ${foco.nome} (${valorTexto(foco, u)}${foco.meta ? `; meta ${foco.meta}` : ""}).`);
  else if (destaque) partes.push("Nenhum indicador do plano ficou fora da meta.");
  return partes.join(" ");
}

/**
 * O Anexo A pede um ponto de ação por indicador AMARELO ou VERMELHO, mas a IA às vezes pula um
 * (17/12/2026: o C04 vermelho da Brenda foi parar dentro do ponto do C02). O texto da IA fica;
 * o indicador que ficou sem ponto ganha o ponto do modelo, na ordem dos indicadores.
 */
export function completarPontos(ia: Saida, modelo: Saida): Saida {
  const tem = new Set(ia.pontos_acao.map((p) => p.codigo));
  if (modelo.pontos_acao.every((p) => tem.has(p.codigo))) return ia;
  const daIa = new Map(ia.pontos_acao.map((p) => [p.codigo, p]));
  const ordem = modelo.pontos_acao.map((p) => daIa.get(p.codigo) ?? p);
  const extras = ia.pontos_acao.filter((p) => !modelo.pontos_acao.some((m) => m.codigo === p.codigo));
  return { ...ia, pontos_acao: [...ordem, ...extras] };
}

export function textosModelo(e: Entrada, unidades: Unidades, principal?: string): Saida {
  const foco = e.indicadores.find((i) => i.codigo === e.prioridades_plano[0]);
  return {
    resumo: resumo(e, unidades, principal),
    reconhecimentos: e.indicadores
      .filter((i) => i.cor === "VERDE")
      .map((i) => ({ codigo: i.codigo, texto: positivo(i, unidades) })),
    pontos_acao: e.indicadores
      .filter((i) => i.cor === "AMARELO" || i.cor === "VERMELHO")
      .map((i) => ({ codigo: i.codigo, ...acao(i, unidades, e) })),
    plano: e.prioridades_plano.map((codigo, k) => {
      const ind = e.indicadores.find((i) => i.codigo === codigo);
      const [acaoTxt, freq] = PLANO[codigo] ?? PLANO_INTERACAO;
      return { prioridade: k + 1, codigo, acao: acaoTxt, meta_proxima_semana: ind?.meta ?? "", frequencia: freq };
    }),
    perguntas_one_on_one: [
      ...(foco ? [`O que mais pesou em ${foco.nome} nesta semana?`] : []),
      "Do plano da semana passada, o que funcionou e o que não funcionou?",
      "Que apoio você precisa da gestão para a próxima semana?",
    ],
  };
}
