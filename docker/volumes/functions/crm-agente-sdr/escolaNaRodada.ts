// O fluxo do link da Escola dentro da rodada (fluxoDaEscola.ts, 23/12/2026): o que o código responde sozinho, sem
// chamar a IA, e o que ele deixa anotado para ela.
// deno-lint-ignore-file no-explicit-any
import { CHAVE_FLUXO_CONTINUO, ehOutroNumero, MODELO_DO_LINK, ultimaBoasVindas, type BoasVindas } from '../_shared/boasVindasDaEscola.ts';
import { chaveDeEnsaioLigada } from '../_shared/chaveDeEnsaio.ts';
import { PERGUNTA_GRADUACAO_E_CONCLUSAO } from './avaliacaoPelaFicha.ts';
import { ehLeadDaEscola } from './cadastroNaEscola.ts';
import { falaDeEstudante } from './corteDoPrompt.ts';
import { passoAntes } from './escolaAntes.ts';
import { enviarOLink, mandarPelaEscola, type Conversa } from './escolaNaEntrada.ts';
import type { Telemetria } from './eventos.ts';
import { carregarFicha, declaracaoDeConclusao, registrarNaJornada, type ContextoFicha } from './fichaAtendimento.ts';
import {
  abertaNestaInscricao, CHAVE_PERGUNTA_DO_CADASTRO, citaAFormacao, comABoasVindas, estadoDaEscola, lerLeva, LINK_DA_ESCOLA, NOTA_FORMACAO_JA_INFORMADA, notaDaConversa, notaDaPrimeiraResposta, passoDaEscola, PERGUNTA_DA_ESCOLA, temOLink,
  type EstadoDaEscola, type FluxoDaEscola,
} from './fluxoDaEscola.ts';
import { gravarMensagem, type Msg } from './historico.ts';
import { perguntaProntaDaFicha } from './promptPorEtapa.ts';

/** Cadastro que não diz qual é a graduação ("Sou formado em outra área", "Administrador / Contador", vazio): as duas numa pergunta só, a da venda. */
export const PERGUNTA_SEM_GRADUACAO_NO_CADASTRO = `Me conta uma coisa: ${PERGUNTA_GRADUACAO_E_CONCLUSAO}`;

/** A primeira pergunta conforme o "Eu sou" do formulário. null = chave desligada. */
export async function perguntaPeloCadastro(supabase: any, ctx: ContextoFicha): Promise<string | null> {
  if (!await chaveDeEnsaioLigada(supabase, CHAVE_PERGUNTA_DO_CADASTRO, ctx.telefone)) return null;
  return perguntaProntaDaFicha((await carregarFicha(supabase, ctx))?.avaliacao)?.pergunta ?? PERGUNTA_SEM_GRADUACAO_NO_CADASTRO;
}

/**
 * Esta rodada é da Escola? E em que ponto do fluxo do link ela está (undefined = o lead não recebeu o modelo do link).
 * Quem recebeu a boas-vindas por um número e escreve em outro não está na conversa da Escola: a de lá segue como estava
 * (caso 4764: a conversa era da pós, no número da Ana, e a IA mandou por cima o áudio e o portfólio da Escola).
 */
export async function escolaDaRodada(supabase: any, lead: any, c: { telefone: string; waAccountId?: string | null; canal?: string | null }): Promise<{ daEscola: boolean; fluxo?: FluxoDaEscola }> {
  if (c.canal === 'webchat' || !ehLeadDaEscola(lead?.contexto_campanha)) return { daEscola: false };
  const estado = estadoDaEscola(lead?.jornada);
  if (!await chaveDeEnsaioLigada(supabase, CHAVE_FLUXO_CONTINUO, c.telefone)) return { daEscola: true, ...(estado ? { fluxo: { ...estado } } : {}) };
  let boasVindas: BoasVindas | null = null;
  try { boasVindas = await ultimaBoasVindas(supabase, c.telefone); }
  catch (e) { console.error('[crm-agente-sdr] boas-vindas da Escola (segue com o estado gravado):', (e as Error)?.message ?? e); }
  if (ehOutroNumero(boasVindas, c.waAccountId)) return { daEscola: false };
  const atual = boasVindas?.nome === MODELO_DO_LINK ? comABoasVindas(estado, boasVindas) : estado;
  return { daEscola: true, ...(atual ? { fluxo: { ...atual, continuo: true } } : {}) };
}

