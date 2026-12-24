// FONTE ÚNICA do "presente da Escola" — o convite para a biblioteca gratuita da PPGVET
// que o João manda ANTES de encerrar um atendimento que terminou SEM reunião marcada
// (decisão do usuário 2026-08-05: "antes de decidir se vai temporizar, pausar ou arquivar,
// envie o link e a informação do curso gratuito").
//
// Por que aqui e não dentro de cada prompt: são QUATRO personas
// (validacao/qualificador/recontato/campanha_direta) + o webchat, e o prompts.ts é um
// arquivo GERADO pela extração do n8n (edição manual lá é apagada numa reextração). O bloco
// é apensado ao system prompt no ponto único onde ele é montado (index.ts), então a régua e
// o LINK vivem em UM lugar só e nenhuma persona pode divergir.
//
// ⚠️ ESPELHO: a mesma régua está nas tool-descriptions de `pausa_ia`,
// `temporizador_proxima_turma` e `agendar_retorno` (banco, `lista_tools_claude`, migration
// agente_presente_escola_gratuita_antes_de_encerrar) — a description pesa MAIS que o prompt
// na decisão do modelo. Mudou o texto/link aqui → reflita lá (e na rubrica de teste).

import { alguemDoTimeAssume, type Encerramento } from './encerramento.ts';

export const LINK_ESCOLA_GRATUITA = 'https://escoladeespecializacao.ppgvet.com.br';

/**
 * O link que SAI no WhatsApp, com UTM no padrão de `src/lib/marketing/utmPadrao.ts`
 * (WhatsApp individual: source whatsapp, medium social, peça = quem mandou; padrão v4 de 17/11/2026, antes no utm_term). O cru acima fica para o
 * prompt, a detecção (`jaTemOPresente`) e o webchat: UTM entre os nossos próprios sites
 * abriria sessão nova na GA4 e apagaria a origem real da visita.
 */
/**
 * Campanha da Escola: `escola`, sem mês — a Escola fica sempre aberta, como a pós (decisão do usuário, 16/11/2026; antes
 * `curso-escola-de-especializacao-<mês>`). É o mesmo nome que o gerador Links com UTM monta para a página geral da Escola.
 */
export const campanhaEscola = (): string => 'escola';

export const linkEscolaWhatsapp = (meio: 'ia' | 'automacao'): string =>
  `${LINK_ESCOLA_GRATUITA}/?utm_source=whatsapp&utm_medium=social&utm_campaign=${campanhaEscola()}&utm_content=${meio}`;

/**
 * 14/10/2026 (Gustavo): "vamos parar de enviar o link da escola de especialização". Desligado, o
 * convite de despedida sai de todas as personas do WhatsApp: o anexo em código (mereceOPresente), o
 * bloco do prompt (comBlocoDaEscola) e as instruções de despedida (regrasDaRodada.ts). As descrições
 * das ferramentas perderam a frase no banco (migration 20261014120000) e em tools-luna.ts. O lead
 * que PEDE o link continua recebendo (comLinkPedido). Religar = trocar para true e repor as frases.
 */
export const PRESENTE_ESCOLA_ATIVO = false;

