// Guardas DETERMINÍSTICAS da saída do webchat.
//
// A régua pra uma regra morar aqui e não no prompt: ela vale SEMPRE, sem exceção, e violar
// custa caro. O modelo acerta ~19 em 20 — o que está aqui é o que não pode depender disso.
// Regra que depende de julgamento (tom, ordem, o que dizer) continua no prompt.
//
// Tudo aqui é só do WEBCHAT: não passa pelo saida.ts, que é compartilhado com o WhatsApp.

// Encerramento e nome são COMPARTILHADOS com o agente de WhatsApp — moram em
// ../crm-agente-sdr/ (mesmo padrão do escolaGratuita.ts, que este agente já importa de lá).
// Reexportados aqui pra que o resto do webchat continue enxergando um lugar só.
export type { Encerramento } from '../crm-agente-sdr/encerramento.ts';
import { type Encerramento, motivoDoEncerramento, type MotivoEncerramento } from '../crm-agente-sdr/encerramento.ts';
export {
  alguemDoTimeAssume, ehDespedidaDeVerdade, motivoDoEncerramento, INSTRUCAO_POS_PASSAGEM,
} from '../crm-agente-sdr/encerramento.ts';
export { notaDoNome } from '../crm-agente-sdr/nomeDoLead.ts';

// ── 1. Despedida por MOTIVO ────────────────────────────────────────────────────
// Rodada de 20/08: a despedida de quem DESISTIU saiu para o lead sem graduação (q-01),
// pra quem já era aluno (q-04), pra quem pediu atendimento humano (q-05) e pra quem só
// pediu um prazo (q-06). Duas causas diferentes com o mesmo sintoma: nos três primeiros o
// MODELO escolheu o texto errado tendo o certo no roteiro; no último saiu o texto fixo do
// código. Por isso o texto passou a ser NOSSO, sempre: o modelo decide qual é a situação
// (chamando a tool com o tipo/motivo certo), a frase quem escolhe é esta função.
// A seleção mora no módulo compartilhado encerramento.ts; as frases do site são estas, em português escrito
// (dono, 30/12/2026). O WhatsApp segue com as dele.
const DESPEDIDAS: Record<Exclude<MotivoEncerramento, 'ligacao'>, string> = {
  sem_graduacao: 'Nossas pós seguem o modelo lato sensu, que pede graduação completa para a matrícula. '
    + 'Fique à vontade para nos procurar quando concluir, vai ser um prazer marcar essa conversa.',
  sem_graduacao_na_area: 'Nossas pós seguem o modelo lato sensu, que pede graduação completa para a matrícula. '
    + 'Vou passar seu contato para alguém do time falar com você.',
  sem_agenda: 'Só um momento, por favor.',
  humano: 'Claro, já te passo para alguém do time.',
  aluno: 'Esse convite era para quem ainda não é aluno, desculpa a confusão. '
    + 'Vou te direcionar para alguém do suporte, que cuida da sua turma.',
  incompativel: 'Essa pós aceita algumas formações específicas, e a sua graduação não está entre elas. '
    + 'Fique à vontade para nos procurar futuramente, vai ser um prazer te ajudar.',
  proxima_turma: 'Fechado, deixo anotado para te chamar quando abrir a próxima turma. Obrigado.',
  cancelamento: 'Tranquilo, já vou verificar isso para você.',
  desinteresse: 'Tranquilo, agradeço sua preferência pelo Grupo PPG e fico à disposição se precisar.',
};
export const DESPEDIDA_GENERICA = DESPEDIDAS.desinteresse;
export const PASSAGEM_PARA_O_TIME = DESPEDIDAS.humano;

export function despedidaDe(e: Encerramento | null): string | null {
  const motivo = e && motivoDoEncerramento(e);
  return motivo && motivo !== 'ligacao' ? DESPEDIDAS[motivo] : null;
}

export const LINK_ESCOLA = 'https://academy.ppgvet.com.br/escola';
export const CONVITE_DA_ESCOLA = 'Antes de você ir, um presente: a PPGVET tem uma biblioteca aberta e gratuita, '
  + `com mais de 10 cursos, artigos, e-books e certificados. Aproveite: ${LINK_ESCOLA}`;

