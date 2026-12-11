// Pedido de valor (08/12/2026, desenho do Gustavo; chave de ensaio `quebra_do_valor`).
//
// O que havia: o lead perguntava "qual valor?" e a IA mandava o cronograma na hora (o PDF traz o valor
// integral). Caso de 08/12: um vendedor tinha acabado de oferecer dois horários, o lead perguntou o valor
// e recebeu o PDF um minuto depois. O valor integral chegava antes de qualquer conversa sobre a condição.
//
// O que passa a ser, com a chave ligada (SDR Pós no WhatsApp):
//   1º pedido de valor   o cronograma NÃO sai. O lead recebe a fala da condição com o valor de 2026, com dois
//                        horários reais da agenda (a quebra). Fica marcado na ficha: `valor.quebra_em`.
//   2º pedido            em outra mensagem, de valor ou de material: o cronograma sai, com o valor integral.
//                        Se a formação ainda não foi confirmada, a mesma mensagem leva a pergunta dela (a
//                        formação não segura o cronograma uma segunda vez). Fica marcado: `valor.liberado_em`.
//
// Quem decide é o CÓDIGO, pela ficha do lead (`jornada.valor`), em um lugar só: a ferramenta
// envia_informacoes (tools.ts). Ela é chamada pelo motor, quando a mensagem do lead é um pedido de valor
// (index.ts), ou pela IA. A leva é só o pedido ("qual o valor?"): a fala vem pronta daqui (`fala_pronta`) e o
// motor a entrega sem passar pelo modelo. A leva tem mais do que o pedido (outra pergunta, um relato, mensagem
// longa que só a IA leu): a ferramenta decide e marca do mesmo jeito, mas quem escreve é a IA, com o texto
// aprovado da quebra inteiro e os horários do retorno, porque a leva tem mais o que responder
// (`levaTemMaisQueOPedido`, 08/12/2026).
// Com a regra ligada, o prompt por etapa não ensina outra resposta de preço (promptPorEtapa.ts).
//
// Quem já tinha o cronograma de antes (sem nunca ter recebido a quebra) também recebe a quebra no 1º pedido de
// valor: era o caso que originou a regra (08/12, cronograma enviado em outubro, "Qual valor?" e o PDF de novo).
// Pedido de reenvio ("me manda de novo, perdi a mensagem") não é pedido de valor: reenvia, como sempre.
//
// Fica como era: pedido direto de cronograma e o botão "Receber Cronograma", "achei caro" (base de
// objeções), lead com reunião marcada, reenvio de cronograma, formação reprovada, IA de aula, portfólio
// e o chat do site. A quebra é uma só por lead: depois dela e do envio, pedido de valor é reenvio.
import { FALA_CRONOGRAMA_ENVIADO } from '../_shared/resultadoEnvioMaterial.ts';
import { oQueFalta, prepararAvaliacao } from './avaliacaoPelaFicha.ts';
import type { EntradaFicha, FichaCarregada, Jornada } from './fichaAtendimento.ts';
import { fraseDoFuso, marcaDeBrasilia } from './fusoDoLead.ts';
import { escolherHorarios, listaDeHorarios } from './followupToques.ts';
import { horarioDeSlot, type HorarioDaAgenda } from './horarioNoEnvio.ts';
import { perguntaSemAbertura } from './perguntaDeConclusao.ts';

export const CHAVE_QUEBRA_DO_VALOR = 'quebra_do_valor';
/** O `output` do retorno da ferramenta quando o pedido de valor recebe a quebra. */
export const SAIDA_QUEBRA_DO_VALOR = 'QUEBRA_DO_VALOR';

// ── O pedido, lido da mensagem do lead ──────────────────────────────────────
export type PedidoDaRodada = 'valor' | 'material' | null;
type Item = { tipo?: unknown; mensagem?: unknown; conteudo?: unknown };

const RE_CITACAO = /^\[Em resposta à mensagem: [\s\S]*?\]\s*/;
const LIMITE = 220; // mensagem maior (áudio transcrito, relato) é leitura de conversa: fica com a IA
const CURTA = 40;

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const falasDosItens = (itens: readonly Item[]) => itens
  .map((i) => String(i?.mensagem ?? i?.conteudo ?? '').replace(RE_CITACAO, '').trim())
  .filter(Boolean).map(semAcento);