/** Bloco apensado ao system prompt de TODAS as personas do agente (e do webchat). */
export const BLOCO_ESCOLA_GRATUITA = [
  '',
  '---',
  '',
  '## 🎁 ANTES DE ENCERRAR: o presente da Escola (regra dura, vale sobre tudo que veio acima)',
  '',
  'Toda conversa que termina SEM reunião marcada leva um presente de despedida: a biblioteca'
    + ' gratuita da PPGVET. Mande o convite **na MESMA resposta** em que você se despede e chama'
    + ' `pausa_ia`, `temporizador_proxima_turma` ou `agendar_retorno` — nunca depois, nunca'
    + ' "te mando em seguida".',
  '',
  '**Vale em TODO encerramento sem agendamento**, seja ele qual for: desinteresse confirmado'
    + ' depois da retenção, pedido pra parar de receber mensagem, formação incompatível, lead'
    + ' sem graduação nenhuma (o que arquiva o contato), estudante que conclui fora do prazo,'
    + ' "me chama quando abrir a próxima turma", "vou pensar/analisar", pedido de ligação ou de'
    + ' atendimento humano.',
  '',
  '**NÃO mande** quando: a reunião foi marcada (aí a conversa não acabou), o lead já é aluno'
    + ' nosso, ele informou que pagou a matrícula, ou você já mandou esse convite nesta conversa'
    + ' — a OFERTA é UMA vez só.',
  '',
  '✅ Exceção que vale sempre: se a pessoa PEDIR o link ("me manda o link", "perdi o acesso",'
    + ' "qual o site?", "não acho onde entrar"), mande o endereço de novo NA HORA, na própria'
    + ' resposta, mesmo que já tenha mandado antes. Pedido não é oferta: quem pede quer o link,'
    + ' não uma explicação de que ele continua ativo.',
  '',
  'Modelo (adapte ao seu tom de sempre; o LINK é literal e não muda):',
  '',
  '> "antes de te deixar ir: a ppgvet tem uma biblioteca de conteúdo aberta e'
    + ' totalmente gratuita, que fica à sua disposição de qualquer jeito.',
  '> são mais de 10 cursos gratuitos, além de artigos científicos, resumos, e-books, materiais'
    + ' didáticos, aulas abertas de pós-graduação e certificados, tudo num lugar só.',
  `> ${LINK_ESCOLA_GRATUITA}`,
  '> é um presente da ppgvet educação pra vc, aproveita."',
  '',
  `⛔ O endereço é EXATAMENTE ${LINK_ESCOLA_GRATUITA}. Nunca invente outro, nunca encurte,`
    + ' nunca troque por "link na bio" ou por uma promessa de mandar depois.',
  '',
  '⛔ Isso é DESPEDIDA, não é moeda de troca. É PROIBIDO oferecer a biblioteca no meio da'
    + ' conversa pra contornar objeção, e PROIBIDO apresentá-la como alternativa à reunião'
    + ' ("em vez da call, te mando um curso grátis" é proibido). Enquanto existir chance de'
    + ' marcar a reunião, sua missão continua sendo a reunião — o presente só entra quando a'
    + ' conversa já acabou.',
].join('\n');

/**
 * Anexa o presente ao prompt JÁ RENDERIZADO da persona.
 * ⚠️ Por isso o bloco NÃO usa placeholders `{{ $json.* }}`: ele entra depois do
 * `renderPrompt`, então um placeholder aqui chegaria cru ao modelo (e ao lead).
 */
export function comPresenteEscola(promptRenderizado: string): string {
  return `${promptRenderizado}\n${BLOCO_ESCOLA_GRATUITA}`;
}

// ── O presente sai em CÓDIGO, não por instrução ────────────────────────────────
// Medido em 30 dias (21/08/2026), sobre 4.732 chamadas de `pausa_ia`: das despedidas que
// DEVIAM levar o convite, só 25%–35% levaram. Em número absoluto são ~3.260 encerramentos
// legítimos que saíram sem a biblioteca. Dois casos chamam atenção porque a régua acima os
// cita nominalmente e mesmo assim deu ZERO: "conclui a graduação fora do prazo de 90 dias"
// (162 pausas, 0%) e "não possui graduação completa" (54 pausas, 0%).
//
// O bloco de prompt continua — ele ensina o tom e o contexto. Mas quem GARANTE o envio é
// esta função, pelo mesmo princípio do bloco de confirmação de reunião: o que vale sempre
// e não pode depender do modelo lembrar sai em código.

/** O convite, palavra por palavra igual ao modelo do prompt (nenhuma voz nova). */
export const CONVITE_ESCOLA = [
  'antes de te deixar ir: a ppgvet tem uma biblioteca de conteúdo aberta e totalmente'
    + ' gratuita, que fica à sua disposição de qualquer jeito.',
  'são mais de 10 cursos gratuitos, além de artigos científicos, resumos, e-books,'
    + ' materiais didáticos, aulas abertas de pós-graduação e certificados, tudo num lugar só.',
  linkEscolaWhatsapp('ia'),
  'é um presente da ppgvet educação pra vc, aproveita.',
].join('\n');

