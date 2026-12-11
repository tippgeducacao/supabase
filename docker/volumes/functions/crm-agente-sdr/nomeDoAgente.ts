// O nome com que a IA se apresenta é do NÚMERO (11/12/2026, decisão do Gustavo; chave de ensaio
// `nome_do_agente_por_numero`).
//
// O que havia: "João" estava escrito nos prompts, e a IA se apresentava como João em todo número, inclusive nos
// que têm nome e foto de outra pessoa ("Amanda PPGVET", "Leticia da PPGVET", "Adones PPGVET") e nos de voz
// feminina. O lead via a foto de uma mulher e lia "sou o João".
//
// O que passa a ser: o nome é um dado do número, como a voz do áudio de abertura já é
// (`crm_whatsapp_accounts.nome_do_agente`). Número com nome de pessoa usa esse nome; sem nome, "Ana" quando a voz
// do número é feminina e "João" nos demais. O gênero da fala acompanha a voz do número.
// O nome entra (1) nos textos de instrução, trocado antes de os dados do lead entrarem, e (2) numa nota do
// contexto, que vale para o que a troca não alcança e para a conversa que já tinha outro nome.
// deno-lint-ignore-file no-explicit-any
export const CHAVE_NOME_DO_AGENTE = 'nome_do_agente_por_numero';
export const NOME_PADRAO = 'João';
export const NOME_PADRAO_FEMININO = 'Ana';

export type PersonaDoNumero = { nome: string; feminino: boolean };
export const PERSONA_PADRAO: PersonaDoNumero = { nome: NOME_PADRAO, feminino: false };

/** A persona do número: o nome cadastrado nele; sem nome, Ana na voz feminina e João nas outras. */
export function personaDoNumero(conta: { nome_do_agente?: unknown; voz_do_audio?: unknown } | null | undefined): PersonaDoNumero {
  const feminino = conta?.voz_do_audio === 'feminina';
  const nome = String(conta?.nome_do_agente ?? '').trim();
  return { nome: nome || (feminino ? NOME_PADRAO_FEMININO : NOME_PADRAO), feminino };
}

export const ehPersonaPadrao = (p: PersonaDoNumero) => p.nome === NOME_PADRAO && !p.feminino;

/** Lê a persona do número. Falha na leitura ou conta desconhecida = a de sempre (João). */
export async function carregarPersonaDoNumero(supabase: { from: (t: string) => any }, waAccountId: string | null | undefined): Promise<PersonaDoNumero> {
  if (!waAccountId) return PERSONA_PADRAO;
  try {
    const { data, error } = await supabase.from('crm_whatsapp_accounts').select('nome_do_agente, voz_do_audio').eq('id', waAccountId).maybeSingle();
    return error || !data ? PERSONA_PADRAO : personaDoNumero(data);
  } catch { return PERSONA_PADRAO; }
}

/**
 * O texto de instrução com o nome deste número no lugar de "João", com a concordância ("o mesmo João" vira
 * "a mesma Ana"). Só para texto NOSSO, antes de os dados do lead entrarem: um lead chamado João não pode virar Ana.
 */
export function comNomeDoAgente(texto: string, p: PersonaDoNumero): string {
  if (ehPersonaPadrao(p) || !texto) return texto;
  let t = texto;
  if (p.feminino) {
    t = t.replace(/\b([Oo]) mesmo João\b/g, (_m, o) => `${o === 'O' ? 'A' : 'a'} mesma ${p.nome}`)
      .replace(/\bdo João\b/g, `da ${p.nome}`).replace(/\bDo João\b/g, `Da ${p.nome}`)
      .replace(/\bpelo João\b/g, `pela ${p.nome}`).replace(/\bao João\b/g, `à ${p.nome}`)
      .replace(/\bo João\b/g, `a ${p.nome}`).replace(/\bO João\b/g, `A ${p.nome}`);
  }
  return t.replace(/\bJOÃO\b/g, p.nome.toLocaleUpperCase('pt-BR')).replace(/\bJoão\b/g, p.nome);
}

/** A nota do contexto: quem a IA é neste número. '' para a persona de sempre. */
export function notaDoNomeDoAgente(p: PersonaDoNumero): string {
  if (ehPersonaPadrao(p)) return '';
  return `\n\nSEU NOME NESTE NÚMERO (dado do sistema): você se chama ${p.nome}. É com esse nome que você se apresenta e assina; `
    + `onde as instruções disserem "João", é você, ${p.nome}. `
    + (p.feminino ? 'Fale de si no feminino ("obrigada", "fico feliz em ajudar, sou a ' + p.nome + '"). ' : '')
    + `Se em mensagens antigas desta conversa aparecer outro nome, siga como ${p.nome} sem comentar a troca. `
    + 'O nome do lead não muda: se ele se chama João, continua João.';
}

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** O lead tem "João" no nome? Aí o texto que já leva os dados dele não passa pela troca (só a nota vale). */
export function leadSeChamaJoao(nome: string | null | undefined): boolean {
  return /\bjoao\b/.test(semAcento(String(nome ?? '')));
}