// "qual o valor?", "quanto custa", "quero saber o valor da mensalidade", "os valores", "preço?".
const RE_PRECO = /\bvalor(?:es)?\b|\bprecos?\b|\bmensalidades?\b|\bquanto\s+(?:custa|fica|sai|seria|e\b|eh\b|ta\b|esta\b|vai\s+(?:custar|ficar|sair)|que\s+(?:custa|fica|sai|e\b))/;
// Palavras que só são pedido de preço em forma de pergunta ou em mensagem curta ("programação e investimento").
const RE_PRECO_FRACO = /\binvestimento\b|\bparcelas?\b|\bparcelamento\b|\bformas?\s+de\s+pagamento\b|\bcondic(?:ao|oes)\s+de\s+pagamento\b/;
const RE_FORMA_DE_PERGUNTA = /\?|\b(?:qual|quais|quanto|quantas|como|saber)\b|\bme\s+(?:passa|manda|envia|diz|fala|informa)/;
// "valor" em outro sentido, ou valor que ele já tem.
const RE_OUTRO_SENTIDO = /\b(?:dou|dar|dao|agrega\w*)\s+(?:muito\s+|mais\s+)?valor\b|\bvalor\s+(?:do|de|no)\s+(?:certificado|diploma|titulo|mercado|curriculo)\b|\b(?:ja\s+)?(?:vi|sei|recebi|olhei)\s+(?:o|os)\s+valor/;
// Objeção de preço não é pedido de valor: "achei caro" segue para a base de objeções, como sempre.
const RE_OBJECAO_DE_PRECO = /\b(?:muito|mto|mt|bem|tao|meio|achei|ta|esta|ficou|fica|e|eh|um\s+pouco)\s+car[oa]s?\b|\bcar[oa]s?\s+(?:demais|pra\s+mim|para\s+mim)\b|\bcarissim|\b(?:muito|mto|bem|tao|meio)\s+alto\b|\balto\s+demais\b|\b(?:ta|esta|achei|ficou|fica)\s+alto\b|\bsalgad|\bpesad[oa]\b|\bpuxad[oa]\b|\bnao\s+(?:tenho|consigo|posso|vou\s+conseguir|cabe|da)\b[^.?!\n]{0,25}\b(?:pagar|condic|dinheiro|arcar|orcamento|bolso)|\bsem\s+(?:condic|dinheiro|grana)|\bfora\s+d[oae]\s+(?:meu\s+)?(?:orcamento|realidade)|\bapertad[oa]\b/;
// Pedido explícito do material junto do preço ("a grade e o valor"): vale o pedido de cronograma, como sempre.
const RE_MATERIAL_EXPLICITO = /\bcronograma|\bgrade\b|\bmateria(?:l|is)\b|\bpdf\b|\bementa|\bdisciplinas?\b|\bmodulos?\b|\bconteudos?\b|\bprograma(?:cao)?\b|\baborda/;
// Pedido de reenvio ("os valores novamente, perdi a mensagem"): vale como pedido do material, não de valor.
const RE_REENVIO = /\bnovamente\b|\bde\s+novo\b|\breenvi|\bperdi\b|\bapaguei\b|\bsumiu\b|\bnao\s+(?:recebi|chegou|abriu|abre|baixou|consegui\s+(?:abrir|baixar|ver))/;
const RE_HOJE_NAO = /\bhoje\s+(?:eu\s+)?nao\b|\bnao\s+(?:consigo|posso|da|vai\s+dar|tenho\s+como)\s+hoje\b|\bhoje\s+(?:ta|esta|fica)\s+(?:dificil|corrido|complicado|impossivel)/;
// Pergunta sobre o reajuste em si (10/12/2026, decisão do Gustavo): "o preço vai subir quanto?", "quanto sobe?",
// "como funciona esse reajuste?" não é pedido de valor. A resposta é a da linha `pergunta_reajuste` (todo ano
// reajusta, por enquanto vale o de 2026, o resto é no meet), não a fala do valor nem o cronograma.
// "qual o valor antes do reajuste?" continua sendo pedido de valor: pergunta o preço, não o aumento.
const RE_PERGUNTA_DO_REAJUSTE = /\bquanto\s+(?:\w+\s+){0,2}(?:sobe|subir|aumenta|aumentar)\b|\bquanto\s+(?:e\s+|vai\s+ser\s+|sera\s+)?(?:de\s+|o\s+)?(?:reajuste|aumento)\b|\b(?:sobe|subir|aumenta|aumentar)\s+(?:\w+\s+){0,2}quanto\b|\b(?:vai|vao)\s+(?:subir|aumentar)\b|\b(?:reajuste|aumento)\s+(?:e\s+|vai\s+ser\s+|sera\s+)?de\s+quanto\b|\b(?:qual|como)\s+(?:\w+\s+){0,3}(?:reajuste|aumento)\b|\b(?:reajuste|aumento)\b[^.!?]{0,40}\bcomo\s+(?:funciona|e\b|vai\s+ser|fica)/;

