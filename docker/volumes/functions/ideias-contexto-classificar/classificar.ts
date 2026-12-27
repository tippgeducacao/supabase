// A parte pura da classificação de contexto (testável sem Deno): o pedido e a validação da resposta.
import {
  ANGULOS, CHAMADAS, CONTEXTOS, EXPLICA_ANGULO, EXPLICA_CONTEXTO, EXPLICA_GATILHO, GATILHOS, QUEM_ASSINA,
} from "../_shared/ideiasContexto.ts";

export interface Pendente {
  amostra_hash: string;
  amostra: string;
  templates: string[] | null;
  envios: number | string;
  contexto_regra: string | null;
}

export interface Classificacao {
  amostra_hash: string;
  contexto: string;
  gancho: string | null;
  chamada: string | null;
  angulo: string | null;
  tem_oferta: boolean | null;
  quem_assina: string | null;
  resumo: string | null;
}

export const SISTEMA = `Você lê mensagens de WhatsApp que o comercial da PPGVET (pós-graduação em medicina veterinária, zootecnia e agronegócio) enviou para leads e alunos, e diz o CONTEXTO de cada uma: do que ela fala e como pede a resposta. Não julgue se a mensagem é boa: só descreva.

Contextos possíveis (escolha UM, o que mais pesa na mensagem):
${CONTEXTOS.map((c) => `- ${c}: ${EXPLICA_CONTEXTO[c]}`).join("\n")}

Campos:
- gancho: em até 90 caracteres, o argumento que a mensagem usa para fazer a pessoa responder (ex.: "Monitor pergunta se ela já atende fazendas como autônoma"). Português do Brasil, sem travessão.
- chamada: como a mensagem pede a resposta (${CHAMADAS.join(", ")}).
- angulo: o ARGUMENTO principal que a mensagem usa (escolha UM; o nome da pós sozinho não é conteúdo técnico):
${ANGULOS.map((a) => `  - ${a}: ${EXPLICA_ANGULO[a]}`).join("\n")}
- tem_oferta: true se fala de preço, bolsa, desconto, condição, vaga liberada ou prazo de valor.
- quem_assina: quem a mensagem diz que está falando (${QUEM_ASSINA.join(", ")}).
- resumo: em até 160 caracteres, o que a mensagem faz, sem repetir o gancho. Sem travessão.
{nome} é o primeiro nome do lead e {link} um link. Devolva uma linha por mensagem, com a mesma etiqueta (M1, M2...).`;

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["itens"],
  properties: {
    itens: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["etiqueta", "contexto", "gancho", "chamada", "angulo", "tem_oferta", "quem_assina", "resumo"],
        properties: {
          etiqueta: { type: "string" },
          contexto: { type: "string", enum: [...CONTEXTOS] },
          gancho: { type: "string" },
          chamada: { type: "string", enum: [...CHAMADAS] },
          angulo: { type: "string", enum: [...ANGULOS] },
          tem_oferta: { type: "boolean" },
          quem_assina: { type: "string", enum: [...QUEM_ASSINA] },
          resumo: { type: "string" },
        },
      },
    },
  },
} as const;

/** O pedido de um lote: cada mensagem com etiqueta (o modelo nunca escreve o hash). */
export function montarPedido(lote: Pendente[]): string {
  return lote
    .map((p, i) => `M${i + 1} (template ${(p.templates ?? []).slice(0, 2).join(", ") || "?"}):\n${p.amostra.slice(0, 1200)}`)
    .join("\n\n---\n\n");
}

const semTravessao = (s: string) => s.replace(/\s*[—–]\s*/g, ", ").trim();
const corta = (s: unknown, max: number) => {
  const t = semTravessao(String(s ?? ""));
  return t ? t.slice(0, max) : null;
};