// ── 2. O material vai pro WhatsApp, não pro chat ───────────────────────────────
// cron-04: "Consegui te mandar aqui, oh" e "já te mandei ali em cima". O PDF sai por
// template no WhatsApp e NÃO aparece no chat — o lead procura, não acha, e conclui que
// levou mentira. É o espelho do bug de canal do lado do WhatsApp.
const RE_CANAL: [RegExp, (...m: string[]) => string][] = [
  [/\b(aqui|ali|logo)\s+(em\s+)?cima\b/gi, () => "no seu whats"],
  [/\bacima\s+(nesta|nessa)\s+conversa\b/gi, () => "no seu whats"],
  // "Consegui te mandar aqui, oh" — a flexão do verbo varia, então ela é preservada e só
  // o "aqui" (e o "oh" que às vezes vem junto) é que troca de lugar.
  [/\bmand(ei|ar|ando|o)\s+aqui\b(\s*,?\s*oh\b)?/gi, (_i, flexao) => `mand${flexao} no seu whats`],
];

/** Troca referências ao chat por referência explícita ao WhatsApp. */
export function corrigirCanal(texto: string): { texto: string; trocou: boolean } {
  let saida = texto;
  for (const [re, por] of RE_CANAL) saida = saida.replace(re, por as never);
  return { texto: saida, trocou: saida !== texto };
}

// ── 3. Nome que o lead nunca disse ─────────────────────────────────────────────
// q-03: o visitante se chamava "Gustavo Teste" e ele encerrou com "tranquilo, bruno".
// Nome inventado é o erro mais visível que existe — a pessoa sabe o próprio nome.
// ⚠️ Guarda ESTREITA de propósito: só mexe no vocativo depois de uma saudação conhecida,
// e só quando a palavra parece nome (capitalizada ou uma das minúsculas comuns do tom
// dele). Qualquer coisa mais ampla começaria a comer curso e nome de monitor.
// A pontuação DEPOIS do nome é OBRIGATÓRIA no match, por dois motivos. Primeiro, sem ela
// tirar "bruno" de "tranquilo, bruno." deixaria "tranquilo,." na tela. Segundo, e mais
// importante: vocativo de verdade é isolado por pontuação dos dois lados. Sem essa
// exigência a guarda comia a primeira palavra de qualquer frase — "Bacana, faz sentido"
// virava "Bacana,sentido", porque "faz" só precisava não estar na lista de exceções.
const RE_VOCATIVO = /\b(oi|olá|ola|tranquilo|tranquila|beleza|show|fechado|bacana|certo|obrigado|obrigada|valeu)\s*,\s*([A-Za-zÀ-ÿ]{3,20})\s*([.,!?;]|$)/gi;

// O nome ABRINDO a frase, sem saudação antes: "Márcia, sua formação já é atendida".
//
// ⚠️ Aceita MINÚSCULA também (21/08/2026). A versão anterior exigia inicial maiúscula e
// deixou passar "vitória, então segue assim:" numa conversa real — a lead respondeu "e não
// me chamo vitória". O João escreve tudo em caixa baixa por regra de persona, então exigir
// maiúscula era pedir justamente o que ele nunca produz.
//
// O que segura o falso positivo não é a caixa, é a vírgula colada + a lista de exceções:
// "beleza,", "então,", "certo," e companhia estão todas em NAO_SAO_NOME.
const RE_NOME_ABRINDO = /^\s*([a-zà-ÿA-ZÀ-Ý][a-zà-ÿ]{2,15})\s*,\s*/;

// Palavra que o João usa muito no começo de frase e que NÃO é nome. A lista é a única
// coisa entre a guarda e um falso positivo, então ela puxa pro conservador: na dúvida,
// entra aqui e o texto passa intacto.
const NAO_SAO_NOME = new Set([
  "então", "entao", "mas", "vc", "você", "voce", "só", "so", "já", "ja", "aqui", "isso",
  "tudo", "bom", "boa", "sim", "não", "nao", "pode", "vamos", "acho", "vou", "dá", "da",
  "consigo", "top", "legal", "certo", "beleza", "show", "tranquilo", "tranquila",
  "perfeito", "claro", "prontinho", "pronto", "ótimo", "otimo", "bacana", "olha", "opa",
  "oi", "olá", "ola", "fechou", "fechado", "boas", "valeu", "obrigado", "obrigada",
  "sobre", "quanto", "antes", "depois", "agora", "hoje", "amanhã", "amanha", "certeza",
  "importante", "detalhe", "resumindo", "inclusive", "aliás", "alias", "bem", "veja",
]);

/**
 * Remove o vocativo quando o nome não é o do lead. Devolve o que tirou pra virar log —
 * a guarda é frágil por natureza e a gente precisa ver se algum dia comeu algo legítimo.
 */