/** Alguma mensagem do lote pergunta do reajuste em si (quanto sobe, como funciona)? */
export function detectarPerguntaDoReajuste(itens: readonly Item[]): boolean {
  return falasDosItens(itens).some((f) => RE_PERGUNTA_DO_REAJUSTE.test(f));
}

function pedeValor(fala: string): boolean {
  if (fala.length > LIMITE || RE_OBJECAO_DE_PRECO.test(fala) || RE_OUTRO_SENTIDO.test(fala) || RE_PERGUNTA_DO_REAJUSTE.test(fala)) return false;
  if (RE_PRECO.test(fala)) return true;
  return RE_PRECO_FRACO.test(fala) && (fala.length <= CURTA || RE_FORMA_DE_PERGUNTA.test(fala));
}

/** Alguma mensagem do lote é um pedido de valor? (objeção de preço e mensagem longa ficam de fora) */
export function detectarPedidoDeValor(itens: readonly Item[]): boolean {
  return falasDosItens(itens).some(pedeValor);
}

/**
 * O que o lead pediu nesta rodada. `material` = o que detectarPedidoDeCronograma leu do mesmo lote.
 * Botão e pedido explícito de material junto do preço valem como cronograma; preço sozinho, ou com
 * "informações" / "manda por aqui", vale como valor.
 */
export function classificarPedidoDaRodada(itens: readonly Item[], material: 'botao' | 'texto' | null): PedidoDaRodada {
  if (material === 'botao') return 'material';
  const falas = falasDosItens(itens);
  if (falas.some(pedeValor)) return falas.some((f) => RE_MATERIAL_EXPLICITO.test(f) || RE_REENVIO.test(f)) ? 'material' : 'valor';
  return material ? 'material' : null;
}

// Palavras de quem só pede o valor ou o material. O que sobra da leva, tiradas elas, é outro assunto.
const PALAVRAS_DO_PEDIDO = new Set(('oi oii oie ola opa bom boa dia tarde noite tudo td bem blz por favor pf pfv gentileza obrigado obrigada obg '
  + 'qual quais quanto quantos eh os as um uma de da do das dos no na em pra para que me mim meu minha eu vc voce voces '
  + 'gostaria queria quero preciso saber sabe passa passar manda mandar envia enviar diz dizer fala falar informa informar pode poderia '
  + 'consegue tem teria seria fica ficaria sai sairia custa custaria ta esta vai custar ficar sair so apenas mas tb tambem ai entao antes '
  + 'sobre algum mais ou menos ter ideia valor valores valo preco precos mensalidade mensalidades investimento parcela parcelas '
  + 'parcelamento forma formas pagamento condicao condicoes pos graduacao curso bolsa dela dele disso isso matricula total integral mensal mes '
  + 'cronograma grade curricular material materiais pdf ementa programacao conteudo conteudos disciplinas modulos informacoes info detalhes '
  + 'aqui novo novamente receber').split(' '));

/**
 * A leva traz mais do que o pedido (outra pergunta, um relato, o nome de outra pós)? Aí quem escreve é a IA, com o
 * texto aprovado do retorno: a fala fixa não responde o resto. Caso de 08/12/2026: "Qual valor?" e, na mensagem
 * seguinte, "É voltada para grandes ou pequenos animais?". A fala fixa sairia sozinha e a pergunta ficaria no ar.
 * Na dúvida sobra palavra, e a IA escreve.
 */
