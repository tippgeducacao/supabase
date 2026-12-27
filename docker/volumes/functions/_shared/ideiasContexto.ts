// Ideias comprovadas: as contas do painel e do relatório da semana (27/12/2026).
//
// Código PURO (sem import): o front (src/components/dashboard/ideias) e a edge
// `ideias-relatorio-semanal` usam a MESMA soma, para o número da tela e o do relatório baterem.
// A linha de entrada é a da RPC `ideias_por_contexto`: o crédito de `disp_atrib_funil_linhas`
// (template × número × dia) com a amostra da mensagem e o contexto (IA ou regra).
// Ver docs/Dashboard Comercial.md e docs/Disparos — Atribuição de Reuniões.md.

export const CONTEXTOS = [
  "qualificacao",
  "convite_horarios",
  "cadastro",
  "oferta",
  "prova_social",
  "conteudo_pos",
  "aula_evento",
  "atualizacao_cadastro",
  "remarcar",
  "pos_reuniao",
  "lembrete",
  "curta",
  "aluno_cobranca",
  "outro",
] as const;
export type Contexto = typeof CONTEXTOS[number];

export const ROTULO_CONTEXTO: Record<Contexto, string> = {
  qualificacao: "Pergunta sobre a atuação",
  convite_horarios: "Convite com dois horários",
  cadastro: "Cadastro e próximo passo",
  oferta: "Oferta, bolsa ou condição",
  prova_social: "Prova social (aluno, depoimento)",
  conteudo_pos: "Conteúdo da pós (professor, módulo)",
  aula_evento: "Aula ao vivo, escola, evento",
  atualizacao_cadastro: "Atualização de cadastro",
  remarcar: "Remarcar reunião perdida",
  pos_reuniao: "Depois da reunião (proposta)",
  lembrete: "Lembrete de reunião ou aula",
  curta: "Mensagem curta de reabertura",
  aluno_cobranca: "Aluno e cobrança",
  outro: "Outros",
};

/** O que cada contexto é, em uma frase (a IA recebe a mesma lista). */
export const EXPLICA_CONTEXTO: Record<Contexto, string> = {
  qualificacao: "pergunta onde e com o que o lead trabalha hoje, para abrir conversa sobre a rotina dele",
  convite_horarios: "oferece dois horários para a reunião de atendimento",
  cadastro: "fala do cadastro ou inscrição do lead e pede o próximo passo (cronograma, confirmar)",
  oferta: "oferta de preço, bolsa, desconto, condição, vagas liberadas ou prazo de valor",
  prova_social: "mostra aluno, depoimento ou resultado de quem já fez",
  conteudo_pos: "conteúdo da pós: professor, aula, módulo, imagem que resume a turma",
  aula_evento: "convite ou confirmação de aula ao vivo, escola de especialização ou evento gratuito",
  atualizacao_cadastro: "confirma o número ou atualiza o interesse do cadastro",
  remarcar: "a reunião não aconteceu e a mensagem tenta remarcar",
  pos_reuniao: "retoma a proposta feita na reunião, para fechar a matrícula",
  lembrete: "lembra a reunião ou a aula que vai começar, com link",
  curta: "mensagem curta só para reabrir conversa (oi, tudo bem?)",
  aluno_cobranca: "comunicação com aluno (aula de hoje, aula cancelada) ou cobrança de parcela",
  outro: "não se encaixa nos outros",
};

export const CHAMADAS = ["pergunta_aberta", "sim_nao", "escolher_horario", "botao", "link", "nenhuma"] as const;
export const ROTULO_CHAMADA: Record<string, string> = {
  pergunta_aberta: "Pergunta aberta",
  sim_nao: "Pede sim ou não",
  escolher_horario: "Escolher horário",
  botao: "Botão",
  link: "Link",
  nenhuma: "Sem chamada",
};