/** Já foi mandado? Basta o link aparecer — é o que a régua chama de "UMA vez só". */
export function jaTemOPresente(texto: string | null | undefined): boolean {
  return String(texto ?? '').includes(LINK_ESCOLA_GRATUITA);
}

/**
 * Este encerramento leva o presente?
 *
 * ⚠️ **Default-SIM**, ao contrário de `ehDespedidaDeVerdade`. A assimetria é deliberada e
 * vem do custo de cada erro:
 *   • errar pra MENOS (não mandar numa despedida real) custa um lead que ia embora sem
 *     nada — e é o erro que está acontecendo ~3.260 vezes por mês;
 *   • errar pra MAIS (mandar quando alguém do time vai assumir) custa uma mensagem
 *     autocontraditória — "beleza, já vou te ligar" seguido de "antes de te deixar ir".
 *     Medido: 46 casos em 30 dias.
 * Um é 70× o outro. Então só os quatro casos RECONHECIDOS de continuação ficam de fora;
 * motivo que ninguém classificou leva o presente.
 */
export function mereceOPresente(e: Encerramento | null, jaEstaNaEscola = false, ativo = PRESENTE_ESCOLA_ATIVO): boolean {
  if (!ativo) return false;
  // Quem já tem o acesso não é convidado de novo (decisão do diretor, 21/08/2026): o
  // convite é captação, e mandá-lo pra quem já está dentro é o agente mostrando que não
  // sabe com quem fala. Medido no dia: 2.607 contatos com a tag da Escola, 2.351 deles
  // (92%) também leads do SDR — sem este gate, quase toda a base da Escola receberia.
  if (jaEstaNaEscola) return false;
  if (!e) return false;
  // `agendar_retorno` e o temporizador encerram a conversa sem reunião (o lead volta lá na
  // frente) — a régua os cita nominalmente: "me chama quando abrir a próxima turma" e o
  // estudante que conclui fora do prazo.
  if (e.tool === 'agendar_retorno' || e.tool === 'temporizador_proxima_turma') return true;
  if (e.tool !== 'pausa_ia') return false;
  return !alguemDoTimeAssume(e);
}

/** Anexa o presente ao que o modelo escreveu, se ainda não foi mandado nesta conversa. */
export function comPresenteNaDespedida(
  texto: string,
  encerramento: Encerramento | null,
  conversaAteAgora: string,
  jaEstaNaEscola = false,
  ativo = PRESENTE_ESCOLA_ATIVO,
): { texto: string; anexou: boolean } {
  if (!mereceOPresente(encerramento, jaEstaNaEscola, ativo)) return { texto, anexou: false };
  if (jaTemOPresente(texto) || jaTemOPresente(conversaAteAgora)) return { texto, anexou: false };
  return { texto: `${texto.trimEnd()}\n\n${CONVITE_ESCOLA}`, anexou: true };
}

/**
 * Substitui o bloco do presente quando a pessoa JÁ tem acesso à Escola.
 * Sem isto o modelo continuaria oferecendo por conta própria — a guarda de código só
 * impede o anexo automático, não o que ele escreve espontaneamente.
 */
export const NOTA_JA_ESTA_NA_ESCOLA = [
  '',
  '---',
  '',
  '## 🎁 O presente da Escola: ESTA PESSOA JÁ TEM ACESSO',
  '',
  'Ela já se cadastrou na Escola de Especialização e já recebeu o link de acesso.',
  '',
  '⛔ **NÃO ofereça a biblioteca gratuita nem a apresente como novidade** — nem na despedida,'
    + ' nem no meio da conversa. Oferecer acesso a quem já tem é o jeito mais rápido de mostrar'
    + ' que você não sabe com quem está falando.',
  '',
  '✅ Mas se ELA PEDIR o link ou o acesso ("me manda o link", "perdi o acesso", "qual o site?",'
    + ' "não acho onde entrar", "me manda de novo"), mande o endereço NA HORA, na própria'
    + ' resposta, sem pedir confirmação e sem dizer só que "continua ativo" ou que "já mandei'
    + ` antes": ${LINK_ESCOLA_GRATUITA} — ela entra com o cadastro que já tem. Quem pede quer o`
    + ' link, não uma explicação. (Caso Leandro, 10/09/2026: pediu duas vezes, o agente respondeu'
    + ' que o acesso "continuava ativo" e não mandou; uma atendente teve que colar o link.)',
  '',
  'Se ELA puxar o assunto do conteúdo gratuito sem pedir o link, fale com naturalidade de quem'
    + ' sabe que ela já está lá dentro ("aproveita que já tá tudo liberado aí"). A conversa segue'
    + ' sendo sobre a pós.',
].join('\n');

