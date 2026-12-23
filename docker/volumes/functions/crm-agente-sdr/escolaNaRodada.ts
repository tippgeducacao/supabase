// O fluxo do link da Escola dentro da rodada (fluxoDaEscola.ts, 23/12/2026): o que o código responde sozinho, sem
// chamar a IA, e o que ele deixa anotado para ela.
// deno-lint-ignore-file no-explicit-any
import { mandarPelaEscola, type Conversa } from './escolaNaEntrada.ts';
import type { Telemetria } from './eventos.ts';
import { aplicarColetaNaJornada, registrarNaJornada, type Jornada } from './fichaAtendimento.ts';
import {
  BOTOES_DA_PERGUNTA, estadoDaEscola, FALA_AGORA_NAO, lerLeva, notaDaPrimeiraResposta, passoDaEscola, PERGUNTA_DO_ESTUDANTE, perguntaDaEscola,
  type EstadoDaEscola, type FluxoDaEscola,
} from './fluxoDaEscola.ts';
import { atualizarLead, gravarMensagem, type Msg } from './historico.ts';

/** O fluxo do link vale para esta rodada? Só com o estado que a porta de entrada gravou. `pos` = a pós do cadastro. */
export function fluxoDaRodada(lead: any, pos: string | null): FluxoDaEscola | undefined {
  const estado = estadoDaEscola(lead?.jornada);
  return estado ? { ...estado, pergunta: perguntaDaEscola(pos) } : undefined;
}

export const MOTIVO_AGORA_NAO = 'escola_agora_nao';
const marcar = (supabase: any, telefone: string, f: FluxoDaEscola, novo: Partial<EstadoDaEscola>, coleta?: Record<string, unknown>) => {
  Object.assign(f, novo);
  return registrarNaJornada(supabase, telefone, (j) => {
    const comColeta: Jornada = coleta ? aplicarColetaNaJornada(j, coleta) : j;
    return { ...comColeta, escola: { ...estadoDaEscola(j), ...novo } as EstadoDaEscola };
  });
};

/** A primeira resposta depois do link saiu (escrita pela IA). As demais não mudam nada. */
export async function marcarAberturaDaEscola(supabase: any, telefone: string, f: FluxoDaEscola | undefined): Promise<void> {
  if (f && !f.aberta_em) await marcar(supabase, telefone, f, { aberta_em: new Date().toISOString() });
}

export type RodadaDaEscola = {
  /** O código já respondeu: a rodada termina aqui, com este motivo. */
  fim?: { motivo: string; respondeu: boolean };
  /** Áudio e portfólio, pelo envio de sempre (lead sem pós). */
  portfolio?: boolean;
  /** Vai no contexto da IA, só nesta rodada. */
  nota?: string;
};

export async function rodadaDaEscola(supabase: any, o: {
  fluxo: FluxoDaEscola; conversa: Conversa; remotejid: string; itens: any[]; lead: any; semPos: boolean; reuniaoMarcada: boolean;
  recusou: boolean; portfolioJaFoi: boolean; pausada: () => Promise<boolean>; tel: Pick<Telemetria, 'registrar'>;
}, mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<RodadaDaEscola> {
  const { fluxo, conversa, tel } = o;
  const leva = lerLeva(o.itens);
  const passo = passoDaEscola(fluxo, leva, o);
  tel.registrar('escola_passo', { passo, resposta: leva.resposta, escreveu: leva.escreveu, pergunta_no_texto: leva.temPergunta });
  fluxo.comPergunta = leva.temPergunta;

  if (leva.resposta) {
    const coleta = leva.resposta === 'formado' ? { graduacao_concluida: 'sim' } : leva.resposta === 'estudante' ? { graduacao_concluida: 'cursando' } : undefined;
    await marcar(supabase, conversa.telefone, fluxo, { resposta: leva.resposta }, coleta);
    // Tocou em "Agora não" e depois mudou de ideia: o follow-up que aquele toque desligou volta.
    if (coleta && o.lead?.followup_desligado_motivo === MOTIVO_AGORA_NAO) await atualizarLead(supabase, o.remotejid, { followup_ativado: true });
  }

  const falar = async (texto: string, motivo: string, corpo: Record<string, unknown>): Promise<RodadaDaEscola> => {
    if (await o.pausada()) return { fim: { motivo: 'ia_pausada', respondeu: false } };
    let envio = await mandar(conversa, corpo);
    // O número não mandou os botões: a mesma pergunta, em texto.
    if (!envio.ok && corpo.tipo === 'interactive') envio = await mandar(conversa, { tipo: 'text', conteudo: texto });
    if (!envio.ok) {
      tel.registrar('erro', { onde: motivo }, undefined, envio.erro);
      return { fim: { motivo: `${motivo}_nao_saiu`, respondeu: false } };
    }
    await gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: texto } as Msg);
    await marcarAberturaDaEscola(supabase, conversa.telefone, fluxo);
    return { fim: { motivo, respondeu: true } };
  };

  switch (passo) {
    case 'so_o_link': return { fim: { motivo: 'escola_link', respondeu: true } };
    case 'perguntar':
      return falar(fluxo.pergunta, 'escola_pergunta', { tipo: 'interactive', interactive_tipo: 'button', conteudo: fluxo.pergunta,
        interactive_buttons: BOTOES_DA_PERGUNTA.map(({ id, title }) => ({ id, title })) });
    case 'estudante': return falar(PERGUNTA_DO_ESTUDANTE, 'escola_estudante', { tipo: 'text', conteudo: PERGUNTA_DO_ESTUDANTE });
    case 'agora_nao': {
      const r = await falar(FALA_AGORA_NAO, 'escola_agora_nao', { tipo: 'text', conteudo: FALA_AGORA_NAO });
      if (r.fim?.respondeu) await atualizarLead(supabase, o.remotejid, { followup_ativado: false, followup_desligado_motivo: MOTIVO_AGORA_NAO });
      return r;
    }
    case 'formado': fluxo.conferir = true; return {};
    case 'portfolio': return { portfolio: true };
    case 'ia_pergunta': return { nota: notaDaPrimeiraResposta(fluxo.pergunta) };
    default: return {};
  }
}