export const QUEM_ASSINA = ["diretor", "coordenador", "monitor", "vendedor", "equipe", "ninguem"] as const;
export const ROTULO_ASSINA: Record<string, string> = {
  diretor: "Diretor",
  coordenador: "Coordenador",
  monitor: "Monitor",
  vendedor: "Vendedor",
  equipe: "Equipe da PPG",
  ninguem: "Sem assinatura",
};

export const rotuloContexto = (c: string | null | undefined): string =>
  c ? (ROTULO_CONTEXTO as Record<string, string>)[c] ?? c : "Sem amostra ainda";

/**
 * O ÂNGULO (pedido de 27/12): o argumento que a mensagem usa para o lead responder. Diferente do
 * contexto (o tipo de mensagem): uma oferta pode argumentar com preço ou com carreira.
 */
export const ANGULOS = [
  "conteudo_tecnico",
  "area_atuacao",
  "carreira",
  "dor",
  "preco_condicao",
  "urgencia",
  "prova_social",
  "retomada",
  "aviso",
  "outro",
] as const;
export type Angulo = typeof ANGULOS[number];

export const ROTULO_ANGULO: Record<Angulo, string> = {
  conteudo_tecnico: "Conteúdo técnico",
  area_atuacao: "Área de atuação ou formação",
  carreira: "Carreira e mercado",
  dor: "Dor ou problema do dia a dia",
  preco_condicao: "Preço, bolsa ou condição",
  urgencia: "Prazo e últimas vagas",
  prova_social: "Prova social",
  retomada: "Retomada do contato",
  aviso: "Aviso (aluno, lembrete, cadastro)",
  outro: "Outro",
};

export const EXPLICA_ANGULO: Record<Angulo, string> = {
  conteudo_tecnico: "assunto técnico da área (manejo, protocolo, caso clínico, tema de aula ou de professor)",
  area_atuacao: "pergunta ou fala sobre onde o lead atua, com o que trabalha ou sua formação",
  carreira: "crescimento profissional, mercado de trabalho, salário, oportunidade, se destacar",
  dor: "uma dificuldade ou problema do dia a dia do lead que a pós resolve",
  preco_condicao: "preço, bolsa, desconto, condição de matrícula ou mensalidade",
  urgencia: "prazo, últimas vagas, reajuste, turma fechando",
  prova_social: "alunos, depoimentos, quantos já fizeram, resultados de quem fez",
  retomada: "só retoma o contato (remarcar, cadastro em aberto, fez sentido?) sem argumento novo",
  aviso: "comunicação operacional: aula, cobrança, lembrete, confirmação de cadastro",
  outro: "nenhum dos outros",
};

export const rotuloAngulo = (a: string | null | undefined): string =>
  a ? (ROTULO_ANGULO as Record<string, string>)[a] ?? a : "Sem amostra ainda";

/** O que o lead disse que o fez agendar (a IA lê a conversa entre o disparo e o agendamento). */
export const GATILHOS = [
  "conteudo_tecnico",
  "area_atuacao",
  "carreira",
  "dor",
  "preco_condicao",
  "urgencia",
  "prova_social",
  "horario",
  "duvida_respondida",
  "outro",
] as const;
export type Gatilho = typeof GATILHOS[number];

export const ROTULO_GATILHO: Record<Gatilho, string> = {
  conteudo_tecnico: "Interesse no conteúdo técnico",
  area_atuacao: "A pós serve para a área dele",
  carreira: "Carreira e mercado",
  dor: "Resolver um problema do dia a dia",
  preco_condicao: "Preço, bolsa ou condição",
  urgencia: "Prazo e últimas vagas",
  prova_social: "Confiança (alunos, depoimentos)",
  horario: "O horário oferecido serviu",
  duvida_respondida: "Uma dúvida foi respondida",
  outro: "Outro motivo",
};

