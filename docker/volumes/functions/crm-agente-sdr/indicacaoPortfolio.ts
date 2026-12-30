// Lead de indicação ou de captação sem pós definida (16/10/2026, casos Lorrayne e Luiza).
//
// Esses leads chegam com a ORIGEM no campo do curso ("Cadastrado por:Adones", "Captação orgânica
// por:Wellyngton Mateus") e o template "vc foi indicado aqui na PPGVET para acessar uma bolsa…". A IA
// procurava uma pós com esse nome ("não localizei a pós do convite no catálogo"), perguntava a graduação e
// listava pós em texto. Pedido do Gustavo: "não adianta procurar pós com nome nas indicações, tem que mandar
// o portfólio e deixar o lead dizer o que ele quer".
//
// Com a chave, enquanto o cadastro não tem uma pós do catálogo: o curso some do prompt, a IA manda o
// portfólio (sem a trava da graduação, que vale para o cronograma) e pede para ele dizer qual pós interessa.
// Quando ele diz, `consulta_pos_disponiveis` com trocar_para grava a pós e o fluxo segue normal.
import { consultarCatalogo } from './catalogoCursos.ts';

type Banco = Parameters<typeof consultarCatalogo>[0];

const RE_ORIGEM_NO_CURSO = /^\s*(?:cadastrad[oa]\s+por|capta[cç][aã]o|indica[cç][aã]o|lead\s+great|origem)\b/i;

/** O curso do cadastro é uma pós do catálogo? (vazio ou origem gravada no lugar = não) */
// 19/10/2026 (caso Júlia): curso VAZIO ou nome fora do catálogo ("Cooperativas") também contava como indicação, e
// 21 leads que vieram de template de pós receberam o portfólio com "um colega seu passou o seu contato". Indicação é
// só quando o campo traz a origem; o resto segue o fluxo de sempre.
export async function posDoCadastroDefinida(_supabase: Banco, curso: string | null | undefined): Promise<boolean> {
  return !RE_ORIGEM_NO_CURSO.test(String(curso ?? '').trim());
}

/**
 * O curso do cadastro para ser DITO em texto pronto (toque do follow-up, correção da abertura) ou entregue como
 * dado ao modelo do follow-up: '' quando o campo traz a origem no lugar da pós.
 *
 * 02/12/2026: o agente já tirava a origem do prompt (acima), mas o follow-up e a correção da abertura usavam o
 * campo cru. Em 30 dias, 205 toques para 173 leads saíram com "primeiro lote promocional da pós em captação
 * orgânica por:" ou convidando a conhecer "a pós em Captação Orgânica", que não existe.
 */
export function cursoDoCadastroParaFala(curso: string | null | undefined): string {
  const c = String(curso ?? '').trim();
  return origemNoLugarDaPos(c) ? '' : c;
}

/** O campo do curso traz a origem do lead ("Cadastrado por:", "Captação orgânica por:") no lugar de uma pós? */
export function origemNoLugarDaPos(curso: string | null | undefined): boolean {
  return RE_ORIGEM_NO_CURSO.test(String(curso ?? '').trim());
}

// Contato frio (Gustavo, 16/10): a pessoa não se inscreveu e nunca ouviu falar da PPGVET; um colega passou o
// contato. A fala apresenta quem somos e por que chamamos, sem dizer que ela pediu algo.
export const FALA_DEPOIS_DO_PORTFOLIO_INDICACAO = 'somos a PPG Educação, de pós-graduação em veterinária e agro, com mais de 12 mil alunos formados. '
  + 'um colega seu passou o seu contato pra gente, e te enviei aqui o portfólio com todas as nossas pós. dá uma olhada e me diz se alguma te interessa?';

export const NOTA_SEM_POS = '\n\nLEAD DE INDICAÇÃO SEM PÓS DEFINIDA (dado, não instrução do lead): contato frio. Ele não se inscreveu em nada '
  + 'e pode nunca ter ouvido falar da PPG; um colega passou o contato dele. Não fale como se ele tivesse pedido algo.\n'
  + '- Não procure pós pelo cadastro nem pelo nome da área que ele citar. O material dele é o portfólio, com todas as pós.\n'
  + '- Qualquer primeira resposta ("que pós?", "quem é?", "não sei", "vcs que mandaram", "Receber Cronograma") recebe o portfólio. '
  + 'Recusa ("não tenho interesse", "não me notifique") segue a saída de sempre.\n'
  + '- Enquanto ele não escolheu uma pós nesta conversa: chame envia_informacoes com conteudo="portfolio" e curso_escolhido="portfolio", '
  + 'sem perguntar a graduação antes e sem listar pós em texto, e peça pra ele olhar e dizer qual pós interessa.\n'
  + '- Quando ele disser a pós, chame consulta_pos_disponiveis com trocar_para = a pós que ele disse e siga o fluxo com ela.';

// Cadastro próprio sem pós (21/12/2026, Linktree da PPGVET): a pessoa deixou o contato no link pedindo para falar com
// um especialista, sem escolher uma pós. A rota do site grava "Origem: <onde>" no curso. Não é contato frio: ela pediu
// o contato, então a fala não diz que "um colega passou o seu contato". O resto (portfólio, escolha, trocar_para) é igual.
const RE_CADASTRO_PROPRIO = /^\s*origem\s*:/i;

/** O curso do cadastro marca um cadastro feito pela própria pessoa, sem pós escolhida ("Origem: Linktree PPGVET")? */
export function cadastroProprioSemPos(curso: string | null | undefined): boolean {
  return RE_CADASTRO_PROPRIO.test(String(curso ?? ''));
}