export function tirarNomeInventado(
  texto: string,
  nomeDoLead: string,
): { texto: string; removidos: string[] } {
  const permitidos = new Set(
    String(nomeDoLead ?? "").toLowerCase().split(/\s+/).filter((p) => p.length >= 3),
  );
  const removidos: string[] = [];
  const suspeito = (palavra: string) => {
    const p = palavra.toLowerCase();
    return !NAO_SAO_NOME.has(p) && !permitidos.has(p);
  };

  let saida = texto.replace(
    RE_VOCATIVO,
    (inteiro, saudacao: string, palavra: string, pontuacao: string) => {
      if (!suspeito(palavra)) return inteiro;
      removidos.push(palavra);
      // Fica a saudação com a pontuação que vinha depois do nome ("tranquilo, bruno." →
      // "tranquilo."). Sem pontuação no original, a vírgula segura a frase.
      return `${saudacao}${pontuacao || ","}`;
    },
  );

  // Segundo formato, achado no reteste: o nome ABRE a frase, sem saudação antes
  // ("Márcia, sua formação já é atendida"). Exige inicial maiúscula e a vírgula logo
  // depois — sem isso comeria o começo de qualquer frase.
  saida = saida.replace(RE_NOME_ABRINDO, (inteiro, palavra: string) => {
    if (!suspeito(palavra)) return inteiro;
    removidos.push(palavra);
    return "";
  });

  return { texto: saida, removidos };
}

// ── 4. Reunião marcada sem o link ──────────────────────────────────────────────
// ag-07: criou a reunião no banco, com link válido, e encerrou com "tá tudo certo então
// com sua reunião marcada pra hoje às 14h30". Sem link, o lead não tem como entrar — é
// falta de comparecimento garantida. O dado existe no retorno da tool; não pode depender
// do modelo copiar.
const RE_RESULTADO = /data:\s*(.+?),\s*monitor:\s*(.+?),\s*link:\s*(\S+)/i;

/** Monta o bloco de confirmação a partir do que `confirmar_agendamento` devolveu. */
export function blocoConfirmacao(resultado: string): string | null {
  const m = RE_RESULTADO.exec(String(resultado ?? ""));
  if (!m) return null;
  const [, data, monitor, link] = m;
  if (!/^https?:\/\//.test(link)) return null;
  return [
    "Horário reservado pra você:",
    `Data: ${data.trim()} de Brasília`,
    `Monitor: ${monitor.trim()}`,
    `Link do Meet: ${link.trim()}`,
    "",
    "Se não conseguir comparecer, me avise com 2h de antecedência para eu remarcar. Qualquer dúvida, é só me chamar por aqui.",
  ].join("\n");
}

/** O link já está em alguma das falas que vão sair? */
export function temLinkDeMeet(chunks: string[]): boolean {
  return chunks.some((c) => /meet\.google\.com\/\S+/i.test(c));
}

// ── 5. O texto como sai no site ────────────────────────────────────────────────
// Dono, 30/12/2026: sem emoji, sem abreviação e com o endereço atual da Escola (o antigo só redireciona). O roteiro
// já pede; aqui vale para tudo que a IA escreve. Maiúscula, travessão e "!" são do humanizarTexto.
const RE_EMOJI = /[ \t]*(?:\p{Emoji_Presentation}|[\u{1F300}-\u{1FAFF}]|\u{FE0F}|\u{200D})+/gu;
const RE_ESCOLA_ANTIGA = /https?:\/\/escoladeespecializacao\.ppgvet\.com\.br\/?(?![\w-])/gi;
const POR_EXTENSO: Record<string, string> = { vc: 'você', vcs: 'vocês', hj: 'hoje', tb: 'também', tbm: 'também', meet: 'Meet', ppgvet: 'PPGVET' };
// Palavra inteira, fora de link e e-mail.
const RE_ABREVIADA = /(?<![\p{L}\d./@_-])(vcs?|hj|tbm?|meet|ppgvet)(?![\p{L}\d/@_-]|\.\p{L})/giu;

export function textoDoSite(chunks: string[]): string[] {
  return chunks.map((c) => c
    .replace(RE_EMOJI, '').replace(/^[ \t]+/gm, '')
    .replace(RE_ESCOLA_ANTIGA, LINK_ESCOLA)
    .replace(RE_ABREVIADA, (p) => {
      const cheia = POR_EXTENSO[p.toLowerCase()];
      return p[0] === p[0].toUpperCase() ? cheia[0].toUpperCase() + cheia.slice(1) : cheia;
    })
    .trim()).filter(Boolean);
}