export function levaTemMaisQueOPedido(itens: readonly Item[]): boolean {
  return falasDosItens(itens).some((f) => f.split(/[^a-z]+/).some((p) => p.length > 1 && !PALAVRAS_DO_PEDIDO.has(p)));
}

/** O lead disse que hoje não consegue: os horários da quebra começam amanhã. */
export function leadDescartouHoje(itens: readonly Item[]): boolean {
  return falasDosItens(itens).some((f) => RE_HOJE_NAO.test(f));
}

// ── A decisão, pela ficha ───────────────────────────────────────────────────
export type DecisaoDoValor = { estado: 'quebra' | 'liberado' | 'fora'; motivo: string };

/**
 * O que a ferramenta faz com esta chamada. `fora` = segue como sempre foi.
 * `pedido` é o que a mensagem do lead trouxe (null = a IA chamou por conta dela, e vale o `conteudo`).
 */
export function decidirPedidoDeValor(e: EntradaFicha, o: { pedido: PedidoDaRodada; conteudo?: unknown; pedidoPendente?: boolean }): DecisaoDoValor {
  const valor = e.jornada.valor ?? {};
  const enviadoEm = String(e.jornada.cronograma?.enviado_em ?? '');
  if (e.agendado) return { estado: 'fora', motivo: 'reuniao_marcada' };
  if (e.jornada.coleta?.graduacao_concluida === 'nao') return { estado: 'fora', motivo: 'sem_graduacao' };
  if (e.elegibilidade?.decisao === 'reprovado') return { estado: 'fora', motivo: 'formacao_reprovada' };
  if (valor.quebra_em) {
    // Quebra feita e cronograma enviado depois dela: o ciclo fechou. Daqui em diante é reenvio, como sempre.
    if (enviadoEm > String(valor.quebra_em)) return { estado: 'fora', motivo: 'cronograma_ja_enviado' };
    // A quebra já foi feita. Em outra mensagem, qualquer novo pedido (valor ou material) libera.
    const emRodadaAnterior = !e.inicioRodada || String(valor.quebra_em) < e.inicioRodada;
    return emRodadaAnterior ? { estado: 'liberado', motivo: 'segundo_pedido' } : { estado: 'quebra', motivo: 'mesma_mensagem' };
  }
  // Nunca recebeu a quebra e já tem o cronograma de antes: só o pedido de valor escrito pelo lead abre a quebra.
  if (enviadoEm) {
    return o.pedido === 'valor' ? { estado: 'quebra', motivo: 'primeiro_pedido_com_cronograma_antigo' } : { estado: 'fora', motivo: 'cronograma_ja_enviado' };
  }
  if (o.pedido === 'material') return { estado: 'fora', motivo: 'pediu_cronograma' };
  if (o.pedido === 'valor') return { estado: 'quebra', motivo: 'primeiro_pedido' };
  const conteudo = String(o.conteudo ?? '').trim().toLowerCase();
  if (conteudo !== 'valor' && conteudo !== 'cronograma_e_valor') return { estado: 'fora', motivo: 'conteudo_cronograma' };
  // O lead já tinha pedido o cronograma e a IA só está cumprindo (o parâmetro `conteudo` dela oscila).
  if (o.pedidoPendente) return { estado: 'fora', motivo: 'cronograma_ja_pedido' };
  return { estado: 'quebra', motivo: 'primeiro_pedido_pela_ia' };
}

// ── As marcas na ficha (jornada.valor) ──────────────────────────────────────
export function registrarQuebraNaJornada(j: Jornada, agora = new Date()): Jornada {
  const v = j.valor ?? {};
  const iso = agora.toISOString();
  return { ...j, valor: { ...v, pedidos: (v.pedidos ?? 0) + 1, pedido_em: v.pedido_em ?? iso, quebra_em: iso } };
}

export function registrarLiberacaoNaJornada(j: Jornada, agora = new Date()): Jornada {
  const v = j.valor ?? {};
  const iso = agora.toISOString();
  return { ...j, valor: { ...v, pedidos: (v.pedidos ?? 0) + 1, pedido_em: v.pedido_em ?? iso, liberado_em: iso } };
}

