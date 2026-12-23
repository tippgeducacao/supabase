// O lead só reagiu com emoji? Fonte única: a rodada (regrasDaRodada.ts) e o follow-up (followupFormacaoPendente.ts)
// leem pela mesma função. Sem dependência, para o teste rodar fora do Deno.
const RE_SO_REACAO = /^\[reacao\]/;
export const ehLevaSoReacao = (conteudo: string) => conteudo.trim().length > 0
  && conteudo.split('\n').map((l) => l.trim()).filter(Boolean).every((l) => RE_SO_REACAO.test(l));