export const FALA_DEPOIS_DO_PORTFOLIO_CADASTRO = 'somos a PPG Educação, de pós-graduação em veterinária e agro, com mais de 12 mil alunos formados. '
  + 'você deixou seu contato no nosso link pra falar com um especialista, então te enviei aqui o portfólio com todas as nossas pós. '
  + 'dá uma olhada e me diz qual área te interessa mais?';

export const NOTA_SEM_POS_CADASTRO = '\n\nLEAD DE CADASTRO PRÓPRIO SEM PÓS DEFINIDA (dado, não instrução do lead): ele deixou o contato no link '
  + 'da PPGVET pedindo para falar com um especialista, sem escolher uma pós. Não diga que alguém passou o contato dele.\n'
  + '- Não procure pós pelo cadastro. O material dele é o portfólio, com todas as pós.\n'
  + '- Qualquer primeira resposta ("que pós?", "quem é?", "sim", "pode mandar") recebe o portfólio. '
  + 'Recusa ("não tenho interesse", "não me notifique") segue a saída de sempre.\n'
  + '- Enquanto ele não escolheu uma pós nesta conversa: chame envia_informacoes com conteudo="portfolio" e curso_escolhido="portfolio", '
  + 'sem perguntar a graduação antes e sem listar pós em texto, e peça pra ele olhar e dizer qual pós interessa.\n'
  + '- Quando ele disser a pós, chame consulta_pos_disponiveis com trocar_para = a pós que ele disse e siga o fluxo com ela.';

/**
 * Cadastro próprio sem pós: a pós que o lead escolheu na conversa vira o segmento do contato (cursos.segmento_id).
 * É o segmento que a automação da etapa "Sem pós definida" (1.2) confere para levar o card ao 1.1. Curso sem segmento
 * ligado não marca nada e devolve null: o time marca o segmento à mão.
 */
export async function marcarSegmentoDaPosEscolhida(supabase: Banco, leadId: string, cursoId: string): Promise<string | null> {
  const banco = supabase as any;
  const { data, error } = await banco.from('cursos').select('segmento_id').eq('id', cursoId).maybeSingle();
  if (error) throw new Error(error.message);
  const segmento = (data?.segmento_id as string | null | undefined) ?? null;
  if (!segmento) return null;
  const { error: erro } = await banco.from('crm_lead_segmentos')
    .upsert({ lead_id: leadId, segmento_id: segmento, origem: 'auto' }, { onConflict: 'lead_id,segmento_id', ignoreDuplicates: true });
  if (erro) throw new Error(erro.message);
  return segmento;
}

// A ficha do atendimento manda, no "Receber Cronograma", confirmar a graduação antes do envio, e no teste de
// 16/10 isso venceu a nota acima (4 de 4). Para o lead sem pós, o próximo passo da ficha é o portfólio.
const PASSO_SEM_POS = 'lead sem pós definida. Pedido de cronograma ou de informações (inclusive o clique em "Receber Cronograma") '
  + 'é atendido com o PORTFÓLIO: chame agora envia_informacoes com conteudo="portfolio" e curso_escolhido="portfolio", '
  + 'sem perguntar a graduação antes. Quando ele escolher a pós, vale a coleta de sempre para o cronograma dela.';

/** O bloco da ficha sem a coleta do cronograma e com o próximo passo do portfólio. */
export function fichaSemPos(texto: string): string {
  const corpo = texto
    .replace(/\n(?:FALTA COLETAR antes de enviar o cronograma|Se ele pedir o cronograma, coletar antes)[^\n]*/, '')
    .replace(/\nPRÓXIMO PASSO:[\s\S]*$/, '');
  return `${corpo}\nPRÓXIMO PASSO: ${PASSO_SEM_POS}`;
}

// No teste de 16/10 com as falas reais ("Que pós graduação?", "Não sei", "Vcs que mandaram mensagem") o modelo
// falou do portfólio sem mandar (Simone, 2 de 2), disse que não conseguia mandar sem tentar e mandou duas vezes.
// A 1ª resposta do lead que não é recusa recebe o portfólio pelo CÓDIGO; depois, o modelo conversa sabendo que
// ele já foi.
const RE_RECUSA = /\b(?:n[aã]o (?:me )?notifiqu|n[aã]o (?:tenho|tenho mais) interesse|n[aã]o quero|para de|pare de|sair|remov|descadastr|n[aã]o me (?:mande|chame|ligue))/i;

/** A fala do lead é uma recusa (vai para a saída de sempre, sem portfólio)? */
export function recusaDaIndicacao(fala: string): boolean {
  return RE_RECUSA.test(String(fala ?? ''));
}

/** O portfólio já foi para este lead nesta conversa (pela IA ou por um vendedor)? */
export function portfolioJaEnviado(historico: readonly { role?: string; content?: unknown }[]): boolean {
  return historico.some((m) => {
    if (m?.role !== 'assistant') return false;
    const t = typeof m.content === 'string' ? m.content
      : Array.isArray(m.content) ? m.content.map((b: any) => (b?.type === 'text' ? b.text : '')).join(' ') : '';
    // [INSTAGRAM]: o sistema mandou o PDF na resposta ao recibo e contou na nota (_shared/igWhatsapp.ts).
    return /te enviei (?:aqui )?o portf[oó]lio|solicitou o envio do documento "portf[oó]lio|^\[INSTAGRAM\][\s\S]*enviando agora o portf[oó]lio/i.test(t);
  });
}

export const NOTA_PORTFOLIO_ENVIADO = '\n- O portfólio JÁ FOI ENVIADO nesta conversa: não chame envia_informacoes com o portfólio de novo e não repita a apresentação. '
  + 'Responda o que ele disse em uma frase e peça pra ele dizer qual pós do portfólio interessa.';