export const EXPLICA_GATILHO: Record<Gatilho, string> = {
  conteudo_tecnico: "o lead quis saber mais do conteúdo, das aulas ou dos professores",
  area_atuacao: "o lead contou onde atua e entendeu que a pós serve para a rotina dele",
  carreira: "o lead quer crescer, mudar de área, ganhar mais ou se destacar",
  dor: "o lead tem um problema concreto no trabalho que quer resolver",
  preco_condicao: "o lead agendou para saber o valor, a bolsa ou a condição",
  urgencia: "o lead agendou para não perder a vaga ou o valor antes do prazo",
  prova_social: "o lead se convenceu por alunos, depoimentos ou pela instituição",
  horario: "o lead só aceitou um dos horários oferecidos, sem outro motivo aparente",
  duvida_respondida: "o lead tinha uma dúvida (modalidade, certificado, duração) e a resposta destravou",
  outro: "nenhum dos outros",
};

export const rotuloGatilho = (g: string | null | undefined): string =>
  g ? (ROTULO_GATILHO as Record<string, string>)[g] ?? g : "—";

/**
 * O TEMPO DO LEAD no dia do disparo, contado do primeiro cadastro do telefone (pedido de 27/12).
 * A 8ª semana termina no dia 56; os dias 57 a 59 ficam na faixa dela para não abrir buraco até 60.
 * A mesma régua está em `ideias_faixa_lead` (SQL).
 */
export const FAIXAS = ["ate_7d", "s2_s4", "s4_s8", "d60_90", "d90_180", "mais_180"] as const;
export type Faixa = typeof FAIXAS[number];

export const ROTULO_FAIXA: Record<string, string> = {
  ate_7d: "Até 1 semana",
  s2_s4: "2ª à 4ª semana",
  s4_s8: "4ª à 8ª semana",
  d60_90: "60 a 90 dias",
  d90_180: "90 a 180 dias",
  mais_180: "Mais de 180 dias",
  sem_cadastro: "Sem cadastro",
};

export const DIAS_FAIXA: Record<string, string> = {
  ate_7d: "0 a 7 dias",
  s2_s4: "8 a 28 dias",
  s4_s8: "29 a 59 dias",
  d60_90: "60 a 90 dias",
  d90_180: "91 a 180 dias",
  mais_180: "181 dias ou mais",
  sem_cadastro: "telefone sem cadastro",
};

export function faixaDosDias(dias: number | null): string {
  if (dias == null) return "sem_cadastro";
  if (dias <= 7) return "ate_7d";
  if (dias <= 28) return "s2_s4";
  if (dias <= 59) return "s4_s8";
  if (dias <= 90) return "d60_90";
  if (dias <= 180) return "d90_180";
  return "mais_180";
}

/** Uma linha da RPC `ideias_por_contexto` (os bigint chegam como número ou texto). */
export interface LinhaIdeia {
  template_name: string;
  wa_account_id: string | null;
  numero_nome: string | null;
  disparo_dia: string;
  leads: number | string;
  respostas: number | string;
  reunioes: number | string;
  compareceram: number | string;
  vendas: number | string;
  envios: number | null;
  amostra: string | null;
  amostra_hash: string | null;
  contexto: string | null;
  chamada: string | null;
  /** O argumento da mensagem (IA ou regra); opcional para linhas antigas. */
  angulo?: string | null;
  gancho: string | null;
  tem_oferta: boolean | null;
  quem_assina: string | null;
  resumo: string | null;
  fonte: "ia" | "regra" | null;
}

export interface Soma {
  disparos: number;
  leads: number;
  respostas: number;
  reunioes: number;
  compareceram: number;
  vendas: number;
}

const n = (v: number | string | null | undefined) => Number(v ?? 0) || 0;

export const somaVazia = (): Soma => ({ disparos: 0, leads: 0, respostas: 0, reunioes: 0, compareceram: 0, vendas: 0 });

function somar(s: Soma, l: LinhaIdeia) {
  s.disparos += 1;
  s.leads += n(l.leads);
  s.respostas += n(l.respostas);
  s.reunioes += n(l.reunioes);
  s.compareceram += n(l.compareceram);
  s.vendas += n(l.vendas);
}