// ── As falas ────────────────────────────────────────────────────────────────
export const FALA_QUEBRA_DO_VALOR = 'o valor integral não é o que vc veria no meet hoje. nessa reta final de ano a gente ainda tá trabalhando com o valor de 2026, antes do reajuste de janeiro, '
  + 'mais em conta e com parcelamento mais leve, e quem apresenta essa condição é o monitor, numa conversa de 10 minutos.';
/** A frase do valor quando o áudio de abertura sai logo depois: o áudio explica o resto (valor de 2026, monitor, horários). */
export const FALA_DO_VALOR_COM_AUDIO = 'o valor integral não é o que vc veria no meet hoje.';
export const PERGUNTA_DO_PERIODO = 'qual período fica melhor pra vc, manhã, tarde ou noite?';

/**
 * Até dois horários para a quebra. O lead está na conversa agora: basta uma folga curta.
 * A hora sai como se fala ("9h", e não o "09h" que a agenda devolve).
 */
export function horariosDaQuebra(horarios: readonly HorarioDaAgenda[], agora: number, hojeIso: string, semHoje = false, mesmoDia = false): HorarioDaAgenda[] {
  return escolherHorarios(semHoje ? horarios.filter((h) => h.data !== hojeIso) : horarios, agora, 20, mesmoDia).map(horarioDeSlot);
}

/** O fecho da quebra: os horários da agenda, ou a pergunta do período quando ela não devolveu nenhum. */
export function fechoDaQuebra(horarios: readonly HorarioDaAgenda[], hojeIso: string): string {
  const lista = listaDeHorarios(horarios, hojeIso);
  if (!lista) return PERGUNTA_DO_PERIODO;
  return `tenho ${lista}${marcaDeBrasilia(horarios)}. ${fraseDoFuso(horarios)}${horarios.length === 1 ? 'esse horário fica bom pra vc?' : 'qual fica melhor pra vc?'}`;
}

/** A fala do 1º pedido de valor: a condição com o valor de 2026 e os horários (sem horário, a pergunta do período). */
export function falaDaQuebra(horarios: readonly HorarioDaAgenda[], hojeIso: string): string {
  return `${FALA_QUEBRA_DO_VALOR}\n\n${fechoDaQuebra(horarios, hojeIso)}`;
}

/** A fala do 2º pedido quando a formação ainda não foi confirmada: o envio e a pergunta, juntos. */
export function falaDoEnvioComFormacao(pergunta: string): string {
  return `${FALA_CRONOGRAMA_ENVIADO}\n\npra eu ver um horário com o monitor, só me confirma: ${perguntaSemAbertura(pergunta)}`;
}

export const PERGUNTA_DATA_DE_CONCLUSAO = 'vc conclui a graduação em que mês e ano?';

/**
 * A pergunta de formação que ainda falta para este lead, ou null quando a ficha já tem a graduação e a
 * conclusão. É a mesma leitura da verificação de compatibilidade (avaliacaoPelaFicha.ts).
 */
export function perguntaDeFormacaoQueFalta(ficha: FichaCarregada, curso: string): string | null {
  if (ficha.avaliacao.semGraduacao || ficha.avaliacao.graduacaoConcluida) return null;
  const dados = prepararAvaliacao(ficha, null, curso);
  const falta = oQueFalta(dados, ficha.entrada.jornada.coleta?.graduacao);
  if (falta) return falta.pergunta;
  if (!dados.input) return null;
  if (dados.evidencia.pergunta) return dados.evidencia.pergunta;
  return dados.input.contexto_qualificacao === 'estudante' && !dados.evidencia.conclusao ? PERGUNTA_DATA_DE_CONCLUSAO : null;
}

// ── Os retornos da ferramenta ───────────────────────────────────────────────
type Slot = { data: string; dia_semana: string; horario: string; vendedor_id: unknown; vendedor_nome: unknown };
export const slotsDe = (horarios: readonly HorarioDaAgenda[]): Slot[] => horarios
  .map((h) => ({ data: h.data, dia_semana: h.dia_semana, horario: h.horario, vendedor_id: h.vendedor_id, vendedor_nome: h.vendedor_nome }));

/**
 * 1º pedido: nada foi enviado. `status: 'bloqueado'` é o contrato das recusas (o motor não trata como envio
 * concluído). Os horários vão em `slots_raw`, o campo de onde a trava de horário e a criação da reunião leem
 * o que foi oferecido.
 * `leituraDaIa` = o pedido de valor não veio lido pelo motor (mensagem longa): o retorno não leva a fala pronta.
 * A IA escreve, com o texto aprovado inteiro, e a fala dela passa pela conferência como qualquer outra.
 */