/** A primeira resposta depois da boas-vindas saiu. As demais não mudam nada. */
export async function marcarAberturaDaEscola(supabase: any, telefone: string, f: FluxoDaEscola | undefined): Promise<void> {
  if (!f || abertaNestaInscricao(f)) return;
  const aberta_em = f.aberta_em = new Date().toISOString();
  await registrarNaJornada(supabase, telefone, (j) => ({ ...j, escola: { ...estadoDaEscola(j), aberta_em } as EstadoDaEscola }));
}

type Destino = { fluxo: FluxoDaEscola | undefined; conversa: Conversa; remotejid: string; nome: unknown; tel: Pick<Telemetria, 'registrar'> };

/** O link que faltava: já foi dentro da `fala` da IA, ou sai agora pelo sistema. Uma vez, e falha nele não derruba a rodada. */
export async function garantirOLink(supabase: any, o: Destino, fala = '', mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<void> {
  const f = o.fluxo;
  if (!f?.faltaOLink) return;
  f.faltaOLink = false;
  try {
    if (!fala.includes(LINK_DA_ESCOLA)) {
      await enviarOLink(supabase, { ...o, estado: estadoGravavel(f), porque: 'escreveu' }, mandar);
      return;
    }
    const link_em = f.link_em = new Date().toISOString();
    await registrarNaJornada(supabase, o.conversa.telefone, (j) => ({ ...j, escola: { ...estadoGravavel(f), ...estadoDaEscola(j), link_em } }));
    o.tel.registrar('escola_link', { enviado: true, clique: false, na_fala: true });
  } catch (e) {
    o.tel.registrar('erro', { onde: 'escola_link' }, undefined, (e as Error)?.message ?? String(e));
  }
}

/** A fala da IA saiu: o link que faltava vai agora, e a conversa fica aberta. A resposta já foi: falha aqui só fica no log. */
export async function fecharRodadaDaEscola(supabase: any, o: Destino, fala: string, mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<void> {
  await garantirOLink(supabase, o, fala, mandar);
  await marcarAberturaDaEscola(supabase, o.conversa.telefone, o.fluxo)
    .catch((e) => console.error('[crm-agente-sdr] jornada (abertura da Escola):', (e as Error)?.message ?? e));
}

/** Só o que vai para `jornada.escola`: o que a rodada descobriu fica na rodada. */
const estadoGravavel = (f: FluxoDaEscola): EstadoDaEscola => ({
  modelo_id: f.modelo_id, modelo_em: f.modelo_em,
  ...(f.link_em ? { link_em: f.link_em } : {}), ...(f.link_msg ? { link_msg: f.link_msg } : {}), ...(f.aberta_em ? { aberta_em: f.aberta_em } : {}),
});

export type RodadaDaEscola = {
  /** O código já respondeu: a rodada termina aqui, com este motivo. */
  fim?: { motivo: string; respondeu: boolean };
  /** Áudio e portfólio, pelo envio de sempre (lead sem pós). Com `nota`, ele trouxe uma pergunta: a fala é da IA. */
  portfolio?: boolean;
  /** Vai no contexto da IA, só nesta rodada. */
  nota?: string;
};

export async function rodadaDaEscola(supabase: any, o: {
  fluxo: FluxoDaEscola; conversa: Conversa; remotejid: string; nome: unknown; itens: any[]; semPos: boolean; reuniaoMarcada: boolean;
  recusou: boolean; adiou: boolean; portfolioJaFoi: boolean; aberturaAntiga: boolean; pausada: () => Promise<boolean>; tel: Pick<Telemetria, 'registrar'>;
  /** O áudio da Escola (audioDaEscola.ts), uma vez por conversa. Falha nele não segura a pergunta. */
  audio: () => Promise<unknown>;
  /** O formulário já trouxe a formação? (chave escola_formacao_do_cadastro) */
  formacaoNoCadastro?: () => Promise<boolean>;
  /** A pergunta pronta conforme o formulário (perguntaPeloCadastro). null = a pergunta de sempre. */
  perguntaDoCadastro?: () => Promise<string | null>;
}, mandar: typeof mandarPelaEscola = mandarPelaEscola): Promise<RodadaDaEscola> {
  const { fluxo, conversa, tel } = o;
  const leva = lerLeva(o.itens);
  const passo = fluxo.continuo
    ? passoDaEscola(fluxo, leva, { ...o, falouDaFormacao: declaracaoDeConclusao(leva.falas) !== null || leva.falas.some((f) => citaAFormacao(f) || falaDeEstudante(f)) })
    : passoAntes(fluxo, leva, o);
  fluxo.faltaOLink = fluxo.continuo === true && !temOLink(fluxo);
  tel.registrar('escola_passo', { passo, pergunta_no_texto: leva.temPergunta, ...(fluxo.continuo ? { continuo: true, falta_o_link: fluxo.faltaOLink } : {}) });
  fluxo.comPergunta = leva.temPergunta;

  if (passo !== 'so_o_link' && passo !== 'conversa' && await o.pausada()) return { fim: { motivo: 'ia_pausada', respondeu: false } };
  // Ele escreveu em vez de tocar no botão: o link vai na frente do áudio e do que vier depois.
  if (passo !== 'conversa') await garantirOLink(supabase, o, '', mandar);
  switch (passo) {
    case 'so_o_link': return { fim: { motivo: 'escola_link', respondeu: true } };
    case 'perguntar':
    case 'ia_pergunta': {
      const audio = await o.audio();
      if (await o.formacaoNoCadastro?.()) {
        // O áudio termina perguntando qual pós faz sentido: a vez é dele. Sem áudio (ou com dúvida), quem fala é a IA.
        const ouviu = (audio as { enviado?: boolean } | undefined)?.enviado === true;
        if (passo === 'ia_pergunta' || !ouviu) return { nota: NOTA_FORMACAO_JA_INFORMADA };
        await marcarAberturaDaEscola(supabase, conversa.telefone, fluxo);
        return { fim: { motivo: 'escola_audio', respondeu: true } };
      }
      const pergunta = (await o.perguntaDoCadastro?.()) || PERGUNTA_DA_ESCOLA;
      if (passo === 'ia_pergunta') return { nota: notaDaPrimeiraResposta(passo, pergunta) };
      const envio = await mandar(conversa, { tipo: 'text', conteudo: pergunta });
      if (!envio.ok) {
        tel.registrar('erro', { onde: 'escola_pergunta' }, undefined, envio.erro);
        return { fim: { motivo: 'escola_pergunta_nao_saiu', respondeu: false } };
      }
      await gravarMensagem(supabase, o.remotejid, { role: 'assistant', content: pergunta } as Msg);
      await marcarAberturaDaEscola(supabase, conversa.telefone, fluxo);
      return { fim: { motivo: 'escola_pergunta', respondeu: true } };
    }
    case 'portfolio': return { portfolio: true, ...(leva.temPergunta ? { nota: notaDaPrimeiraResposta(passo) } : {}) };
    default: {
      const nota = fluxo.continuo ? notaDaConversa(fluxo.faltaOLink, leva.comToque) : '';
      return nota ? { nota } : {};
    }
  }
}
