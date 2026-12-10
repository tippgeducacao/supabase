import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { comMaiusculaNoComecoDaFrase as frase, comNomeDoLeadEmMaiuscula as nome } from './escritaNormal';

let saida: typeof import('./saida');
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  saida = await import('./saida');
});
afterAll(() => vi.unstubAllGlobals());

// Trava de 10/12/2026 (decisão do Gustavo): escrita normal, com "vc" e "hj" como estão.
describe('maiúscula no começo da frase', () => {
  it('caso real: a escrita misturada fica uniforme', () => {
    expect(frase('boa noite, Diogo. sou o João, da PPG. Vi que o convite era pra vc; ainda faz sentido?'))
      .toBe('Boa noite, Diogo. Sou o João, da PPG. Vi que o convite era pra vc; ainda faz sentido?');
  });
  it('vale depois de ponto, interrogação e parágrafo; vc e hj não viram você e hoje', () => {
    expect(frase('oi. vc já viu?\n\ntenho hj às 14h30 ou 16h. qual fica melhor pra vc?'))
      .toBe('Oi. Vc já viu?\n\nTenho hj às 14h30 ou 16h. Qual fica melhor pra vc?');
    expect(frase('é isso. às 9h pode? ótimo')).toBe('É isso. Às 9h pode? Ótimo');
  });
  it('não mexe em link, domínio, e-mail, mídia, nem depois de "ex."', () => {
    const intactos = ['https://meet.google.com/abc-defg-hij', '<documento>https://a/b.pdf</documento>',
      'ppgvet.com.br/pos', 'contato@ppgvet.com.br'];
    for (const t of intactos) expect(frase(t)).toBe(t);
    expect(frase('Segue o link. https://x.com/aB')).toBe('Segue o link. https://x.com/aB');
    expect(frase('Temos várias, por ex. clínica de bovinos.')).toBe('Temos várias, por ex. clínica de bovinos.');
  });
  it('vírgula, ponto e vírgula e dois-pontos não abrem frase', () => {
    const t = 'Paula, hoje vc é contratada de uma clínica; tem a sua própria: ou atende a domicílio?';
    expect(frase(t)).toBe(t);
  });
});

describe('nome do lead com inicial maiúscula', () => {
  it('corrige o primeiro nome escrito em minúsculo, sem tocar em e-mail ou em outra palavra', () => {
    expect(nome('oi gustavo, tudo bem? augusto@x.com gustavo.', 'Gustavo Sutil')).toBe('oi Gustavo, tudo bem? augusto@x.com Gustavo.');
    expect(nome('o augusto falou com vc', 'gusto')).toBe('o augusto falou com vc');
  });
  it('cadastro que não é nome não é procurado na fala', () => {
    for (const cadastro of [null, '', 'jo', '123', 'vet.clinica', '🐶']) expect(nome('oi jo, tudo bem?', cadastro)).toBe('oi jo, tudo bem?');
  });
});

describe('na saída de verdade', () => {
  it('a fala fixa escrita em minúsculo chega ao lead com maiúscula', () => {
    expect(saida.humanizarTexto('o valor integral não é o que vc veria no meet hoje.\n\ntenho hoje às 14h30 ou 16h30. qual fica melhor pra vc?'))
      .toBe('O valor integral não é o que vc veria no meet hoje.\n\nTenho hoje às 14h30 ou 16h30. Qual fica melhor pra vc?');
  });
  it('o resto de uma frase cortada na vírgula abre o balão em minúsculo, porque é continuação', async () => {
    const texto = 'boa tarde, tudo bem sim. temos pós em várias áreas da veterinária, por exemplo clínica médica e cirúrgica de bovinos, '
      + 'nutrição e gestão de bovinos, produção de suínos, sanidade avícola, saúde única e zoonoses, '
      + 'cannabis medicinal veterinária e comportamento e bem-estar de animais de companhia.\n\nem qual área vc atua hj?';
    const baloes = await saida.fracionarResposta(texto);
    expect(baloes[0].startsWith('Boa tarde, tudo bem sim. Temos pós')).toBe(true);
    expect(baloes[1]).toBe('cannabis medicinal veterinária e comportamento e bem-estar de animais de companhia. Em qual área vc atua hj?');
  });
});
