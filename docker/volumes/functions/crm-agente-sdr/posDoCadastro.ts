// O nome curto cabe em mais de uma pós, e uma delas é a do cadastro do lead: é dessa que ele está falando (22/12/2026).
//
// O catálogo devolvia as opções sem olhar o cadastro. Quem se cadastrou em Nutrição e Gestão de Bovinos e escreveu
// "nutrição de bovinos" ouvia "é a Nutrição e Gestão ou a 3 em 1?"; no MBA de Gestão de Pessoas, a pergunta vinha com
// três opções. A fala "ah, vc tá falando da pós em X, né?" continua saindo, e é ela que deixa o lead corrigir.
// Vale quando ele ESCOLHE uma pós (trocar_para). Quem pergunta quais existem segue vendo todas.
import { falaEntendi, notaDoNomeCurto, semPrefixoDePos } from './catalogoPorPalavras.ts';
import type { Msg } from './historico.ts';

type Opcao = { nome: string; nome_oficial?: string };
const simples = (t: string) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const semPrefixo = (nome: string) => simples(semPrefixoDePos(nome) || nome);
const textoDe = (m: Msg) => typeof m?.content === 'string' ? m.content
  : Array.isArray(m?.content) ? m.content.map((b) => (b?.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('\n') : '';

/** A opção que é a pós do cadastro. null = nenhuma é, ou já dissemos que era essa e ele voltou a um nome que cabe em várias. */
export function opcaoDoCadastro<O extends Opcao>(opcoes: readonly O[], cadastro: string | null | undefined, historico: readonly Msg[]): O | null {
  const doCadastro = semPrefixo(String(cadastro ?? ''));
  const opcao = doCadastro ? opcoes.find((o) => semPrefixo(o.nome) === doCadastro || semPrefixo(o.nome_oficial ?? '') === doCadastro) : undefined;
  if (!opcao) return null;
  const jaDita = simples(falaEntendi(opcao.nome));
  return historico.some((m) => m?.role === 'assistant' && simples(textoDe(m)).includes(jaDita)) ? null : opcao;
}

/** O resultado do catálogo com o desempate feito, ou o mesmo resultado quando o cadastro não decide. */
export async function desempatarPeloCadastro<R extends { status: string }>(resultado: R, o: {
  pedido: string; historico: readonly Msg[]; lerCadastro: () => Promise<string | null | undefined>; consultar: (nome: string) => Promise<R>;
}): Promise<R> {
  const opcoes = (resultado as { opcoes?: Opcao[] }).opcoes;
  if (resultado.status !== 'varias_correspondencias' || !opcoes?.length) return resultado;
  try {
    const opcao = opcaoDoCadastro(opcoes, await o.lerCadastro(), o.historico);
    const confirmada = opcao ? await o.consultar(opcao.nome) : null;
    if (!opcao || confirmada?.status !== 'curso_confirmado') return resultado;
    return { ...confirmada, instrucao: `${(confirmada as { instrucao?: string }).instrucao ?? ''}${notaDoNomeCurto(o.pedido, opcao.nome)}` };
  } catch (e) {
    // Sem o cadastro, vale a pergunta de sempre.
    console.error('[crm-agente-sdr] pós do cadastro (desempate):', (e as Error)?.message ?? e);
    return resultado;
  }
}