/** Casa a resposta com o lote pela etiqueta e descarta o que veio fora da lista. */
export function lerResposta(lote: Pendente[], resposta: { itens?: unknown[] }): Classificacao[] {
  const out: Classificacao[] = [];
  const vistos = new Set<string>();
  for (const bruto of resposta?.itens ?? []) {
    const it = bruto as Record<string, unknown>;
    const m = /^M(\d+)$/i.exec(String(it?.etiqueta ?? "").trim());
    if (!m) continue;
    const p = lote[Number(m[1]) - 1];
    if (!p || vistos.has(p.amostra_hash)) continue;
    const contexto = String(it.contexto ?? "");
    if (!(CONTEXTOS as readonly string[]).includes(contexto)) continue;
    vistos.add(p.amostra_hash);
    const chamada = String(it.chamada ?? "");
    const assina = String(it.quem_assina ?? "");
    const angulo = String(it.angulo ?? "");
    out.push({
      amostra_hash: p.amostra_hash,
      contexto,
      gancho: corta(it.gancho, 90),
      chamada: (CHAMADAS as readonly string[]).includes(chamada) ? chamada : null,
      angulo: (ANGULOS as readonly string[]).includes(angulo) ? angulo : null,
      tem_oferta: typeof it.tem_oferta === "boolean" ? it.tem_oferta : null,
      quem_assina: (QUEM_ASSINA as readonly string[]).includes(assina) ? assina : null,
      resumo: corta(it.resumo, 160),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------
// O que fez agendar (27/12): a IA lê a conversa entre o disparo e o agendamento de cada reunião.
// ---------------------------------------------------------------------------------------------------

export interface GatilhoPendente {
  agendamento_id: string;
  template_name: string;
  disparo_dia: string;
  faixa: string;
  conversa: string | null;
}

export interface GatilhoLido {
  agendamento_id: string;
  template_name: string;
  disparo_dia: string;
  faixa: string;
  gatilho: string;
  resumo: string | null;
}

export const SISTEMA_GATILHO = `Você lê conversas de WhatsApp entre o comercial da PPGVET (pós-graduação em medicina veterinária, zootecnia e agronegócio) e um lead. Cada conversa começa na mensagem que a PPG enviou e termina quando o lead agendou a reunião de atendimento. Diga o que levou o lead a agendar, pelo que ELE escreveu (não pelo que a PPG ofereceu).

Motivos possíveis (escolha UM, o que mais pesou):
${GATILHOS.map((g) => `- ${g}: ${EXPLICA_GATILHO[g]}`).join("\n")}

resumo: em até 140 caracteres, o momento em que o lead decidiu, sem nome, telefone ou dado pessoal e sem travessão (ex.: "Contou que atende gado leiteiro sozinho e quis saber se a pós cobre reprodução"). "Lead:" é o lead e "PPG:" é o comercial. Devolva uma linha por conversa, com a mesma etiqueta (C1, C2...).`;

export const SCHEMA_GATILHO = {
  type: "object",
  additionalProperties: false,
  required: ["itens"],
  properties: {
    itens: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["etiqueta", "gatilho", "resumo"],
        properties: {
          etiqueta: { type: "string" },
          gatilho: { type: "string", enum: [...GATILHOS] },
          resumo: { type: "string" },
        },
      },
    },
  },
} as const;

/** Conversa sem fala do lead não vai para a IA (não há o que ler). */
export const temFalaDoLead = (c: string | null) => !!c && /(^|\n)Lead: /.test(c);

export function montarPedidoGatilho(lote: GatilhoPendente[]): string {
  return lote.map((p, i) => `C${i + 1}:\n${(p.conversa ?? "").slice(0, 3000)}`).join("\n\n---\n\n");
}

export function lerRespostaGatilho(lote: GatilhoPendente[], resposta: { itens?: unknown[] }): GatilhoLido[] {
  const out: GatilhoLido[] = [];
  const vistos = new Set<string>();
  for (const bruto of resposta?.itens ?? []) {
    const it = bruto as Record<string, unknown>;
    const m = /^C(\d+)$/i.exec(String(it?.etiqueta ?? "").trim());
    if (!m) continue;
    const p = lote[Number(m[1]) - 1];
    if (!p || vistos.has(p.agendamento_id)) continue;
    const gatilho = String(it.gatilho ?? "");
    if (!(GATILHOS as readonly string[]).includes(gatilho)) continue;
    vistos.add(p.agendamento_id);
    out.push({
      agendamento_id: p.agendamento_id, template_name: p.template_name, disparo_dia: p.disparo_dia,
      faixa: p.faixa, gatilho, resumo: corta(it.resumo, 140),
    });
  }
  return out;
}
