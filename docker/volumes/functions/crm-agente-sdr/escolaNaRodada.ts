// O fluxo do link da Escola dentro da rodada (fluxoDaEscola.ts, 23/12/2026): o que o código responde sozinho, sem
// chamar a IA, e o que ele deixa anotado para ela.
// deno-lint-ignore-file no-explicit-any
import { mandarPelaEscola, type Conversa } from './escolaNaEntrada.ts';
import type { Telemetria } from './eventos.ts';
import { registrarNaJornada } from './fichaAtendimento.ts';
import {
  estadoDaEscola, lerLeva, notaDaPrimeiraResposta, passoDaEscola, PERGUNTA_DA_ESCOLA, type EstadoDaEscola, type FluxoDaEscola,
} from './fluxoDaEscola.ts';
import { gravarMensagem, type Msg } from './historico.ts';

/** O fluxo do link vale para esta rodada? Só com o estado que a porta de entrada gravou. */
export function fluxoDaRodada(lead: any): FluxoDaEscola | undefined {
  const estado = estadoDaEscola(lead?.jornada);
  return estado ? { ...estado } : undefined;
}

/** A primeira resposta depois do link saiu. As demais não mudam nada. */
export async function marcarAberturaDaEscola(supabase: any, telefone: string, f: FluxoDaEscola | undefined): Promise<void> {
  if (!f || f.aberta_em) return;
  const aberta_em = f.aberta_em = new Date().toISOString();
  await registrarNaJornada(supabase, telefone, (j) => ({ ...j, escola: { ...estadoDaEscola(j), aberta_em } as EstadoDaEscola }));
}

export type RodadaDaEscola = {
  /** O código já respondeu: a rodada termina aqui, com este motivo. */
  fim?: { motivo: string; respondeu: boolean };
  /** Áudio e portfólio, pelo envio de sempre (lead sem pós). Com `nota`, ele trouxe uma pergunta: a fala é da IA. */
  portfolio?: boolean;
  /** Vai no contexto da IA, só nesta rodada. */
  nota?: string;
};

export async function rodadaDaEscola(supabase: any, o: {
  fluxo: FluxoDaEscola; conversa: Conversa; remotejid: string; itens: any[]; semPos: boolean; reuniaoMarcada: boolean;
  recusou: boolean; adiou: boolean; portfolioJaFoi: boolean; pausada: () => Promise<boolean>; tel: Pick<Telemetria, 'registrar'>;
  /** O áudio da Escola (audioDaEscola.ts), uma vez por conversa. Falha nele não segura a pergunta. */
  audio: () => Promise<unknown>;
}, mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<RodadaDaEscola> {
  const { fluxo, conversa, tel } = o;
  const leva = lerLeva(o.itens);
  const passo = passoDaEscola(fluxo, leva, o);
  tel.registrar('escola_passo', { passo, pergunta_no_texto: leva.temPergunta });
  fluxo.comPergunta = leva.temPergunta;

  if (passo !== 'so_o_link' && passo !== 'conversa' && await o.pausada()) return { fim: { motivo: 'ia_pausada', respondeu: false } };
  switch (passo) {
    case 'so_o_link': return { fim: { motivo: 'escola_link', respondeu: true } };
    case 'perguntar':
    case 'ia_pergunta': {
      await o.audio();
      if (passo === 'ia_pergunta') return { nota: notaDaPrimeiraResposta(passo) };
      const envio = await mandar(conversa, { tipo: 'text', conteudo: PERGUNTA_DA_ESCOLA });
      if (!envio.ok) {
        tel.registrar('erro', { onde: 'escola_pergunta' }, undefined, envio.erro);
        return { fim: { motivo: 'escola_pergunta_nao_saiu', respondeu: false } };
      }
      await gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: PERGUNTA_DA_ESCOLA } as Msg);
      await marcarAberturaDaEscola(supabase, conversa.telefone, fluxo);
      return { fim: { motivo: 'escola_pergunta', respondeu: true } };
    }
    case 'portfolio': return { portfolio: true, ...(leva.temPergunta ? { nota: notaDaPrimeiraResposta(passo) } : {}) };
    default: return {};
  }
}