export function retornoDaQuebra(id: string, horarios: readonly HorarioDaAgenda[], hojeIso: string, pedidos: number, leituraDaIa = false): Record<string, unknown> {
  if (leituraDaIa) {
    return {
      id, status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false, material_enviado: false,
      pedido_de_valor: { estado: 'quebra', pedidos },
      resultado: `Primeiro pedido de valor: o cronograma NÃO foi enviado. Texto aprovado, use inteiro: "${FALA_QUEBRA_DO_VALOR}"`,
      instrucao: 'Antes dele, responda em uma frase o que mais o lead trouxe na mensagem. Feche com '
        + (horarios.length ? `os horários abaixo, conferidos agora na agenda: "${fechoDaQuebra(horarios, hojeIso)}"`
          : `a pergunta do período, porque a agenda não devolveu horário: "${PERGUNTA_DO_PERIODO}"`)
        + ' Esta fala já é a abertura e o convite desta conversa: não acrescente a abertura da oferta nem outra frase sobre o valor de 2026.'
        + ' Se ele pedir o valor ou o material de novo em outra mensagem, chame envia_informacoes: o cronograma com o valor integral sai.',
      ...(horarios.length ? { slots_raw: slotsDe(horarios) } : {}),
    };
  }
  return {
    id, status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false, material_enviado: false,
    pedido_de_valor: { estado: 'quebra', pedidos },
    resultado: 'Primeiro pedido de valor: o cronograma NÃO foi enviado. O sistema respondeu ao lead com a fala da condição com o valor de 2026'
      + (horarios.length ? ' e os horários abaixo, conferidos agora na agenda.' : ' e perguntou o período, porque a agenda não devolveu horário.'),
    fala_pronta: falaDaQuebra(horarios, hojeIso),
    instrucao: 'A fala acima já foi enviada ao lead pelo sistema: não a repita. Se ele pedir o valor ou o material de novo em outra mensagem, '
      + 'chame envia_informacoes: o cronograma com o valor integral sai.',
    ...(horarios.length ? { slots_raw: slotsDe(horarios) } : {}),
  };
}

/**
 * 1º pedido de valor de quem ainda vai receber o áudio de abertura nesta rodada (10/12/2026, decisão do Gustavo:
 * "depois do lead falar, tem que ir esse áudio"). O áudio já explica o valor de 2026 e a conversa com o monitor,
 * e os horários saem logo depois dele: a resposta fica só com a frase do valor. Sem horário aqui, de propósito.
 */
export function retornoDaQuebraComAudio(id: string, pedidos: number, leituraDaIa = false): Record<string, unknown> {
  const base = { id, status: 'bloqueado', output: SAIDA_QUEBRA_DO_VALOR, cronograma_enviado: false, material_enviado: false,
    pedido_de_valor: { estado: 'quebra', pedidos, com_audio: true } };
  const depois = 'Logo depois desta resposta o sistema envia o áudio de abertura, que explica o valor de 2026 e a conversa com o monitor, e em seguida os horários.';
  if (leituraDaIa) {
    return { ...base,
      resultado: `Primeiro pedido de valor: o cronograma NÃO foi enviado. ${depois} Texto aprovado para o valor, use inteiro: "${FALA_DO_VALOR_COM_AUDIO}"`,
      instrucao: 'Antes dele, responda em uma frase o que mais o lead trouxe na mensagem. Não explique a condição, não faça a abertura da oferta, '
        + 'não convide e não ofereça horário: isso é do áudio e da mensagem de horários. '
        + 'Se ele pedir o valor ou o material de novo em outra mensagem, chame envia_informacoes: o cronograma com o valor integral sai.' };
  }
  return { ...base,
    resultado: `Primeiro pedido de valor: o cronograma NÃO foi enviado. O sistema respondeu ao lead com a frase do valor. ${depois}`,
    fala_pronta: FALA_DO_VALOR_COM_AUDIO,
    instrucao: 'A fala acima já foi enviada ao lead pelo sistema: não a repita. Se ele pedir o valor ou o material de novo em outra mensagem, '
      + 'chame envia_informacoes: o cronograma com o valor integral sai.' };
}