/** Taxas em %, com 2 casas na exibição (regra 5). Denominador zero = null (a tela mostra "—"). */
export function taxas(s: Soma) {
  const p = (a: number, b: number) => (b > 0 ? (100 * a) / b : null);
  return {
    resposta: p(s.respostas, s.leads),
    reuniao: p(s.reunioes, s.leads),
    /** Reuniões por 1.000 leads: a régua que compara contexto grande com pequeno. */
    reuniaoPorMil: s.leads > 0 ? (1000 * s.reunioes) / s.leads : null,
    comparecimento: p(s.compareceram, s.reunioes),
    vendaPorReuniao: p(s.vendas, s.reunioes),
  };
}

export interface GrupoContexto extends Soma {
  contexto: string | null;
  rotulo: string;
  /** Quantos disparos têm o contexto lido pela IA (o resto é pela regra). */
  pelaIa: number;
  mensagens: GrupoMensagem[];
}

export interface GrupoMensagem extends Soma {
  chave: string;
  amostra: string | null;
  contexto: string | null;
  angulo: string | null;
  gancho: string | null;
  chamada: string | null;
  tem_oferta: boolean | null;
  quem_assina: string | null;
  resumo: string | null;
  fonte: "ia" | "regra" | null;
  templates: string[];
  numeros: string[];
  dias: string[];
}

/** Soma por mensagem (amostra). Disparo sem amostra fica agrupado pelo template. */
export function porMensagem(linhas: LinhaIdeia[]): GrupoMensagem[] {
  const mapa = new Map<string, GrupoMensagem>();
  for (const l of linhas) {
    const chave = l.amostra_hash ?? `tpl:${l.template_name}`;
    let g = mapa.get(chave);
    if (!g) {
      g = {
        ...somaVazia(), chave, amostra: l.amostra, contexto: l.contexto, angulo: l.angulo ?? null, gancho: l.gancho, chamada: l.chamada,
        tem_oferta: l.tem_oferta, quem_assina: l.quem_assina, resumo: l.resumo, fonte: l.fonte,
        templates: [], numeros: [], dias: [],
      };
      mapa.set(chave, g);
    }
    somar(g, l);
    if (!g.templates.includes(l.template_name)) g.templates.push(l.template_name);
    const num = l.numero_nome ?? "";
    if (num && !g.numeros.includes(num)) g.numeros.push(num);
    if (!g.dias.includes(l.disparo_dia)) g.dias.push(l.disparo_dia);
  }
  return [...mapa.values()].sort((a, b) => b.reunioes - a.reunioes || b.vendas - a.vendas || a.leads - b.leads);
}

/** Soma por contexto, cada um com as mensagens dele (ordem: reuniões, depois vendas). */
export function porContexto(linhas: LinhaIdeia[]): GrupoContexto[] {
  const mapa = new Map<string, LinhaIdeia[]>();
  for (const l of linhas) {
    const k = l.contexto ?? "";
    const lista = mapa.get(k);
    if (lista) lista.push(l);
    else mapa.set(k, [l]);
  }
  const grupos: GrupoContexto[] = [];
  for (const [k, ls] of mapa) {
    const g: GrupoContexto = { ...somaVazia(), contexto: k || null, rotulo: rotuloContexto(k || null), pelaIa: 0, mensagens: porMensagem(ls) };
    for (const l of ls) {
      somar(g, l);
      if (l.fonte === "ia") g.pelaIa += 1;
    }
    grupos.push(g);
  }
  return grupos.sort((a, b) => b.reunioes - a.reunioes || b.vendas - a.vendas || a.leads - b.leads);
}

export function total(linhas: LinhaIdeia[]): Soma {
  const s = somaVazia();
  for (const l of linhas) somar(s, l);
  return s;
}

/** Mínimo de leads para um contexto/mensagem entrar em "deu certo" ou "não trouxe resultado". */
export const PISO_LEADS = 150;

export type Veredito = "deu_certo" | "nao_deu" | "sem_resultado" | "pouco_dado";

