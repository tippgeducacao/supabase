// O fluxo do link da Escola dentro da rodada (fluxoDaEscola.ts, 23/12/2026): o que o código responde sozinho, sem
// chamar a IA, e o que ele deixa anotado para ela.
// deno-lint-ignore-file no-explicit-any
import { mandarPelaEscola, type Conversa } from './escolaNaEntrada.ts';
import type { Telemetria } from './eventos.ts';
import { registrarNaJornada } from './fichaAtendimento.ts';
import {
  estadoDaEscola, lerLeva, notaDaPrimeiraResposta, passoDaEscola, perguntaDaEscola, type EstadoDaEscola, type FluxoDaEscola,
} from './fluxoDaEscola.ts';
import { gravarMensagem, type Msg } from './historico.ts';

/** O fluxo do link vale para esta rodada? Só com o estado que a porta de entrada gravou. `pos` = a pós do cadastro. */
export function fluxoDaRodada(lead: any, pos: string | null): FluxoDaEscola | undefined {
  const estado = estadoDaEscola(lead?.jornada);
  return estado ? { ...estado, pergunta: perguntaDaEscola(pos) } : undefined;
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
  /** Áudio e portfólio, pelo envio de sempre (lead sem pós). */
  portfolio?: boolean;
  /** Vai no contexto da IA, só nesta rodada. */
  nota?: string;
};

export async function rodadaDaEscola(supabase: any, o: {
  fluxo: FluxoDaEscola; conversa: Conversa; remotejid: string; itens: any[]; semPos: boolean; reuniaoMarcada: boolean;
  recusou: boolean; adiou: boolean; portfolioJaFoi: boolean; pausada: () => Promise<boolean>; tel: Pick<Telemetria, 'registrar'>;
}, mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<RodadaDaEscola> {
  const { fluxo, conversa, tel } = o;
  const leva = lerLeva(o.itens);
  const passo = passoDaEscola(fluxo, leva, o);
  tel.registrar('escola_passo', { passo, pergunta_no_texto: leva.temPergunta });
  fluxo.comPergunta = leva.temPergunta;

  switch (passo) {
    case 'so_o_link': return { fim: { motivo: 'escola_link', respondeu: true } };
    case 'perguntar': {
      if (await o.pausada()) return { fim: { motivo: 'ia_pausada', respondeu: false } };
      const envio = await mandar(conversa, { tipo: 'text', conteudo: fluxo.pergunta });
      if (!envio.ok) {
        tel.registrar('erro', { onde: 'escola_pergunta' }, undefined, envio.erro);
        return { fim: { motivo: 'escola_pergunta_nao_saiu', respondeu: false } };
      }
      await gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: fluxo.pergunta } as Msg);
      await marcarAberturaDaEscola(supabase, conversa.telefone, fluxo);
      return { fim: { motivo: 'escola_pergunta', respondeu: true } };
    }
    case 'portfolio': return { portfolio: true };
    case 'ia_pergunta': return { nota: notaDaPrimeiraResposta(fluxo.pergunta) };
    default: return {};
  }
}