/**
 * 2º pedido com a formação por confirmar: o envio saiu e a fala leva a pergunta. Sem oferta de horário.
 * `leituraDaIa` = a leva tem mais do que o pedido: sem fala pronta, a IA responde o resto e usa as mesmas palavras.
 */
export function retornoLiberadoComFormacao(retorno: Record<string, unknown>, pergunta: string, pedidos: number, leituraDaIa = false): Record<string, unknown> {
  if (leituraDaIa) {
    return {
      ...retorno,
      pedido_de_valor: { estado: 'liberado', pedidos, falta_formacao: true },
      resultado: 'Segundo pedido: o cronograma com o valor integral foi enviado. A formação do lead ainda não foi confirmada.',
      instrucao: `Responda em uma frase o que mais o lead trouxe na mensagem. Depois diga, com estas palavras: "${FALA_CRONOGRAMA_ENVIADO}" `
        + `Feche com esta pergunta, sem oferecer horário: "pra eu ver um horário com o monitor, só me confirma: ${perguntaSemAbertura(pergunta)}" `
        + 'Quando ele responder, registre a formação e chame verificar_compatibilidade_curso antes de oferecer horário.',
    };
  }
  return {
    ...retorno,
    pedido_de_valor: { estado: 'liberado', pedidos, falta_formacao: true },
    resultado: 'Segundo pedido: o cronograma com o valor integral foi enviado. A formação do lead ainda não foi confirmada: '
      + `o sistema respondeu com a fala do envio e a pergunta "${pergunta}".`,
    fala_pronta: falaDoEnvioComFormacao(pergunta),
    instrucao: 'A fala acima já foi enviada ao lead pelo sistema: não a repita. Quando ele responder, registre a formação e '
      + 'chame verificar_compatibilidade_curso antes de oferecer horário.',
  };
}

/** A fala que o sistema entrega no lugar do modelo, se o retorno trouxer uma. */
export function falaProntaDoRetorno(saida: Record<string, unknown> | null | undefined): string {
  const fala = saida?.fala_pronta;
  return typeof fala === 'string' ? fala.trim() : '';
}

/**
 * O 1º pedido, do começo ao fim: consulta a agenda, marca a quebra na ficha e devolve o retorno com a fala.
 * Agenda fora do ar ou sem horário não segura a quebra: a fala fecha com a pergunta do período.
 * A marca na ficha que falhar também não: o lead é respondido e o erro fica no log.
 */
export async function responderComAQuebra(o: {
  id: string;
  hojeIso: string;
  semHoje: boolean;
  pedidosAntes: number;
  /** O pedido de valor não veio lido pelo motor: a IA escreve a fala (ver retornoDaQuebra). */
  leituraDaIa?: boolean;
  /** O áudio de abertura sai nesta rodada: havendo horário na agenda, a resposta fica só com a frase do valor. */
  comAudio?: boolean;
  agora?: number;
  consultarAgenda: () => Promise<{ situacao: string; horarios: HorarioDaAgenda[]; horarios_do_mesmo_dia?: boolean } | null>;
  marcar: () => Promise<unknown>;
}): Promise<Record<string, unknown>> {
  let horarios: HorarioDaAgenda[] = [];
  try {
    const agenda = await o.consultarAgenda();
    if (agenda?.situacao === 'ok') horarios = horariosDaQuebra(agenda.horarios, o.agora ?? Date.now(), o.hojeIso, o.semHoje, agenda.horarios_do_mesmo_dia === true);
  } catch (e) { console.error('[crm-agente-sdr] pedido de valor (agenda):', (e as Error)?.message ?? e); }
  try { await o.marcar(); }
  catch (e) { console.error('[crm-agente-sdr] pedido de valor (jornada, quebra):', (e as Error)?.message ?? e); }
  // Sem horário na agenda o áudio não sai (ele promete os horários): vale a quebra de sempre, com a pergunta do período.
  if (o.comAudio && horarios.length) return retornoDaQuebraComAudio(o.id, o.pedidosAntes + 1, o.leituraDaIa === true);
  return retornoDaQuebra(o.id, horarios, o.hojeIso, o.pedidosAntes + 1, o.leituraDaIa === true);
}