/**
 * O veredito de um grupo contra a média do período (reuniões por 1.000 leads):
 *  - deu_certo: ao menos 1,5 vez a média E 3 reuniões ou mais;
 *  - sem_resultado: volume (PISO_LEADS) e nenhuma reunião;
 *  - nao_deu: volume e menos da metade da média;
 *  - pouco_dado: abaixo do piso de leads (não se conclui nada).
 */
export function veredito(s: Soma, mediaPorMil: number | null): Veredito {
  if (s.leads < PISO_LEADS) return s.reunioes >= 3 ? "deu_certo" : "pouco_dado";
  if (s.reunioes === 0) return "sem_resultado";
  const t = taxas(s).reuniaoPorMil ?? 0;
  if (mediaPorMil == null || mediaPorMil === 0) return "pouco_dado";
  if (t >= 1.5 * mediaPorMil && s.reunioes >= 3) return "deu_certo";
  if (t < 0.5 * mediaPorMil) return "nao_deu";
  return "pouco_dado";
}

export interface Comparacao {
  contexto: string | null;
  rotulo: string;
  atual: Soma;
  anterior: Soma;
  /** Diferença em pontos de reuniões por 1.000 leads (atual menos anterior); null sem base. */
  deltaPorMil: number | null;
}

/** Compara contexto a contexto dois períodos (ex.: esta semana × a anterior). */
export function comparar(atual: LinhaIdeia[], anterior: LinhaIdeia[]): Comparacao[] {
  const a = porContexto(atual);
  const b = new Map(porContexto(anterior).map((g) => [g.contexto ?? "", g]));
  const vistos = new Set<string>();
  const out: Comparacao[] = [];
  for (const g of a) {
    const k = g.contexto ?? "";
    vistos.add(k);
    const ant = b.get(k) ?? { ...somaVazia() };
    const ta = taxas(g).reuniaoPorMil, tb = taxas(ant).reuniaoPorMil;
    out.push({ contexto: g.contexto, rotulo: g.rotulo, atual: g, anterior: ant, deltaPorMil: ta != null && tb != null ? ta - tb : null });
  }
  for (const [k, g] of b) {
    if (vistos.has(k)) continue;
    out.push({ contexto: g.contexto, rotulo: g.rotulo, atual: somaVazia(), anterior: g, deltaPorMil: null });
  }
  return out;
}

/** Uma linha da RPC `ideias_por_faixa`: o crédito de um disparo separado pelo tempo do lead. */
export interface LinhaFaixa {
  template_name: string;
  wa_account_id: string | null;
  disparo_dia: string;
  faixa: string;
  leads: number | string;
  respostas: number | string;
  reunioes: number | string;
  compareceram: number | string;
  vendas: number | string;
  amostra: string | null;
  amostra_hash: string | null;
  contexto: string | null;
  angulo: string | null;
  fonte: "ia" | "regra" | null;
}

/** Uma linha da RPC `ideias_gatilhos`: o motivo de uma reunião, lido pela IA na conversa. */
export interface LinhaGatilho {
  faixa: string;
  gatilho: string;
  template_name: string;
  disparo_dia: string;
  resumo: string | null;
  comprou: boolean | null;
}

const paraIdeia = (l: LinhaFaixa): LinhaIdeia => ({
  template_name: l.template_name, wa_account_id: l.wa_account_id, numero_nome: null, disparo_dia: l.disparo_dia,
  leads: l.leads, respostas: l.respostas, reunioes: l.reunioes, compareceram: l.compareceram, vendas: l.vendas,
  envios: null, amostra: l.amostra, amostra_hash: l.amostra_hash, contexto: l.contexto, chamada: null,
  angulo: l.angulo, gancho: null, tem_oferta: null, quem_assina: null, resumo: null, fonte: l.fonte,
});

export interface GrupoAngulo extends Soma {
  angulo: string | null;
  rotulo: string;
}

export interface GrupoGatilho {
  gatilho: string;
  rotulo: string;
  reunioes: number;
  vendas: number;
  exemplos: string[];
}

