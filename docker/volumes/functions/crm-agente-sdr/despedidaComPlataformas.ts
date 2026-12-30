// A despedida de quem vai embora SEM reunião leva o acesso às duas plataformas da PPGVET.
//
// Decisão do Gustavo (09/12/2026): "antes de encerrar nossa conversa, o acesso das nossas duas plataformas:
// a Central de Talentos, que é uma central de vagas de emprego, e a PPGVET Academy, que é uma plataforma de
// cursos gratuitos. No lugar daquela despedida ruim que a gente faz hoje." Desfaz a decisão de 14/10/2026
// (despedida sem link nenhum).
//
// Sai em CÓDIGO, pelo mesmo motivo medido no presente da Escola (escolaGratuita.ts): o que vale em toda
// despedida não pode depender de o modelo lembrar. QUEM recebe: só a despedida RECONHECIDA (ehDespedidaDeVerdade,
// encerramento.ts) e o estudante fora do prazo. Pausa que ninguém classificou não leva: passagem para o time
// (remarcar, falar com alguém) também é pausa_ia, e "já peço pro time ajustar" seguido de "antes de encerrar
// nossa conversa" se contradiz.
//
// • Desinteresse ("tranquilo, agradeço sua preferência pelo Grupo PPG"): a frase é TROCADA por esta.
// • Encerramento com motivo (formação não aceita, sem graduação, estudante fora do prazo, próxima turma):
//   a explicação fica e esta despedida vem em seguida, senão o lead não entende por que a conversa acabou.
// • Uma vez só por conversa.
//
// Chave de ensaio `despedida_com_plataformas` (crm_agente_sdr_config): nasce desligada, com lista de telefones.

import { ehDespedidaDeVerdade, motivoDoEncerramento, type Encerramento } from './encerramento.ts';
import { TIPO_OUTRA_POS_FECHADA } from './outraPosEmAndamento.ts';

export const CHAVE_DESPEDIDA_COM_PLATAFORMAS = 'despedida_com_plataformas';

export const LINK_CENTRAL_DE_TALENTOS = 'https://centraldetalentos.ppgvet.com.br/';
export const LINK_ACADEMY = 'https://academy.ppgvet.com.br/';

export const DESPEDIDA_COM_PLATAFORMAS = [
  'antes de encerrar nossa conversa, vou te deixar o acesso às nossas duas plataformas.',
  'a Central de Talentos, que é uma central de vagas de emprego:',
  LINK_CENTRAL_DE_TALENTOS,
  'e a PPGVET Academy, que é uma plataforma de cursos gratuitos:',
  LINK_ACADEMY,
].join('\n\n');
// Cada link vai sozinho no seu balão (10/12/2026, pedido do Gustavo): junto do texto a prévia do site sai feia;
// sozinho, o WhatsApp mostra o cartão do site inteiro. Parágrafo = balão (fracionamentoTexto.ts).

/** Já foi mandada nesta conversa? Basta um dos dois endereços aparecer. */
export function jaMandouAsPlataformas(texto: string | null | undefined): boolean {
  const t = String(texto ?? '');
  return t.includes('centraldetalentos.ppgvet.com.br') || t.includes('academy.ppgvet.com.br');
}

/** A conversa acabou sem reunião e ninguém do time assume: despedida reconhecida ou estudante fora do prazo. */
export function levaAsPlataformas(e: Encerramento | null): boolean {
  if (!e) return false;
  // 30/12/2026: quem volta quando terminar a outra pós, e quem fechou em outra, também vai embora sem reunião.
  if (e.tool === 'agendar_retorno') return e.input?.tipo === 'formatura' || e.input?.tipo === 'outra_pos';
  if (e.tool === 'pausa_ia' && e.input?.tipo === TIPO_OUTRA_POS_FECHADA) return true;
  return ehDespedidaDeVerdade(e);
}

/**
 * A despedida com as duas plataformas, no lugar da frase de desinteresse ou depois da explicação do motivo.
 * `ligada` é a chave de ensaio; desligada, o texto passa igual.
 */
export function comPlataformasNaDespedida(
  texto: string,
  encerramento: Encerramento | null,
  conversaAteAgora: string,
  ligada: boolean,
): { texto: string; anexou: boolean } {
  if (!ligada || !levaAsPlataformas(encerramento)) return { texto, anexou: false };
  if (jaMandouAsPlataformas(texto) || jaMandouAsPlataformas(conversaAteAgora)) return { texto, anexou: false };
  const explicacao = texto.trim();
  if (!explicacao || motivoDoEncerramento(encerramento!) === 'desinteresse') {
    return { texto: `tranquilo. ${DESPEDIDA_COM_PLATAFORMAS}`, anexou: true };
  }
  return { texto: `${explicacao}\n\n${DESPEDIDA_COM_PLATAFORMAS}`, anexou: true };
}