/** Apensa ao prompt o bloco certo: o convite, ou o aviso de que ela já está dentro. */
export function comBlocoDaEscola(promptRenderizado: string, jaEstaNaEscola: boolean, ativo = PRESENTE_ESCOLA_ATIVO, linkDoFluxo?: string): string {
  // Quem está no fluxo do link da Escola (fluxoDaEscola.ts) entra pela Academy: o endereço do aviso é o de lá.
  const nota = linkDoFluxo ? NOTA_JA_ESTA_NA_ESCOLA.replaceAll(LINK_ESCOLA_GRATUITA, linkDoFluxo) : NOTA_JA_ESTA_NA_ESCOLA;
  // Sem o convite, quem não está na Escola não recebe bloco nenhum; quem está segue com o aviso
  // (não oferecer, mas mandar o link se pedir).
  if (!ativo) return jaEstaNaEscola ? `${promptRenderizado}\n${nota}` : promptRenderizado;
  return jaEstaNaEscola
    ? `${promptRenderizado}\n${nota}`
    : comPresenteEscola(promptRenderizado);
}

// ── PEDIU O LINK? O LINK SAI, EM CÓDIGO (2026-09-11, caso Leandro) ────────────────
// A pessoa já estava na Escola, escreveu "Me manda o link" e o João respondeu "esse acesso
// já é o mesmo que te mandei antes, o link continua ativo" — obedecendo ao ⛔ do bloco acima,
// que até então proibia mandar o link a quem já tem acesso SEM abrir exceção pro pedido. Uma
// atendente teve que colar o endereço na mão. O prompt agora abre a exceção; esta guarda
// GARANTE (mesmo princípio do presente na despedida: o que vale sempre não depende de o
// modelo lembrar). Ela só ACRESCENTA o endereço ao que o modelo escreveu, nunca troca texto.
//
// Quando dispara — as duas condições juntas:
//   1. a mensagem do lead pede link/acesso/site/endereço (verbo de pedir + "link", ou
//      ⚠️ depois do verbo vai lookahead de espaço/pontuação, não \b: em JS \w é ASCII e
//      "cadê "/"me dá " não formam fronteira de palavra;
//      "perdi/não acho o acesso", ou "qual o site/link", ou "link de novo");
//   2. o pedido é sobre a ESCOLA: ou a mensagem cita escola/biblioteca/curso gratuito, ou o
//      contexto já é da Escola (a pessoa tem a tag, ou o link já apareceu nesta conversa).
// Não dispara quando a mensagem fala de reunião/meet/call/ligação — aí o "link" pedido é o
// da reunião, e esse quem manda é o fluxo de agendamento.

const RE_PEDE_LINK =
  /\b(manda|mande|envia|envie|passa|passe|reenvia|reenvie|encaminha|encaminhe|tem|teria|pode mandar|consegue mandar|me d[aá]|preciso d[oe]|quero)(?=[\s,.!?:;]|$)[^\n]{0,40}\b(link|acesso|site|endere[çc]o|p[aá]gina)\b/i;
const RE_PERDEU_ACESSO =
  /\b(perdi|n[ãa]o (acho|encontro|consigo (achar|encontrar|entrar|acessar)|tenho mais)|cad[êe]|onde (t[áa]|est[áa]|fica|entro|acesso))(?=[\s,.!?:;]|$)[^\n]{0,40}\b(link|acesso|site|endere[çc]o|p[aá]gina|escola|biblioteca|curso)/i;