export interface GrupoFaixa extends Soma {
  faixa: string;
  rotulo: string;
  dias: string;
  /** Ângulos da mensagem, do que mais agenda por 1.000 leads (com piso de leads) ao que menos. */
  angulos: GrupoAngulo[];
  contextos: GrupoContexto[];
  mensagens: GrupoMensagem[];
  gatilhos: GrupoGatilho[];
  /** Reuniões lidas pela IA na conversa (base dos gatilhos). */
  gatilhosLidos: number;
}

/** Ordena por reuniões por 1.000 leads quem tem volume; quem está abaixo do piso vai para o fim. */
export function ordenarPorTaxa<T extends Soma>(lista: T[], piso = PISO_LEADS): T[] {
  const t = (s: Soma) => taxas(s).reuniaoPorMil ?? -1;
  return [...lista].sort((a, b) => {
    const va = a.leads >= piso, vb = b.leads >= piso;
    if (va !== vb) return va ? -1 : 1;
    return t(b) - t(a) || b.reunioes - a.reunioes;
  });
}

export function porAngulo(linhas: LinhaIdeia[]): GrupoAngulo[] {
  const mapa = new Map<string, GrupoAngulo>();
  for (const l of linhas) {
    const k = l.angulo ?? "";
    let g = mapa.get(k);
    if (!g) {
      g = { ...somaVazia(), angulo: k || null, rotulo: rotuloAngulo(k || null) };
      mapa.set(k, g);
    }
    somar(g, l);
  }
  return ordenarPorTaxa([...mapa.values()]);
}

export function porGatilho(linhas: LinhaGatilho[]): GrupoGatilho[] {
  const mapa = new Map<string, GrupoGatilho>();
  for (const l of linhas) {
    let g = mapa.get(l.gatilho);
    if (!g) {
      g = { gatilho: l.gatilho, rotulo: rotuloGatilho(l.gatilho), reunioes: 0, vendas: 0, exemplos: [] };
      mapa.set(l.gatilho, g);
    }
    g.reunioes += 1;
    if (l.comprou) g.vendas += 1;
    if (l.resumo && g.exemplos.length < 3 && !g.exemplos.includes(l.resumo)) g.exemplos.push(l.resumo);
  }
  return [...mapa.values()].sort((a, b) => b.reunioes - a.reunioes || b.vendas - a.vendas);
}

/** Soma por tempo do lead, na ordem das faixas. Faixa sem disparo não aparece. */
export function porFaixa(linhas: LinhaFaixa[], gatilhos: LinhaGatilho[] = []): GrupoFaixa[] {
  const out: GrupoFaixa[] = [];
  for (const f of [...FAIXAS, "sem_cadastro"]) {
    const ls = linhas.filter((l) => l.faixa === f).map(paraIdeia);
    if (!ls.length) continue;
    const gs = gatilhos.filter((g) => g.faixa === f);
    const g: GrupoFaixa = {
      ...total(ls), faixa: f, rotulo: ROTULO_FAIXA[f] ?? f, dias: DIAS_FAIXA[f] ?? "",
      angulos: porAngulo(ls), contextos: porContexto(ls), mensagens: porMensagem(ls),
      gatilhos: porGatilho(gs), gatilhosLidos: gs.length,
    };
    out.push(g);
  }
  return out;
}

/** A matriz tempo do lead × ângulo: uma soma por célula (a tela pinta pela taxa por 1.000). */
export function matrizFaixaAngulo(linhas: LinhaFaixa[]): Map<string, Map<string, Soma>> {
  const m = new Map<string, Map<string, Soma>>();
  for (const l of linhas) {
    const lin = m.get(l.faixa) ?? new Map<string, Soma>();
    m.set(l.faixa, lin);
    const k = l.angulo ?? "";
    const s = lin.get(k) ?? somaVazia();
    lin.set(k, s);
    somar(s, paraIdeia(l));
  }
  return m;
}

/** 2 casas com vírgula (regra 5). */
export const fmt2 = (v: number | null | undefined) =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (v: number | null | undefined) => (v == null ? "—" : `${fmt2(v)}%`);
export const inteiro = (v: number) => v.toLocaleString("pt-BR");
