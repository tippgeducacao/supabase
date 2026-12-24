// PROVISÓRIO (24/12/2026): o fluxo do link da Escola como era antes da conversa contínua (chave escola_fluxo_continuo).
// É o que todo lead segue enquanto a chave não liga para todos. Ligou para todos: apagar este arquivo, o teste dele e os
// pontos que o chamam (escolaNaEntrada.ts, escolaNaRodada.ts e promptPorEtapa.ts).
import { pediuParaParar } from './cadastroNaEscola.ts';
import { ehBotaoDoLink, FALA_AGORA_NAO, type EstadoDaEscola, type LevaDoLead, type PassoDaEscola } from './fluxoDaEscola.ts';
import { ehRespostaAutomatica } from './respostaAutomatica.ts';

/** Exige login: quem abre sem entrar é levado à página da Escola, que mostra primeiro o cadastro. */
export const LINK_ANTES = 'https://academy.ppgvet.com.br/escola/passaporte';

export function cabeOLinkAntes(estado: EstadoDaEscola, o: { msgId?: string | null; fala: string; agora: number }): boolean {
  if (o.msgId && estado.link_msg === o.msgId) return false;
  if (pediuParaParar(o.fala) || ehRespostaAutomatica(o.fala)) return false;
  if (estado.link_em && o.agora - Date.parse(estado.link_em) < 60_000) return false;
  return !estado.link_em || ehBotaoDoLink(o.fala);
}

export function passoAntes(estado: EstadoDaEscola, leva: LevaDoLead, o: {
  reuniaoMarcada: boolean; semPos: boolean; recusou: boolean; portfolioJaFoi: boolean; adiou: boolean;
}): PassoDaEscola {
  if (o.reuniaoMarcada) return leva.soOLink ? 'so_o_link' : 'conversa';
  if (o.recusou) return 'conversa';
  if (o.semPos && !o.portfolioJaFoi && !o.adiou) return 'portfolio';
  if (estado.aberta_em) return leva.soOLink ? 'so_o_link' : 'conversa';
  if (o.semPos) return 'conversa';
  return leva.temPergunta ? 'ia_pergunta' : 'perguntar';
}

export const BLOCO_DO_LINK_ANTES = `## ETAPA: QUALIFICAÇÃO
Objetivo desta resposta: saber se ele tem interesse na pós e se já é formado. A conversa com o monitor vem depois.
- Ele se cadastrou para as aulas gratuitas da Escola de Especialização. O sistema já mandou o link de acesso (${LINK_ANTES}), um áudio perguntando se ele tem interesse em conhecer as pós, e a pergunta: já é formado(a)? Não conseguiu entrar: mande o link de novo.
- Ainda não disse a formação: a pergunta pronta da SITUAÇÃO, do jeito que está; sem pergunta pronta, qual é a graduação dele e se já concluiu, numa pergunta só.
- Ainda estuda: "Qual curso vc faz e quando se forma?"
- Respondeu a formação: registre com atualizar_dados_lead e verifique a compatibilidade com a pós. Aprovada, o sistema envia o cronograma e dois horários em seguida: essa mensagem não é sua.
- Quer outra pós: consulta_pos_disponiveis com trocar_para. A pós que ele diz na conversa vale mais que a do cadastro.
- Só quer as aulas gratuitas, ou agora não: fica à vontade, sem insistir. A fala é: "${FALA_AGORA_NAO}"
- A abertura da oferta, o convite e os horários entram com a formação aprovada.`;
