import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 09/12/2026 (decisão do Gustavo): o lead não é mais avisado de que o atendimento mudou de número. O aviso saía em
// 770 conversas por semana ("vi que você já estava conversando com a equipe da PPG por outro número, vou continuar
// seu atendimento por aqui") e colava em despedida. A detecção da troca continua (trocaDeNumero.ts).
describe('aviso de troca de número removido', () => {
  const pasta = fileURLToPath(new URL('.', import.meta.url));
  const fontes = readdirSync(pasta).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

  it('nenhum arquivo do agente tem as frases do aviso nem a função que as colava', () => {
    for (const f of fontes) {
      const codigo = readFileSync(pasta + f, 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
      expect(codigo, f).not.toMatch(/vou continuar seu atendimento por aqui|vamos seguir a conversa por aqui|atendimento que você estava tendo em outro número/);
      expect(codigo, f).not.toMatch(/enviarComAberturaNumero|ABERTURAS_TROCA_NUMERO|comAberturaNumero/);
      expect(codigo, f).not.toMatch(/já tinha conversado com ele por outro número/);
    }
  });
});
