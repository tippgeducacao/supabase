import { describe, expect, it, vi } from 'vitest';
vi.stubGlobal('Deno', { env: { get: () => undefined } });
import { avaliarCanalResposta, NOME_TOOL_RESPOSTA } from './canalResposta';
import { paraRespostaDoContrato } from './provedorAnthropic';
import { V2_CANAL_RESPOSTA } from './prompts-luna-v2';

// 04/12/2026, validação por nota no Sonnet 5.5: uma mensagem ao lead saiu assim:
//   "Ela declarou que não tem faculdade, mas a pergunta anterior era sobre pós. A resposta"
// A pergunta do usuário: foi o bloco de raciocínio (thinking) que vazou, ou o modelo pensou dentro da resposta?
// Estes testes respondem pelo código de produção: o bloco de raciocínio NÃO tem caminho até o lead; o que chega
// é só o campo `mensagem`. Então a frase foi escrita pelo modelo dentro do campo da fala.
const VAZADO = 'Ela declarou que não tem faculdade, mas a pergunta anterior era sobre pós.';
const FALA = 'certo. só pra eu entender: vc nunca cursou graduação e também não tá cursando agora?';
const semBastidor = () => false;
const doModelo = (content: unknown[], stop_reason = 'end_turn') => ({ id: 'msg_1', model: 'claude-sonnet-5-5', stop_reason, content });
const publicado = (resposta: any) => {
  const d = avaliarCanalResposta(paraRespostaDoContrato(resposta, NOME_TOOL_RESPOSTA), semBastidor, true);
  return d.tipo === 'resposta' ? d.mensagem : null;
};

describe('o que consegue chegar ao lead pela correção do canal (saída em JSON)', () => {
  it('raciocínio no bloco thinking não chega: só o campo mensagem é publicado', () => {
    expect(publicado(doModelo([{ type: 'thinking', thinking: VAZADO, signature: 's' }, { type: 'text', text: JSON.stringify({ mensagem: FALA }) }])))
      .toBe(FALA);
  });

  it('texto solto ao lado do JSON também não chega: a resposta inteira é recusada', () => {
    expect(publicado(doModelo([{ type: 'text', text: VAZADO }, { type: 'text', text: JSON.stringify({ mensagem: FALA }) }]))).toBeNull();
    expect(publicado(doModelo([{ type: 'text', text: VAZADO }]))).toBeNull();
  });

  it('o único caminho da frase até o lead é o próprio campo mensagem (o modelo pensou dentro da resposta)', () => {
    expect(publicado(doModelo([{ type: 'text', text: JSON.stringify({ mensagem: VAZADO }) }]))).toBe(VAZADO);
  });
});

describe('o prompt mostra a diferença entre análise e fala, com o caso real', () => {
  it('a regra da 2ª pessoa e o par de exemplos estão no bloco do canal', () => {
    expect(V2_CANAL_RESPOSTA).toContain('A mensagem fala COM o cliente (vc)');
    expect(V2_CANAL_RESPOSTA).toContain('análise (fora do campo): ' + VAZADO);
    expect(V2_CANAL_RESPOSTA).toContain('fala (no campo): ' + FALA);
  });
});