const RE_QUAL_LINK = /\bqual\b[^\n]{0,20}\b(link|site|endere[çc]o|p[aá]gina)\b/i;
const RE_LINK_DE_NOVO = /\b(link|acesso)\b[^\n]{0,20}\b(de novo|novamente|outra vez)\b/i;
const RE_ASSUNTO_ESCOLA = /escola|biblioteca|gratuit|curso livre|cursos livres|especializa/i;
const RE_ASSUNTO_REUNIAO = /reuni[ãa]o|meet|\bcall\b|liga[çc][ãa]o|videochamada|\bzoom\b/i;

/**
 * O lead está pedindo o link da Escola?
 * `contextoEscola` = a pessoa tem a tag da Escola OU o link já apareceu nesta conversa —
 * sem isso, "me manda o link" sozinho é ambíguo demais e a guarda fica quieta.
 */
export function pediuLinkDaEscola(mensagemDoLead: string | null | undefined, contextoEscola: boolean): boolean {
  const m = String(mensagemDoLead ?? '').trim();
  if (!m) return false;
  if (RE_ASSUNTO_REUNIAO.test(m)) return false;
  const pede = RE_PEDE_LINK.test(m) || RE_PERDEU_ACESSO.test(m) || RE_QUAL_LINK.test(m) || RE_LINK_DE_NOVO.test(m);
  if (!pede) return false;
  return RE_ASSUNTO_ESCOLA.test(m) || contextoEscola;
}

// A RESPOSTA do modelo desempata o "me manda o link" ambíguo (medido no harness, 11/09):
// com horários recém-oferecidos, o João leu o pedido como link do MEET ("esse link só sai
// depois que a gente fechar um horário") — e aí grudar o endereço da Escola seria errado.
// Se a resposta fala de reunião/horário e NÃO fala de acesso/escola, o pedido era do Meet.
const RE_RESPOSTA_ESCOLA = /acesso|escola|biblioteca|cadastro|cursos? gratuit/i;
const RE_RESPOSTA_REUNIAO = /reuni[ãa]o|meet|\bcall\b|hor[áa]rio|encaixe|agendar|fechar um/i;

/**
 * Link da Escola que o MODELO escreveu sem UTM ganha a do WhatsApp (`linkEscolaWhatsapp('ia')`).
 * Mexe só no endereço; pontuação colada no fim fica onde estava. Link já marcado passa igual.
 */
export function marcarLinkEscola(texto: string): string {
  return texto.replace(/https?:\/\/escoladeespecializacao\.ppgvet\.com\.br[^\s]*/gi, (url) => {
    if (/utm_/i.test(url)) return url;
    const [, base, fim] = url.match(/^(.*?)([.,;:!?)]*)$/)!;
    try {
      const u = new URL(base);
      for (const [k, v] of new URL(linkEscolaWhatsapp('ia')).searchParams) u.searchParams.set(k, v);
      return u.toString() + fim;
    } catch {
      return url;
    }
  });
}

/**
 * Garante o endereço na resposta a quem pediu. Só acrescenta; se o modelo já pôs, nada muda,
 * exceto a UTM no link que ele escreveu cru (`marcarLinkEscola`). Roda em toda resposta do WhatsApp.
 */
export function comLinkPedido(
  textoDoModelo: string,
  mensagemDoLead: string | null | undefined,
  contextoEscola: boolean,
  /** O link de acesso de quem está no fluxo do link da Escola (fluxoDaEscola.ts): é ele que vai, não o endereço antigo. */
  linkDoFluxo?: string,
): { texto: string; anexou: boolean } {
  const texto = marcarLinkEscola(textoDoModelo);
  if (!pediuLinkDaEscola(mensagemDoLead, contextoEscola || Boolean(linkDoFluxo))) return { texto, anexou: false };
  if (linkDoFluxo ? texto.includes(linkDoFluxo) : jaTemOPresente(texto)) return { texto, anexou: false };
  if (!RE_RESPOSTA_ESCOLA.test(texto) && RE_RESPOSTA_REUNIAO.test(texto)) return { texto, anexou: false };
  const base = texto.trimEnd();
  const link = linkDoFluxo ?? linkEscolaWhatsapp('ia');
  return { texto: base ? `${base}\n${link}` : link, anexou: true };
}
